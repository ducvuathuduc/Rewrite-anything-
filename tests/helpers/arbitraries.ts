// Shared fast-check arbitraries for the engine property tests (task 5.2;
// Requirements 4.5, 4.6; design "Testing Strategy").
//
// Every value produced here is valid input for the Trace_Codec printer: map
// keys and set members are distinct under `canonicalEquals`, nesting stays
// within TRACE_LIMITS.depth, payloads use the normal text forms, and
// PinnedEnv values pass `resolvePinnedEnv` with ARB_ZONES and ARB_LOCALES as
// the adapter support lists.
//
// Free text (stdout, error messages, reasons) may in principle contain
// something `redact` rewrites ("Bearer xyz", "authorization: ..."). Random
// generation makes that practically impossible; a round-trip test should
// still print with `keyValues: []`.

import fc from "fast-check";
import { canonicalEquals, floatText, type Canonical } from "../../src/engine/canonical.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import {
  DEFAULT_INSTANT,
  DEFAULT_LOCALE,
  DEFAULT_SEED,
  DEFAULT_ZONE,
  MAX_LOCALES,
  MAX_ZONES,
  SEED_MAX,
  VAR_VALUE_MAX_CHARS,
} from "../../src/engine/pinned-env.js";
import { TRACE_LIMITS, type TraceHeader } from "../../src/engine/trace-codec.js";
import type {
  CanonicalType,
  MutatedArg,
  Observation,
  ObservedError,
  ParamSignature,
  PinnedEnv,
  TraceEntry,
  UnitSignature,
} from "../../src/engine/types.js";

// ---------------------------------------------------------------------------
// Text

/** Characters that break naive codecs: controls, separators, combining marks, lone surrogates, astral code points. */
const trickyChar: fc.Arbitrary<string> = fc.oneof(
  fc.constantFrom("\n", "\r", "\t", "\0", "\u001b", "\u007f", "\u0085", "\u009f", "\u2028", "\u2029", "\ufeff", '"', "\\"),
  // Combining marks (U+0300-U+036F) and a precomposed / decomposed pair.
  fc.integer({ min: 0x0300, max: 0x036f }).map((c) => String.fromCharCode(c)),
  fc.constantFrom("e\u0301", "\u00e9", "\u1e9b\u0323", "\u0915\u094d\u0937"),
  // A lone surrogate, high or low.
  fc.integer({ min: 0xd800, max: 0xdfff }).map((c) => String.fromCharCode(c)),
  fc.constantFrom("\u{1f600}", "\u{10ffff}", "Tiếng Việt", "đ"),
);

const textChar: fc.Arbitrary<string> = fc.oneof(
  { arbitrary: fc.string({ unit: "binary", minLength: 1, maxLength: 1 }), weight: 4 },
  { arbitrary: fc.string({ unit: "grapheme-ascii", minLength: 1, maxLength: 1 }), weight: 4 },
  { arbitrary: trickyChar, weight: 2 },
);

/** Any JS string, with lone surrogates, combining marks and control characters mixed in. */
export function text(maxLength = 12): fc.Arbitrary<string> {
  return fc.string({ unit: textChar, maxLength });
}

// ---------------------------------------------------------------------------
// Canonical scalars

export const nullValue: fc.Arbitrary<Canonical> = fc.constant<Canonical>({ t: "null" });
export const undefinedValue: fc.Arbitrary<Canonical> = fc.constant<Canonical>({ t: "undefined" });
export const boolValue: fc.Arbitrary<Canonical> = fc.boolean().map((v): Canonical => ({ t: "bool", v }));

const TWO_53 = 2n ** 53n;

/** Integers: small, around ±2^53, and far past it (up to ±2^200). */
export const intValue: fc.Arbitrary<Canonical> = fc
  .oneof(
    fc.bigInt({ min: -1000n, max: 1000n }),
    fc.constantFrom(TWO_53 - 1n, TWO_53, TWO_53 + 1n, -TWO_53 + 1n, -TWO_53, -TWO_53 - 1n, 2n ** 64n, -(2n ** 63n)),
    fc.bigInt({ min: -(2n ** 200n), max: 2n ** 200n }),
  )
  .map((n): Canonical => ({ t: "int", v: n.toString() }));

/** Floats: any binary64, with NaN, ±Infinity, −0 and edge values weighted up. */
export const floatValue: fc.Arbitrary<Canonical> = fc
  .oneof(
    fc.constantFrom(NaN, Infinity, -Infinity, -0, 0, 1, -1, 0.1, Number.MIN_VALUE, Number.MAX_VALUE, Number.EPSILON, 2 ** 53 + 2, 1e21),
    fc.double(),
  )
  .map((n): Canonical => ({ t: "float", v: floatText(n) }));

/** Exact decimals: optional sign, trailing zeros kept ("1.10", "-0.00"), optional exponent. */
export const decimalValue: fc.Arbitrary<Canonical> = fc
  .oneof(
    fc.constantFrom("1.10", "1.1", "0", "-0", "0.0", "-0.00", "+5", "1e3", "100.000", ".5", "5."),
    fc
      .tuple(
        fc.constantFrom("", "-", "+"),
        fc.string({ unit: fc.constantFrom(..."0123456789"), minLength: 1, maxLength: 24 }),
        fc.option(fc.string({ unit: fc.constantFrom(..."0123456789"), maxLength: 12 }), { nil: undefined }),
        fc.nat({ max: 3 }),
        fc.option(fc.tuple(fc.constantFrom("e", "E"), fc.constantFrom("", "+", "-"), fc.nat({ max: 400 })), { nil: undefined }),
      )
      .map(([sign, whole, frac, zeros, exp]) => {
        const fraction = frac === undefined ? "" : `.${frac}${"0".repeat(zeros)}`;
        const exponent = exp === undefined ? "" : `${exp[0]}${exp[1]}${exp[2]}`;
        return `${sign}${whole}${fraction}${exponent}`;
      }),
  )
  .map((v): Canonical => ({ t: "decimal", v }));

export const strValue: fc.Arbitrary<Canonical> = text().map((v): Canonical => ({ t: "str", v }));

export const bytesValue: fc.Arbitrary<Canonical> = fc
  .uint8Array({ maxLength: 16 })
  .map((b): Canonical => ({ t: "bytes", v: Buffer.from(b).toString("base64") }));

/** IANA zone names used for datetimes, Trace entries and PinnedEnv. */
export const ARB_ZONES = ["UTC", "Asia/Ho_Chi_Minh", "America/New_York", "Europe/London", "Australia/Lord_Howe", "Etc/GMT+12"] as const;
/** BCP 47 tags used for Trace entries and PinnedEnv. */
export const ARB_LOCALES = ["en-US", "vi-VN", "de-DE", "ja-JP", "ar-EG", "tr-TR"] as const;

/** Datetimes: milliseconds near the epoch, across the JS Date range and past it; zone present or absent. */
export const datetimeValue: fc.Arbitrary<Canonical> = fc
  .tuple(
    fc.oneof(
      fc.bigInt({ min: -1000n, max: 1000n }),
      fc.bigInt({ min: -8_640_000_000_000_000n, max: 8_640_000_000_000_000n }),
      fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }),
    ),
    fc.option(fc.oneof(fc.constantFrom(...ARB_ZONES), text(8)), { nil: undefined }),
  )
  .map(([ms, zone]): Canonical => ({ t: "datetime", v: zone === undefined ? { ms: ms.toString() } : { ms: ms.toString(), zone } }));

export const scalarValue: fc.Arbitrary<Canonical> = fc.oneof(
  nullValue,
  undefinedValue,
  boolValue,
  intValue,
  floatValue,
  decimalValue,
  strValue,
  bytesValue,
  datetimeValue,
);

// ---------------------------------------------------------------------------
// Canonical collections

export interface CanonicalOptions {
  /** Levels of nesting, a scalar being one level; at most TRACE_LIMITS.depth. Default 4. */
  maxDepth?: number;
  /** Members per list, set or map. Default 4. */
  maxLength?: number;
}

function memo<T>(f: (opts: CanonicalOptions) => fc.Arbitrary<T>): (opts?: CanonicalOptions) => fc.Arbitrary<T> {
  const cache = new Map<string, fc.Arbitrary<T>>();
  return (opts = {}) => {
    const k = `${opts.maxDepth ?? ""}/${opts.maxLength ?? ""}`;
    let a = cache.get(k);
    if (a === undefined) cache.set(k, (a = f(opts)));
    return a;
  };
}

function nested(depth: number, maxLength: number): fc.Arbitrary<Canonical> {
  if (depth <= 1) return scalarValue;
  const inner = nested(depth - 1, maxLength);
  return fc.oneof(
    { arbitrary: scalarValue, weight: 3 },
    { arbitrary: fc.array(inner, { maxLength }).map((v): Canonical => ({ t: "list", v })), weight: 1 },
    {
      arbitrary: fc.uniqueArray(inner, { maxLength, comparator: canonicalEquals }).map((v): Canonical => ({ t: "set", v })),
      weight: 1,
    },
    {
      arbitrary: fc
        .uniqueArray(fc.tuple(inner, inner), { maxLength, comparator: (a, b) => canonicalEquals(a[0], b[0]) })
        .map((v): Canonical => ({ t: "map", v })),
      weight: 1,
    },
  );
}

/**
 * A chain exactly `depth` levels deep: a scalar wrapped `depth - 1` times in a
 * one-member list, set or map. With the default range it reaches TRACE_LIMITS.depth.
 */
export function deepValue(minDepth = 1, maxDepth: number = TRACE_LIMITS.depth): fc.Arbitrary<Canonical> {
  return fc
    .tuple(scalarValue, fc.array(fc.tuple(fc.constantFrom("list", "set", "mapKey", "mapValue"), scalarValue), {
      minLength: minDepth - 1,
      maxLength: maxDepth - 1,
    }))
    .map(([leaf, wraps]) =>
      wraps.reduce<Canonical>((acc, [how, other]) => {
        switch (how) {
          case "list":
            return { t: "list", v: [acc] };
          case "set":
            return { t: "set", v: [acc] };
          case "mapKey":
            return { t: "map", v: [[acc, other]] };
          default:
            return { t: "map", v: [[other, acc]] };
        }
      }, leaf),
    );
}

/**
 * Any Canonical value of every type. Wide values nest up to `maxDepth` levels
 * (default 4); one value in twenty is a one-member chain up to `maxDepth`, or
 * up to TRACE_LIMITS.depth when `maxDepth` is not given.
 */
export const canonical = memo((opts): fc.Arbitrary<Canonical> => {
  const maxDepth = Math.min(opts.maxDepth ?? 4, TRACE_LIMITS.depth);
  const maxLength = opts.maxLength ?? 4;
  return fc.oneof(
    { arbitrary: nested(maxDepth, maxLength), weight: 19 },
    { arbitrary: deepValue(1, opts.maxDepth === undefined ? TRACE_LIMITS.depth : maxDepth), weight: 1 },
  );
});

/** Nesting depth of a value, a scalar being one level (the TRACE_LIMITS.depth measure). */
export function depthOf(c: Canonical): number {
  switch (c.t) {
    case "list":
    case "set":
      return 1 + Math.max(0, ...c.v.map(depthOf));
    case "map":
      return 1 + Math.max(0, ...c.v.flatMap(([k, v]) => [depthOf(k), depthOf(v)]));
    default:
      return 1;
  }
}

/**
 * The same value with every set's members and every map's entries in reverse
 * order: equal under `canonicalEquals`, different as a JS structure.
 */
export function reorder(c: Canonical): Canonical {
  switch (c.t) {
    case "list":
      return { t: "list", v: c.v.map(reorder) };
    case "set":
      return { t: "set", v: c.v.map(reorder).reverse() };
    case "map":
      return { t: "map", v: c.v.map(([k, v]): [Canonical, Canonical] => [reorder(k), reorder(v)]).reverse() };
    default:
      return c;
  }
}

// ---------------------------------------------------------------------------
// Observations

const identifier: fc.Arbitrary<string> = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,10}$/);

export const observedError: fc.Arbitrary<ObservedError> = fc
  .tuple(
    fc.oneof(fc.constantFrom("RangeError", "TypeError", "ValueError", "panic", "timeout"), identifier),
    fc.option(fc.constantFrom("panic", "error", "ValueError", "RangeError"), { nil: undefined }),
    text(),
  )
  .map(([kind, mappedKind, message]) => (mappedKind === undefined ? { kind, message } : { kind, mappedKind, message }));

export const mutatedArgs: fc.Arbitrary<MutatedArg[]> = fc.array(
  fc.record({ position: fc.nat({ max: 7 }), name: identifier, value: canonical({ maxDepth: 3 }) }),
  { maxLength: 2 },
);

export function observation(opts: CanonicalOptions = {}): fc.Arbitrary<Observation> {
  return fc.oneof(
    fc
      .record({ value: canonical(opts), stdout: text(), mutated: mutatedArgs })
      .map((o): Observation => ({ kind: "return", ...o })),
    fc
      .record({ error: observedError, stdout: text(), mutated: mutatedArgs })
      .map((o): Observation => ({ kind: "throw", ...o })),
  );
}

/** Two Observations that are equal; the second has its sets and maps in another order. */
export const equalObservationPair: fc.Arbitrary<[Observation, Observation]> = observation().map((a): [Observation, Observation] => {
  const mutated = a.mutated.map((m) => ({ ...m, value: reorder(m.value) }));
  const b: Observation = a.kind === "return" ? { ...a, value: reorder(a.value), mutated } : { ...a, mutated };
  return [a, b];
});

/** Which field differs in a `differentObservationPair`. */
export type ObservationChange = "kind" | "value" | "error kind" | "error message" | "stdout" | "mutated";

/** Two Observations that differ in exactly the named field. */
export const differentObservationPair: fc.Arbitrary<{ a: Observation; b: Observation; changed: ObservationChange }> = fc
  .tuple(observation(), fc.constantFrom<ObservationChange>("kind", "value", "error kind", "error message", "stdout", "mutated"), observedError)
  .map(([a, want, otherError]) => {
    if (want === "kind" || (a.kind === "return" ? want.startsWith("error") : want === "value")) {
      const b: Observation =
        a.kind === "return"
          ? { kind: "throw", error: otherError, stdout: a.stdout, mutated: a.mutated }
          : { kind: "return", value: { t: "null" }, stdout: a.stdout, mutated: a.mutated };
      return { a, b, changed: "kind" as const };
    }
    if (want === "stdout") return { a, b: { ...a, stdout: `${a.stdout}x` }, changed: want };
    if (want === "mutated") {
      return { a, b: { ...a, mutated: [...a.mutated, { position: 0, name: "extra", value: { t: "null" } as Canonical }] }, changed: want };
    }
    if (a.kind === "return") {
      // [v] never equals v: a finite value cannot contain itself.
      return { a, b: { ...a, value: { t: "list", v: [a.value] } as Canonical }, changed: "value" as const };
    }
    const error =
      want === "error kind" ? { ...a.error, kind: `${a.error.kind}X` } : { ...a.error, message: `${a.error.message}x` };
    return { a, b: { ...a, error }, changed: want };
  });

// ---------------------------------------------------------------------------
// Trace entries

export function traceEntry(opts: CanonicalOptions = {}): fc.Arbitrary<TraceEntry> {
  return fc
    .record({
      origin: fc.constantFrom("real" as const, "generated" as const),
      seed: fc.option(fc.integer({ min: 0, max: SEED_MAX }), { nil: undefined }),
      zone: fc.constantFrom(...ARB_ZONES),
      locale: fc.constantFrom(...ARB_LOCALES),
      args: fc.array(canonical(opts), { maxLength: 4 }),
      outcome: fc.oneof(
        { arbitrary: observation(opts).map((obs) => ({ obs })), weight: 5 },
        { arbitrary: text().map((reason) => ({ unrecordable: { reason } })), weight: 1 },
      ),
    })
    .map(({ seed, outcome, ...head }): TraceEntry => ({ ...head, ...(seed === undefined ? {} : { seed }), ...outcome }));
}

// ---------------------------------------------------------------------------
// Unit signatures

export const canonicalType: fc.Arbitrary<CanonicalType> = fc.letrec<{ type: CanonicalType }>((tie) => ({
  type: fc.oneof(
    { depthSize: "small", maxDepth: 4 },
    fc.constantFrom("null", "undefined", "bool", "int", "float", "decimal", "str", "bytes", "datetime").map((t) => ({ t }) as CanonicalType),
    tie("type").map((of): CanonicalType => ({ t: "list", of })),
    tie("type").map((of): CanonicalType => ({ t: "set", of })),
    fc.tuple(tie("type"), tie("type")).map(([key, value]): CanonicalType => ({ t: "map", key, value })),
    fc.array(tie("type"), { minLength: 2, maxLength: 3 }).map((of): CanonicalType => ({ t: "union", of })),
  ),
})).type;

export const unitSignature: fc.Arbitrary<UnitSignature> = fc.record({
  unit: fc.record({
    file: fc
      .array(fc.stringMatching(/^[a-z][a-z0-9_-]{0,7}$/), { minLength: 1, maxLength: 3 })
      .chain((dirs) => fc.constantFrom(".ts", ".py", ".go", ".rs").map((ext) => `src/${dirs.join("/")}${ext}`)),
    symbol: identifier,
  }),
  params: fc
    .uniqueArray(identifier, { maxLength: 4, selector: (n) => n })
    .chain((names) =>
      fc.tuple(...names.map((name) => fc.tuple(canonicalType, fc.option(fc.boolean(), { nil: undefined })).map(([type, mutable]): ParamSignature =>
        mutable === undefined ? { name, type } : { name, type, mutable },
      ))),
    ),
  returns: canonicalType,
});

// ---------------------------------------------------------------------------
// Pinned environment

const VAR_NAME_ARB = fc
  .stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,11}$/)
  .filter((n) => !(KEY_ENV_NAMES as readonly string[]).includes(n.toUpperCase()));

// Short values (at most 16 code points) cannot reach the 20+ character runs the
// Secret_Scan patterns need; the long boundary value is fixed text.
const VAR_VALUE_ARB = fc.oneof(
  { arbitrary: fc.string({ unit: textChar, minLength: 1, maxLength: 16 }).filter((v) => !v.includes("\0")), weight: 9 },
  { arbitrary: fc.constant("\u00fc\u{1f600}".repeat(VAR_VALUE_MAX_CHARS / 2)), weight: 1 },
);

/** Valid PinnedEnv: passes `resolvePinnedEnv` with ARB_ZONES / ARB_LOCALES support and no key values. */
export const pinnedEnv: fc.Arbitrary<PinnedEnv> = fc
  .record({
    instant: fc.option(
      fc.integer({ min: 0, max: Date.UTC(9999, 11, 31, 23, 59, 59, 999) }).map((ms) => new Date(ms).toISOString()),
      { nil: undefined },
    ),
    zones: fc.option(fc.shuffledSubarray([...ARB_ZONES], { minLength: 1, maxLength: MAX_ZONES }), { nil: undefined }),
    locales: fc.option(fc.shuffledSubarray([...ARB_LOCALES], { minLength: 1, maxLength: MAX_LOCALES }), { nil: undefined }),
    seed: fc.option(fc.integer({ min: 0, max: SEED_MAX }), { nil: undefined }),
    vars: fc.option(
      fc
        .uniqueArray(fc.tuple(VAR_NAME_ARB, VAR_VALUE_ARB), { maxLength: 5, selector: ([n]) => n.toUpperCase() })
        .map((pairs) => Object.fromEntries(pairs)),
      { nil: undefined },
    ),
  })
  .map((raw): PinnedEnv => {
    const defaults: PinnedEnv["defaults"] = (["instant", "zones", "locales", "seed", "vars"] as const).filter((f) => raw[f] === undefined);
    return {
      instant: raw.instant ?? DEFAULT_INSTANT,
      zones: raw.zones ?? [DEFAULT_ZONE],
      locales: raw.locales ?? [DEFAULT_LOCALE],
      seed: raw.seed ?? DEFAULT_SEED,
      vars: raw.vars ?? {},
      defaults,
    };
  });

/** The `pinned` configuration section a PinnedEnv was resolved from: fields marked default are left out. */
export function pinnedSection(env: PinnedEnv): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const f of ["instant", "zones", "locales", "seed", "vars"] as const) if (!env.defaults.includes(f)) out[f] = env[f];
  return out;
}

/** A Trace_File header (commit, Unit id, PinnedEnv, seed, toolchain). */
export const traceHeader: fc.Arbitrary<TraceHeader> = fc.record({
  commit: fc.stringMatching(/^[0-9a-f]{40}$/),
  unit: unitSignature.map((s) => `${s.unit.file}#${s.unit.symbol}`),
  env: pinnedEnv,
  seed: fc.integer({ min: 0, max: SEED_MAX }),
  toolchain: fc.record({ name: fc.constantFrom("node", "python", "go", "rustc"), version: fc.stringMatching(/^\d{1,2}\.\d{1,2}\.\d{1,2}$/) }),
});
