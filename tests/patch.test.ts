import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPatch, buildReviewSheet, loadRunForPatch } from "../src/patch.js";
import { goBin } from "../src/config.js";

const INPUT = {
  functionName: "weeksToDays",
  runId: "run-test-1",
  code: "package datefns\n\nfunc WeeksToDays(weeks float64) float64 {\n\treturn weeks * 7\n}\n",
  tests: "package datefns\n\nimport \"testing\"\n\nfunc TestWeeksToDays(t *testing.T) {\n\tif got := WeeksToDays(2); got != 14 {\n\t\tt.Errorf(\"got %v\", got)\n\t}\n}\n",
  arm: "with-sie",
  model: "fireworks/nexus-auto",
  difficulty: "medium",
  verdict: { build: "pass", testsPassed: 8, testsTotal: 8, failingCases: [], repairsUsed: 0, durationMs: 467 },
  auditChainOk: true,
  auditLines: 9,
  sieCalls: 1,
  llmCalls: 1,
  llmInputTokens: 5095,
  llmOutputTokens: 666,
};

describe("review-ready patch artifact", () => {
  it("patch applies cleanly with git apply and the Go tests pass", () => {
    const patch = buildPatch(INPUT);
    expect(patch).toContain("diff --git a/go/go.mod b/go/go.mod");
    expect(patch).toContain("diff --git a/go/weeksToDays.go b/go/weeksToDays.go");
    expect(patch).toContain("diff --git a/go/weeksToDays_test.go b/go/weeksToDays_test.go");
    const dir = mkdtempSync(join(tmpdir(), "patch-"));
    execFileSync("git", ["init", "-q", "."], { cwd: dir });
    writeFileSync(join(dir, "test.patch"), patch);
    execFileSync("git", ["apply", "test.patch"], { cwd: dir });
    const out = execFileSync(goBin(), ["test", "./...", "-v"], { cwd: join(dir, "go") }).toString();
    expect(out).toContain("PASS");
  });

  it("review sheet carries the run id, verdict numbers, and apply steps", () => {
    const sheet = buildReviewSheet(INPUT);
    expect(sheet).toContain("run-test-1");
    expect(sheet).toContain("tests 8/8");
    expect(sheet).toContain("Audit chain: intact (9 lines)");
    expect(sheet).toContain("git apply weeksToDays-run-test-1.patch");
    expect(sheet).toContain("5095 in / 666 out");
  });

  it("loadRunForPatch throws for a missing run", () => {
    expect(() => loadRunForPatch("/nonexistent-runs", "run-nope")).toThrow(/run not found/);
  });
});
