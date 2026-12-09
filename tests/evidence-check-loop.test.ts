import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { appendIteration, type IterationEntry } from "../src/bench/iteration-log.js";
import { checkLoopEvidence } from "../src/evidence/loop-check.js";

// Task 25.4: loop part of the evidence check (Requirements 38.4, 38.5).

let dir: string;
const entry = (iteration: number, runIds: string[]): IterationEntry => ({
  iteration, toolkitCommit: "a".repeat(40), taskSetDigest: "b".repeat(64), results: { dev: [], test: [] },
  runIds, changeSummary: "", changeCommits: [], analysisPaths: [], changePaths: [], status: "completed",
});
const ledger = (rows: [string, number][]) => {
  mkdirSync(join(dir, "bench"), { recursive: true });
  writeFileSync(join(dir, "bench", "run-records.jsonl"), rows.map(([runId, iteration]) => JSON.stringify({ runId, iteration }) + "\n").join(""));
};
const log = () => join(dir, "loop", "iteration-log.jsonl");

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "twinport-loop-check-"));
  mkdirSync(join(dir, "loop"), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

describe("loop evidence check", () => {
  it("passes when every ledger run id is in exactly one entry and every entry run id has a record", () => {
    appendIteration(log(), entry(1, ["r1", "r2"]));
    appendIteration(log(), entry(2, ["r3"]));
    ledger([["r0", 0], ["r1", 1], ["r2", 1], ["r3", 2]]);
    expect(checkLoopEvidence(dir).problems).toEqual([]);
  });

  it("names a Cost_Ledger run id with no Iteration_Log entry and an entry run id with no record", () => {
    appendIteration(log(), entry(1, ["r1", "gone"]));
    ledger([["r1", 1], ["extra", 1]]);
    expect(checkLoopEvidence(dir).problems).toEqual([
      "loop: run id gone of Iteration 1 has no run record in " + join("bench", "run-records.jsonl"),
      "loop: Cost_Ledger run id extra (Iteration 1) has no Iteration_Log entry",
    ]);
  });

  it("names an Iteration number gap and a broken chain with its 1-based line", () => {
    appendIteration(log(), entry(1, []));
    appendIteration(log(), entry(2, []));
    const lines = readFileSync(log(), "utf8").split("\n");
    const second = JSON.parse(lines[1]!);
    second.detail.iteration = 3;
    lines[1] = JSON.stringify(second);
    writeFileSync(log(), lines.join("\n"));
    ledger([]);
    const problems = checkLoopEvidence(dir).problems;
    expect(problems).toContain("loop: Iteration_Log chain broken at line 2 (" + join("loop", "iteration-log.jsonl") + ")");
    expect(problems).toContain("loop: Iteration number gap at line 2: expected 2, found 3");
  });

  it("refuses an Iteration_Log entry out of order or with a run id seen before", () => {
    appendIteration(log(), entry(1, ["r1"]));
    expect(() => appendIteration(log(), entry(3, []))).toThrow(/Expected iteration 2/);
    expect(() => appendIteration(log(), entry(2, ["r1"]))).toThrow(/Duplicate run id r1/);
  });
});
