import { describe, expect, it } from "vitest";
import {
  type Canonical,
  bool,
  bytes,
  canonicalEquals,
  compareArgsSize,
  compareCanonical,
  compareSize,
  datetime,
  decimal,
  float,
  floatText,
  int,
  list,
  map,
  nul,
  parseFloatText,
  set,
  sortedEntries,
  sortedMembers,
  str,
  undef,
} from "../src/engine/canonical.js";

// Task 3.1: Canonical_Value equality, size order and float text
// (Requirements 4.5, 4.7, 8.9).

const eq = (a: Canonical, b: Canonical) => canonicalEquals(a, b);

describe("floatText (Requirement 8.9)", () => {
  it("prints special values and -0", () => {
    expect(floatText(NaN)).toBe("nan");
    expect(floatText(Infinity)).toBe("inf");
    expect(floatText(-Infinity)).toBe("-inf");
    expect(floatText(-0)).toBe("-0");
    expect(floatText(0)).toBe("0");
  });

  it("prints the shortest round-trip decimal", () => {
    expect(floatText(0.1)).toBe("0.1");
    expect(floatText(0.1 + 0.2)).toBe("0.30000000000000004");
    expect(floatText(5e-324)).toBe("5e-324");
    expect(floatText(1.7976931348623157e308)).toBe("1.7976931348623157e308");
    expect(floatText(1e21)).toBe("1e21");
    expect(floatText(2.675)).toBe("2.675");
  });

  it("gives different text to floats one bit apart", () => {
    const next = 1 + Number.EPSILON;
    expect(floatText(1)).not.toBe(floatText(next));
  });

  it("round-trips through parseFloatText", () => {
    const values = [0, -0, NaN, Infinity, -Infinity, 5e-324, -5e-324, 0.1, 1 + Number.EPSILON, 1e21, -2.5, 2 ** 53 + 2];
    for (const n of values) {
      expect(Object.is(parseFloatText(floatText(n)), n)).toBe(true);
    }
  });

  it("rejects text that is not float text", () => {
    for (const s of ["", " 1", "NaN", "Infinity", "0x10", "1e400", "+1", "1."]) {
      expect(parseFloatText(s)).toBeUndefined();
    }
  });
});

describe("canonicalEquals (Requirement 4.5)", () => {
  it("treats every NaN as equal and keeps -0, +Infinity and -Infinity apart", () => {
    expect(eq(float(NaN), float(0 / 0))).toBe(true);
    expect(eq(float(-0), float(0))).toBe(false);
    expect(eq(float(Infinity), float(-Infinity))).toBe(false);
    expect(eq(float(Infinity), float(Infinity))).toBe(true);
    expect(eq(float(0.3), float(0.1 + 0.2))).toBe(false);
  });

  it("compares integers exactly past 2^53", () => {
    expect(eq(int(2n ** 53n + 1n), int(2n ** 53n))).toBe(false);
    expect(eq(int("-9223372036854775809"), int(-(2n ** 63n) - 1n))).toBe(true);
    expect(eq(int(2n ** 64n), int("18446744073709551616"))).toBe(true);
    expect(() => int(2 ** 53)).toThrow(RangeError);
  });

  it("compares strings code point by code point and keeps lone surrogates", () => {
    expect(eq(str("\uD800"), str("\uD800"))).toBe(true);
    expect(eq(str("\uD800"), str("\uDC00"))).toBe(false);
    expect(eq(str("\uD800\uDC00"), str("\u{10000}"))).toBe(true);
    expect(eq(str("\u00E9"), str("e\u0301"))).toBe(false);
  });

  it("compares decimals as exact digit strings", () => {
    expect(eq(decimal("1.10"), decimal("1.1"))).toBe(false);
    expect(eq(decimal("-0"), decimal("0"))).toBe(false);
    expect(eq(decimal("12.5"), decimal("12.5"))).toBe(true);
  });

  it("compares datetimes in ms and zone name, absent zone distinct from any zone", () => {
    expect(eq(datetime(0), datetime(0n))).toBe(true);
    expect(eq(datetime(0), datetime(0, "UTC"))).toBe(false);
    expect(eq(datetime(0, "UTC"), datetime(0, "Europe/Berlin"))).toBe(false);
    expect(eq(datetime(-1, "UTC"), datetime(0, "UTC"))).toBe(false);
  });

  it("keeps list order and ignores map and set order", () => {
    expect(eq(list([int(1), int(2)]), list([int(2), int(1)]))).toBe(false);
    expect(eq(set([int(1), str("a"), float(NaN)]), set([float(NaN), str("a"), int(1)]))).toBe(true);
    expect(eq(map([[str("a"), int(1)], [str("b"), int(2)]]), map([[str("b"), int(2)], [str("a"), int(1)]]))).toBe(true);
    expect(eq(map([[str("a"), int(1)]]), map([[str("a"), int(2)]]))).toBe(false);
    const nestedA = map([[str("k"), set([list([int(1), int(2)]), nul])]]);
    const nestedB = map([[str("k"), set([nul, list([int(1), int(2)])])]]);
    expect(eq(nestedA, nestedB)).toBe(true);
  });

  it("compares bytes by content", () => {
    expect(eq(bytes(new Uint8Array([1, 2])), bytes(new Uint8Array([1, 2])))).toBe(true);
    expect(eq(bytes(new Uint8Array([1, 2])), bytes(new Uint8Array([2, 1])))).toBe(false);
  });

  it("keeps the Requirement 4.7 pairs distinct", () => {
    expect(eq(nul, undef)).toBe(false);
    expect(eq(float(1), int(1))).toBe(false);
    expect(eq(str(""), bytes(new Uint8Array()))).toBe(false);
    expect(eq(list([]), set([]))).toBe(false);
    expect(eq(list([int(1)]), set([int(1)]))).toBe(false);
    expect(eq(bool(false), nul)).toBe(false);
  });

  it("throws on a malformed payload instead of guessing", () => {
    expect(() => eq({ t: "float", v: "NaN" }, float(NaN))).toThrow(TypeError);
    expect(() => eq({ t: "int", v: "1.5" }, int(1))).toThrow(TypeError);
  });
});

describe("compareCanonical", () => {
  const sample: Canonical[] = [
    nul,
    undef,
    bool(true),
    int(-3),
    int(2n ** 70n),
    float(-0),
    float(0),
    float(NaN),
    decimal("1.10"),
    str("\uD800"),
    str("a"),
    bytes(new Uint8Array([0])),
    datetime(5, "UTC"),
    list([int(1)]),
    set([int(1), int(2)]),
    map([[int(1), str("x")]]),
  ];

  it("returns 0 exactly when the values are equal and is antisymmetric", () => {
    for (const a of sample) {
      for (const b of sample) {
        const d = compareCanonical(a, b);
        expect(d === 0).toBe(a === b);
        expect(Math.sign(compareCanonical(b, a)) + Math.sign(d)).toBe(0);
      }
    }
  });

  it("sorts set members and map entries the same way whatever the input order", () => {
    const members = [str("b"), int(2), float(-0), nul, float(0)];
    const reversed = [...members].reverse();
    expect(sortedMembers(members)).toEqual(sortedMembers(reversed));
    expect(sortedMembers(members).map((c) => c.t)).toEqual(["null", "int", "float", "float", "str"]);
    const entries: [Canonical, Canonical][] = [
      [str("z"), int(1)],
      [str("a"), int(2)],
    ];
    expect(sortedEntries(entries)[0][0]).toEqual(str("a"));
    expect(entries[0][0]).toEqual(str("z"));
  });
});

describe("compareSize (shrinker order, Requirement 7.7)", () => {
  const ascending = (values: Canonical[]) => {
    for (let i = 1; i < values.length; i++) {
      expect(compareSize(values[i - 1], values[i])).toBe(-1);
    }
  };

  it("orders integers and floats by distance from 0", () => {
    ascending([int(0), int(1), int(-1), int(2), int(2n ** 64n)]);
    ascending([float(0), float(-0), float(0.5), float(-0.5), float(1), float(Infinity), float(-Infinity), float(NaN)]);
  });

  it("orders strings by code-point length and collections by member count", () => {
    ascending([str(""), str("\u{1F600}"), str("ab")]);
    ascending([bytes(new Uint8Array()), bytes(new Uint8Array([9])), bytes(new Uint8Array([0, 0]))]);
    ascending([list([]), list([int(5)]), list([int(0), int(0)])]);
    ascending([set([]), set([int(9)]), set([int(0), int(1)])]);
    ascending([map([]), map([[int(9), int(9)]]), map([[int(0), int(0)], [int(1), int(0)]])]);
  });

  it("orders same-length lists by their members' sizes", () => {
    expect(compareSize(list([int(0), int(7)]), list([int(1), int(0)]))).toBe(-1);
  });

  it("returns 0 only for equal values", () => {
    expect(compareSize(set([int(1), int(2)]), set([int(2), int(1)]))).toBe(0);
    expect(compareSize(float(NaN), float(NaN))).toBe(0);
    expect(compareSize(int(1), int(-1))).not.toBe(0);
    expect(compareSize(str("ab"), str("ba"))).not.toBe(0);
  });

  it("compares argument tuples by arity, then argument by argument", () => {
    expect(compareArgsSize([int(5)], [int(0), int(0)])).toBe(-1);
    expect(compareArgsSize([int(0), str("long")], [int(1), str("")])).toBe(-1);
    expect(compareArgsSize([int(3), str("")], [int(3), str("")])).toBe(0);
  });
});
