import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  extractAnchors,
  numbersEqual,
  parsePublished,
  resolveField,
} from "../scripts/lib/numbers.js";

describe("parsePublished", () => {
  it("parses plain, grouped, decimal and unit-suffixed numbers", () => {
    expect(parsePublished("5")).toBe(5);
    expect(parsePublished("3,248")).toBe(3248);
    expect(parsePublished("1,234,567.5")).toBe(1234567.5);
    expect(parsePublished("120 ms")).toBe(120);
    expect(parsePublished("1.5s")).toBe(1.5);
    expect(parsePublished("12,000 tokens")).toBe(12000);
    expect(parsePublished("-3")).toBe(-3);
  });

  it("rejects other units, bad grouping and non-numbers", () => {
    for (const bad of ["", "abc", "5%", "$5", "1,2,3", "12,34", "5 min", "1.", ".5", "5 ms ms"]) {
      expect(parsePublished(bad)).toBeNull();
    }
  });
});

describe("numbersEqual", () => {
  it("compares README strings with JSON values numerically", () => {
    expect(numbersEqual("3,248", 3248)).toBe(true);
    expect(numbersEqual("120 ms", "120")).toBe(true);
    expect(numbersEqual("5", 6)).toBe(false);
    expect(numbersEqual("5", "five")).toBe(false);
    expect(numbersEqual("5", null)).toBe(false);
  });
});

describe("extractAnchors", () => {
  it("returns every anchor with its value and 1-based line", () => {
    const md = [
      "# Title",
      "Tests passed: 5<!--@isValid.with-sie.tests-passed-->/5",
      "| tokens | 3,248<!--@a.tokens--> | 120 ms<!--@a.time--> |",
      "Bold **7**<!--@b.count--> and none<!--@c.none-->",
      "```",
      "5<!--@in.code-->",
      "```",
    ].join("\n");
    expect(extractAnchors(md)).toEqual([
      { id: "isValid.with-sie.tests-passed", value: "5", line: 2 },
      { id: "a.tokens", value: "3,248", line: 3 },
      { id: "a.time", value: "120 ms", line: 3 },
      { id: "b.count", value: "7", line: 4 },
      { id: "c.none", value: "none", line: 4 },
    ]);
  });
});

describe("resolveField", () => {
  function evidenceDir(): string {
    const dir = mkdtempSync(join(tmpdir(), "evidence-"));
    mkdirSync(join(dir, "run-1"));
    writeFileSync(
      join(dir, "run-1", "results.json"),
      JSON.stringify({ verdict: { testsPassed: 5 }, functions: [{ tokens: 10 }, { tokens: 20 }] }),
    );
    writeFileSync(
      join(dir, "run-1", "audit.jsonl"),
      [
        { type: "run_start", detail: {} },
        { type: "verdict", detail: { testsPassed: 3 } },
        { type: "verdict", detail: { testsPassed: 4 } },
      ]
        .map((e) => JSON.stringify(e))
        .join("\n") + "\n",
    );
    return dir;
  }

  it("reads dotted paths and array items from JSON", () => {
    const dir = evidenceDir();
    expect(resolveField(dir, "run-1/results.json", "verdict.testsPassed")).toEqual({ ok: true, value: 5 });
    expect(resolveField(dir, "run-1/results.json", "functions[1].tokens")).toEqual({ ok: true, value: 20 });
  });

  it("selects the n-th event of a name in audit.jsonl, in either syntax", () => {
    const dir = evidenceDir();
    expect(resolveField(dir, "run-1/audit.jsonl", "verdict[1].detail.testsPassed")).toEqual({ ok: true, value: 4 });
    expect(resolveField(dir, "run-1/audit.jsonl#verdict[0]", "detail.testsPassed")).toEqual({ ok: true, value: 3 });
  });

  it("reports missing file, missing field, missing event and escaping paths", () => {
    const dir = evidenceDir();
    expect(resolveField(dir, "run-1/nope.json", "a")).toMatchObject({ ok: false, reason: "missing-file" });
    expect(resolveField(dir, "run-1/results.json", "verdict.nope")).toMatchObject({ ok: false, reason: "missing-field" });
    expect(resolveField(dir, "run-1/audit.jsonl", "verdict[2].detail")).toMatchObject({ ok: false, reason: "missing-field" });
    expect(resolveField(dir, "run-1/audit.jsonl", "detail.testsPassed")).toMatchObject({ ok: false, reason: "bad-path" });
    expect(resolveField(dir, "../outside.json", "a")).toMatchObject({ ok: false, reason: "bad-path" });
  });
});
