// Runner harness protocol (task 4.1; Requirements 2.7, 3.2, 3.7, 4.8; design "Runner harness protocol").
//
// The parent and a runner harness speak JSON lines. For each Case the parent
// starts a fresh child, writes one Case line to its stdin and closes stdin.
// The harness applies the Pinned_Environment, runs the Unit once and writes
// exactly one Observation line to stdout (diagnostics go to stderr only). The
// Unit's own stdout is captured by the harness and carried in the `stdout`
// field, so the child's stdout holds nothing but the Observation line.
//
// Case line (parent -> harness), one JSON object, then LF:
//   {"v":1,"unit":{"file":"src/a.ts","symbol":"f"},"args":[<Canonical>...],
//    "env":{"instant":"2026-01-15T12:00:00.000Z","zone":"UTC","locale":"en-US","seed":1},
//    "mutable":[{"position":0,"name":"xs"}]}
//
// Observation line (harness -> parent), one JSON object, then LF (CRLF accepted):
//   {"v":1,"kind":"return","value":<Canonical>,"stdout":"...","mutated":[{"position":0,"value":<Canonical>}]}
//   {"v":1,"kind":"throw","error":{"kind":"RangeError","message":"..."},"stdout":"...","mutated":[]}
//     (optional "bases":["ValueError","Exception"] in "error": ancestor kinds, nearest first)
//   {"v":1,"kind":"unbuildable","reason":"..."}   the input cannot be built in the language's type
// Optional on return/throw: "stdoutOverflow":true when the harness stopped
// capturing the Unit's stdout at the cap; the parent then reports the Case as
// unrecordable (Requirement 3.7).
//
// Harnesses may write int and float payloads in their own spelling ("1e+21",
// "007" is rejected, "-0.0"); the parent normalises them to the canonical text
// of `canonical.ts` (shortest round-trip float text, plain BigInt digits).
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { z } from "zod";
import type { CaseEnv } from "../adapters/types.js";
import { type Canonical, floatText, parseFloatText } from "./canonical.js";
import { SEED_MAX, isValidInstant } from "./pinned-env.js";
import type { Case, MutatedArg, ObservationView, UnitSignature } from "./types.js";

export const PROTOCOL_VERSION = 1;

/** Largest Unit stdout, in UTF-8 bytes, an Observation may carry (Requirement 3.2). */
export const STDOUT_CAP_BYTES = 1_048_576;

/** Deepest Canonical_Value nesting accepted (Requirement 4.8). */
export const MAX_VALUE_DEPTH = 64;

/** Raw JSON nesting accepted before schema checks; each Canonical level uses at most 3 JSON levels. */
const MAX_JSON_DEPTH = MAX_VALUE_DEPTH * 3 + 8;

// ---------------------------------------------------------------------------
// Canonical_Value on the wire

const INT_TEXT = /^-?\d+$/;
const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;
const BASE64_TEXT = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

const intPayload = z
  .string()
  .regex(INT_TEXT, "int payload must be decimal digits with an optional leading -")
  .transform((v) => BigInt(v).toString());

const floatPayload = z.string().transform((v, ctx) => {
  const n = parseFloatText(v);
  if (n === undefined) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: 'float payload must be "nan", "inf", "-inf" or a finite decimal',
    });
    return z.NEVER;
  }
  return floatText(n);
});

const bytesPayload = z
  .string()
  .regex(BASE64_TEXT, "bytes payload must be padded base64")
  .transform((v) => Buffer.from(v, "base64").toString("base64"));

/** Canonical_Value schema; the output is normalised (see the header comment). */
export const canonicalSchema: z.ZodType<Canonical, z.ZodTypeDef, unknown> = z.lazy(() =>
  z.discriminatedUnion("t", [
    z.object({ t: z.literal("null") }).strict(),
    z.object({ t: z.literal("undefined") }).strict(),
    z.object({ t: z.literal("bool"), v: z.boolean() }).strict(),
    z.object({ t: z.literal("int"), v: intPayload }).strict(),
    z.object({ t: z.literal("float"), v: floatPayload }).strict(),
    z.object({ t: z.literal("str"), v: z.string() }).strict(),
    z.object({ t: z.literal("bytes"), v: bytesPayload }).strict(),
    z.object({ t: z.literal("list"), v: z.array(canonicalSchema) }).strict(),
    z.object({ t: z.literal("map"), v: z.array(z.tuple([canonicalSchema, canonicalSchema])) }).strict(),
    z.object({ t: z.literal("set"), v: z.array(canonicalSchema) }).strict(),
    z
      .object({
        t: z.literal("datetime"),
        v: z.object({ ms: intPayload, zone: z.string().min(1).optional() }).strict(),
      })
      .strict(),
    z
      .object({ t: z.literal("decimal"), v: z.string().regex(DECIMAL_TEXT, "decimal payload must be a digit string") })
      .strict(),
  ]),
) as z.ZodType<Canonical, z.ZodTypeDef, unknown>;

/** Nesting depth of a Canonical_Value: a scalar is 1, a list of scalars 2. */
export function canonicalDepth(c: Canonical): number {
  let max = 0;
  const stack: Array<[Canonical, number]> = [[c, 1]];
  while (stack.length > 0) {
    const [v, d] = stack.pop()!;
    if (d > max) max = d;
    if (v.t === "list" || v.t === "set") for (const m of v.v) stack.push([m, d + 1]);
    else if (v.t === "map")
      for (const [k, x] of v.v) {
        stack.push([k, d + 1]);
        stack.push([x, d + 1]);
      }
  }
  return max;
}

/** JSON nesting depth, without recursion (a deep line must not overflow the stack). */
function jsonDepth(root: unknown): number {
  let max = 0;
  const stack: Array<[unknown, number]> = [[root, 1]];
  while (stack.length > 0) {
    const [v, d] = stack.pop()!;
    if (v === null || typeof v !== "object") continue;
    if (d > max) max = d;
    if (max > MAX_JSON_DEPTH) return max;
    for (const x of Array.isArray(v) ? v : Object.values(v)) stack.push([x, d + 1]);
  }
  return max;
}

// ---------------------------------------------------------------------------
// Case line

export const caseEnvSchema = z
  .object({
    instant: z.string().refine(isValidInstant, "instant must be ISO 8601 UTC with milliseconds, 1970 to 9999"),
    zone: z.string().min(1),
    locale: z.string().min(1),
    seed: z.number().int().min(0).max(SEED_MAX),
  })
  .strict();

export const caseLineSchema = z
  .object({
    v: z.literal(PROTOCOL_VERSION),
    unit: z.object({ file: z.string().min(1), symbol: z.string().min(1) }).strict(),
    args: z.array(canonicalSchema),
    env: caseEnvSchema,
    /** Arguments whose post-call state the harness reports (Requirement 36.1). */
    mutable: z.array(z.object({ position: z.number().int().min(0), name: z.string().min(1) }).strict()),
  })
  .strict();

export type CaseLine = z.output<typeof caseLineSchema>;

/** The Case line for one Case of a Unit under one zone and locale. */
export function buildCaseLine(signature: UnitSignature, cs: Case, env: CaseEnv): CaseLine {
  return {
    v: PROTOCOL_VERSION,
    unit: { file: signature.unit.file, symbol: signature.unit.symbol },
    args: cs.args,
    env: { instant: env.instant, zone: env.zone, locale: env.locale, seed: env.seed },
    mutable: signature.params.flatMap((p, position) => (p.mutable ? [{ position, name: p.name }] : [])),
  };
}

function issueText(err: z.ZodError): string {
  const i = err.issues[0];
  const path = i.path.length > 0 ? i.path.join(".") : "(line)";
  return `${path}: ${i.message}`;
}

/** Validates and serialises a Case line (no trailing LF). Throws TypeError on an invalid line: an engine bug. */
export function encodeCaseLine(line: CaseLine): string {
  const r = caseLineSchema.safeParse(line);
  if (!r.success) throw new TypeError(`invalid Case line: ${issueText(r.error)}`);
  for (const a of r.data.args) {
    if (canonicalDepth(a) > MAX_VALUE_DEPTH) throw new TypeError(`invalid Case line: an argument nests deeper than ${MAX_VALUE_DEPTH} levels`);
  }
  return JSON.stringify(r.data);
}

// ---------------------------------------------------------------------------
// Observation line

const mutatedSchema = z.object({ position: z.number().int().min(0), value: canonicalSchema }).strict();

export const observationLineSchema = z.discriminatedUnion("kind", [
  z
    .object({
      v: z.literal(PROTOCOL_VERSION),
      kind: z.literal("return"),
      value: canonicalSchema,
      stdout: z.string(),
      mutated: z.array(mutatedSchema),
      stdoutOverflow: z.boolean().optional(),
    })
    .strict(),
  z
    .object({
      v: z.literal(PROTOCOL_VERSION),
      kind: z.literal("throw"),
      error: z.object({ kind: z.string().min(1), message: z.string(), bases: z.array(z.string().min(1)).max(32).optional() }).strict(),
      stdout: z.string(),
      mutated: z.array(mutatedSchema),
      stdoutOverflow: z.boolean().optional(),
    })
    .strict(),
  z.object({ v: z.literal(PROTOCOL_VERSION), kind: z.literal("unbuildable"), reason: z.string().min(1) }).strict(),
]);

export type ObservationLine = z.output<typeof observationLineSchema>;

export type ParseResult = { ok: true; line: ObservationLine } | { ok: false; reason: string };

/** Parses one Observation line (without its line ending). */
export function parseObservationLine(text: string): ParseResult {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, reason: "Observation line is not valid JSON" };
  }
  if (jsonDepth(raw) > MAX_JSON_DEPTH) {
    return { ok: false, reason: `Observation value nests deeper than ${MAX_VALUE_DEPTH} levels` };
  }
  const r = observationLineSchema.safeParse(raw);
  if (!r.success) return { ok: false, reason: `Observation line does not match the protocol: ${issueText(r.error)}` };
  const line = r.data;
  if (line.kind !== "unbuildable") {
    const values = [...(line.kind === "return" ? [line.value] : []), ...line.mutated.map((m) => m.value)];
    if (values.some((v) => canonicalDepth(v) > MAX_VALUE_DEPTH)) {
      return { ok: false, reason: `Observation value nests deeper than ${MAX_VALUE_DEPTH} levels` };
    }
  }
  return { ok: true, line };
}

/** Reason text for a Case whose stdout passed the cap (Requirement 3.7). */
export function stdoutLimitReason(capBytes: number = STDOUT_CAP_BYTES): string {
  return `stdout limit exceeded (${capBytes} bytes)`;
}

/**
 * Turns a parsed Observation line into what the adapter returns for the Case:
 * an Observation, or `missing` with the reason (the input could not be built,
 * the stdout cap was passed, or the mutated positions do not match the request).
 */
export function observationFromLine(
  line: ObservationLine,
  request: CaseLine,
  stdoutCapBytes: number = STDOUT_CAP_BYTES,
): ObservationView {
  if (line.kind === "unbuildable") return { kind: "missing", reason: `input cannot be built: ${line.reason}` };
  if (line.stdoutOverflow === true || Buffer.byteLength(line.stdout, "utf-8") > stdoutCapBytes) {
    return { kind: "missing", reason: stdoutLimitReason(stdoutCapBytes) };
  }
  const want = request.mutable.map((m) => m.position);
  const got = line.mutated.map((m) => m.position);
  if (want.length !== got.length || want.some((p, i) => p !== got[i])) {
    return {
      kind: "missing",
      reason: `mutated positions [${got.join(",")}] do not match the requested positions [${want.join(",")}]`,
    };
  }
  const mutated: MutatedArg[] = line.mutated.map((m, i) => ({
    position: m.position,
    name: request.mutable[i].name,
    value: m.value,
  }));
  return line.kind === "return"
    ? { kind: "return", value: line.value, stdout: line.stdout, mutated }
    : {
        kind: "throw",
        error: { kind: line.error.kind, ...(line.error.bases !== undefined && line.error.bases.length > 0 ? { bases: line.error.bases } : {}), message: line.error.message },
        stdout: line.stdout,
        mutated,
      };
}
