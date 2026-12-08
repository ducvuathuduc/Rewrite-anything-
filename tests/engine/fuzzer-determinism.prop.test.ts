// Feature: polyglot-parity-toolkit, 5 - Fuzzer determinism
/**
 * Property 5: Fuzzer determinism (task 9.3).
 * **Validates: Requirements 7.9**
 *
 * For any seed, Unit_Signature and case budget, two independent Fuzzer
 * instances built from the same options produce the same Cases in the same
 * order: same count, same origin and seed, arguments canonically equal and
 * with the same Trace_Codec text. The full plan (kind, parameter position,
 * unrepresentable flag, summary) matches too. A third Fuzzer with another
 * seed runs between the two to show no state is shared between instances.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { canonicalEquals } from "../../src/engine/canonical.js";
import { Fuzzer } from "../../src/engine/fuzzer.js";
import { SEED_MAX } from "../../src/engine/pinned-env.js";
import { encodeCanonical } from "../../src/engine/trace-codec.js";
import type { Case } from "../../src/engine/types.js";
import { unitSignature } from "../helpers/arbitraries.js";

const seedArb = fc.oneof(fc.integer({ min: 0, max: SEED_MAX }), fc.constantFrom(0, 1, SEED_MAX));
/** Small budgets keep 100 runs fast; the budget bounds themselves are example-tested in 9.2. */
const budgetArb = fc.integer({ min: 0, max: 40 });

function encoded(cases: readonly Case[]): string[][] {
  return cases.map((c) => c.args.map(encodeCanonical));
}

describe("Feature: polyglot-parity-toolkit, 5 - Fuzzer determinism", () => {
  it("two independent Fuzzers give the same Cases in the same order", () => {
    fc.assert(
      fc.property(seedArb, unitSignature, budgetArb, (seed, signature, caseBudget) => {
        const a = new Fuzzer({ seed, caseBudget }).plan(signature);
        // Another instance with another seed in between: instances share no state.
        new Fuzzer({ seed: seed === SEED_MAX ? 0 : seed + 1, caseBudget }).plan(signature);
        const b = new Fuzzer({ seed, caseBudget }).plan(signature);

        expect(b.cases.length).toBe(a.cases.length);
        for (let i = 0; i < a.cases.length; i++) {
          const x = a.cases[i];
          const y = b.cases[i];
          expect(y.origin).toBe(x.origin);
          expect(y.seed).toBe(seed);
          expect(x.seed).toBe(seed);
          expect(y.args.length).toBe(x.args.length);
          x.args.forEach((v, j) => expect(canonicalEquals(v, y.args[j])).toBe(true));
        }
        expect(encoded(b.cases)).toEqual(encoded(a.cases));

        expect(b.summary).toEqual(a.summary);
        expect(b.planned.map((p) => [p.index, p.kind, p.param, p.unrepresentable !== undefined])).toEqual(
          a.planned.map((p) => [p.index, p.kind, p.param, p.unrepresentable !== undefined]),
        );
        // Every Case has one argument per parameter and the plan ends with `caseBudget` random Cases.
        for (const c of a.cases) expect(c.args.length).toBe(signature.params.length);
        expect(a.planned.filter((p) => p.kind === "random").length).toBe(caseBudget);
      }),
      { numRuns: 100 },
    );
  });

  it("the same Fuzzer instance gives the same Cases on repeated calls", () => {
    fc.assert(
      fc.property(seedArb, unitSignature, budgetArb, (seed, signature, caseBudget) => {
        const f = new Fuzzer({ seed, caseBudget });
        expect(encoded(f.cases(signature))).toEqual(encoded(f.cases(signature)));
      }),
      { numRuns: 100 },
    );
  });
});
