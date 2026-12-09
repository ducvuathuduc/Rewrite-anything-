import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { appendIteration, readIterations, type IterationEntry } from "../../src/bench/iteration-log.js";

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "twinport-iteration-"));
  path = join(dir, "iteration-log.jsonl");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function entry(iteration: number, runIds = [`run-${iteration}`]): IterationEntry {
  return {
    iteration,
    toolkitCommit: "a".repeat(40),
    taskSetDigest: "b".repeat(64),
    results: { dev: [], test: [] },
    runIds,
    changeSummary: "No change",
    changeCommits: [],
    analysisPaths: ["runs/dev"],
    changePaths: ["src/adapters"],
    status: "completed",
  };
}

describe("Iteration Log", () => {
  it("appends numbered entries across restarts, including an incomplete iteration and the previous hash", () => {
    expect(readIterations(path)).toEqual([]);
    appendIteration(path, entry(1));
    appendIteration(path, { ...entry(2, []), status: "incomplete", reason: "deadline" });
    const [first, second] = AuditLog.readAll(path);
    expect(first.detail.previousHash).toBe("0".repeat(64));
    expect(second.detail.previousHash).toBe(first.hash);
    expect(AuditLog.verifyChain(path).ok).toBe(true);
    expect(readIterations(path)).toEqual([entry(1), { ...entry(2, []), status: "incomplete", reason: "deadline" }]);
  });

  it("rejects a numbering gap or a repeated run id before writing", () => {
    appendIteration(path, entry(1));
    expect(() => appendIteration(path, entry(3))).toThrow("Expected iteration 2");
    expect(() => appendIteration(path, entry(2, ["run-1"]))).toThrow("Duplicate run id run-1");
    expect(() => appendIteration(path, entry(2, ["run-2", "run-2"]))).toThrow("Duplicate run id run-2");
    expect(() => appendIteration(path, { ...entry(2), status: "incomplete" })).toThrow("reason");
    expect(readIterations(path)).toEqual([entry(1)]);
  });

  it("refuses to read or append when an entry was modified", () => {
    appendIteration(path, entry(1));
    writeFileSync(path, readFileSync(path, "utf8").replace("No change", "Fake change"));
    expect(() => readIterations(path)).toThrow("line 1");
    expect(() => appendIteration(path, entry(2))).toThrow("line 1");
  });
});
