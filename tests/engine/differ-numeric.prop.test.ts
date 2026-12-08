// Feature: polyglot-parity-toolkit, 8 - Numeric comparison under the policy
/**
 * Property 8: Numeric comparison under the policy (task 8.4).
 * **Validates: Requirements 8.1, 8.3, 8.4, 8.5**
 *
 * For all pairs of numbers at any nesting depth inside lists, maps, sets and
 * post-call argument state:
 * - exact mode: two floats are equal iff their binary64 values are identical
 *   (Object.is, except NaN = NaN; so 0.3 != 0.1 + 0.2 and -0 != +0); two ints
 *   are equal iff their bigint values are equal;
 * - numbers of different Canonical types at the same position are a "type"
 *   difference, with or without a tolerance;
 * - under a declared absolute or relative tolerance, two finite floats are
 *   equal iff within the bound (computed in binary64), -0 = +0, the NaN and
 *   infinity rules stay, and ints and decimals stay exact.
 *
 * Each pair is checked through `compareCase` (returned value and mutated
 * argument state) and through `diffValues` wrapped in random list / set / map
 * contexts. On failure fast-check prints the seed; rerun with
 * DIFFER_NUM_SEED=<seed> to replay it.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { floatText, type Canonical } from "../../src/engine/canonical.js";
import { compareCase, type CaseComparison, type DifferOptions } from "../../src/engine/differ.js";
import { diffValues, type FloatToleranceSpec, type NumericPolicy, type ValueDiffKind } from "../../src/engine/numeric-policy.js";
import type { Observation } from "../../src/engine/types.js";
import { decimalValue, floatValue, intValue } from "../helpers/arbitraries.js";

const seedEnv = process.env.DIFFER_NUM_SEED;
const RUNS: fc.Parameters<unknown> = {
  numRuns: 300,
  ...(seedEnv === undefined ? {} : { seed: Number(seedEnv) }),
};

const EXACT: NumericPolicy = {};

// ---------------------------------------------------------------------------
// Numbers

const f = (n: number): Canonical => ({ t: "float", v: floatText(n) });
const i = (n: bigint): Canonical => ({ t: "int", v: n.toString() });

/** The next binary64 value away from zero by `steps` units in the last place (same sign). */
function ulpStep(x: number, steps: number): number {
  if (!Number.isFinite(x)) return x;
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  view.setBigUint64(0, view.getBigUint64(0) + BigInt(steps));
  const y = view.getFloat64(0);
  return Number.isNaN(y) ? x : y;
}

const anyDouble: fc.Arbitrary<number> = fc.oneof(
  fc.constantFrom(NaN, Infinity, -Infinity, -0, 0, 0.3, 0.1 + 0.2, 1, -1, Number.MIN_VALUE, -Number.MIN_VALUE, Number.MAX_VALUE, -Number.MAX_VALUE, 2 ** 53, 2 ** 53 + 2),
  fc.double(),
);

/** Float pairs: independent, identical, one or a few ulps apart, signed zeros, NaN payload forms. */
const floatPair: fc.Arbitrary<[number, number]> = fc.oneof(
  fc.tuple(anyDouble, anyDouble),
  anyDouble.map((x): [number, number] => [x, x]),
  fc.tuple(anyDouble, fc.integer({ min: 1, max: 4 })).map(([x, k]): [number, number] => [x, ulpStep(x, k)]),
  fc.constantFrom<[number, number]>([0, -0], [-0, 0], [-0, -0], [0.3, 0.1 + 0.2], [NaN, NaN], [Infinity, -Infinity], [Infinity, Number.MAX_VALUE], [NaN, 0]),
);

const tolerance: fc.Arbitrary<FloatToleranceSpec> = fc.oneof(
  fc.double({ min: Number.MIN_VALUE, max: 1e6, noNaN: true }).map((value): FloatToleranceSpec => ({ kind: "absolute", value })),
  fc.double({ min: Number.MIN_VALUE, max: 1, noNaN: true }).map((value): FloatToleranceSpec => ({ kind: "relative", value })),
);

/** Finite float pairs near the tolerance bound, plus the general pairs. */
const toleranceCase: fc.Arbitrary<{ x: number; y: number; tol: FloatToleranceSpec }> = fc.oneof(
  fc.record({ xy: floatPair, tol: tolerance }).map(({ xy: [x, y], tol }) => ({ x, y, tol })),
  fc
    .record({
      x: fc.double({ min: -1e9, max: 1e9, noNaN: true }),
      tol: tolerance,
      factor: fc.double({ min: -2, max: 2, noNaN: true }),
    })
    .map(({ x, tol, factor }) => {
      const scale = tol.kind === "absolute" ? tol.value : tol.value * Math.abs(x);
      return { x, y: x + factor * scale, tol };
    }),
);

function exactFloatsEqual(x: number, y: number): boolean {
  return (Number.isNaN(x) && Number.isNaN(y)) || Object.is(x, y);
}

function toleranceFloatsEqual(x: number, y: number, tol: FloatToleranceSpec): boolean {
  if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) && Number.isNaN(y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return x === y;
  const d = Math.abs(x - y);
  return tol.kind === "absolute" ? d <= tol.value : d <= tol.value * Math.max(Math.abs(x), Math.abs(y));
}

// ---------------------------------------------------------------------------
// Nesting contexts: the same container around both numbers, with identical
// non-numeric filler members, so only the number pair can make them differ.

type Step =
  | { how: "list"; before: string[]; after: string[] }
  | { how: "set"; others: string[] }
  | { how: "mapValue"; key: string; others: string[] }
  | { how: "mapKey"; value: string; others: string[] };

const fillers = fc.uniqueArray(fc.string({ maxLength: 3 }), { maxLength: 3 });
const strs = (xs: readonly string[]): Canonical[] => xs.map((v) => ({ t: "str", v }));

const step: fc.Arbitrary<Step> = fc.oneof(
  fc.record({ how: fc.constant("list" as const), before: fc.array(fc.string({ maxLength: 3 }), { maxLength: 2 }), after: fc.array(fc.string({ maxLength: 3 }), { maxLength: 2 }) }),
  fc.record({ how: fc.constant("set" as const), others: fillers }),
  fillers.chain((ks) => fc.string({ maxLength: 3 }).filter((k) => !ks.includes(k)).map((key): Step => ({ how: "mapValue", key, others: ks }))),
  fc.record({ how: fc.constant("mapKey" as const), value: fc.string({ maxLength: 3 }), others: fillers }),
);

const context = fc.array(step, { maxLength: 3 });

function wrap(leaf: Canonical, steps: readonly Step[]): Canonical {
  return steps.reduce<Canonical>((acc, s) => {
    switch (s.how) {
      case "list":
        return { t: "list", v: [...strs(s.before), acc, ...strs(s.after)] };
      case "set":
        return { t: "set", v: [acc, ...strs(s.others)] };
      case "mapValue":
        return { t: "map", v: [[{ t: "str", v: s.key }, acc], ...s.others.map((k): [Canonical, Canonical] => [{ t: "str", v: k }, { t: "str", v: k }])] };
      default:
        return { t: "map", v: [[acc, { t: "str", v: s.value }], ...s.others.map((k): [Canonical, Canonical] => [{ t: "str", v: k }, { t: "str", v: s.value }])] };
    }
  }, leaf);
}

/** Expected path of the leaf when every step is a list (sets and maps have sorted positions). */
function listPath(steps: readonly Step[]): string | undefined {
  let path = "value";
  for (const s of [...steps].reverse()) {
    if (s.how !== "list") return undefined;
    path += `[${s.before.length}]`;
  }
  return path;
}

// ---------------------------------------------------------------------------
// Differ entry points

function returns(value: Canonical, mutatedValue: Canonical): Observation {
  return { kind: "return", value, stdout: "", mutated: [{ position: 0, name: "xs", value: mutatedValue }] };
}

function caseOf(source: Observation, target: Observation): CaseComparison {
  return { case: [{ t: "null" }], origin: "generated", zone: "UTC", locale: "en-US", source, target };
}

function opts(policy: NumericPolicy): DifferOptions {
  return { errorMap: [], policy, messageMatching: false };
}

/**
 * Checks one number pair under a policy everywhere the Differ compares
 * numbers: nested in `steps`, as the returned value, and as mutated state.
 * `expected` is undefined for equal, else the difference kind.
 */
function checkPair(s: Canonical, t: Canonical, policy: NumericPolicy, steps: readonly Step[], expected: ValueDiffKind | undefined): void {
  const ws = wrap(s, steps);
  const wt = wrap(t, steps);

  const d = diffValues(ws, wt, policy, "value");
  expect(d?.kind).toBe(expected);
  if (d !== undefined) {
    expect(d.source).toEqual(s);
    expect(d.target).toEqual(t);
    const p = listPath(steps);
    if (p !== undefined) expect(d.path).toBe(p);
  }

  // Returned value: same value in mutated state on both sides, so only "value" differs.
  const ret = compareCase(caseOf(returns(ws, { t: "null" }), returns(wt, { t: "null" })), opts(policy));
  expect(ret?.kind).toBe(expected);
  expect(ret?.fields ?? []).toEqual(expected === undefined ? [] : ["value"]);

  // Post-call argument state: same returned value, the pair sits in mutated[0].
  const mut = compareCase(caseOf(returns({ t: "null" }, ws), returns({ t: "null" }, wt)), opts(policy));
  expect(mut?.kind).toBe(expected === undefined ? undefined : "mutation");
  expect(mut?.fields ?? []).toEqual(expected === undefined ? [] : ["mutated[0]"]);
}

// ---------------------------------------------------------------------------
// Properties

describe("Property 8: numeric comparison under the policy", () => {
  it("exact mode: floats equal iff identical binary64 (NaN = NaN, -0 != +0), at any depth", () => {
    fc.assert(
      fc.property(floatPair, context, ([x, y], steps) => {
        checkPair(f(x), f(y), EXACT, steps, exactFloatsEqual(x, y) ? undefined : "value");
      }),
      RUNS,
    );
  });

  it("exact mode: ints equal iff their bigint values are equal, at any depth", () => {
    const intPair = fc.oneof(
      fc.tuple(intValue, intValue),
      intValue.map((a): [Canonical, Canonical] => [a, a]),
      fc.tuple(intValue, fc.integer({ min: -2, max: 2 })).map(([a, k]): [Canonical, Canonical] => [a, i(BigInt((a as { v: string }).v) + BigInt(k))]),
    );
    fc.assert(
      fc.property(intPair, context, ([a, b], steps) => {
        const equal = BigInt((a as { v: string }).v) === BigInt((b as { v: string }).v);
        checkPair(a, b, EXACT, steps, equal ? undefined : "value");
      }),
      RUNS,
    );
  });

  it('different numeric Canonical types at the same position are "type", with or without a tolerance', () => {
    const numeric = { int: intValue, float: floatValue, decimal: decimalValue };
    const tags = ["int", "float", "decimal"] as const;
    const typePair = fc.oneof(
      fc
        .tuple(fc.constantFrom(...tags), fc.constantFrom(...tags))
        .filter(([a, b]) => a !== b)
        .chain(([a, b]) => fc.tuple(numeric[a], numeric[b])),
      // Same numeric value, different types.
      fc.constantFrom<[Canonical, Canonical]>(
        [i(1n), f(1)],
        [f(1), i(1n)],
        [i(0n), { t: "decimal", v: "0" }],
        [{ t: "decimal", v: "1.5" }, f(1.5)],
        [f(-0), { t: "decimal", v: "-0" }],
      ),
    );
    fc.assert(
      fc.property(typePair, fc.option(tolerance, { nil: undefined }), context, ([a, b], tol, steps) => {
        checkPair(a, b, tol === undefined ? EXACT : { tolerance: tol }, steps, "type");
      }),
      RUNS,
    );
  });

  it("with a tolerance: finite floats equal iff within the bound, -0 = +0, NaN and infinity rules kept", () => {
    fc.assert(
      fc.property(toleranceCase, context, ({ x, y, tol }, steps) => {
        const expected = toleranceFloatsEqual(x, y, tol);
        checkPair(f(x), f(y), { tolerance: tol }, steps, expected ? undefined : "value");
        // Consequences the formula must have:
        if (x === 0 && y === 0) expect(expected).toBe(true); // -0 = +0
        if (Number.isNaN(x) !== Number.isNaN(y)) expect(expected).toBe(false);
        if (!Number.isFinite(x) && !Number.isNaN(x) && x !== y) expect(expected).toBe(false);
        if (exactFloatsEqual(x, y)) expect(expected).toBe(true);
      }),
      RUNS,
    );
  });

  it("with a tolerance: ints stay exact", () => {
    const hugeTolerance = fc.constantFrom<FloatToleranceSpec>({ kind: "absolute", value: 1e300 }, { kind: "relative", value: 1 });
    fc.assert(
      fc.property(intValue, fc.integer({ min: -3, max: 3 }), fc.oneof(tolerance, hugeTolerance), context, (a, k, tol, steps) => {
        const b = i(BigInt((a as { v: string }).v) + BigInt(k));
        checkPair(a, b, { tolerance: tol }, steps, k === 0 ? undefined : "value");
      }),
      RUNS,
    );
  });

  it("with a tolerance: decimals stay exact", () => {
    const digits = (min: number, max: number) => fc.string({ unit: fc.constantFrom(..."0123456789"), minLength: min, maxLength: max });
    // A decimal and the same digits with one more non-zero fractional digit: numerically close, never equal.
    const near = fc
      .tuple(fc.constantFrom("", "-"), digits(1, 8), digits(0, 6), fc.constantFrom(..."123456789"))
      .map(([sign, whole, frac, extra]): [Canonical, Canonical] => [
        { t: "decimal", v: `${sign}${whole}.${frac}` },
        { t: "decimal", v: `${sign}${whole}.${frac}${extra}` },
      ]);
    const hugeTolerance = fc.constantFrom<FloatToleranceSpec>({ kind: "absolute", value: 1e300 }, { kind: "relative", value: 1 });
    fc.assert(
      fc.property(near, fc.oneof(tolerance, hugeTolerance), context, ([a, b], tol, steps) => {
        checkPair(a, b, { tolerance: tol }, steps, "value");
      }),
      RUNS,
    );
    // Any decimal pair: a tolerance never changes the result.
    fc.assert(
      fc.property(decimalValue, decimalValue, tolerance, (a, b, tol) => {
        expect(diffValues(a, b, { tolerance: tol })?.kind).toBe(diffValues(a, b, EXACT)?.kind);
      }),
      RUNS,
    );
  });

  it("examples: 0.3 != 0.1 + 0.2 exactly; equal under a tolerance; -0 vs +0", () => {
    expect(diffValues(f(0.3), f(0.1 + 0.2), EXACT)?.kind).toBe("value");
    expect(diffValues(f(0.3), f(0.1 + 0.2), { tolerance: { kind: "absolute", value: 1e-9 } })).toBeUndefined();
    expect(diffValues(f(0.3), f(0.1 + 0.2), { tolerance: { kind: "relative", value: 1e-12 } })).toBeUndefined();
    expect(diffValues(f(-0), f(0), EXACT)?.kind).toBe("value");
    expect(diffValues(f(-0), f(0), { tolerance: { kind: "relative", value: 1e-12 } })).toBeUndefined();
    expect(diffValues(f(Infinity), f(Number.MAX_VALUE), { tolerance: { kind: "relative", value: 1 } })?.kind).toBe("value");
    expect(diffValues(f(NaN), f(NaN), { tolerance: { kind: "absolute", value: 1 } })).toBeUndefined();
  });
});
