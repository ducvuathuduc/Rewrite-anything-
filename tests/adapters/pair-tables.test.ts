// Per-pair Type_Map and Error_Map tests (task 13.2; Requirements 2.6, 9.1;
// design "Type_Map and Error_Map for the four P0 pairs").
//
// `default-registry.test.ts` checks that every registered pair has a full Type_Map
// and a timeout row. This file goes one level deeper: each of the four pair modules
// is checked row by row against the design's Data Models tables, the integer widths
// are checked as exact ranges, and the printed tables are parsed back so that every
// row appears with its source, target and width.

import { describe, expect, it } from "vitest";
import { CANONICAL_TAGS, type CanonicalTag } from "../../src/engine/canonical.js";
import { createRegistry } from "../../src/adapters/registry.js";
import { UNSUPPORTED, type AdapterPair, type ErrorMapRow, type TypeMapRow } from "../../src/adapters/types.js";
import { GO_INT64_RANGE, TS_SAFE_INT_RANGE } from "../../src/adapters/pairs/shared.js";
import { TS_GO_ERROR_MAP, TS_GO_PAIR, TS_GO_TYPE_MAP, tsGoPair } from "../../src/adapters/pairs/ts-go.js";
import { PY_GO_ERROR_MAP, PY_GO_PAIR, PY_GO_TYPE_MAP, pyGoPair } from "../../src/adapters/pairs/py-go.js";
import { JS_TS_ERROR_MAP, JS_TS_PAIR, JS_TS_TYPE_MAP, jsTsPair } from "../../src/adapters/pairs/js-ts.js";
import { PY_TS_ERROR_MAP, PY_TS_PAIR, PY_TS_TYPE_MAP, pyTsPair } from "../../src/adapters/pairs/py-ts.js";

const INT64_MIN = -(2n ** 63n);
const INT64_MAX = 2n ** 63n - 1n;
const TS_SAFE_MAX = 2n ** 53n - 1n;

interface PairCase {
  name: string;
  sourceLang: string;
  targetLang: string;
  make: () => AdapterPair;
  typeMap: readonly TypeMapRow[];
  errorMap: readonly ErrorMapRow[];
  /** Target type per Canonical_Value type, from the design Type_Map table. */
  targets: Record<CanonicalTag, string>;
  /** Source error kind -> target error kind, from the design Error_Map list. */
  errors: Record<string, string>;
  /** Expected inclusive integer width of the target "int" type. */
  intRange: { min: bigint; max: bigint };
}

const GO_TARGETS = {
  null: "nil",
  undefined: UNSUPPORTED,
  bool: "bool",
  int: "int64",
  float: "float64",
  str: "string",
  bytes: "[]byte",
  list: "[]T",
  map: "map[K]V",
  set: "map[T]struct{}",
  datetime: "time.Time",
} as const;

const TS_TARGETS = {
  null: "null",
  bool: "boolean",
  int: "number/bigint",
  float: "number",
  str: "string",
  bytes: "Uint8Array",
  list: "T[]",
  map: "Map<K, V>",
  set: "Set<T>",
  datetime: "Date (+ zone)",
  decimal: "string",
} as const;

const PAIRS: PairCase[] = [
  {
    name: "typescript->go",
    sourceLang: "typescript",
    targetLang: "go",
    make: tsGoPair,
    typeMap: TS_GO_TYPE_MAP,
    errorMap: TS_GO_ERROR_MAP,
    targets: { ...GO_TARGETS, decimal: "shopspring/decimal or string" },
    errors: { RangeError: "panic ErrRange", TypeError: "panic ErrType", Error: "error", timeout: "timeout" },
    intRange: { min: INT64_MIN, max: INT64_MAX },
  },
  {
    name: "python->go",
    sourceLang: "python",
    targetLang: "go",
    make: pyGoPair,
    typeMap: PY_GO_TYPE_MAP,
    errorMap: PY_GO_ERROR_MAP,
    targets: { ...GO_TARGETS, decimal: "string" },
    errors: {
      ValueError: "ErrValue",
      TypeError: "ErrType",
      KeyError: "ErrKey",
      ZeroDivisionError: "panic ErrDivByZero",
      timeout: "timeout",
    },
    intRange: { min: INT64_MIN, max: INT64_MAX },
  },
  {
    name: "javascript->typescript",
    sourceLang: "javascript",
    targetLang: "typescript",
    make: jsTsPair,
    typeMap: JS_TS_TYPE_MAP,
    errorMap: JS_TS_ERROR_MAP,
    targets: { ...TS_TARGETS, undefined: "undefined" },
    errors: { RangeError: "RangeError", TypeError: "TypeError", Error: "Error", timeout: "timeout" },
    intRange: { min: -TS_SAFE_MAX, max: TS_SAFE_MAX },
  },
  {
    name: "python->typescript",
    sourceLang: "python",
    targetLang: "typescript",
    make: pyTsPair,
    typeMap: PY_TS_TYPE_MAP,
    errorMap: PY_TS_ERROR_MAP,
    targets: { ...TS_TARGETS, undefined: UNSUPPORTED },
    errors: {
      ValueError: "RangeError",
      TypeError: "TypeError",
      KeyError: "KeyError",
      ZeroDivisionError: "RangeError",
      timeout: "timeout",
    },
    intRange: { min: -TS_SAFE_MAX, max: TS_SAFE_MAX },
  },
];

/** Splits a printed table line into its cells (columns are padded with two or more spaces). */
const cells = (line: string): string[] => line.trim().split(/\s{2,}/);

/** The data lines of the table that follows `title` in the printed tables (header and rule skipped). */
function tableLines(text: string, title: string): string[] {
  const lines = text.split("\n");
  const start = lines.indexOf(title);
  expect(start, `table "${title}" printed`).toBeGreaterThanOrEqual(0);
  const out: string[] = [];
  for (let i = start + 3; i < lines.length && lines[i] !== ""; i++) out.push(lines[i]);
  return out;
}

describe.each(PAIRS)("$name pair tables (task 13.2)", (pc) => {
  it("names the pair after its languages", () => {
    const p = pc.make();
    expect(p.pair).toBe(pc.name);
    expect(p.sourceLang).toBe(pc.sourceLang);
    expect(p.targetLang).toBe(pc.targetLang);
    expect(p.pair).toBe(`${p.sourceLang}->${p.targetLang}`);
  });

  it("has exactly one Type_Map row per Canonical_Value type, in CANONICAL_TAGS order", () => {
    const p = pc.make();
    expect(p.typeMap.map((r) => r.canonical)).toEqual([...CANONICAL_TAGS]);
    for (const row of p.typeMap) {
      expect(row.source.length, `source of ${row.canonical}`).toBeGreaterThan(0);
      expect(row.target.length, `target of ${row.canonical}`).toBeGreaterThan(0);
    }
  });

  it("maps every Canonical_Value type to the target type in the design table", () => {
    const p = pc.make();
    const byTag = Object.fromEntries(p.typeMap.map((r) => [r.canonical, r.target]));
    expect(byTag).toEqual(pc.targets);
  });

  it("gives the int row the target integer width and no other row a width", () => {
    const p = pc.make();
    for (const row of p.typeMap) {
      if (row.canonical !== "int") expect(row.targetIntRange, `width on ${row.canonical}`).toBeUndefined();
    }
    const int = p.typeMap.find((r) => r.canonical === "int")!;
    expect(int.target).not.toBe(UNSUPPORTED);
    const range = int.targetIntRange;
    expect(range).toBeDefined();
    expect(range).not.toBe("unbounded");
    if (range === undefined || range === "unbounded") return;
    expect(BigInt(range.min)).toBe(pc.intRange.min);
    expect(BigInt(range.max)).toBe(pc.intRange.max);
  });

  it("marks undefined unsupported on the source exactly when the source language has no undefined", () => {
    const p = pc.make();
    const row = p.typeMap.find((r) => r.canonical === "undefined")!;
    const jsFamily = pc.sourceLang === "javascript" || pc.sourceLang === "typescript";
    expect(row.source === UNSUPPORTED).toBe(!jsFamily);
  });

  it("has the design Error_Map, each source kind once, including timeout -> timeout", () => {
    const p = pc.make();
    const sources = p.errorMap.map((r) => r.source);
    expect(new Set(sources).size).toBe(sources.length);
    expect(Object.fromEntries(p.errorMap.map((r) => [r.source, r.target]))).toEqual(pc.errors);
    expect(p.errorMap).toContainEqual({ source: "timeout", target: "timeout" });
  });

  it("exports the same tables the factory returns, and each factory call returns fresh copies", () => {
    const a = pc.make();
    const b = pc.make();
    expect(a.typeMap).toEqual([...pc.typeMap]);
    expect(a.errorMap).toEqual([...pc.errorMap]);
    a.typeMap[0].target = "changed";
    a.errorMap[0].target = "changed";
    expect(b.typeMap[0].target).not.toBe("changed");
    expect(b.errorMap[0].target).not.toBe("changed");
    expect(pc.typeMap[0].target).not.toBe("changed");
    expect(pc.errorMap[0].target).not.toBe("changed");
  });

  it("passes registry validation on its own", () => {
    expect(() => createRegistry([pc.make()])).not.toThrow();
  });

  it("prints every Type_Map row with source, target and integer width", () => {
    const p = pc.make();
    const text = createRegistry([p]).tables(pc.name);
    expect(text.split("\n")[0]).toBe(`Language_Pair ${pc.name}`);
    const rows = tableLines(text, "Type_Map").map(cells);
    const expected = p.typeMap.map((r) => {
      const range = r.targetIntRange;
      const width = range === undefined ? [] : [range === "unbounded" ? "unbounded" : `${range.min}..${range.max}`];
      return [r.canonical, r.source, r.target, ...width];
    });
    expect(rows).toEqual(expected);
    const intRow = rows.find((r) => r[0] === "int")!;
    expect(intRow[3]).toBe(`${pc.intRange.min}..${pc.intRange.max}`);
  });

  it("prints every Error_Map row in order", () => {
    const p = pc.make();
    const text = createRegistry([p]).tables(pc.name);
    const rows = tableLines(text, "Error_Map").map(cells);
    expect(rows).toEqual(p.errorMap.map((r) => [r.source, r.target]));
    expect(rows).toContainEqual(["timeout", "timeout"]);
  });
});

describe("integer widths across pairs (task 13.2)", () => {
  it("Go targets use int64 and TypeScript targets use the safe-integer range", () => {
    expect(BigInt(GO_INT64_RANGE.min)).toBe(INT64_MIN);
    expect(BigInt(GO_INT64_RANGE.max)).toBe(INT64_MAX);
    expect(BigInt(TS_SAFE_INT_RANGE.min)).toBe(BigInt(Number.MIN_SAFE_INTEGER));
    expect(BigInt(TS_SAFE_INT_RANGE.max)).toBe(BigInt(Number.MAX_SAFE_INTEGER));
    for (const pc of PAIRS) {
      const int = pc.make().typeMap.find((r) => r.canonical === "int")!;
      expect(int.targetIntRange).toEqual(pc.targetLang === "go" ? GO_INT64_RANGE : TS_SAFE_INT_RANGE);
    }
  });

  it("covers the four P0 pairs, one case each", () => {
    expect(PAIRS.map((p) => p.name)).toEqual([TS_GO_PAIR, PY_GO_PAIR, JS_TS_PAIR, PY_TS_PAIR]);
  });
});
