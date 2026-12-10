// Value classes: the input partition a divergence is grouped by when Lessons
// are derived. A class is a property of the *wire value* (Twinport's canonical
// `{t, v}` encoding), never of the library being ported, so the same table
// works for date-fns, inflection or any other source repository.
//
// The table names a few runtime boundaries every cross-language port meets
// (the ECMAScript time-value range, the IEEE-754 safe-integer range, Go's
// time.Time zero value). Each boundary carries a one-line note and, where one
// exists, a pattern for the target-code lines that usually implement it
// ("suspect lines"). Everything else falls back to a generic type + sign +
// magnitude band.

export interface WireValue {
  t: string;
  v?: unknown;
}

export interface ValueClass {
  /** Stable id, e.g. "number:|x|>8.64e15". */
  id: string;
  /** One line for humans and the prompt. */
  note: string;
  /** Target-code lines that usually implement this boundary (case-insensitive). */
  suspect?: RegExp;
}

const MAX_TIME_VALUE = 8.64e15; // ECMAScript: |time value| <= 8.64e15 ms
const MAX_SAFE = Number.MAX_SAFE_INTEGER; // 2^53 - 1
const GO_ZERO_TIME_MS = -62135596800000; // 0001-01-01T00:00:00Z

export const BOUNDARY_CLASSES: Record<string, ValueClass> = {
  timeRange: {
    id: "number:|x|>8.64e15",
    note: "number beyond the ECMAScript time-value range (|x| > 8.64e15 ms): a JS Date built from it is Invalid Date, while a naive Go/Python conversion overflows into a valid-looking time",
    suspect: /8\.64e15|8640000000000000|IsInf|IsNaN|Abs\(|time\.Unix|UnixMilli/i,
  },
  safeInt: {
    id: "int:|x|>2^53-1",
    note: "integer outside the IEEE-754 safe range (|x| > 2^53-1): not representable as a JS/TS number without precision loss",
    suspect: /MAX_SAFE_INTEGER|bigint|BigInt|Number\(/,
  },
  goZeroTime: {
    id: "datetime:year-0001(go-zero-time)",
    note: "the date 0001-01-01T00:00:00Z is a valid JS Date but decodes to Go's time.Time zero value, so t.IsZero() treats a real date as missing",
    suspect: /IsZero|time\.Time\{\}/,
  },
};

function band(x: number): string {
  if (x === 0) return "0";
  if (x < 1) return "<1";
  if (x < 1e3) return "<1e3";
  if (x < 1e9) return "<1e9";
  if (x <= MAX_TIME_VALUE) return "<=8.64e15";
  return ">8.64e15";
}

/** Value class of one argument. */
export function valueClassOf(arg: WireValue | undefined): ValueClass {
  if (arg === undefined) return { id: "none", note: "no argument" };
  const { t, v } = arg;
  if (t === "float" || t === "int") {
    const s = String(v);
    if (/nan/i.test(s)) return { id: `${t}:nan`, note: `${t} NaN` };
    if (/inf/i.test(s)) return { id: `${t}:inf`, note: `${t} infinity` };
    const x = Math.abs(Number(s));
    if (t === "int" && x > MAX_SAFE) return BOUNDARY_CLASSES.safeInt;
    if (x > MAX_TIME_VALUE) return BOUNDARY_CLASSES.timeRange;
    return { id: `${t}:${s.startsWith("-") ? "neg" : "pos"}:${band(x)}`, note: `${t} in band ${band(x)}` };
  }
  if (t === "datetime") {
    const ms = Number((v as { ms?: string } | undefined)?.ms);
    if (ms === GO_ZERO_TIME_MS) return BOUNDARY_CLASSES.goZeroTime;
    if (!Number.isFinite(ms)) return { id: "datetime:invalid", note: "invalid datetime" };
    const year = new Date(ms).getUTCFullYear();
    const b = year < 1 ? "<1" : year < 1000 ? "1-999" : year < 1970 ? "1000-1969" : year <= 9999 ? "1970-9999" : ">9999";
    return { id: `datetime:year:${b}`, note: `datetime with year ${b}` };
  }
  if (t === "str") {
    const s = String(v ?? "");
    if (s === "") return { id: "str:empty", note: "empty string" };
    // eslint-disable-next-line no-control-regex
    if (/[^\x00-\x7f]/.test(s)) return { id: "str:non-ascii", note: "string with non-ASCII characters" };
    return { id: "str:ascii", note: "ASCII string" };
  }
  return { id: t, note: t };
}

/** Value class of a Case: the first argument that falls on a boundary, else the first argument's class. */
export function caseClass(args: readonly WireValue[]): ValueClass {
  const classes = args.map(valueClassOf);
  const boundary = classes.find((c) => Object.values(BOUNDARY_CLASSES).some((b) => b.id === c.id));
  return boundary ?? classes[0] ?? valueClassOf(undefined);
}

export function classById(id: string): ValueClass | undefined {
  return Object.values(BOUNDARY_CLASSES).find((b) => b.id === id);
}

/** Short display of a wire value: `1e21`, `"abc"`, `0001-01-01T00:00:00.000Z`. */
export function showValue(a: WireValue | undefined): string {
  if (a === undefined) return "undefined";
  if (a.t === "datetime") {
    const ms = Number((a.v as { ms?: string } | undefined)?.ms);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : "Invalid Date";
  }
  if (a.t === "str") return JSON.stringify(a.v);
  if (a.v === undefined) return a.t;
  return typeof a.v === "object" ? JSON.stringify(a.v) : String(a.v);
}

/** Short display of an observation: `returns false`, `throws RangeError`, `not sent (unrepresentable)`. */
export function showObservation(o: { kind?: string; value?: WireValue; error?: { name?: string; message?: string }; name?: string; reason?: string } | undefined): string {
  if (o === undefined) return "nothing";
  if (o.kind === "return") return `returns ${showValue(o.value)}`;
  if (o.kind === "throw") return `throws ${o.error?.name ?? o.name ?? "error"}`;
  if (o.kind === "missing") return "not sent (unrepresentable on the target)";
  return o.kind ?? "unknown";
}
