// Feature: polyglot-parity-toolkit, 3 - Self-parity (Differ reflexivity)
/**
 * Property 3: Self-parity (Differ reflexivity) (task 8.3).
 * **Validates: Requirements 5.8**
 *
 * For any Observation, comparing it with itself, or with an equal Observation
 * whose sets and maps hold their members in another order, gives zero
 * Divergences. This holds under the exact Numeric_Policy and under a declared
 * absolute or relative tolerance, with or without a Type_Map integer range,
 * with message matching on or off, and with an Error_Map that maps every
 * source error kind seen to itself (a self-comparison runs the same language
 * on both sides).
 *
 * On failure fast-check's report prints the seed and path; rerun with
 * SELF_PARITY_SEED=<seed> to replay it.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ErrorMapRow } from "../../src/adapters/types.js";
import { type CaseComparison, type DifferOptions, compareCase, compareCases } from "../../src/engine/differ.js";
import type { NumericPolicy } from "../../src/engine/numeric-policy.js";
import { type Canonical, floatText } from "../../src/engine/canonical.js";
import type { Observation } from "../../src/engine/types.js";
import { ARB_LOCALES, ARB_ZONES, canonical, equalObservationPair, observation, text } from "../helpers/arbitraries.js";

const NUM_RUNS = 300;
const seedEnv = process.env.SELF_PARITY_SEED;
const RUNS: fc.Parameters<unknown> = {
  numRuns: NUM_RUNS,
  ...(seedEnv === undefined ? {} : { seed: Number(seedEnv) }),
};

type PolicyMode = "exact" | "absolute" | "relative";

/** Exact, absolute or relative tolerance; each optionally with a Type_Map integer range. */
const policy: fc.Arbitrary<{ mode: PolicyMode; policy: NumericPolicy }> = fc
  .tuple(
    fc.constantFrom<PolicyMode>("exact", "absolute", "relative"),
    fc.oneof(fc.double({ min: Number.MIN_VALUE, max: 1, noNaN: true }), fc.constantFrom(1e-12, 1e-9, 0.5, 1)),
    fc.option(
      fc.constantFrom(
        { min: -(2n ** 31n), max: 2n ** 31n - 1n, targetType: "i32" },
        { min: -(2n ** 63n), max: 2n ** 63n - 1n, targetType: "int64" },
        { min: 0n, max: 2n ** 64n - 1n, targetType: "u64" },
      ),
      { nil: undefined },
    ),
  )
  .map(([mode, value, intBounds]) => ({
    mode,
    policy: {
      ...(mode === "exact" ? {} : { tolerance: { kind: mode, value } }),
      ...(intBounds === undefined ? {} : { intBounds }),
    },
  }));

/** Identity Error_Map rows for the source's error kind, plus unrelated rows. */
function errorMapFor(source: Observation, extra: readonly ErrorMapRow[]): ErrorMapRow[] {
  const rows = [...extra.filter((r) => source.kind !== "throw" || r.source !== source.error.kind)];
  if (source.kind === "throw") rows.push({ source: source.error.kind, target: source.error.kind });
  return rows;
}

const extraRows: fc.Arbitrary<ErrorMapRow[]> = fc.array(
  fc.record({ source: fc.constantFrom("KeyError", "IndexError", "Error", "io.EOF"), target: fc.constantFrom("RangeError", "panic", "error") }),
  { maxLength: 3 },
);

const caseFields = fc.record({
  case: fc.array(canonical({ maxDepth: 3 }), { maxLength: 3 }),
  origin: fc.constantFrom("real" as const, "generated" as const),
  zone: fc.constantFrom(...ARB_ZONES),
  locale: fc.constantFrom(...ARB_LOCALES),
});

function comparison(fields: Omit<CaseComparison, "source" | "target">, source: Observation, target: Observation): CaseComparison {
  return { ...fields, source, target };
}

/** Structured clone that keeps the Canonical shape (no bigint or class instances in Observations). */
function copy(o: Observation): Observation {
  return JSON.parse(JSON.stringify(o)) as Observation;
}

describe("Property 3: Self-parity (Differ reflexivity)", () => {
  it("an Observation compared with a copy of itself gives zero Divergences", () => {
    fc.assert(
      fc.property(observation(), policy, fc.boolean(), extraRows, caseFields, (obs, p, messageMatching, extra, fields) => {
        const opts: DifferOptions = { errorMap: errorMapFor(obs, extra), policy: p.policy, messageMatching };
        expect(compareCase(comparison(fields, obs, obs), opts)).toBeUndefined();
        expect(compareCase(comparison(fields, obs, copy(obs)), opts)).toBeUndefined();
      }),
      RUNS,
    );
  });

  it("an Observation compared with an equal one whose sets and maps are reordered gives zero Divergences", () => {
    fc.assert(
      fc.property(equalObservationPair, policy, fc.boolean(), extraRows, caseFields, ([a, b], p, messageMatching, extra, fields) => {
        const opts: DifferOptions = { errorMap: errorMapFor(a, extra), policy: p.policy, messageMatching };
        expect(compareCase(comparison(fields, a, b), opts)).toBeUndefined();
        expect(compareCase(comparison(fields, b, a), opts)).toBeUndefined();
      }),
      RUNS,
    );
  });

  it("a run of self-compared Cases gives an empty Divergence list", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(equalObservationPair, caseFields), { minLength: 1, maxLength: 6 }),
        policy,
        fc.boolean(),
        (cases, p, messageMatching) => {
          const kinds = [...new Set(cases.flatMap(([[a]]) => (a.kind === "throw" ? [a.error.kind] : [])))];
          const opts: DifferOptions = {
            errorMap: kinds.map((k) => ({ source: k, target: k })),
            policy: p.policy,
            messageMatching,
          };
          const comparisons = cases.map(([[a, b], fields]) => comparison(fields, a, b));
          expect(compareCases(comparisons, opts)).toEqual([]);
        },
      ),
      { ...RUNS, numRuns: 100 },
    );
  });

  // Fixed examples the random search may miss: values whose Differ equality
  // is easy to get wrong when compared with themselves.
  it.each<[string, Canonical]>([
    ["NaN", { t: "float", v: floatText(NaN) }],
    ["-0", { t: "float", v: floatText(-0) }],
    ["-Infinity", { t: "float", v: floatText(-Infinity) }],
    ["set of -0 and 0", { t: "set", v: [{ t: "float", v: floatText(-0) }, { t: "float", v: floatText(0) }] }],
    ["set of decimals equal after normalisation", { t: "set", v: [{ t: "decimal", v: "1.10" }, { t: "decimal", v: "1.1" }] }],
    ["int past int64", { t: "int", v: (2n ** 70n).toString() }],
  ])("self-compares %s under every policy", (_name, value) => {
    fc.assert(
      fc.property(policy, text(), (p, stdout) => {
        const obs: Observation = { kind: "return", value, stdout, mutated: [{ position: 0, name: "xs", value }] };
        const opts: DifferOptions = { errorMap: [], policy: p.policy, messageMatching: true };
        const fields = { case: [value], origin: "real" as const, zone: "UTC", locale: "en-US" };
        expect(compareCase(comparison(fields, obs, obs), opts)).toBeUndefined();
      }),
      { ...RUNS, numRuns: 100 },
    );
  });
});
