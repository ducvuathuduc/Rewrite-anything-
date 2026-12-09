// User fixture file: Real_Inputs the user supplies in the Trace_File Case
// format (task 6.1; Requirements 3.4, 3.9; design "Parity_Engine stages / Recorder").
//
// Format: UTF-8 text, one Case per line, each a JSON object with exactly the
// Case keys of a Trace_File entry:
//
//   {"origin":"real","args":[{"t":"int","v":"1"},{"t":"int","v":"2"}]}
//   {"args":[{"t":"str","v":"2026-01-15"}],"seed":7}
//
// `args` is required; `origin` is optional and must be "real" when given (a
// fixture Case is a Real_Input by definition); `seed` is optional, an integer
// from 0 to 2^53-1. Values use the Trace_File value encoding (`t` type tag,
// `v` payload), decoded and normalised by the Trace_Codec. Blank lines are
// skipped. A line may end in LF or CRLF, since users write these files by hand.
//
// Every Case must match the Unit_Signature: one argument per parameter, each a
// value of the parameter's Canonical_Value type. The first failure stops the
// parse with its 1-based line number and reason, and the parse returns no
// Cases, so the CLI can stop before any Case runs and write no Trace_File
// (Requirement 3.9).
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import type { Canonical } from "./canonical.js";
import { TRACE_LIMITS, TraceCodecError, decodeCanonical } from "./trace-codec.js";
import type { Case, CanonicalType, UnitSignature } from "./types.js";

export type FixtureErrorReason =
  | "invalid UTF-8"
  | "size limit exceeded"
  | "unparseable Case"
  | "unknown value type"
  | "duplicate map key or set member"
  | "argument count mismatch"
  | "type mismatch";

export interface FixtureFileError {
  /** 1-based line number; 1 for a file-level failure (invalid UTF-8 before any LF, file size). */
  line: number;
  reason: FixtureErrorReason;
  /** `line N: <reason>: <detail>`. */
  message: string;
}

export type FixtureParseResult = { ok: true; cases: Case[] } | { ok: false; error: FixtureFileError; cases: [] };

const CASE_KEYS = ["origin", "seed", "args"] as const;

class LineFail {
  constructor(
    readonly reason: FixtureErrorReason,
    readonly detail: string,
  ) {}
}

function isObj(x: unknown): x is Record<string, unknown> {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** Human name of a Canonical_Value type, for example `list<int | null>`. */
export function typeName(type: CanonicalType): string {
  switch (type.t) {
    case "list":
    case "set":
      return `${type.t}<${typeName(type.of)}>`;
    case "map":
      return `map<${typeName(type.key)}, ${typeName(type.value)}>`;
    case "union":
      return type.of.map(typeName).join(" | ");
    default:
      return type.t;
  }
}

/**
 * Why `value` is not a value of `type`, or undefined when it is. `at` names the
 * position in messages, for example `argument 1 (b)` or `argument 1 (b)[2]`.
 */
export function typeMismatch(value: Canonical, type: CanonicalType, at: string): string | undefined {
  if (type.t === "union") {
    if (type.of.some((t) => typeMismatch(value, t, at) === undefined)) return undefined;
    return `${at}: expected ${typeName(type)}, got ${value.t}`;
  }
  if (value.t !== type.t) return `${at}: expected ${typeName(type)}, got ${value.t}`;
  if ((type.t === "list" || type.t === "set") && (value.t === "list" || value.t === "set")) {
    for (let i = 0; i < value.v.length; i++) {
      const r = typeMismatch(value.v[i], type.of, `${at}[${i}]`);
      if (r !== undefined) return r;
    }
  }
  if (type.t === "map" && value.t === "map") {
    for (let i = 0; i < value.v.length; i++) {
      const [k, v] = value.v[i];
      const r = typeMismatch(k, type.key, `${at} key ${i}`) ?? typeMismatch(v, type.value, `${at} value ${i}`);
      if (r !== undefined) return r;
    }
  }
  return undefined;
}

/** Why a Case's arguments do not match the Unit_Signature, or undefined when they do. */
export function signatureMismatch(args: readonly Canonical[], signature: UnitSignature): { reason: "argument count mismatch" | "type mismatch"; detail: string } | undefined {
  if (args.length !== signature.params.length) {
    return {
      reason: "argument count mismatch",
      detail: `the Unit takes ${signature.params.length} argument(s), the Case has ${args.length}`,
    };
  }
  for (let i = 0; i < args.length; i++) {
    const p = signature.params[i];
    const r = typeMismatch(args[i], p.type, `argument ${i} (${p.name})`);
    if (r !== undefined) return { reason: "type mismatch", detail: r };
  }
  return undefined;
}

function parseCaseLine(text: string, signature: UnitSignature): Case {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LineFail("unparseable Case", "line is not JSON");
  }
  if (!isObj(json)) throw new LineFail("unparseable Case", "line is not a JSON object");
  for (const k of Object.keys(json)) {
    if (!(CASE_KEYS as readonly string[]).includes(k)) {
      throw new LineFail("unparseable Case", `unknown key ${JSON.stringify(k)}; a Case has the keys origin, seed and args`);
    }
  }
  if (json.origin !== undefined && json.origin !== "real") {
    throw new LineFail("unparseable Case", `origin must be "real" in a fixture file, got ${JSON.stringify(json.origin)}`);
  }
  const hasSeed = Object.prototype.hasOwnProperty.call(json, "seed");
  if (hasSeed && !(typeof json.seed === "number" && Number.isSafeInteger(json.seed) && json.seed >= 0)) {
    throw new LineFail("unparseable Case", "seed must be a non-negative integer");
  }
  if (!Array.isArray(json.args)) throw new LineFail("unparseable Case", "args must be a list of values");
  const args: Canonical[] = json.args.map((a, i) => {
    try {
      return decodeCanonical(JSON.stringify(a));
    } catch (e) {
      if (!(e instanceof TraceCodecError)) throw e;
      const reason: FixtureErrorReason =
        e.reason === "unknown value type" || e.reason === "duplicate map key or set member" || e.reason === "size limit exceeded"
          ? e.reason
          : "unparseable Case";
      throw new LineFail(reason, `argument ${i}: ${e.message}`);
    }
  });
  const mismatch = signatureMismatch(args, signature);
  if (mismatch !== undefined) throw new LineFail(mismatch.reason, mismatch.detail);
  return { origin: "real", ...(hasSeed ? { seed: json.seed as number } : {}), args };
}

function failure(line: number, reason: FixtureErrorReason, detail: string): FixtureParseResult {
  return { ok: false, error: { line, reason, message: `line ${line}: ${reason}: ${detail}` }, cases: [] };
}

/**
 * Parse a user fixture file against the Unit_Signature. Returns the Cases in
 * file order (origin "real"; duplicates kept, the Recorder drops them), or the
 * first error with its 1-based line number and zero Cases.
 */
export function parseFixtureFile(input: string | Uint8Array, signature: UnitSignature): FixtureParseResult {
  let text: string;
  if (typeof input === "string") {
    text = input;
  } else {
    if (input.byteLength > TRACE_LIMITS.fileBytes) {
      return failure(1, "size limit exceeded", `file larger than ${TRACE_LIMITS.fileBytes} bytes`);
    }
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(input);
    } catch {
      // Name the line holding the first undecodable byte.
      const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
      const decoder = new TextDecoder("utf-8", { fatal: true });
      let start = 0;
      let line = 1;
      for (;;) {
        const lf = bytes.indexOf(0x0a, start);
        const end = lf === -1 ? bytes.length : lf;
        try {
          decoder.decode(bytes.subarray(start, end));
        } catch {
          return failure(line, "invalid UTF-8", "the line is not valid UTF-8");
        }
        if (lf === -1) return failure(line, "invalid UTF-8", "the file is not valid UTF-8");
        start = lf + 1;
        line++;
      }
    }
  }
  if (Buffer.byteLength(text, "utf8") > TRACE_LIMITS.fileBytes) {
    return failure(1, "size limit exceeded", `file larger than ${TRACE_LIMITS.fileBytes} bytes`);
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);

  const cases: Case[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const lineNo = i + 1;
    const raw = lines[i].endsWith("\r") ? lines[i].slice(0, -1) : lines[i];
    if (raw.trim() === "") continue;
    if (Buffer.byteLength(raw, "utf8") > TRACE_LIMITS.lineBytes) {
      return failure(lineNo, "size limit exceeded", `line longer than ${TRACE_LIMITS.lineBytes} bytes`);
    }
    if (cases.length >= TRACE_LIMITS.entries) {
      return failure(lineNo, "size limit exceeded", `more than ${TRACE_LIMITS.entries} Cases`);
    }
    try {
      cases.push(parseCaseLine(raw, signature));
    } catch (e) {
      if (e instanceof LineFail) return failure(lineNo, e.reason, e.detail);
      throw e;
    }
  }
  return { ok: true, cases };
}

/**
 * The Real_Input Cases a fixture file holds, read leniently for value evidence
 * (an adapter may infer an untyped parameter from them): decode UTF-8 (no
 * Cases when invalid), `JSON.parse` each non-blank line, take `args` when it is
 * an array and decode each argument with the Trace_Codec. Any line that fails,
 * and any line without an `args` array, is skipped; there is no signature check.
 */
export function fixtureEvidence(input: string | Uint8Array): Case[] {
  let text: string;
  if (typeof input === "string") {
    text = input;
  } else {
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(input);
    } catch {
      return [];
    }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
  const cases: Case[] = [];
  for (const line of text.split("\n")) {
    const raw = line.endsWith("\r") ? line.slice(0, -1) : line;
    if (raw.trim() === "") continue;
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!isObj(json) || !Array.isArray(json.args)) continue;
    const args: Canonical[] = [];
    let ok = true;
    for (const a of json.args) {
      try {
        args.push(decodeCanonical(JSON.stringify(a)));
      } catch {
        ok = false;
        break;
      }
    }
    if (ok) cases.push({ origin: "real", args });
  }
  return cases;
}
