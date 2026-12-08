// Focused tests for the Numeric_Policy (task 8.1; Requirements 8.1-8.5, 8.8).
// The full Differ example suite is task 8.2 (tests/engine/differ.test.ts).

import { describe, expect, it } from "vitest";
import { decimal, float, int, list, map, set, str, type Canonical } from "../../src/engine/canonical.js";
import { type NumericPolicy, diffValues, intBoundsFromTypeMap, normalizeDecimal } from "../../src/engine/numeric-policy.js";

const exact: NumericPolicy = {};
const abs: NumericPolicy = { tolerance: { kind: "absolute", value: 1e-9 } };
const rel: NumericPolicy = { tolerance: { kind: "relative", value: 1e-6 } };
const int64 = intBoundsFromTypeMap([
  { canonical: "int", source: "number", target: "int64", targetIntRange: { min: "-9223372036854775808", max: "9223372036854775807" } },
])!;
const kind = (s: Canonical, t: Canonical, p: NumericPolicy = exact) => diffValues(s, t, p)?.kind;

describe("exact mode", () => {
  it("compares floats as exact binary64", () => {
    expect(kind(float(0.3), float(0.1 + 0.2))).toBe("value");
    expect(kind(float(0.3), float(0.3))).toBeUndefined();
    expect(kind(float(NaN), float(NaN))).toBeUndefined();
    expect(kind(float(-0), float(0))).toBe("value");
    expect(kind(float(Infinity), float(-Infinity))).toBe("value");
    expect(kind(float(Infinity), float(1.7976931348623157e308))).toBe("value");
  });

  it("compares integers exactly beyond 2^53", () => {
    expect(kind(int(9007199254740993n), int(9007199254740992n))).toBe("value");
    expect(kind(int(9007199254740993n), int(9007199254740993n))).toBeUndefined();
  });

  it("normalises decimals keeping the sign (Requirement 8.2)", () => {
    expect(normalizeDecimal("1.50")).toBe("1.5");
    expect(normalizeDecimal("2.0")).toBe("2");
    expect(normalizeDecimal("100")).toBe("100");
    expect(kind(decimal("1.50"), decimal("1.5"))).toBeUndefined();
    expect(kind(decimal("2.0"), decimal("2"))).toBeUndefined();
    expect(kind(decimal("1.5"), decimal("1.50001"))).toBe("value");
    expect(kind(decimal("-0"), decimal("0"))).toBe("value");
  });

  it("reports mixed types at the same position as type (Requirement 8.3)", () => {
    expect(diffValues(int(1), float(1), exact)).toMatchObject({ kind: "type", path: "value" });
    expect(kind(decimal("2.5"), float(2.5))).toBe("type");
    expect(diffValues(list([int(1), int(2)]), list([int(1), float(2)]), exact)?.path).toBe("value[1]");
  });

  it("compares inside sets and maps regardless of order", () => {
    expect(kind(set([int(1), decimal("2.50")]), set([decimal("2.5"), int(1)]))).toBeUndefined();
    expect(kind(map([[str("a"), float(-0)]]), map([[str("a"), float(0)]]))).toBe("value");
    expect(kind(set([int(1)]), set([int(1), int(2)]))).toBe("value");
  });
});

describe("declared tolerance (Requirement 8.5)", () => {
  it("folds finite floats and -0/+0", () => {
    expect(kind(float(0.3), float(0.1 + 0.2), abs)).toBeUndefined();
    expect(kind(float(1), float(1.1), abs)).toBe("value");
    expect(kind(float(1e12), float(1e12 + 1), rel)).toBeUndefined();
    expect(kind(float(-0), float(0), abs)).toBeUndefined();
  });

  it("keeps NaN and infinity rules and exact ints and decimals", () => {
    expect(kind(float(NaN), float(1), abs)).toBe("value");
    expect(kind(float(NaN), float(NaN), abs)).toBeUndefined();
    expect(kind(float(Infinity), float(1.7976931348623157e308), rel)).toBe("value");
    expect(kind(int(1), int(2), { tolerance: { kind: "absolute", value: 5 } })).toBe("value");
    expect(kind(decimal("1.0000000001"), decimal("1"), abs)).toBe("value");
  });

  it("matches set members one to one when sorted pairing misses", () => {
    // Sorted pairing gives ([0,5] vs [0,0]) and ([1e-10,0] vs [2e-10,5]); the one-to-one match is crossed.
    const s = set([list([float(0), float(5)]), list([float(1e-10), float(0)])]);
    const t = set([list([float(2e-10), float(5)]), list([float(0), float(0)])]);
    expect(kind(s, t, abs)).toBeUndefined();
    expect(kind(s, t, exact)).toBe("value");
  });
});

describe("overflow (Requirement 8.8)", () => {
  const p: NumericPolicy = { intBounds: int64 };
  it("reports a source int outside the target range unless the target equals it", () => {
    const big = int(9223372036854775808n);
    expect(diffValues(big, int(-9223372036854775808n), p)).toMatchObject({ kind: "overflow", source: big });
    expect(kind(big, float(9223372036854775808), p)).toBe("overflow");
    expect(kind(big, int(9223372036854775808n), p)).toBeUndefined();
    expect(kind(int(9223372036854775807n), int(9223372036854775807n), p)).toBeUndefined();
  });

  it("prefers overflow over type and value elsewhere in the value", () => {
    const s = list([int(1), int(-9223372036854775809n)]);
    const t = list([float(1), int(0)]);
    expect(diffValues(s, t, p)).toMatchObject({ kind: "overflow", path: "value[1]" });
  });

  it("has no bounds for an unbounded target", () => {
    expect(intBoundsFromTypeMap([{ canonical: "int", source: "int", target: "big.Int", targetIntRange: "unbounded" }])).toBeUndefined();
  });
});
