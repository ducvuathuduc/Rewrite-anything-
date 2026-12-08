import { describe, expect, it } from "vitest";
import { ambiguitySignals, buildCompositeRows, compositeDifficulty, countComposite, rankRefuseCandidates } from "../src/sie/composite.js";
import type { FunctionUnit } from "../src/types.js";

function unit(over: Partial<FunctionUnit> & { name: string }): FunctionUnit {
  return {
    name: over.name,
    sourcePath: `pkgs/core/src/${over.name}`,
    sourceLines: over.sourceLines ?? 10,
    testLines: over.testLines ?? 10,
    internalDeps: over.internalDeps ?? [],
    externalDeps: [],
    callers: [],
    difficulty: "pending",
  };
}

describe("compositeDifficulty — plan-metrics boundaries", () => {
  it("trivial: small, no deps", () => {
    expect(compositeDifficulty(unit({ name: "isValid", sourceLines: 37, testLines: 24, internalDeps: ["isDate", "toDate"] }))).toBe("medium"); // 2 deps → medium
    expect(compositeDifficulty(unit({ name: "tiny", sourceLines: 12, testLines: 8 }))).toBe("trivial");
  });
  it("medium: any internal dep, or >=50 source lines, or >=100 test lines", () => {
    expect(compositeDifficulty(unit({ name: "a", sourceLines: 60, testLines: 10 }))).toBe("medium");
    expect(compositeDifficulty(unit({ name: "b", sourceLines: 10, testLines: 120 }))).toBe("medium");
    expect(compositeDifficulty(unit({ name: "c", sourceLines: 10, testLines: 10, internalDeps: ["x"] }))).toBe("medium");
  });
  it("hard: >=200 source lines, or >=5 deps, or >=500 test lines", () => {
    expect(compositeDifficulty(unit({ name: "format", sourceLines: 452, testLines: 2554 }))).toBe("hard");
    expect(compositeDifficulty(unit({ name: "d", sourceLines: 10, testLines: 10, internalDeps: ["a", "b", "c", "d", "e"] }))).toBe("hard");
    expect(compositeDifficulty(unit({ name: "e", sourceLines: 10, testLines: 600 }))).toBe("hard");
  });
});

describe("ambiguitySignals — source-text heuristics", () => {
  it("clock: Date.now() or no-arg new Date()", () => {
    expect(ambiguitySignals("endOfToday", "const now = Date.now();")).toContain("clock");
    expect(ambiguitySignals("endOfToday", "const d = new Date();")).toContain("clock");
    expect(ambiguitySignals("isValid", "return new Date(value).getTime();")).not.toContain("clock");
  });
  it("lenient-parse: parse-family names or 'lenient' in source", () => {
    expect(ambiguitySignals("parse", "export function parse() {}")).toContain("lenient-parse");
    expect(ambiguitySignals("parseISO", "export function parseISO() {}")).toContain("lenient-parse");
    expect(ambiguitySignals("other", "// lenient mode flag")).toContain("lenient-parse");
    expect(ambiguitySignals("isValid", "return isDate(x);")).not.toContain("lenient-parse");
  });
  it("locale: options.locale or locale.* references", () => {
    expect(ambiguitySignals("format", "const loc = options?.locale ?? defaultLocale;")).toContain("locale");
    expect(ambiguitySignals("format", "locale.localize.day(0)")).toContain("locale");
    expect(ambiguitySignals("isValid", "return isDate(x);")).not.toContain("locale");
  });
});

describe("rankRefuseCandidates — composite ordering", () => {
  it("ranks parse (2 signals, 536 lines) above endOfToday (1 signal, small)", () => {
    const rows = [
      { functionName: "endOfToday", difficulty: "trivial" as const, ambiguitySignals: ["clock" as const], ambiguityScore: 1, sourceLines: 20, internalDeps: 0, testLines: 30 },
      { functionName: "parse", difficulty: "hard" as const, ambiguitySignals: ["lenient-parse" as const, "locale" as const], ambiguityScore: 2, sourceLines: 536, internalDeps: 3, testLines: 2554 },
      { functionName: "isValid", difficulty: "medium" as const, ambiguitySignals: [] as never[], ambiguityScore: 0, sourceLines: 37, internalDeps: 2, testLines: 24 },
    ];
    const ranked = rankRefuseCandidates(rows);
    expect(ranked.map((r) => r.functionName)).toEqual(["parse", "endOfToday"]);
  });
  it("countComposite sums to the row count", () => {
    const rows = buildCompositeRows(
      { functions: [unit({ name: "tiny" }), unit({ name: "format", sourceLines: 452, testLines: 2554 })], ambiguous: [] } as never,
      "/nonexistent-source-dir",
    );
    expect(countComposite(rows)).toEqual({ trivial: 1, medium: 0, hard: 1, ambiguous: 0 });
  });
});
