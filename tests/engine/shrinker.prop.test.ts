// Feature: polyglot-parity-toolkit, 7 - Shrinker monotonicity
/**
 * Property 7: Shrinker monotonicity (task 9.5).
 * **Validates: Requirements 7.7**
 *
 * For any diverging Case against a planted mutant (fixture Adapter_Pair, real
 * Differ through `replayCheck`), with the compared field fixed to one the Case
 * diverges on:
 *   - every accepted shrink step is strictly smaller than the Case before it
 *     under `compareArgsSize`, and still diverges on that same field;
 *   - the shrinker stops within the step cap (the given `maxSteps`, never more
 *     than 1,000) and reports every replay it ran;
 *   - the final Case still diverges on the field when replayed on fresh adapters.
 *
 * Accepted steps are read from the replays themselves: the shrinker accepts a
 * candidate exactly when its replay diverges on the field, so those replays,
 * in order, are the accepted chain. Their count is checked against
 * `ShrinkResult.accepted` and the last one against `ShrinkResult.shrunk`.
 *
 * Planted mutants:
 *   add      `a + b` ported as `a - b` (diverges on "value" whenever b != 0)
 *   value    returns weight(args), ported as weight(args) + 1 once weight >= T
 *   outcome  returns weight(args), the port throws ErrRange once weight >= T
 * where weight counts nodes plus string, bytes and integer-digit lengths and T
 * is drawn at or below the generated Case's weight, so the Case diverges.
 *
 * On failure fast-check reports the seed and shrink path in the error message;
 * rerun with `{ seed, path }` added to RUNS to reproduce.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Canonical, compareArgsSize, int } from "../../src/engine/canonical.js";
import { type DivergenceCheck, SHRINK_MAX_STEPS, replayCheck, shrink } from "../../src/engine/shrinker.js";
import type { CanonicalType, Divergence, PinnedEnv, UnitRef } from "../../src/engine/types.js";
import { canonical, intValue } from "../helpers/arbitraries.js";
import {
  type FixtureProject,
  type FixtureUnit,
  addUnit,
  createFixtureSource,
  createFixtureTarget,
  fixtureErrorMap,
} from "../helpers/fixture-adapters.js";

const RUNS = { numRuns: 100 };

const ENV: PinnedEnv = {
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC"],
  locales: ["en-US"],
  seed: 1,
  vars: {},
  defaults: ["instant", "zones", "locales", "seed", "vars"],
};

const DIFFER = { errorMap: fixtureErrorMap(), policy: {}, messageMatching: false };

/** Size measure for the weight Units: nodes, plus code points, bytes and integer digits. */
function weight(c: Canonical): number {
  switch (c.t) {
    case "str":
      return 1 + [...c.v].length;
    case "bytes":
      return 1 + Buffer.from(c.v, "base64").length;
    case "int":
      return 1 + c.v.replace("-", "").length;
    case "list":
    case "set":
      return 1 + c.v.reduce((n, m) => n + weight(m), 0);
    case "map":
      return 1 + c.v.reduce((n, [k, v]) => n + weight(k) + weight(v), 0);
    default:
      return 1;
  }
}

const argsWeight = (args: readonly Canonical[]): number => args.reduce((n, a) => n + weight(a), 0);

// The weight Units take any value; the fixture does not check declared types
// and no signature reaches `shrink`, so the Type_Map filter is not in play.
const ANY: CanonicalType = { t: "union", of: [] };

function weightUnit(mode: "value" | "outcome", arity: number, threshold: number): FixtureUnit {
  const when = (args: Canonical[]): boolean => argsWeight(args) >= threshold;
  return {
    ref: { file: "src/weight.fx", symbol: mode },
    signature: { params: Array.from({ length: arity }, (_, i) => ({ name: `p${i}`, type: ANY })), returns: { t: "int" } },
    impl: (args) => int(argsWeight(args)),
    mutant: (args) => int(argsWeight(args) + 1),
    target: mode === "value" ? { kind: "mutant", when } : { kind: "throw", error: { kind: "ErrRange", message: "planted" }, when },
  };
}

interface Scenario {
  name: string;
  unit: FixtureUnit;
  args: Canonical[];
  field: string;
  maxSteps?: number;
}

const maxSteps = fc.option(fc.integer({ min: 1, max: SHRINK_MAX_STEPS }), { nil: undefined, freq: 2 });

const addScenario: fc.Arbitrary<Scenario> = fc
  .tuple(intValue, intValue.filter((b) => b.v !== "0"), maxSteps)
  .map(([a, b, cap]) => ({ name: "add", unit: addUnit("add", { target: { kind: "mutant" } }), args: [a, b], field: "value", maxSteps: cap }));

const weightScenario: fc.Arbitrary<Scenario> = fc
  .tuple(
    fc.constantFrom<"value" | "outcome">("value", "outcome"),
    fc.array(canonical({ maxDepth: 3, maxLength: 4 }), { minLength: 1, maxLength: 3 }),
    fc.double({ min: 0, max: 1, noNaN: true }),
    maxSteps,
  )
  .map(([mode, args, frac, cap]) => {
    const w = argsWeight(args);
    const threshold = Math.max(1, Math.floor(frac * w));
    return { name: mode, unit: weightUnit(mode, args.length, threshold), args, field: mode, maxSteps: cap };
  });

const scenario: fc.Arbitrary<Scenario> = fc.oneof(addScenario, weightScenario);

/** A fresh built adapter pair and its replay check for one Unit. */
async function freshCheck(unit: FixtureUnit): Promise<DivergenceCheck> {
  const project: FixtureProject = { units: [unit] };
  const source = createFixtureSource(project);
  const target = createFixtureTarget(project);
  await target.build("port");
  const ref: UnitRef = unit.ref;
  const signature = await source.readSignature("src", ref);
  return replayCheck({ source, target, repoRoot: "src", portDir: "port", signature, env: ENV, zone: "UTC", locale: "en-US", differ: DIFFER });
}

const divergesOn = (d: Divergence | undefined, field: string): boolean => d !== undefined && d.fields.includes(field);

describe("Property 7: Shrinker monotonicity", () => {
  it("accepts only strictly smaller Cases that still diverge on the same field, within the step cap", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const check = await freshCheck(s.unit);
        expect(divergesOn(await check(s.args), s.field), `${s.name}: the generated Case must diverge`).toBe(true);

        const replays: { args: Canonical[]; d: Divergence | undefined }[] = [];
        const counted: DivergenceCheck = async (args) => {
          const d = await check(args);
          replays.push({ args, d });
          return d;
        };
        const r = await shrink({ args: s.args, field: s.field, check: counted, maxSteps: s.maxSteps });

        // Stops within the step cap and counts every replay.
        const cap = Math.min(s.maxSteps ?? SHRINK_MAX_STEPS, SHRINK_MAX_STEPS);
        expect(r.steps).toBe(replays.length);
        expect(r.steps).toBeLessThanOrEqual(cap);
        expect(["fixpoint", "step limit", "time limit"]).toContain(r.stoppedBy);
        if (r.stoppedBy === "step limit") expect(r.steps).toBe(cap);
        expect(r.original).toEqual(s.args);
        expect(r.field).toBe(s.field);

        // The accepted chain: strictly smaller each step, same field diverging.
        const accepted = replays.filter((x) => divergesOn(x.d, s.field));
        expect(accepted).toHaveLength(r.accepted);
        let prev: Canonical[] = s.args;
        for (const step of accepted) {
          expect(compareArgsSize(step.args, prev)).toBeLessThan(0);
          expect(step.d?.fields).toContain(s.field);
          prev = step.args;
        }
        expect(r.shrunk).toEqual(prev);
        if (r.accepted > 0) {
          expect(compareArgsSize(r.shrunk, r.original)).toBeLessThan(0);
          expect(r.divergence?.fields).toContain(s.field);
          expect(r.divergence?.case).toEqual(r.shrunk);
        } else {
          expect(r.divergence).toBeUndefined();
        }

        // The final Case still diverges on the field, replayed on fresh adapters.
        const again = await (await freshCheck(s.unit))(r.shrunk);
        expect(divergesOn(again, s.field), `${s.name}: the shrunk Case must still diverge on ${s.field}`).toBe(true);
      }),
      RUNS,
    );
  }, 120_000);
});
