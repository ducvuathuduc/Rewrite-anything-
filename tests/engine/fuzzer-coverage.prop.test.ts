// Feature: polyglot-parity-toolkit, 6 - Fuzzer Edge_Set coverage
/**
 * Property 6: Fuzzer Edge_Set coverage (task 9.4).
 * **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6**
 *
 * For all Unit_Signatures and case budgets N, the Fuzzer plan holds:
 *   - for every parameter, one Case per Edge_Set value of its type with that
 *     value at the parameter's position (a union takes the Edge_Sets of its
 *     members, without repeats); types without an Edge_Set get none;
 *   - with two or more parameters declared `int`, the four tuples of
 *     Requirement 7.2 on the first two of them, and no tuple Case otherwise;
 *   - exactly N random Cases (200 when no budget is set);
 *   - every argument of every Case of the declared Canonical type;
 *   - summary counts (seed, Edge_Set Cases including tuples, random Cases)
 *     that match the plan.
 *
 * The expected Edge_Set lists are written here from the requirement text, not
 * imported from `edge-set.ts`, so the test checks the module against the spec.
 *
 * On failure fast-check reports the seed and shrink path in the error message;
 * rerun with `{ seed, path }` added to RUNS to reproduce.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { type Canonical, canonicalEquals, datetime, float, int, parseFloatText, str } from "../../src/engine/canonical.js";
import { planCases } from "../../src/engine/fuzzer.js";
import { SEED_MAX } from "../../src/engine/pinned-env.js";
import type { CanonicalType, ParamSignature, UnitSignature } from "../../src/engine/types.js";
import { canonicalType, unitSignature } from "../helpers/arbitraries.js";

const RUNS = { numRuns: 100 };

// ---------------------------------------------------------------------------
// Edge_Set from Requirements 7.2 to 7.5

const SPEC_EDGES: Partial<Record<CanonicalType["t"], Canonical[]>> = {
  int: [
    "0",
    "1",
    "-1",
    "-2147483648",
    "2147483647",
    "-9223372036854775808",
    "9223372036854775807",
    "9007199254740991",
    "9007199254740992",
    "9007199254740993",
  ].map((v) => int(v)),
  float: [0, -0, NaN, Infinity, -Infinity, 5e-324, 1.7976931348623157e308, 0.1, 0.5, 1.5, 2.5, -0.5, 2.675, 1e21].map((n) => float(n)),
  str: ["", " ", "Vie\u0323\u0302t", "\u{1F600}", "\u05e9\u05dc\u05d5\u05dd", "a".repeat(10_000)].map((s) => str(s)),
  datetime: [
    datetime(String(Date.UTC(1970, 0, 1))),
    datetime(String(Date.UTC(2024, 1, 29))),
    datetime("-1"),
    datetime(String(Date.UTC(2026, 2, 8, 7)), "America/New_York"),
    datetime(String(Date.UTC(2026, 10, 1, 6)), "America/New_York"),
    datetime(String(Date.UTC(2026, 2, 29, 1)), "Europe/Berlin"),
    datetime(String(Date.UTC(2026, 9, 25, 1)), "Europe/Berlin"),
    datetime("253402300800000"),
  ],
};

const SPEC_TUPLES: [Canonical, Canonical][] = [
  [int(-5), int(3)],
  [int(5), int(-3)],
  [int(-5), int(-3)],
  [int(5), int(0)],
];

/** Expected Edge_Set values of a parameter type, in order, without repeats. */
function expectedEdges(type: CanonicalType): Canonical[] {
  if (type.t !== "union") return [...(SPEC_EDGES[type.t] ?? [])];
  const out: Canonical[] = [];
  for (const m of type.of) for (const v of expectedEdges(m)) if (!out.some((o) => canonicalEquals(o, v))) out.push(v);
  return out;
}

// ---------------------------------------------------------------------------
// Canonical type conformance (Requirement 7.1)

const INT_TEXT = /^-?\d+$/;
const DECIMAL_TEXT = /^-?\d+(\.\d+)?$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

function conforms(c: Canonical, type: CanonicalType): boolean {
  if (type.t === "union") return type.of.some((m) => conforms(c, m));
  if (c.t !== type.t) return false;
  switch (c.t) {
    case "null":
    case "undefined":
      return true;
    case "bool":
      return typeof c.v === "boolean";
    case "int":
      return INT_TEXT.test(c.v);
    case "float":
      return parseFloatText(c.v) !== undefined;
    case "decimal":
      return DECIMAL_TEXT.test(c.v);
    case "str":
      return typeof c.v === "string";
    case "bytes":
      return BASE64.test(c.v);
    case "datetime":
      return INT_TEXT.test(c.v.ms) && (c.v.zone === undefined || typeof c.v.zone === "string");
    case "list":
      return type.t === "list" && c.v.every((m) => conforms(m, type.of));
    case "set":
      return (
        type.t === "set" &&
        c.v.every((m) => conforms(m, type.of)) &&
        c.v.every((m, i) => c.v.findIndex((o) => canonicalEquals(o, m)) === i)
      );
    case "map":
      return (
        type.t === "map" &&
        c.v.every(([k, v]) => conforms(k, type.key) && conforms(v, type.value)) &&
        c.v.every(([k], i) => c.v.findIndex(([o]) => canonicalEquals(o, k)) === i)
      );
  }
}

// ---------------------------------------------------------------------------
// Signatures: the shared arbitrary, plus one weighted towards Edge_Set types and
// several `int` parameters so the tuple rule is exercised often.

const identifier = fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,10}$/);

const paramType: fc.Arbitrary<CanonicalType> = fc.oneof(
  { arbitrary: fc.constant<CanonicalType>({ t: "int" }), weight: 4 },
  { arbitrary: fc.constantFrom<CanonicalType>({ t: "float" }, { t: "str" }, { t: "datetime" }), weight: 3 },
  { arbitrary: canonicalType, weight: 3 },
);

const edgeHeavySignature: fc.Arbitrary<UnitSignature> = fc
  .uniqueArray(identifier, { maxLength: 5, selector: (n) => n })
  .chain((names) =>
    fc.record({
      unit: fc.record({ file: fc.constant("src/unit.ts"), symbol: identifier }),
      params: fc.tuple(...names.map((name) => paramType.map((type): ParamSignature => ({ name, type })))),
      returns: canonicalType,
    }),
  );

const signature: fc.Arbitrary<UnitSignature> = fc.oneof(
  { arbitrary: edgeHeavySignature, weight: 3 },
  { arbitrary: unitSignature, weight: 1 },
);

/** Case budget: small values, the 0/1 bounds, or unset (default 200). */
const budget: fc.Arbitrary<number | undefined> = fc.oneof(
  { arbitrary: fc.nat({ max: 250 }), weight: 6 },
  { arbitrary: fc.constantFrom(0, 1), weight: 2 },
  { arbitrary: fc.constant(undefined), weight: 1 },
);

const seed = fc.integer({ min: 0, max: SEED_MAX });

// ---------------------------------------------------------------------------

describe("Property 6: Fuzzer Edge_Set coverage", () => {
  it("covers every Edge_Set value and tuple, emits N random Cases of the declared types, and reports matching counts", () => {
    fc.assert(
      fc.property(signature, budget, seed, (sig, n, s) => {
        const plan = planCases(sig, n === undefined ? { seed: s } : { seed: s, caseBudget: n });
        const N = n ?? 200;
        const params = sig.params;

        // Edge_Set values at their parameter position (7.2-7.6).
        let expectedEdgeTotal = 0;
        params.forEach((p, i) => {
          const want = expectedEdges(p.type);
          expectedEdgeTotal += want.length;
          const atI = plan.planned.filter((pc) => pc.kind === "edge" && pc.param === i);
          expect(atI.length).toBe(want.length);
          for (const v of want) {
            expect(atI.some((pc) => canonicalEquals(pc.case.args[i], v)), `param ${i} missing edge ${JSON.stringify(v).slice(0, 80)}`).toBe(true);
          }
        });
        expect(plan.planned.filter((pc) => pc.kind === "edge").length).toBe(expectedEdgeTotal);

        // Integer tuples on the first two `int` parameters (7.2).
        const intPos = params.flatMap((p, i) => (p.type.t === "int" ? [i] : []));
        const tuples = plan.planned.filter((pc) => pc.kind === "tuple");
        if (intPos.length >= 2) {
          const [a, b] = intPos;
          expect(tuples.length).toBe(4);
          for (const [x, y] of SPEC_TUPLES) {
            expect(tuples.some((pc) => canonicalEquals(pc.case.args[a], x) && canonicalEquals(pc.case.args[b], y))).toBe(true);
          }
        } else {
          expect(tuples.length).toBe(0);
        }

        // Exactly N random Cases (7.6).
        expect(plan.planned.filter((pc) => pc.kind === "random").length).toBe(N);
        expect(plan.planned.length).toBe(expectedEdgeTotal + tuples.length + N);

        // Every argument of the declared type; all Cases generated from the seed (7.1).
        for (const pc of plan.planned) {
          expect(pc.case.origin).toBe("generated");
          expect(pc.case.seed).toBe(s);
          expect(pc.case.args.length).toBe(params.length);
          pc.case.args.forEach((arg, i) => {
            expect(conforms(arg, params[i].type), `case ${pc.index} arg ${i}: ${JSON.stringify(arg).slice(0, 80)}`).toBe(true);
          });
        }

        // Without a Type_Map nothing is unrepresentable; the sent Cases are the planned ones.
        expect(plan.unrepresentable.length).toBe(0);
        expect(plan.cases).toEqual(plan.planned.map((pc) => pc.case));

        // Reported counts (7.6): the Edge_Set count includes the tuple Cases.
        expect(plan.summary).toEqual({
          seed: s,
          edgeCases: expectedEdgeTotal + tuples.length,
          tupleCases: tuples.length,
          randomCases: N,
          unrepresentable: 0,
        });
      }),
      RUNS,
    );
  });
});
