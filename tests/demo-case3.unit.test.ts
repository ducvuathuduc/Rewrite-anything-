import { mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { AuditLog } from "../src/audit.js";
import { blockedActionStep, loadStoredClassifyResults, runDemoCase3 } from "../src/demo.js";
import type { DemoCase3Deps } from "../src/demo.js";
import { Guard } from "../src/guard.js";
import { refusalReason, selectCase3FromRows } from "../src/sie/case3.js";
import type { Case3Selection, Case3Skipped } from "../src/sie/case3.js";
import type { CompositeRow } from "../src/sie/composite.js";
import type { FunctionUnit } from "../src/types.js";

// Task 7.2: demo Case 3 wiring (Requirements 4.1, 4.2, 4.3, 4.5, 4.6).

function row(functionName: string, ambiguityScore: number, sourceLines: number): CompositeRow {
  const all = ["clock", "lenient-parse", "locale"] as const;
  return { functionName, difficulty: "medium", ambiguitySignals: all.slice(0, ambiguityScore), ambiguityScore, sourceLines, internalDeps: 0, testLines: 0 };
}

const UNIT: FunctionUnit = { name: "parse", sourcePath: "src/parse", sourceLines: 536, testLines: 10, internalDeps: [], externalDeps: [], callers: [], difficulty: "pending" };

function setup(selection: Case3Selection | Case3Skipped) {
  const base = mkdtempSync(join(tmpdir(), "demo-case3-"));
  const outputDir = join(base, "case3-output");
  mkdirSync(outputDir);
  const auditPath = join(base, "audit.jsonl");
  const audit = new AuditLog(auditPath, "run-demo-case3-test");
  let calls = 0;
  const migrate = vi.fn(async () => {
    calls++;
    writeFileSync(join(outputDir, "parse.go"), "package datefns\n");
    return { runId: "run-demo-case3-test", functionName: "parse", arm: "without-sie" as const, status: "pass" as const };
  });
  const deps: DemoCase3Deps = { label: "mock LLM", audit, selection, outputDir, llmCalls: () => calls, findUnit: (n) => (n === "parse" ? UNIT : undefined), migrate };
  return { deps, migrate, outputDir, events: () => AuditLog.readAll(auditPath) };
}

const ROWS = [row("isValid", 0, 20), row("parse", 3, 536), row("format", 2, 600)];
const STORED = [{ functionName: "parse", label: "medium" as const, confidence: 0.97998046875 }];

describe("demo Case 3", () => {
  it("refuses the Composite_Signal pick with zero files and zero LLM calls, recording every selection field", async () => {
    const sel = selectCase3FromRows(ROWS, STORED) as Case3Selection;
    const { deps, migrate, outputDir, events } = setup(sel);
    const out = await runDemoCase3(deps);

    expect(out.status).toBe("refused");
    expect(migrate).not.toHaveBeenCalled();
    expect(readdirSync(outputDir)).toEqual([]);
    const refusal = events().find((e) => e.type === "refusal");
    expect(refusal?.detail).toMatchObject({
      functionName: "parse",
      ambiguityScore: 3,
      ambiguitySignals: ["clock", "lenient-parse", "locale"],
      sourceLines: 536,
      source: "Composite_Signal heuristic",
      sieClassifierLabel: "medium",
      sieClassifierScore: 0.97998046875,
      overrideValue: "none",
      reason: refusalReason(sel),
      outputFiles: 0,
      llmCalls: 0,
    });
    expect(String(refusal?.detail.reason)).not.toMatch(/SIE classifier/);
    expect(out.lines.join("\n")).toContain('source "Composite_Signal heuristic"');
    expect(out.lines.join("\n")).toContain('SIE classifier label "medium"');
  });

  it("--difficulty ambiguous refuses with source operator override and the value recorded", async () => {
    const sel = selectCase3FromRows(ROWS, [], "ambiguous") as Case3Selection;
    const { deps, migrate, events } = setup(sel);
    const out = await runDemoCase3(deps);

    expect(out.status).toBe("refused");
    expect(migrate).not.toHaveBeenCalled();
    expect(events().find((e) => e.type === "refusal")?.detail).toMatchObject({
      source: "operator override",
      overrideValue: "ambiguous",
      sieClassifierLabel: "not available",
      sieClassifierScore: "not available",
    });
  });

  it("--difficulty medium is not refused: the function is ported into Case 3's own directory", async () => {
    const sel = selectCase3FromRows(ROWS, STORED, "medium") as Case3Selection;
    const { deps, migrate, outputDir, events } = setup(sel);
    const out = await runDemoCase3(deps);

    expect(migrate).toHaveBeenCalledWith(UNIT, "medium");
    expect(out.status).toBe("pass");
    expect(readdirSync(outputDir)).toEqual(["parse.go"]);
    expect(events().some((e) => e.type === "refusal")).toBe(false);
    expect(out.lines.join("\n")).toContain("operator override --difficulty medium");
  });

  it("skips with the reason and writes nothing when no refuse candidate exists", async () => {
    const sel = selectCase3FromRows([row("isValid", 0, 20)], STORED);
    const { deps, migrate, outputDir, events } = setup(sel);
    const out = await runDemoCase3(deps);

    expect(out.status).toBe("skipped");
    expect(migrate).not.toHaveBeenCalled();
    expect(readdirSync(outputDir)).toEqual([]);
    const done = events().find((e) => e.type === "run_done");
    expect(done?.detail).toMatchObject({ case: "case3", status: "skipped", outputFiles: 0 });
    expect(String(done?.detail.reason)).toMatch(/no refuse candidate/);
  });
});

describe("loadStoredClassifyResults", () => {
  it("returns [] for a missing file and throws with the line number on a malformed line", () => {
    const base = mkdtempSync(join(tmpdir(), "classify-"));
    expect(loadStoredClassifyResults(join(base, "absent.jsonl"))).toEqual([]);
    const bad = join(base, "bad.jsonl");
    writeFileSync(bad, '{"functionName":"parse","label":"medium","confidence":0.9}\n{"functionName":"x"}\n');
    expect(() => loadStoredClassifyResults(bad)).toThrow(/bad\.jsonl:2:/);
  });
});

describe("blocked action", () => {
  it("carries the rule id the guard actually returned", () => {
    const guard = new Guard({ sourceDir: tmpdir(), sandboxDir: join(tmpdir(), "sb"), allowedHosts: [], approved: true, dryRun: false });
    const step = blockedActionStep((a) => guard.check(a));
    expect(step.guardDecision).toEqual(guard.check({ kind: "git", command: "push" }));
    expect(step.guardDecision?.ruleId).toBe("G-DENY-3");
  });
});
