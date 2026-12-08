// Canonical_Value: the language-neutral value representation used in Traces
// (task 3.1; Requirements 2.1, 4.5, 4.7, 8.9; design "Data Models / Canonical_Value").
//
// In memory and on the wire a value is a JSON object with a `t` type tag and a
// `v` payload. This module owns the union, equality (Requirement 4.5), a total
// order consistent with that equality (used for order-free map and set
// comparison and for deterministic printing), the size order the shrinker uses
// (Requirement 7.7) and the shortest round-trip float text (Requirement 8.9).
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

export type Canonical =
  | { t: "null" }
  | { t: "undefined" }
  | { t: "bool"; v: boolean }
  /** Arbitrary precision integer as decimal digits with an optional leading "-". */
  | { t: "int"; v: string }
  /** IEEE-754 binary64: "nan", "inf", "-inf", "-0", or the shortest round-trip decimal text. */
  | { t: "float"; v: string }
  /**
   * Unicode code points. In memory this is a JS string; a lone surrogate is kept
   * as its own code unit (the Trace_Codec escapes it as \uXXXX on the wire).
   */
  | { t: "str"; v: string }
  /** Base64 of the bytes. */
  | { t: "bytes"; v: string }
  | { t: "list"; v: Canonical[] }
  | { t: "map"; v: [Canonical, Canonical][] }
  | { t: "set"; v: Canonical[] }
  /** Milliseconds since the Unix epoch as an integer string, plus an optional IANA zone. */
  | { t: "datetime"; v: { ms: string; zone?: string } }
  /** Exact digit string, sign kept. */
  | { t: "decimal"; v: string };

export type CanonicalTag = Canonical["t"];

/** Every tag, in the fixed rank order used by `compareCanonical` and `compareSize`. */
export const CANONICAL_TAGS: readonly CanonicalTag[] = [
  "null",
  "undefined",
  "bool",
  "int",
  "float",
  "decimal",
  "str",
  "bytes",
  "datetime",
  "list",
  "set",
  "map",
];

const TAG_RANK: Record<CanonicalTag, number> = Object.fromEntries(
  CANONICAL_TAGS.map((t, i) => [t, i]),
) as Record<CanonicalTag, number>;

// ---------------------------------------------------------------------------
// Float text (Requirement 8.9)

const FLOAT_DECIMAL = /^-?\d+(\.\d+)?(e[+-]?\d+)?$/;

/**
 * Shortest decimal text that parses back to the same binary64, with the special
 * values spelled "nan", "inf", "-inf" and negative zero spelled "-0".
 * ECMAScript `Number#toString` already picks the shortest round-trip digits;
 * the exponent sign "+" is dropped so 1e21 prints as "1e21".
 */
export function floatText(n: number): string {
  if (Number.isNaN(n)) return "nan";
  if (n === Infinity) return "inf";
  if (n === -Infinity) return "-inf";
  if (Object.is(n, -0)) return "-0";
  return String(n).replace("e+", "e");
}

/** Parse float text written by `floatText` (or any plain finite decimal); undefined if invalid. */
export function parseFloatText(s: string): number | undefined {
  if (s === "nan") return NaN;
  if (s === "inf") return Infinity;
  if (s === "-inf") return -Infinity;
  if (!FLOAT_DECIMAL.test(s)) return undefined;
  const n = Number(s);
  return Number.isFinite(n) ? n : undefined;
}

function floatValue(c: { v: string }): number {
  const n = parseFloatText(c.v);
  if (n === undefined) throw new TypeError(`invalid float payload: ${JSON.stringify(c.v)}`);
  return n;
}

const INT_TEXT = /^-?\d+$/;

function intValue(v: string): bigint {
  if (!INT_TEXT.test(v)) throw new TypeError(`invalid int payload: ${JSON.stringify(v)}`);
  return BigInt(v);
}

// ---------------------------------------------------------------------------
// Constructors

export const nul: Canonical = { t: "null" };
export const undef: Canonical = { t: "undefined" };
export const bool = (v: boolean): Canonical => ({ t: "bool", v });
export const int = (v: bigint | number | string): Canonical => {
  if (typeof v === "number" && !Number.isSafeInteger(v)) {
    throw new RangeError(`int(${v}): not a safe integer; pass a bigint or a digit string`);
  }
  return { t: "int", v: intValue(String(v)).toString() };
};
export const float = (n: number): Canonical => ({ t: "float", v: floatText(n) });
export const str = (v: string): Canonical => ({ t: "str", v });
export const bytes = (b: Uint8Array): Canonical => ({ t: "bytes", v: Buffer.from(b).toString("base64") });
export const list = (v: Canonical[]): Canonical => ({ t: "list", v });
export const map = (v: [Canonical, Canonical][]): Canonical => ({ t: "map", v });
export const set = (v: Canonical[]): Canonical => ({ t: "set", v });
export const datetime = (ms: bigint | number | string, zone?: string): Canonical => ({
  t: "datetime",
  v: zone === undefined ? { ms: intValue(String(ms)).toString() } : { ms: intValue(String(ms)).toString(), zone },
});
export const decimal = (v: string): Canonical => ({ t: "decimal", v });

// ---------------------------------------------------------------------------
// Total order and equality (Requirement 4.5)

function cmp<T extends number | bigint | string>(a: T, b: T): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare strings by code point; a lone surrogate counts as its own code point. */
function compareCodePoints(a: string, b: string): number {
  const ia = a[Symbol.iterator]();
  const ib = b[Symbol.iterator]();
  for (;;) {
    const x = ia.next();
    const y = ib.next();
    if (x.done || y.done) return x.done && y.done ? 0 : x.done ? -1 : 1;
    const d = x.value.codePointAt(0)! - y.value.codePointAt(0)!;
    if (d !== 0) return d < 0 ? -1 : 1;
  }
}

function codePointLength(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

function decodeBytes(v: string): Buffer {
  return Buffer.from(v, "base64");
}

/** Floats: finite values ascending with -0 just below +0, then NaN last. */
function compareFloat(x: number, y: number): number {
  const nx = Number.isNaN(x);
  const ny = Number.isNaN(y);
  if (nx || ny) return nx && ny ? 0 : nx ? 1 : -1;
  if (x !== y) return x < y ? -1 : 1;
  if (x === 0) return Object.is(x, y) ? 0 : Object.is(x, -0) ? -1 : 1;
  return 0;
}

function compareZone(a: string | undefined, b: string | undefined): number {
  if (a === b) return 0;
  if (a === undefined) return -1;
  if (b === undefined) return 1;
  return compareCodePoints(a, b);
}

function lexicographic<T>(a: readonly T[], b: readonly T[], f: (x: T, y: T) => number): number {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    const d = f(a[i], b[i]);
    if (d !== 0) return d;
  }
  return cmp(a.length, b.length);
}

function compareEntry(a: [Canonical, Canonical], b: [Canonical, Canonical]): number {
  return compareCanonical(a[0], b[0]) || compareCanonical(a[1], b[1]);
}

/** Set members sorted by `compareCanonical`; a new array, the input is not changed. */
export function sortedMembers(members: readonly Canonical[]): Canonical[] {
  return [...members].sort(compareCanonical);
}

/** Map entries sorted by key, then value, under `compareCanonical`; a new array. */
export function sortedEntries(entries: readonly [Canonical, Canonical][]): [Canonical, Canonical][] {
  return [...entries].sort(compareEntry);
}

/**
 * A deterministic total order over Canonical values. It returns 0 exactly when
 * `canonicalEquals` holds, so sorting with it gives the normalised map and set
 * order. Order: tag rank (CANONICAL_TAGS), then per type.
 */
export function compareCanonical(a: Canonical, b: Canonical): number {
  if (a.t !== b.t) return cmp(TAG_RANK[a.t], TAG_RANK[b.t]);
  switch (a.t) {
    case "null":
    case "undefined":
      return 0;
    case "bool":
      return cmp(Number(a.v), Number((b as typeof a).v));
    case "int":
      return cmp(intValue(a.v), intValue((b as typeof a).v));
    case "float":
      return compareFloat(floatValue(a), floatValue(b as typeof a));
    case "decimal":
      // Exact digit strings: "1.10" and "1.1" are different values here.
      return compareCodePoints(a.v, (b as typeof a).v);
    case "str":
      return compareCodePoints(a.v, (b as typeof a).v);
    case "bytes":
      return Buffer.compare(decodeBytes(a.v), decodeBytes((b as typeof a).v));
    case "datetime": {
      const y = (b as typeof a).v;
      return cmp(intValue(a.v.ms), intValue(y.ms)) || compareZone(a.v.zone, y.zone);
    }
    case "list":
      return lexicographic(a.v, (b as typeof a).v, compareCanonical);
    case "set":
      return lexicographic(sortedMembers(a.v), sortedMembers((b as typeof a).v), compareCanonical);
    case "map":
      return lexicographic(sortedEntries(a.v), sortedEntries((b as typeof a).v), compareEntry);
  }
}

/**
 * Equality of Requirement 4.5: same type; NaN equals NaN; -0 differs from +0;
 * +Infinity and -Infinity kept; integers exact at any size; strings equal code
 * point by code point with lone surrogates kept; decimals equal as exact digit
 * strings; datetimes equal in milliseconds and zone name (an absent zone differs
 * from every named zone); lists equal in order; maps and sets equal regardless
 * of order. Float tolerances are not applied here (that is the Differ's
 * Numeric_Policy, Requirement 8.5).
 */
export function canonicalEquals(a: Canonical, b: Canonical): boolean {
  return compareCanonical(a, b) === 0;
}

// ---------------------------------------------------------------------------
// Size order for the shrinker (Requirement 7.7)

function absBig(n: bigint): bigint {
  return n < 0n ? -n : n;
}

/** Float magnitude class: finite values by |x|, then infinities, then NaN. */
function compareFloatSize(x: number, y: number): number {
  const rank = (n: number) => (Number.isNaN(n) ? 2 : Number.isFinite(n) ? 0 : 1);
  const r = cmp(rank(x), rank(y));
  if (r !== 0) return r;
  if (rank(x) === 0) {
    const d = cmp(Math.abs(x), Math.abs(y));
    if (d !== 0) return d;
  }
  // Same magnitude: the non-negative one is smaller (+0 before -0, 1 before -1).
  const neg = (n: number) => (n < 0 || Object.is(n, -0) ? 1 : 0);
  return rank(x) === 2 ? 0 : cmp(neg(x), neg(y));
}

/**
 * A total preorder for shrinking: a step is accepted only if it makes the value
 * strictly smaller here. Integers, floats and datetimes are ordered by distance
 * from 0 (non-negative first on a tie); strings by code-point length, bytes by
 * byte length, lists, sets and maps by member count; ties fall back to the
 * members' sizes in order and to fixed tie-breaks, so it returns 0 only for
 * values that `canonicalEquals` holds for. Different tags compare by tag rank
 * (the shrinker never changes a tag).
 */
export function compareSize(a: Canonical, b: Canonical): number {
  if (a.t !== b.t) return cmp(TAG_RANK[a.t], TAG_RANK[b.t]);
  switch (a.t) {
    case "null":
    case "undefined":
      return 0;
    case "bool":
      return cmp(Number(a.v), Number((b as typeof a).v));
    case "int": {
      const x = intValue(a.v);
      const y = intValue((b as typeof a).v);
      return cmp(absBig(x), absBig(y)) || cmp(x < 0n ? 1 : 0, y < 0n ? 1 : 0);
    }
    case "float":
      return compareFloatSize(floatValue(a), floatValue(b as typeof a));
    case "decimal": {
      const y = (b as typeof a).v;
      return cmp(a.v.replace(/^-/, "").length, y.replace(/^-/, "").length) || compareCanonical(a, b);
    }
    case "str": {
      const y = (b as typeof a).v;
      return cmp(codePointLength(a.v), codePointLength(y)) || compareCodePoints(a.v, y);
    }
    case "bytes": {
      const x = decodeBytes(a.v);
      const y = decodeBytes((b as typeof a).v);
      return cmp(x.length, y.length) || Buffer.compare(x, y);
    }
    case "datetime": {
      const y = (b as typeof a).v;
      const mx = intValue(a.v.ms);
      const my = intValue(y.ms);
      return cmp(absBig(mx), absBig(my)) || cmp(mx < 0n ? 1 : 0, my < 0n ? 1 : 0) || compareZone(a.v.zone, y.zone);
    }
    case "list":
      return cmp(a.v.length, (b as typeof a).v.length) || lexicographic(a.v, (b as typeof a).v, compareSize);
    case "set": {
      const y = (b as typeof a).v;
      return cmp(a.v.length, y.length) || lexicographic(sortedMembers(a.v), sortedMembers(y), compareSize);
    }
    case "map": {
      const y = (b as typeof a).v;
      const entrySize = (p: [Canonical, Canonical], q: [Canonical, Canonical]) =>
        compareSize(p[0], q[0]) || compareSize(p[1], q[1]);
      return cmp(a.v.length, y.length) || lexicographic(sortedEntries(a.v), sortedEntries(y), entrySize);
    }
  }
}

/** Size order over a Case's argument tuple: arity first, then each argument in order. */
export function compareArgsSize(a: readonly Canonical[], b: readonly Canonical[]): number {
  return cmp(a.length, b.length) || lexicographic(a, b, compareSize);
}
