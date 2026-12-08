// Example tests for the Differ (task 8.2; Requirements 8.1, 8.2, 8.3, 8.5, 8.7, 8.8, 9.2, 9.5).
//
// Unlike the focused tests in differ-core.test.ts and numeric-policy.test.ts,
// every Case here goes through the path the CLI uses: a run configuration
// validated by `resolveRunConfig`, Differ options built by `differOptions` from
// an Adapter_Pair's Type_Map and Error_Map, then `compareCase`.

import { describe, expect, it } from "vitest";
import type { AdapterPair } from "../../src/adapters/types.js";
import { decimal, float, int, type Canonical } from "../../src/engine/canonical.js";
import { type CaseComparison, type DifferOptions, compareCase, differOptions } from "../../src/engine/differ.js";
import { ConfigError, createSecretTest, formatIssue } from "../../src/engine/pinned-env.js";
import { loadRunConfig, resolveRunConfig, unitId } from "../../src/engine/run-config.js";
import type { Observation } from "../../src/engine/types.js";

const UNIT = unitId({ file: "src/money.py", symbol: "split" });
const configOpts = {
  support: [{ adapter: "source adapter", zones: ["UTC"], locales: ["en-US"] }],
  secret: createSecretTest([]),
  units: [UNIT],
};

// Python -> Go pair: Go int64 target integers, Python ValueError mapped to a Go error sentinel.
const pyToGo: Pick<AdapterPair, "typeMap" | "errorMap"> = {
  typeMap: [
    { canonical: "int", source: "int", target: "int64", targetIntRange: { min: "-9223372036854775808", max: "9223372036854775807" } },
    { canonical: "float", source: "float", target: "float64" },
  ],
  errorMap: [
    { source: "ValueError", target: "error ErrInvalid" },
    { source: "timeout", target: "timeout" },
  ],
};
// Python -> TypeScript pair: unbounded bigint target integers.
const pyToTs: Pick<AdapterPair, "typeMap" | "errorMap"> = {
  typeMap: [{ canonical: "int", source: "int", target: "bigint", targetIntRange: "unbounded" }],
  errorMap: [{ source: "timeout", target: "timeout" }],
};

const options = (raw: unknown = undefined, pair = pyToGo): DifferOptions => differOptions(pair, loadRunConfig(raw, configOpts), UNIT);
const ret = (value: Canonical, stdout = ""): Observation => ({ kind: "return", value, stdout, mutated: [] });
const thr = (kind: string, message = "bad input"): Observation => ({ kind: "throw", error: { kind, message }, stdout: "", mutated: [] });
const run = (source: Observation, target: Observation, opts: DifferOptions = options()) => {
  const c: CaseComparison = { case: [int(5)], origin: "real", zone: "UTC", locale: "en-US", source, target };
  return compareCase(c, opts);
};

describe("Differ: exact numbers (Requirements 8.1, 8.2, 8.3)", () => {
  it("reports float 0.3 vs 0.30000000000000004 as a value Divergence", () => {
    const d = run(ret(float(0.3)), ret(float(0.1 + 0.2)))!;
    expect(d).toMatchObject({ kind: "value", fields: ["value"] });
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"float","v":"0.3"}', targetText: '{"t":"float","v":"0.30000000000000004"}' });
  });

  it('counts decimal "1.50" equal to "1.5"', () => {
    expect(run(ret(decimal("1.50")), ret(decimal("1.5")))).toBeUndefined();
  });

  it('reports decimal "-0" vs "0" as a value Divergence', () => {
    const d = run(ret(decimal("-0")), ret(decimal("0")))!;
    expect(d.kind).toBe("value");
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"decimal","v":"-0"}', targetText: '{"t":"decimal","v":"0"}' });
  });

  it("reports integer 1 vs float 1.0 as type, naming both types", () => {
    const d = run(ret(int(1)), ret(float(1)))!;
    expect(d.kind).toBe("type");
    expect(d.detail?.value).toMatchObject({ sourceType: "int", targetType: "float" });
  });
});

describe("Differ: rounding and division that change across languages", () => {
  it("catches Python round(2.5) = 2 ported as JS Math.round(2.5) = 3", () => {
    const d = run(ret(int(2)), ret(int(Math.round(2.5))), options(undefined, pyToTs))!;
    expect(d.kind).toBe("value");
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"int","v":"2"}', targetText: '{"t":"int","v":"3"}' });
  });

  it("catches Python -5 // 3 = -2 ported as Go -5 / 3 = -1", () => {
    const d = run(ret(int(-2)), ret(int(-1)))!;
    expect(d.kind).toBe("value");
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"int","v":"-2"}', targetText: '{"t":"int","v":"-1"}' });
  });
});

describe("Differ: int64 overflow (Requirement 8.8)", () => {
  it("reports a source integer above 2^63 - 1 as overflow naming the value and int64", () => {
    const big = 2n ** 63n;
    const d = run(ret(int(big)), ret(int(-(2n ** 63n))))!;
    expect(d.kind).toBe("overflow");
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"int","v":"9223372036854775808"}', targetIntType: "int64" });
  });

  it("accepts 2^63 - 1, and an out-of-range value the target reproduces exactly", () => {
    const max = 2n ** 63n - 1n;
    expect(run(ret(int(max)), ret(int(max)))).toBeUndefined();
    expect(run(ret(int(max + 1n)), ret(int(max + 1n)))).toBeUndefined();
  });

  it("has no overflow for an unbounded target integer", () => {
    expect(run(ret(int(2n ** 70n)), ret(int(2n ** 70n + 1n)), options(undefined, pyToTs))?.kind).toBe("value");
  });
});

describe("Differ: declared float tolerance (Requirements 8.5, 8.7)", () => {
  it("accepts a valid absolute tolerance and folds near floats and -0/+0, keeping ints exact", () => {
    const opts = options({ floatTolerance: { [UNIT]: { absolute: 1e-9, reason: "summation order differs in Go" } } });
    expect(opts.policy.tolerance).toEqual({ kind: "absolute", value: 1e-9 });
    expect(run(ret(float(0.3)), ret(float(0.1 + 0.2)), opts)).toBeUndefined();
    expect(run(ret(float(-0)), ret(float(0)), opts)).toBeUndefined();
    expect(run(ret(float(1)), ret(float(1.1)), opts)?.kind).toBe("value");
    expect(run(ret(int(1)), ret(int(2)), opts)?.kind).toBe("value");
  });

  it("accepts a relative tolerance of exactly 1 and a 500-character reason", () => {
    const opts = options({ floatTolerance: { [UNIT]: { relative: 1, reason: "r".repeat(500) } } });
    expect(opts.policy.tolerance).toEqual({ kind: "relative", value: 1 });
  });

  const rejected: [string, unknown, string, RegExp][] = [
    ["missing reason", { absolute: 1e-9 }, UNIT, /reason is missing$/],
    ["reason empty after trimming", { absolute: 1e-9, reason: " \t\n " }, UNIT, /reason is empty$/],
    ["reason longer than 500 characters", { absolute: 1e-9, reason: "r".repeat(501) }, UNIT, /reason is longer than 500 characters/],
    ["value 0", { absolute: 0, reason: "r" }, UNIT, /must be a finite number greater than 0/],
    ["negative value", { relative: -1e-9, reason: "r" }, UNIT, /must be a finite number greater than 0/],
    ["non-numeric value", { absolute: "1e-9", reason: "r" }, UNIT, /must be a finite number greater than 0/],
    ["relative value above 1", { relative: 1.0000001, reason: "r" }, UNIT, /relative tolerance must not be greater than 1/],
    ["both absolute and relative", { absolute: 1e-9, relative: 1e-9, reason: "r" }, UNIT, /both an absolute and a relative/],
    ["Unit not in the run", { absolute: 1e-9, reason: "r" }, "src/other.py#f", /matches no Unit in the run$/],
  ];

  it.each(rejected)("rejects %s before any Differ options exist, naming the Unit", (_rule, tolerance, id, message) => {
    const raw = { floatTolerance: { [id]: tolerance } };
    const r = resolveRunConfig(raw, configOpts);
    expect(r.ok).toBe(false);
    const lines = r.ok ? [] : r.issues.map(formatIssue);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`Unit ${id}`);
    expect(lines[0]).toMatch(message);
    expect(() => options(raw)).toThrow(ConfigError);
  });

  it("rejects non-finite values (JSON cannot carry them, but a parsed config object can)", () => {
    for (const v of [Infinity, NaN]) {
      const r = resolveRunConfig({ floatTolerance: { [UNIT]: { absolute: v, reason: "r" } } }, configOpts);
      expect(r.ok).toBe(false);
    }
  });
});

describe("Differ: stdout and errors (Requirements 5.2, 9.2, 9.5)", () => {
  it("counts CRLF stdout equal to the same LF stdout", () => {
    expect(run(ret(int(1), "total: 3\r\nok\r\n"), ret(int(1), "total: 3\nok\n"))).toBeUndefined();
    expect(run(ret(int(1), "total: 3\r\n"), ret(int(1), "total: 3\r"))).toMatchObject({ kind: "value", fields: ["stdout"] });
  });

  it("reports a source error kind with no Error_Map entry as unmapped error", () => {
    const d = run(thr("KeyError", "'k'"), thr("error ErrInvalid", "missing k"))!;
    expect(d.kind).toBe("unmapped error");
    expect(d.detail?.error).toMatchObject({ sourceKind: "KeyError", expectedTargetKind: "none", targetKind: "error ErrInvalid" });
  });

  it("matches Error_Map source kinds by exact type name", () => {
    expect(run(thr("ValueError"), thr("error ErrInvalid"))).toBeUndefined();
    expect(run(thr("valueerror"), thr("error ErrInvalid"))?.kind).toBe("unmapped error");
  });

  it("reports a throw ported as a return as outcome", () => {
    expect(run(thr("ValueError"), ret(int(0)))?.kind).toBe("outcome");
  });
});
