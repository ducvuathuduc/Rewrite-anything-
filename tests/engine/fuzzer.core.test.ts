/**
 * Fuzzer core paths (task 9.1): PRNG vectors, Edge_Set lists, Case order and
 * counts, determinism, typed random values, unrepresentable Cases, option
 * bounds and the Recorder's CaseSource. Requirements 7.1-7.6, 7.8-7.10.
 * The full example suite and the golden seed file are task 9.2.
 */
import { describe, expect, it } from "vitest";
import type { TypeMapRow } from "../../src/adapters/types.js";
import { type Canonical, int } from "../../src/engine/canonical.js";
import { DATETIME_EDGES, FLOAT_EDGES, INT_EDGES, STRING_EDGES, VIET_DECOMPOSED, edgeValues } from "../../src/engine/edge-set.js";
import { typeMismatch } from "../../src/engine/fixture-file.js";
import { Fuzzer, planCases, unrepresentableDivergences } from "../../src/engine/fuzzer.js";
import { ConfigError } from "../../src/engine/pinned-env.js";
import { Prng, splitmix64 } from "../../src/engine/prng.js";
import type { CanonicalType, UnitSignature } from "../../src/engine/types.js";
import { fixtureTypeMap } from "../helpers/fixture-adapters.js";

const INT: CanonicalType = { t: "int" };
const sig = (...types: CanonicalType[]): UnitSignature => ({
  unit: { file: "src/u.fx", symbol: "f" },
  params: types.map((type, i) => ({ name: `p${i}`, type })),
  returns: { t: "null" },
});

describe("splitmix64", () => {
  it("matches the reference outputs", () => {
    expect([0n, 1n].map((k) => splitmix64(0n, k))).toEqual([0xe220a8397b1dcdafn, 0x6e789e6aa1b965f4n]);
    const r = new Prng(1234567);
    expect([r.nextU64(), r.nextU64(), r.nextU64()]).toEqual([6457827717110365317n, 3203168211198807973n, 9817491932198370423n]);
  });

  it("draws bounded values without leaving the range", () => {
    const r = new Prng(7);
    for (let i = 0; i < 500; i++) {
      const v = r.bigIntIn(-3n, 3n);
      expect(v >= -3n && v <= 3n).toBe(true);
      const d = r.nextDouble();
      expect(d >= 0 && d < 1).toBe(true);
    }
  });
});

describe("Edge_Set", () => {
  it("holds the exact values of Requirements 7.2 to 7.5", () => {
    expect(INT_EDGES.map((c) => (c as { v: string }).v)).toEqual([
      "0", "1", "-1", "-2147483648", "2147483647", "-9223372036854775808", "9223372036854775807",
      "9007199254740991", "9007199254740992", "9007199254740993",
    ]);
    expect(FLOAT_EDGES.map((c) => (c as { v: string }).v)).toEqual([
      "0", "-0", "nan", "inf", "-inf", "5e-324", "1.7976931348623157e308", "0.1", "0.5", "1.5", "2.5", "-0.5", "2.675", "1e21",
    ]);
    const strs = STRING_EDGES.map((c) => (c as { v: string }).v);
    expect(strs.slice(0, 2)).toEqual(["", " "]);
    expect([...strs[2]].map((ch) => ch.codePointAt(0))).toEqual([0x56, 0x69, 0x65, 0x323, 0x302, 0x74]);
    expect(VIET_DECOMPOSED.normalize("NFC")).toBe("Vi\u1ec7t");
    expect(strs[3].codePointAt(0)).toBe(0x1f600);
    expect(strs[4]).toBe("שלום");
    expect([...strs[5]].length).toBe(10_000);
    expect(/^a+$/.test(strs[5])).toBe(true);
    const iso = (s: string) => String(Date.parse(s));
    expect(DATETIME_EDGES.map((c) => (c as { v: { ms: string; zone?: string } }).v)).toEqual([
      { ms: "0" },
      { ms: iso("2024-02-29T00:00:00Z") },
      { ms: "-1" },
      { ms: iso("2026-03-08T07:00:00Z"), zone: "America/New_York" },
      { ms: iso("2026-11-01T06:00:00Z"), zone: "America/New_York" },
      { ms: iso("2026-03-29T01:00:00Z"), zone: "Europe/Berlin" },
      { ms: iso("2026-10-25T01:00:00Z"), zone: "Europe/Berlin" },
      { ms: "253402300800000" },
    ]);
  });

  it("gives no edges for types without an Edge_Set", () => {
    for (const t of ["bool", "null", "undefined", "bytes", "decimal"] as const) expect(edgeValues({ t })).toEqual([]);
    expect(edgeValues({ t: "list", of: INT })).toEqual([]);
    expect(edgeValues({ t: "union", of: [INT, { t: "null" }] })).toHaveLength(INT_EDGES.length);
  });
});

describe("planCases", () => {
  it("emits edges per parameter, then the integer tuples, then N random Cases", () => {
    const plan = planCases(sig(INT, { t: "bool" }, INT), { seed: 1, caseBudget: 5 });
    expect(plan.summary).toEqual({ seed: 1, edgeCases: 24, tupleCases: 4, randomCases: 5, unrepresentable: 0 });
    expect(plan.planned.map((p) => p.kind)).toEqual([...Array(20).fill("edge"), ...Array(4).fill("tuple"), ...Array(5).fill("random")]);
    expect(plan.planned.slice(0, 10).map((p) => p.case.args[0])).toEqual(INT_EDGES);
    expect(plan.planned.slice(10, 20).map((p) => p.case.args[2])).toEqual(INT_EDGES);
    expect(plan.planned.slice(20, 24).map((p) => [p.case.args[0], p.case.args[2]])).toEqual([
      [int(-5), int(3)], [int(5), int(-3)], [int(-5), int(-3)], [int(5), int(0)],
    ]);
    expect(plan.cases.every((c) => c.origin === "generated" && c.seed === 1)).toBe(true);
  });

  it("defaults the budget to 200 and gives random values only to types without an Edge_Set", () => {
    const plan = planCases(sig({ t: "bool" }, { t: "decimal" }), { seed: 3 });
    expect(plan.summary).toMatchObject({ edgeCases: 0, tupleCases: 0, randomCases: 200 });
  });

  it("is deterministic for the same seed, signature and budget", () => {
    const s = sig(INT, { t: "str" }, { t: "list", of: { t: "float" } }, { t: "datetime" });
    const a = planCases(s, { seed: 42, caseBudget: 50 });
    const b = planCases(s, { seed: 42, caseBudget: 50 });
    expect(JSON.stringify(b.planned)).toBe(JSON.stringify(a.planned));
    expect(JSON.stringify(planCases(s, { seed: 43, caseBudget: 50 }).cases)).not.toBe(JSON.stringify(a.cases));
  });

  it("generates every argument in its declared type", () => {
    const s = sig(
      { t: "list", of: { t: "union", of: [INT, { t: "null" }] } },
      { t: "map", key: { t: "str" }, value: { t: "float" } },
      { t: "set", of: { t: "decimal" } },
      { t: "datetime" },
      { t: "bytes" },
      { t: "bool" },
    );
    for (const c of planCases(s, { seed: 9, caseBudget: 300 }).cases) {
      c.args.forEach((a, i) => expect(typeMismatch(a, s.params[i].type, `argument ${i}`)).toBeUndefined());
    }
  });

  it("keeps unrepresentable Cases out of cases() and reports value and target type", () => {
    const typeMap: TypeMapRow[] = fixtureTypeMap().map((r) =>
      r.canonical === "int" ? { ...r, target: "number", targetIntRange: { min: "-9007199254740991", max: "9007199254740991" } } : r,
    );
    const plan = planCases(sig(INT, INT), { seed: 1, caseBudget: 100, typeMap });
    // Per parameter: int64 min/max, 2^53 and 2^53+1 do not fit.
    expect(plan.summary.unrepresentable).toBe(8);
    expect(plan.cases).toHaveLength(plan.planned.length - 8);
    const first = plan.unrepresentable[0].unrepresentable!;
    expect(first).toMatchObject({ position: 0, name: "p0", path: "args[0]", targetType: "number", canonicalType: "int" });
    expect(first.valueText).toBe('{"t":"int","v":"-9223372036854775808"}');
    const divs = unrepresentableDivergences(plan, [{ zone: "UTC", locale: "en-US" }]);
    expect(divs).toHaveLength(8);
    expect(divs[0]).toMatchObject({ kind: "unrepresentable", fields: ["input"], target: { kind: "missing" } });

    const undef = planCases(sig({ t: "undefined" }), { seed: 1, caseBudget: 3, typeMap: fixtureTypeMap() });
    expect(undef.cases).toEqual([]);
    expect(undef.unrepresentable[0].unrepresentable!.targetType).toBe("unsupported");
  });

  it("rejects a budget or seed out of range before generating", () => {
    for (const caseBudget of [-1, 100_001, 1.5]) expect(() => new Fuzzer({ seed: 1, caseBudget })).toThrow(ConfigError);
    for (const seed of [-1, 4_294_967_296]) expect(() => planCases(sig(INT), { seed })).toThrow(/fuzzSeed: must be an integer from 0 to 4294967295/);
    expect(() => new Fuzzer({ seed: 1, caseBudget: 100_001 })).toThrow(/caseBudget: must be an integer from 0 to 100,000; rejected value: 100001/);
    expect(new Fuzzer({ seed: 4_294_967_295, caseBudget: 0 }).cases(sig(INT))).toHaveLength(10);
  });

  it("serves the Recorder as a CaseSource", () => {
    const f = new Fuzzer({ seed: 5, caseBudget: 2 });
    const cases = f.cases(sig(INT, INT));
    expect(cases).toHaveLength(26);
    expect(cases[25].args.every((a: Canonical) => a.t === "int")).toBe(true);
  });
});
