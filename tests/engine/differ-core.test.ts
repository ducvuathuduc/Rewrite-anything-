// Focused tests for the Differ (task 8.1; Requirements 5.2, 5.3, 5.10, 8.9, 9.2-9.7, 36.2).
// The full example suite is task 8.2 (tests/engine/differ.test.ts).

import { describe, expect, it } from "vitest";
import { float, int, list, str, type Canonical } from "../../src/engine/canonical.js";
import { type CaseComparison, type DifferOptions, compareCase, compareCases } from "../../src/engine/differ.js";
import type { Observation, ObservationView } from "../../src/engine/types.js";

const opts: DifferOptions = {
  errorMap: [
    { source: "RangeError", target: "panic ErrRange" },
    { source: "TypeError", target: "panic ErrType" },
    { source: "timeout", target: "timeout" },
  ],
  policy: {},
  messageMatching: false,
};

const ret = (value: Canonical, stdout = ""): Observation => ({ kind: "return", value, stdout, mutated: [] });
const thr = (kind: string, message = "m", stdout = ""): Observation => ({ kind: "throw", error: { kind, message }, stdout, mutated: [] });
const cmp = (source: Observation, target: ObservationView, o: DifferOptions = opts, args: Canonical[] = [int(1)]): CaseComparison => ({
  case: args,
  origin: "generated",
  zone: "UTC",
  locale: "en-US",
  source,
  target,
});

describe("Differ", () => {
  it("prints differing floats in Trace_Codec text (Requirement 8.9)", () => {
    const d = compareCase(cmp(ret(float(0.3)), ret(float(0.1 + 0.2))), opts)!;
    expect(d.kind).toBe("value");
    expect(d.fields).toEqual(["value"]);
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"float","v":"0.3"}', targetText: '{"t":"float","v":"0.30000000000000004"}' });
    const z = compareCase(cmp(ret(float(-0)), ret(float(0))), opts)!;
    expect(z.detail?.value?.sourceText).toBe('{"t":"float","v":"-0"}');
  });

  it("reports type for int 1 vs float 1.0 naming both types", () => {
    const d = compareCase(cmp(ret(int(1)), ret(float(1))), opts)!;
    expect(d.kind).toBe("type");
    expect(d.detail?.value).toMatchObject({ sourceType: "int", targetType: "float" });
  });

  it("reports overflow naming the source value and target type", () => {
    const o: DifferOptions = { ...opts, policy: { intBounds: { min: -(2n ** 63n), max: 2n ** 63n - 1n, targetType: "int64" } } };
    const d = compareCase(cmp(ret(int(2n ** 63n)), ret(int(-(2n ** 63n)))), o)!;
    expect(d.kind).toBe("overflow");
    expect(d.detail?.value).toMatchObject({ sourceText: '{"t":"int","v":"9223372036854775808"}', targetIntType: "int64" });
  });

  it("orders outcome before everything else", () => {
    const d = compareCase(cmp(thr("Nope"), ret(int(1), "x")), opts)!;
    expect(d.kind).toBe("outcome");
    expect(d.fields).toEqual(["outcome", "stdout"]);
    expect(d.detail?.error).toEqual({ sourceKind: "Nope", expectedTargetKind: "none", targetOutcome: "return", targetKind: "none", sourceMessage: "m" });
  });

  it("orders unmapped error, then error kind, then error message", () => {
    expect(compareCase(cmp(thr("KeyError"), thr("panic ErrRange")), opts)?.kind).toBe("unmapped error");
    expect(compareCase(cmp(thr("RangeError"), thr("panic ErrType")), opts)?.kind).toBe("error kind");
    const msg = cmp(thr("RangeError", "bad"), thr("panic ErrRange", "Bad"));
    expect(compareCase(msg, opts)).toBeUndefined();
    const d = compareCase(msg, { ...opts, messageMatching: true })!;
    expect(d.kind).toBe("error message");
    expect(d.detail?.error).toMatchObject({ expectedTargetKind: "panic ErrRange", sourceMessage: "bad", targetMessage: "Bad" });
  });

  it("treats timeout as mapped to timeout", () => {
    expect(compareCase(cmp(thr("timeout"), thr("timeout")), opts)).toBeUndefined();
  });

  it("compares stdout after CRLF to LF only", () => {
    expect(compareCase(cmp(ret(int(1), "a\r\nb\n"), ret(int(1), "a\nb\n")), opts)).toBeUndefined();
    const d = compareCase(cmp(ret(int(1), "a\n"), ret(int(1), "a\n ")), opts)!;
    expect(d).toMatchObject({ kind: "value", fields: ["stdout"] });
  });

  it("counts a missing target Observation as an outcome Divergence (Requirement 5.10)", () => {
    const d = compareCase(cmp(ret(int(1)), { kind: "missing", reason: "child exited 1 without an outcome" }), opts)!;
    expect(d.kind).toBe("outcome");
    expect(d.target).toEqual({ kind: "missing", reason: "child exited 1 without an outcome" });
  });

  it("compares mutable-argument post state under the policy, whatever the outcome", () => {
    const src: Observation = { ...ret(int(0)), mutated: [{ position: 0, name: "xs", value: list([float(1)]) }] };
    const tgt: Observation = { ...ret(int(0)), mutated: [{ position: 0, name: "xs", value: list([float(-1)]) }] };
    const d = compareCase(cmp(src, tgt, opts, [list([float(0)])]), opts)!;
    expect(d).toMatchObject({ kind: "mutation", fields: ["mutated[0]"] });
    expect(d.detail?.mutated).toEqual([{ position: 0, name: "xs", pre: list([float(0)]), source: list([float(1)]), target: list([float(-1)]) }]);
  });

  it("compares every Case and returns one Divergence per diverging Case", () => {
    const ds = compareCases(
      [cmp(ret(str("a")), ret(str("b"))), cmp(ret(int(1)), ret(int(1))), cmp(thr("RangeError"), ret(int(1), "x"))],
      opts,
    );
    expect(ds.map((d) => d.kind)).toEqual(["value", "outcome"]);
  });
});
