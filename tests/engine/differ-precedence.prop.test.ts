// Feature: polyglot-parity-toolkit, 11 - Divergence precedence
/**
 * Property 11: Divergence precedence (task 8.7).
 * **Validates: Requirements 9.1, 9.2, 9.3, 9.5, 9.6**
 *
 * For generated source/target Observation pairs with several differences
 * planted at once (outcome, unmapped error kind, mapped-kind mismatch,
 * message mismatch with message matching on or off, returned value, stdout,
 * mutated argument), the Differ reports at most one Divergence per Case. Its
 * kind is the first that applies in the order
 *   outcome -> unmapped error -> error kind -> error message
 *   -> overflow -> type -> value (returned value) -> value (stdout) -> mutation
 * (the part after "error message" is the order `src/engine/differ.ts`
 * documents), and `fields` still lists every differing field. Two throws with
 * identical mapped kinds and message matching off never give an "error kind"
 * or "error message" Divergence.
 *
 * The expected fields and kind come from the planted plan, not from the Differ.
 * On failure fast-check prints the seed and path; rerun with
 * PRECEDENCE_SEED=<seed> to replay it.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { ErrorMapRow } from "../../src/adapters/types.js";
import type { Canonical } from "../../src/engine/canonical.js";
import { type CaseComparison, type DifferOptions, compareCase, compareCases } from "../../src/engine/differ.js";
import type { NumericPolicy } from "../../src/engine/numeric-policy.js";
import type { DivergenceKind, MutatedArg, Observation, ObservationView, ObservedError } from "../../src/engine/types.js";
import { ARB_LOCALES, ARB_ZONES, canonical, mutatedArgs, observedError, text } from "../helpers/arbitraries.js";

const seedEnv = process.env.PRECEDENCE_SEED;
const RUNS: fc.Parameters<unknown> = {
  numRuns: 300,
  ...(seedEnv === undefined ? {} : { seed: Number(seedEnv) }),
};

const I32 = { min: -(2n ** 31n), max: 2n ** 31n - 1n, targetType: "i32" };

type TargetOutcome = "return" | "throw" | "missing";
/** How the Error_Map treats the source error kind when both sides throw. */
type ErrorPlan = "unmapped" | "mapped-mismatch" | "mapped-match";
/** Planted returned-value difference when both sides return. */
type ValuePlan = "none" | "value" | "type" | "overflow";

interface Plan {
  sourceKind: "return" | "throw";
  targetKind: TargetOutcome;
  error: ErrorPlan;
  messageDiffers: boolean;
  messageMatching: boolean;
  valuePlan: ValuePlan;
  stdoutDiffers: boolean;
  mutationDiffers: boolean;
}

const plan: fc.Arbitrary<Plan> = fc.record({
  sourceKind: fc.constantFrom("return" as const, "throw" as const),
  targetKind: fc.constantFrom<TargetOutcome>("return", "throw", "missing"),
  error: fc.constantFrom<ErrorPlan>("unmapped", "mapped-mismatch", "mapped-match"),
  messageDiffers: fc.boolean(),
  messageMatching: fc.boolean(),
  valuePlan: fc.constantFrom<ValuePlan>("none", "value", "type", "overflow"),
  stdoutDiffers: fc.boolean(),
  mutationDiffers: fc.boolean(),
});

interface Material {
  plan: Plan;
  value: Canonical;
  small: bigint;
  big: bigint;
  error: ObservedError;
  targetErrorKind: string;
  messageVariant: (m: string) => string;
  stdout: string;
  mutated: MutatedArg[];
  extraRows: ErrorMapRow[];
  args: Canonical[];
  zone: string;
  locale: string;
}

const material: fc.Arbitrary<Material> = fc.record({
  plan,
  value: canonical({ maxDepth: 3 }),
  small: fc.bigInt({ min: -1000n, max: 1000n }),
  big: fc.bigInt({ min: 2n ** 31n, max: 2n ** 70n }),
  error: observedError,
  targetErrorKind: fc.oneof(fc.constantFrom("RangeError", "panic", "error", "timeout"), fc.stringMatching(/^[A-Za-z_]\w{0,8}$/)),
  // A message that differs only by trimming, case or one code point still differs.
  messageVariant: fc.constantFrom(
    (m: string) => `${m}x`,
    (m: string) => ` ${m}`,
    (m: string) => `${m}\n`,
    (m: string) => (m.toUpperCase() === m ? `${m}a` : m.toUpperCase()),
  ),
  stdout: text(),
  mutated: mutatedArgs,
  extraRows: fc.array(
    fc.record({ source: fc.constantFrom("KeyError", "IndexError", "Error", "io.EOF"), target: fc.constantFrom("RangeError", "panic", "error") }),
    { maxLength: 3 },
  ),
  args: fc.array(canonical({ maxDepth: 2 }), { maxLength: 3 }),
  zone: fc.constantFrom(...ARB_ZONES),
  locale: fc.constantFrom(...ARB_LOCALES),
});

interface Built {
  comparison: CaseComparison;
  opts: DifferOptions;
  fields: string[];
  kind: DivergenceKind | undefined;
}

/** Build the Case from the plan and work out the expected fields and kind without the Differ. */
function build(m: Material): Built {
  const p = m.plan;
  const sk = m.error.kind;
  const mappedTarget = m.targetErrorKind;

  // Error_Map: unrelated rows never name the source kind; an unmapped kind
  // gets near-miss rows (case, trailing space) that must not match (Requirement 9.5).
  const rows: ErrorMapRow[] = m.extraRows.filter((r) => r.source !== sk);
  if (p.error === "unmapped") {
    for (const near of [`${sk} `, sk.toUpperCase(), sk.toLowerCase()]) {
      if (near !== sk) rows.push({ source: near, target: mappedTarget });
    }
  } else {
    rows.push({ source: sk, target: mappedTarget });
  }

  // Returned values.
  let sourceValue: Canonical = m.value;
  let targetValue: Canonical = m.value;
  let policy: NumericPolicy = {};
  switch (p.valuePlan) {
    case "value":
      sourceValue = { t: "int", v: m.small.toString() };
      targetValue = { t: "int", v: (m.small + 1n).toString() };
      break;
    case "type":
      sourceValue = { t: "int", v: m.small.toString() };
      targetValue = { t: "str", v: m.small.toString() };
      break;
    case "overflow":
      sourceValue = { t: "int", v: m.big.toString() };
      targetValue = { t: "int", v: (m.big - 2n ** 32n).toString() };
      policy = { intBounds: I32 };
      break;
  }

  const sourceStdout = m.stdout;
  const targetStdout = p.stdoutDiffers ? `${m.stdout}!` : m.stdout;
  const targetMutated = p.mutationDiffers ? [...m.mutated, { position: 8, name: "extra", value: { t: "null" } as Canonical }] : m.mutated;

  const source: Observation =
    p.sourceKind === "return"
      ? { kind: "return", value: sourceValue, stdout: sourceStdout, mutated: m.mutated }
      : { kind: "throw", error: m.error, stdout: sourceStdout, mutated: m.mutated };

  const targetError: ObservedError = {
    kind: p.error === "mapped-mismatch" ? `${mappedTarget}X` : mappedTarget,
    message: p.messageDiffers ? m.messageVariant(m.error.message) : m.error.message,
  };
  const target: ObservationView =
    p.targetKind === "missing"
      ? { kind: "missing", reason: "not sent" }
      : p.targetKind === "return"
        ? { kind: "return", value: targetValue, stdout: targetStdout, mutated: targetMutated }
        : { kind: "throw", error: targetError, stdout: targetStdout, mutated: targetMutated };

  // Expected fields, in the order the Differ lists them, each with its kind.
  const hits: [string, DivergenceKind][] = [];
  if (target.kind === "missing" || target.kind !== source.kind) hits.push(["outcome", "outcome"]);
  if (source.kind === "throw" && target.kind === "throw") {
    if (p.error === "unmapped") hits.push(["error kind", "unmapped error"]);
    else if (p.error === "mapped-mismatch") hits.push(["error kind", "error kind"]);
    else if (p.messageMatching && p.messageDiffers) hits.push(["error message", "error message"]);
  }
  if (source.kind === "return" && target.kind === "return" && p.valuePlan !== "none") hits.push(["value", p.valuePlan]);
  if (target.kind !== "missing") {
    if (p.stdoutDiffers) hits.push(["stdout", "value"]);
    if (p.mutationDiffers) hits.push(["mutated[8]", "mutation"]);
  }

  return {
    comparison: { case: m.args, origin: "generated", zone: m.zone, locale: m.locale, source, target },
    opts: { errorMap: rows, policy, messageMatching: p.messageMatching },
    fields: hits.map(([f]) => f),
    kind: hits[0]?.[1],
  };
}

const PRECEDENCE: readonly DivergenceKind[] = ["outcome", "unmapped error", "error kind", "error message", "overflow", "type", "value", "mutation"];

describe("Property 11: Divergence precedence", () => {
  it("reports at most one Divergence, of the first applicable kind, listing every differing field", () => {
    fc.assert(
      fc.property(material, (m) => {
        const b = build(m);
        const d = compareCase(b.comparison, b.opts);
        if (b.kind === undefined) {
          expect(d).toBeUndefined();
          return;
        }
        expect(d).toBeDefined();
        expect(d!.kind).toBe(b.kind);
        expect(d!.fields).toEqual(b.fields);
        // The reported kind precedes or equals the kind of every other differing field.
        const rank = PRECEDENCE.indexOf(d!.kind);
        expect(rank).toBeGreaterThanOrEqual(0);
        expect(rank).toBeLessThanOrEqual(PRECEDENCE.indexOf(b.kind));
      }),
      RUNS,
    );
  });

  it("two throws with identical mapped kinds and message matching off give no error-kind or error-message Divergence", () => {
    const sameMapped = material.map((m) => ({
      ...m,
      plan: { ...m.plan, sourceKind: "throw" as const, targetKind: "throw" as const, error: "mapped-match" as const, messageMatching: false },
    }));
    fc.assert(
      fc.property(sameMapped, (m) => {
        const b = build(m);
        const d = compareCase(b.comparison, b.opts);
        expect(d?.kind).not.toBe("error kind");
        expect(d?.kind).not.toBe("error message");
        expect(d?.kind).not.toBe("unmapped error");
        expect(d?.fields ?? []).not.toContain("error kind");
        expect(d?.fields ?? []).not.toContain("error message");
        if (!m.plan.stdoutDiffers && !m.plan.mutationDiffers) expect(d).toBeUndefined();
      }),
      RUNS,
    );
  });

  it("a run of Cases gives one Divergence per differing Case, in Case order", () => {
    fc.assert(
      fc.property(fc.array(material, { minLength: 1, maxLength: 6 }), fc.boolean(), (ms, messageMatching) => {
        // One Unit shares one set of options: union the rows, one policy, one matching flag.
        const forced = ms.map((m) => ({
          ...m,
          plan: { ...m.plan, messageMatching, valuePlan: m.plan.valuePlan === "overflow" ? ("value" as const) : m.plan.valuePlan },
        }));
        // Keep each Case's error kind and map row unique to it so the shared map does not change a plan.
        const built = forced.map((m, i) => build({ ...m, error: { ...m.error, kind: `${m.error.kind}_${i}` } }));
        const opts: DifferOptions = { errorMap: built.flatMap((b) => b.opts.errorMap), policy: {}, messageMatching };
        const out = compareCases(
          built.map((b) => b.comparison),
          opts,
        );
        const expected = built.filter((b) => b.kind !== undefined);
        expect(out.map((d) => [d.kind, d.fields])).toEqual(expected.map((b) => [b.kind, b.fields]));
        expect(out.map((d) => d.case)).toEqual(expected.map((b) => b.comparison.case));
      }),
      { ...RUNS, numRuns: 100 },
    );
  });
});
