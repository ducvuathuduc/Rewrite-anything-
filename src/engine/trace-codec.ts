// Trace_Codec: the Trace_File text format, its parser and its pretty printer
// (task 5.1; Requirements 3.5, 4.1-4.4, 4.7, 4.8, 32.7; design "Trace_Codec"
// and "Data Models / Trace_File").
//
// Format (version 1):
// - UTF-8 text, LF line endings only, every line (the last one included) ends in LF;
// - line 1 is the metadata object: format version, source commit, Unit id,
//   Pinned_Environment (with the `defaults` marks for fields left at their
//   default), seed, source toolchain, Case counts by origin and the digest;
// - each following line is one Trace entry, in the order given.
// Values carry a `t` type tag (see canonical.ts), so the pairs of Requirement 4.7
// stay distinct. The printer writes every object with a fixed key order, sorts
// map entries and set members with `compareCanonical`, normalises int, float and
// bytes payloads, and escapes every control character (C0, DEL, C1) plus U+2028,
// U+2029 and lone surrogates, so no entry spans two lines and equal input always
// prints to the same bytes.
//
// Digest: SHA-256 (lowercase hex) of the UTF-8 bytes of the entry lines in file
// order, each with its terminating LF; that is, of every byte after line 1. With
// zero entries it is the digest of the empty input.
//
// Redaction (Requirement 32.7): before writing, the printer passes captured
// stdout, error messages, unrecordable reasons and the recorded Pinned_Environment
// variables (names and values) through `redact`. Canonical values (arguments,
// return values, mutated state) are recorded behaviour and are not rewritten;
// Secret_Scan still scans every Trace_File (Requirement 32.2).
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { createHash } from "node:crypto";
import { redact } from "../redact.js";
import { CANONICAL_TAGS, compareCanonical, floatText, parseFloatText, type Canonical, type CanonicalTag } from "./canonical.js";
import type { CaseOrigin, MutatedArg, Observation, ObservedError, PinnedEnv, TraceEntry } from "./types.js";

export const TRACE_FORMAT_VERSION = 1 as const;

/** Limits of Requirement 4.8. */
export const TRACE_LIMITS = {
  /** Levels of value nesting; a scalar is one level. */
  depth: 64,
  /** UTF-8 bytes of one line, without its LF. */
  lineBytes: 1_048_576,
  /** Entry lines per file. */
  entries: 100_000,
  /** UTF-8 bytes of the whole file. */
  fileBytes: 67_108_864,
} as const;

export type TraceLimit = "depth" | "line bytes" | "entry count" | "file bytes";

/** The ten malformed-file reasons of Requirement 4.3, verbatim. */
export const TRACE_ERROR_REASONS = [
  "invalid UTF-8",
  "carriage return byte",
  "missing or unparseable metadata line",
  "unsupported format version",
  "unknown value type",
  "unparseable entry",
  "duplicate map key or set member",
  "Case count mismatch",
  "digest mismatch",
  "size limit exceeded",
] as const;

export type TraceErrorReason = (typeof TRACE_ERROR_REASONS)[number];

export interface TraceCounts {
  real: number;
  generated: number;
  unrecordable: number;
}

export interface Toolchain {
  name: string;
  version: string;
}

/** What the caller supplies to print a Trace_File; counts and digest are computed. */
export interface TraceHeader {
  /** Source repository commit. */
  commit: string;
  /** Source file path relative to the repository root, "#", symbol name. */
  unit: string;
  env: PinnedEnv;
  /** Fuzzer seed. */
  seed: number;
  toolchain: Toolchain;
}

/** The parsed metadata line. */
export interface TraceMeta extends TraceHeader {
  v: typeof TRACE_FORMAT_VERSION;
  counts: TraceCounts;
  digest: string;
}

export interface TraceError {
  /** 1-based line number; 1 for metadata, count, digest and file-size failures. */
  line: number;
  reason: TraceErrorReason;
  /** Set when reason is "size limit exceeded". */
  limit?: TraceLimit;
  message: string;
}

export type TraceParseResult =
  | { ok: true; meta: TraceMeta; entries: TraceEntry[] }
  | { ok: false; error: TraceError; entries: [] };

export interface PrintOptions {
  /** Key values to replace with "[redacted]" (for example `currentKeyValues()` from src/config.ts). */
  keyValues: readonly string[];
}

/** Thrown by the printer when it refuses to encode (invalid value or a Requirement 4.8 limit). */
export class TraceCodecError extends Error {
  readonly reason: TraceErrorReason;
  readonly limit?: TraceLimit;
  /** 0-based index of the offending entry, when one entry is at fault. */
  readonly entryIndex?: number;
  constructor(reason: TraceErrorReason, message: string, limit?: TraceLimit, entryIndex?: number) {
    super(message);
    this.name = "TraceCodecError";
    this.reason = reason;
    this.limit = limit;
    this.entryIndex = entryIndex;
  }
}

// ---------------------------------------------------------------------------
// Internal failure carrier

class Fail {
  constructor(
    readonly reason: TraceErrorReason,
    readonly message: string,
    readonly limit?: TraceLimit,
  ) {}
}

const LIMIT_TEXT: Record<TraceLimit, string> = {
  depth: `value nesting deeper than ${TRACE_LIMITS.depth} levels`,
  "line bytes": `line longer than ${TRACE_LIMITS.lineBytes} bytes`,
  "entry count": `more than ${TRACE_LIMITS.entries} entries`,
  "file bytes": `file larger than ${TRACE_LIMITS.fileBytes} bytes`,
};

function limitFail(limit: TraceLimit): Fail {
  return new Fail("size limit exceeded", `size limit exceeded: ${limit} (${LIMIT_TEXT[limit]})`, limit);
}

function bad(message: string): Fail {
  return new Fail("unparseable entry", message);
}

// ---------------------------------------------------------------------------
// Shape helpers

type Obj = Record<string, unknown>;

function isObj(x: unknown): x is Obj {
  return typeof x === "object" && x !== null && !Array.isArray(x);
}

/** True when `o` has every required key and no key outside required + optional. */
function keysOk(o: Obj, required: readonly string[], optional: readonly string[] = []): boolean {
  for (const k of required) if (!Object.prototype.hasOwnProperty.call(o, k)) return false;
  for (const k of Object.keys(o)) if (!required.includes(k) && !optional.includes(k)) return false;
  return true;
}

function isSafeInt(x: unknown): x is number {
  return typeof x === "number" && Number.isSafeInteger(x);
}

function isStringArray(x: unknown): x is string[] {
  return Array.isArray(x) && x.every((s) => typeof s === "string");
}

/** Short, single-line rendering of untrusted input for error messages. */
function show(x: unknown): string {
  const s = JSON.stringify(x) ?? String(x);
  return escapeControls(s.length > 40 ? `${s.slice(0, 40)}...` : s);
}

// ---------------------------------------------------------------------------
// Canonical values

const TAGS: ReadonlySet<string> = new Set<string>(CANONICAL_TAGS);
const INT_RE = /^-?\d+$/;
const DECIMAL_RE = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;
const BASE64_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * Validate a Canonical value (in memory or freshly JSON-parsed) and return its
 * normal form: fixed key order, normalised int/float/bytes payloads, map entries
 * and set members sorted by `compareCanonical`. Throws `Fail`.
 */
function normalizeValue(x: unknown, depth: number): Canonical {
  if (depth > TRACE_LIMITS.depth) throw limitFail("depth");
  if (!isObj(x) || typeof x.t !== "string") throw bad(`value is not a tagged object: ${show(x)}`);
  const t = x.t;
  if (!TAGS.has(t)) throw new Fail("unknown value type", `unknown value type ${show(t)}`);
  const tag = t as CanonicalTag;
  if (tag === "null" || tag === "undefined") {
    if (!keysOk(x, ["t"])) throw bad(`${tag} value takes no payload`);
    return { t: tag };
  }
  if (!keysOk(x, ["t", "v"])) throw bad(`${tag} value needs exactly the keys t and v`);
  const v = x.v;
  switch (tag) {
    case "bool":
      if (typeof v !== "boolean") throw bad(`invalid bool payload ${show(v)}`);
      return { t: tag, v };
    case "int":
      if (typeof v !== "string" || !INT_RE.test(v)) throw bad(`invalid int payload ${show(v)}`);
      return { t: tag, v: BigInt(v).toString() };
    case "float": {
      const n = typeof v === "string" ? parseFloatText(v) : undefined;
      if (n === undefined) throw bad(`invalid float payload ${show(v)}`);
      return { t: tag, v: floatText(n) };
    }
    case "decimal":
      if (typeof v !== "string" || !DECIMAL_RE.test(v)) throw bad(`invalid decimal payload ${show(v)}`);
      return { t: tag, v };
    case "str":
      if (typeof v !== "string") throw bad(`invalid str payload ${show(v)}`);
      return { t: tag, v };
    case "bytes":
      if (typeof v !== "string" || !BASE64_RE.test(v)) throw bad(`invalid bytes payload ${show(v)}`);
      return { t: tag, v: Buffer.from(v, "base64").toString("base64") };
    case "datetime": {
      if (!isObj(v) || !keysOk(v, ["ms"], ["zone"])) throw bad(`invalid datetime payload ${show(v)}`);
      if (typeof v.ms !== "string" || !INT_RE.test(v.ms)) throw bad(`invalid datetime ms ${show(v.ms)}`);
      const ms = BigInt(v.ms).toString();
      if (!Object.prototype.hasOwnProperty.call(v, "zone")) return { t: tag, v: { ms } };
      if (typeof v.zone !== "string") throw bad(`invalid datetime zone ${show(v.zone)}`);
      return { t: tag, v: { ms, zone: v.zone } };
    }
    case "list":
      if (!Array.isArray(v)) throw bad("list payload is not an array");
      return { t: tag, v: v.map((m) => normalizeValue(m, depth + 1)) };
    case "set": {
      if (!Array.isArray(v)) throw bad("set payload is not an array");
      const members = v.map((m) => normalizeValue(m, depth + 1)).sort(compareCanonical);
      for (let i = 1; i < members.length; i++) {
        if (compareCanonical(members[i - 1], members[i]) === 0) {
          throw new Fail("duplicate map key or set member", "duplicate set member");
        }
      }
      return { t: tag, v: members };
    }
    case "map": {
      if (!Array.isArray(v)) throw bad("map payload is not an array");
      const entries = v.map((e): [Canonical, Canonical] => {
        if (!Array.isArray(e) || e.length !== 2) throw bad("map entry is not a [key, value] pair");
        return [normalizeValue(e[0], depth + 1), normalizeValue(e[1], depth + 1)];
      });
      entries.sort((a, b) => compareCanonical(a[0], b[0]) || compareCanonical(a[1], b[1]));
      for (let i = 1; i < entries.length; i++) {
        if (compareCanonical(entries[i - 1][0], entries[i][0]) === 0) {
          throw new Fail("duplicate map key or set member", "duplicate map key");
        }
      }
      return { t: tag, v: entries };
    }
  }
  throw bad(`unhandled value type ${show(tag)}`);
}

// ---------------------------------------------------------------------------
// Entries

type Redactor = (s: string) => string;
const keep: Redactor = (s) => s;

function normalizeMutated(x: unknown): MutatedArg[] {
  if (!Array.isArray(x)) throw bad("mutated is not an array");
  return x.map((m) => {
    if (!isObj(m) || !keysOk(m, ["position", "name", "value"])) throw bad("mutated item needs position, name and value");
    if (!isSafeInt(m.position) || m.position < 0) throw bad(`invalid mutated position ${show(m.position)}`);
    if (typeof m.name !== "string") throw bad("mutated name is not a string");
    return { position: m.position, name: m.name, value: normalizeValue(m.value, 1) };
  });
}

function normalizeObservation(x: unknown, r: Redactor): Observation {
  if (!isObj(x)) throw bad("obs is not an object");
  if (typeof x.stdout !== "string") throw bad("obs.stdout is not a string");
  if (x.kind === "return") {
    if (!keysOk(x, ["kind", "value", "stdout", "mutated"])) throw bad("return obs needs kind, value, stdout and mutated");
    return { kind: "return", value: normalizeValue(x.value, 1), stdout: r(x.stdout), mutated: normalizeMutated(x.mutated) };
  }
  if (x.kind === "throw") {
    if (!keysOk(x, ["kind", "error", "stdout", "mutated"])) throw bad("throw obs needs kind, error, stdout and mutated");
    const e = x.error;
    if (!isObj(e) || !keysOk(e, ["kind", "message"], ["mappedKind", "bases"])) throw bad("obs.error needs kind and message");
    if (typeof e.kind !== "string" || typeof e.message !== "string") throw bad("obs.error kind and message must be strings");
    const hasMapped = Object.prototype.hasOwnProperty.call(e, "mappedKind");
    if (hasMapped && typeof e.mappedKind !== "string") throw bad("obs.error.mappedKind is not a string");
    const hasBases = Object.prototype.hasOwnProperty.call(e, "bases");
    if (hasBases && (!Array.isArray(e.bases) || e.bases.some((b) => typeof b !== "string"))) throw bad("obs.error.bases is not a list of strings");
    // Fixed key order: kind, mappedKind, bases, message.
    const error: ObservedError = {
      kind: e.kind,
      ...(hasMapped ? { mappedKind: e.mappedKind as string } : {}),
      ...(hasBases && (e.bases as string[]).length > 0 ? { bases: [...(e.bases as string[])] } : {}),
      message: r(e.message),
    };
    return { kind: "throw", error, stdout: r(x.stdout), mutated: normalizeMutated(x.mutated) };
  }
  throw bad(`unknown obs kind ${show(x.kind)}`);
}

function normalizeEntry(x: unknown, r: Redactor): TraceEntry {
  if (!isObj(x)) throw bad("entry is not an object");
  const isObs = Object.prototype.hasOwnProperty.call(x, "obs");
  const outcome = isObs ? "obs" : "unrecordable";
  if (!keysOk(x, ["origin", "zone", "locale", "args", outcome], ["seed"])) {
    throw bad("entry needs origin, zone, locale, args and exactly one of obs or unrecordable");
  }
  if (x.origin !== "real" && x.origin !== "generated") throw bad(`invalid origin ${show(x.origin)}`);
  const origin: CaseOrigin = x.origin;
  const hasSeed = Object.prototype.hasOwnProperty.call(x, "seed");
  if (hasSeed && !isSafeInt(x.seed)) throw bad(`invalid seed ${show(x.seed)}`);
  if (typeof x.zone !== "string" || typeof x.locale !== "string") throw bad("zone and locale must be strings");
  if (!Array.isArray(x.args)) throw bad("args is not an array");
  // Fixed key order: origin, seed, zone, locale, args, then obs or unrecordable.
  const head = {
    origin,
    ...(hasSeed ? { seed: x.seed as number } : {}),
    zone: x.zone,
    locale: x.locale,
    args: x.args.map((a) => normalizeValue(a, 1)),
  };
  if (isObs) return { ...head, obs: normalizeObservation(x.obs, r) };
  const u = x.unrecordable;
  if (!isObj(u) || !keysOk(u, ["reason"]) || typeof u.reason !== "string") throw bad("unrecordable needs a string reason");
  return { ...head, unrecordable: { reason: r(u.reason) } };
}

/** Case counts by origin, as Requirement 3.5 lists them. */
export function countEntries(entries: readonly TraceEntry[]): TraceCounts {
  const counts: TraceCounts = { real: 0, generated: 0, unrecordable: 0 };
  for (const e of entries) {
    if ("unrecordable" in e) counts.unrecordable++;
    else counts[e.origin]++;
  }
  return counts;
}

// ---------------------------------------------------------------------------
// Metadata

const DEFAULT_FIELDS = ["instant", "zones", "locales", "seed", "vars"] as const;
const DIGEST_RE = /^[0-9a-f]{64}$/;

function metaFail(message: string): Fail {
  return new Fail("missing or unparseable metadata line", `missing or unparseable metadata line: ${message}`);
}

function normalizeEnv(x: unknown, r: Redactor): PinnedEnv {
  if (!isObj(x) || !keysOk(x, ["instant", "zones", "locales", "seed", "vars", "defaults"])) {
    throw metaFail("env needs instant, zones, locales, seed, vars and defaults");
  }
  if (typeof x.instant !== "string") throw metaFail("env.instant is not a string");
  if (!isStringArray(x.zones) || !isStringArray(x.locales)) throw metaFail("env.zones and env.locales must be string lists");
  if (!isSafeInt(x.seed)) throw metaFail("env.seed is not an integer");
  if (!isObj(x.vars)) throw metaFail("env.vars is not an object");
  const vars: [string, string][] = [];
  for (const [k, v] of Object.entries(x.vars)) {
    if (typeof v !== "string") throw metaFail(`env.vars value for ${show(k)} is not a string`);
    vars.push([r(k), r(v)]);
  }
  vars.sort((a, b) => compareCanonical({ t: "str", v: a[0] }, { t: "str", v: b[0] }));
  for (let i = 1; i < vars.length; i++) {
    if (vars[i - 1][0] === vars[i][0]) throw metaFail("env.vars has a repeated name");
  }
  if (!isStringArray(x.defaults)) throw metaFail("env.defaults is not a string list");
  for (const d of x.defaults) {
    if (!(DEFAULT_FIELDS as readonly string[]).includes(d)) throw metaFail(`unknown env.defaults field ${show(d)}`);
  }
  const defaults = DEFAULT_FIELDS.filter((f) => (x.defaults as string[]).includes(f));
  return {
    instant: x.instant,
    zones: [...x.zones],
    locales: [...x.locales],
    seed: x.seed,
    vars: Object.fromEntries(vars),
    defaults,
  };
}

function normalizeMeta(x: unknown, r: Redactor): TraceMeta {
  if (!isObj(x)) throw metaFail("line 1 is not a JSON object");
  if (!isSafeInt(x.v)) throw metaFail("no format version");
  if (x.v !== TRACE_FORMAT_VERSION) {
    throw new Fail("unsupported format version", `unsupported format version ${x.v} (supported: ${TRACE_FORMAT_VERSION})`);
  }
  if (!keysOk(x, ["v", "commit", "unit", "env", "seed", "toolchain", "counts", "digest"])) {
    throw metaFail("needs exactly v, commit, unit, env, seed, toolchain, counts and digest");
  }
  if (typeof x.commit !== "string" || typeof x.unit !== "string") throw metaFail("commit and unit must be strings");
  if (!isSafeInt(x.seed)) throw metaFail("seed is not an integer");
  const tc = x.toolchain;
  if (!isObj(tc) || !keysOk(tc, ["name", "version"]) || typeof tc.name !== "string" || typeof tc.version !== "string") {
    throw metaFail("toolchain needs string name and version");
  }
  const c = x.counts;
  if (!isObj(c) || !keysOk(c, ["real", "generated", "unrecordable"])) throw metaFail("counts needs real, generated and unrecordable");
  for (const k of ["real", "generated", "unrecordable"] as const) {
    if (!isSafeInt(c[k]) || (c[k] as number) < 0) throw metaFail(`counts.${k} is not a non-negative integer`);
  }
  if (typeof x.digest !== "string" || !DIGEST_RE.test(x.digest)) throw metaFail("digest is not a lowercase SHA-256 hex string");
  return {
    v: TRACE_FORMAT_VERSION,
    commit: x.commit,
    unit: x.unit,
    env: normalizeEnv(x.env, r),
    seed: x.seed,
    toolchain: { name: tc.name, version: tc.version },
    counts: { real: c.real as number, generated: c.generated as number, unrecordable: c.unrecordable as number },
    digest: x.digest,
  };
}

// ---------------------------------------------------------------------------
// Text helpers

/**
 * JSON.stringify already escapes U+0000-U+001F and lone surrogates; this also
 * escapes DEL, the C1 controls and the Unicode line/paragraph separators. In
 * JSON text these characters can only occur inside strings, so the result is
 * still the same JSON value.
 */
function escapeControls(json: string): string {
  return json.replace(/[\u007f-\u009f\u2028\u2029]/g, (ch) => `\\u${ch.charCodeAt(0).toString(16).padStart(4, "0")}`);
}

function lineOf(value: unknown): string {
  return escapeControls(JSON.stringify(value));
}

/** SHA-256 (lowercase hex) of the UTF-8 bytes of the entry lines, each followed by its LF. */
export function traceDigest(entryLines: readonly string[]): string {
  const h = createHash("sha256");
  for (const line of entryLines) h.update(`${line}\n`, "utf8");
  return h.digest("hex");
}

/** Encode one Canonical value as its normalised one-line wire text. Throws TraceCodecError. */
export function encodeCanonical(value: Canonical): string {
  try {
    return lineOf(normalizeValue(value, 1));
  } catch (e) {
    throw toCodecError(e);
  }
}

/** Decode one Canonical value from wire text. Throws TraceCodecError. */
export function decodeCanonical(text: string): Canonical {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new TraceCodecError("unparseable entry", "value text is not JSON");
  }
  try {
    return normalizeValue(json, 1);
  } catch (e) {
    throw toCodecError(e);
  }
}

function toCodecError(e: unknown, entryIndex?: number): unknown {
  if (e instanceof Fail) {
    const where = entryIndex === undefined ? "" : ` (entry ${entryIndex})`;
    return new TraceCodecError(e.reason, `${e.message}${where}`, e.limit, entryIndex);
  }
  return e;
}

// ---------------------------------------------------------------------------
// Pretty printer (Requirement 4.4)

/**
 * Print a Trace_File: the metadata line, then one entry per line in the given
 * order, each line ending in a single LF. Redacts key values (Requirement 32.7)
 * and computes counts and digest. Throws TraceCodecError on an invalid value or
 * header, or when a Requirement 4.8 limit is exceeded.
 */
export function printTrace(header: TraceHeader, entries: readonly TraceEntry[], opts: PrintOptions): string {
  if (entries.length > TRACE_LIMITS.entries) {
    const f = limitFail("entry count");
    throw new TraceCodecError(f.reason, f.message, f.limit);
  }
  const keys = [...opts.keyValues];
  const r: Redactor = (s) => redact(s, keys);
  const normalized: TraceEntry[] = [];
  const lines: string[] = [];
  let total = 0;
  for (let i = 0; i < entries.length; i++) {
    try {
      const n = normalizeEntry(entries[i], r);
      const line = lineOf(n);
      const size = Buffer.byteLength(line, "utf8");
      if (size > TRACE_LIMITS.lineBytes) throw limitFail("line bytes");
      total += size + 1;
      if (total > TRACE_LIMITS.fileBytes) throw limitFail("file bytes");
      normalized.push(n);
      lines.push(line);
    } catch (e) {
      throw toCodecError(e, i);
    }
  }
  let metaLine: string;
  try {
    const meta = normalizeMeta(
      {
        v: TRACE_FORMAT_VERSION,
        commit: header.commit,
        unit: header.unit,
        env: header.env,
        seed: header.seed,
        toolchain: header.toolchain,
        counts: countEntries(normalized),
        digest: traceDigest(lines),
      },
      r,
    );
    metaLine = lineOf(meta);
    const size = Buffer.byteLength(metaLine, "utf8");
    if (size > TRACE_LIMITS.lineBytes) throw limitFail("line bytes");
    if (total + size + 1 > TRACE_LIMITS.fileBytes) throw limitFail("file bytes");
  } catch (e) {
    throw toCodecError(e);
  }
  return `${metaLine}\n${lines.map((l) => `${l}\n`).join("")}`;
}

// ---------------------------------------------------------------------------
// Parser (Requirements 4.2, 4.3, 4.8)

const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

interface RawLine {
  text: string;
  terminated: boolean;
}

/** Split into lines, checking UTF-8, CR and line length. Yields Fail for the first bad line. */
function* rawLines(input: string | Uint8Array): Generator<RawLine | Fail> {
  if (typeof input === "string") {
    let start = 0;
    while (start < input.length) {
      const lf = input.indexOf("\n", start);
      const end = lf === -1 ? input.length : lf;
      const text = input.slice(start, end);
      if (LONE_SURROGATE.test(text)) return yield new Fail("invalid UTF-8", "invalid UTF-8 (lone surrogate in text)");
      if (text.includes("\r")) return yield new Fail("carriage return byte", "carriage return byte");
      if (Buffer.byteLength(text, "utf8") > TRACE_LIMITS.lineBytes) return yield limitFail("line bytes");
      yield { text, terminated: lf !== -1 };
      start = end + 1;
    }
    return;
  }
  const bytes = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
  let start = 0;
  while (start < bytes.length) {
    const lf = bytes.indexOf(0x0a, start);
    const end = lf === -1 ? bytes.length : lf;
    const seg = bytes.subarray(start, end);
    let text: string;
    try {
      text = decoder.decode(seg);
    } catch {
      return yield new Fail("invalid UTF-8", "invalid UTF-8");
    }
    if (seg.includes(0x0d)) return yield new Fail("carriage return byte", "carriage return byte");
    if (seg.length > TRACE_LIMITS.lineBytes) return yield limitFail("line bytes");
    yield { text, terminated: lf !== -1 };
    start = end + 1;
  }
}

function failure(line: number, f: Fail): TraceParseResult {
  const error: TraceError = { line, reason: f.reason, message: `line ${line}: ${f.message}` };
  if (f.limit !== undefined) error.limit = f.limit;
  return { ok: false, error, entries: [] };
}

/**
 * Parse a Trace_File (bytes, or text already decoded). On success returns the
 * metadata and the entries in file order; on any malformation returns the
 * 1-based line number, one of the ten reasons and zero entries.
 */
export function parseTrace(input: string | Uint8Array): TraceParseResult {
  const size = typeof input === "string" ? Buffer.byteLength(input, "utf8") : input.byteLength;
  if (size > TRACE_LIMITS.fileBytes) return failure(1, limitFail("file bytes"));

  let meta: TraceMeta | undefined;
  const entries: TraceEntry[] = [];
  const entryLines: string[] = [];
  let lineNo = 0;
  for (const raw of rawLines(input)) {
    lineNo++;
    if (raw instanceof Fail) return failure(lineNo, raw);
    if (lineNo === 1) {
      if (!raw.terminated) return failure(1, metaFail("line 1 has no LF"));
      let json: unknown;
      try {
        json = JSON.parse(raw.text);
      } catch {
        return failure(1, metaFail("line 1 is not JSON"));
      }
      try {
        meta = normalizeMeta(json, keep);
      } catch (e) {
        if (e instanceof Fail) return failure(1, e);
        throw e;
      }
      continue;
    }
    if (entries.length >= TRACE_LIMITS.entries) return failure(lineNo, limitFail("entry count"));
    if (!raw.terminated) return failure(lineNo, bad("last line has no LF"));
    let json: unknown;
    try {
      json = JSON.parse(raw.text);
    } catch {
      return failure(lineNo, bad("entry is not JSON"));
    }
    try {
      entries.push(normalizeEntry(json, keep));
    } catch (e) {
      if (e instanceof Fail) return failure(lineNo, e);
      throw e;
    }
    entryLines.push(raw.text);
  }
  if (meta === undefined) return failure(1, metaFail("file is empty"));

  const counts = countEntries(entries);
  if (counts.real !== meta.counts.real || counts.generated !== meta.counts.generated || counts.unrecordable !== meta.counts.unrecordable) {
    return failure(
      1,
      new Fail(
        "Case count mismatch",
        `Case count mismatch: metadata says ${meta.counts.real}/${meta.counts.generated}/${meta.counts.unrecordable} ` +
          `(real/generated/unrecordable), entries have ${counts.real}/${counts.generated}/${counts.unrecordable}`,
      ),
    );
  }
  const digest = traceDigest(entryLines);
  if (digest !== meta.digest) {
    return failure(1, new Fail("digest mismatch", `digest mismatch: metadata ${meta.digest}, entries ${digest}`));
  }
  return { ok: true, meta, entries };
}
