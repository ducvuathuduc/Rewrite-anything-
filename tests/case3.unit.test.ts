import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  isCase3Skipped,
  rankCase3Candidates,
  refusalReason,
  selectCase3,
  selectCase3FromRows,
  type Case3Selection,
} from "../src/sie/case3.js";
import type { CompositeRow } from "../src/sie/composite.js";
import type { FunctionUnit, MigrationPlan } from "../src/types.js";

function row(functionName: string, ambiguityScore: number, sourceLines: number): CompositeRow {
  const all = ["clock", "lenient-parse", "locale"] as const;
  return {
    functionName,
    difficulty: "medium",
    ambiguitySignals: all.slice(0, ambiguityScore),
    ambiguityScore,
    sourceLines,
    internalDeps: 0,
    testLines: 0,
  };
}

function unit(name: string, sourceLines: number): FunctionUnit {
  return { name, sourcePath: `src/${name}`, sourceLines, testLines: 10, internalDeps: [], externalDeps: [], callers: [], difficulty: "pending" };
}

function plan(functions: FunctionUnit[]): MigrationPlan {
  return { repo: "test", commitSha: "0", module: "m", generatedAt: "fixed", functions, order: functions.map((f) => f.name), ambiguous: [] };
}

const asSelection = (r: ReturnType<typeof selectCase3FromRows>): Case3Selection => {
  if (isCase3Skipped(r)) throw new Error(`unexpected skip: ${r.reason}`);
  return r;
};

describe("rankCase3Candidates", () => {
  it("drops score 0, ranks score desc, then lines desc, then plan order", () => {
    const rows = [row("z0", 0, 999), row("a1", 1, 50), row("b2", 2, 10), row("c2", 2, 40), row("d2", 2, 40), row("e1", 1, 50)];
    expect(rankCase3Candidates(rows).map((r) => r.functionName)).toEqual(["c2", "d2", "b2", "a1", "e1"]);
  });
});

describe("selectCase3FromRows", () => {
  const stored = [
    { functionName: "parse", label: "medium" as const, confidence: 0.87 },
    { functionName: "endOfToday", label: "ambiguous" as const, confidence: 0.48 },
  ];

  it("picks the top composite row and attaches the stored SIE label and score unchanged", () => {
    const s = asSelection(selectCase3FromRows([row("endOfToday", 1, 20), row("parse", 3, 536)], stored));
    expect(s).toEqual({
      functionName: "parse",
      ambiguityScore: 3,
      ambiguitySignals: ["clock", "lenient-parse", "locale"],
      sourceLines: 536,
      source: "Composite_Signal heuristic",
      sieClassifierLabel: "medium",
      sieClassifierScore: 0.87,
    });
    expect("overrideValue" in s).toBe(false);
  });

  it("records 'not available' when the stored results lack the function", () => {
    const s = asSelection(selectCase3FromRows([row("parse", 3, 536)], []));
    expect(s.sieClassifierLabel).toBe("not available");
    expect(s.sieClassifierScore).toBe("not available");
  });

  it("skips with a reason when no candidate and no override", () => {
    const r = selectCase3FromRows([row("a", 0, 10)], stored);
    expect(isCase3Skipped(r)).toBe(true);
    if (isCase3Skipped(r)) expect(r.reason).toMatch(/no refuse candidate/);
  });

  it("override sets source and overrideValue only; SIE fields stay the stored values", () => {
    const s = asSelection(selectCase3FromRows([row("parse", 3, 536)], stored, "ambiguous"));
    expect(s.source).toBe("operator override");
    expect(s.overrideValue).toBe("ambiguous");
    expect(s.sieClassifierLabel).toBe("medium");
    expect(s.ambiguityScore).toBe(3);
  });

  it("override with no ranked candidate falls back to the first plan function", () => {
    const s = asSelection(selectCase3FromRows([row("a", 0, 10), row("b", 0, 99)], [], "hard"));
    expect(s.functionName).toBe("a");
    expect(s.source).toBe("operator override");
  });
});

describe("refusalReason", () => {
  it("names the composite source and does not mention the SIE classifier when its label is not ambiguous", () => {
    const s = asSelection(selectCase3FromRows([row("parse", 3, 536)], [{ functionName: "parse", label: "medium", confidence: 0.87 }]));
    const reason = refusalReason(s);
    expect(reason).toContain("Composite_Signal heuristic");
    expect(reason).not.toMatch(/SIE/i);
  });

  it("mentions the SIE classifier when its stored label is ambiguous", () => {
    const s = asSelection(selectCase3FromRows([row("endOfToday", 1, 20)], [{ functionName: "endOfToday", label: "ambiguous", confidence: 0.48 }]));
    expect(refusalReason(s)).toMatch(/SIE classifier label is also "ambiguous" \(score 0\.48\)/);
  });

  it("names the operator override and its value", () => {
    const s = asSelection(selectCase3FromRows([row("parse", 3, 536)], [], "ambiguous"));
    const reason = refusalReason(s);
    expect(reason).toContain("operator override");
    expect(reason).toContain("--difficulty ambiguous");
    expect(reason).not.toMatch(/SIE/i);
  });
});

describe("selectCase3 on source files", () => {
  const dir = mkdtempSync(join(tmpdir(), "case3-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const write = (name: string, src: string) => {
    mkdirSync(join(dir, name), { recursive: true });
    writeFileSync(join(dir, name, "index.ts"), src);
  };
  write("plain", "export function plain(n: number) { return n * 2; }\n");
  write("now", "export function now() { return Date.now(); }\n");
  write("parse", "export function parse(s: string, options?: { locale?: unknown }) { const d = new Date(); return options?.locale ? d : s; }\n");

  it("is deterministic and picks the highest-signal function", () => {
    const p = plan([unit("plain", 5), unit("now", 3), unit("parse", 536)]);
    const first = selectCase3(p, dir, []);
    const second = selectCase3(p, dir, []);
    expect(second).toEqual(first);
    const s = asSelection(first);
    expect(s.functionName).toBe("parse");
    expect(s.ambiguitySignals).toEqual(["clock", "lenient-parse", "locale"]);
  });

  it("skips on the mini-src fixture, which has no ambiguity signals", () => {
    const p = plan([unit("alpha", 4), unit("beta", 4), unit("gamma", 6)]);
    expect(isCase3Skipped(selectCase3(p, join("tests", "fixtures", "mini-src"), []))).toBe(true);
  });
});
