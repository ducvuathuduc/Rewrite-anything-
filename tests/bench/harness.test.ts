import { describe, expect, it, vi } from "vitest";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ModelPrice, OwnerApproval } from "../../src/bench/approval.js";
import { armDifferences, inspectArm } from "../../src/bench/arm-check.js";
import type { CodexRunResult, RunCodexOptions } from "../../src/bench/codex-driver.js";
import { assertNoLiveCodexForBenchmark, requireBenchmarkMeasurements, runApprovedBenchmark, runBenchmark, type HarnessOptions } from "../../src/bench/harness.js";
import type { RunRecord } from "../../src/bench/run-record.js";
import type { BenchmarkTask } from "../../src/bench/task-set.js";

const now = () => new Date("2026-12-08T09:00:00Z");
const approval: OwnerApproval = {
  schemaVersion: 1,
  codingAgent: { name: "codex", version: "0.172.0" },
  model: "test-model",
  reasoningEffort: "high",
  spendingCap: { kind: "subscription", plan: "test plan", runCountCap: 20, costCapUsd: null },
  mergeGateDeadline: "2026-12-08T12:00:00Z",
  priceTable: "bench/prices.json",
  approval: { approvedBy: "Owner", date: "2026-12-08", quote: "approved" },
};
const price: ModelPrice = { label: "estimated", inputPerMTok: 1, cachedInputPerMTok: 1, outputPerMTok: 1 };
const task = (id: string): BenchmarkTask => ({
  id, pair: "typescript->go", repo: "https://example.com/unit", commit: "0".repeat(40),
  file: "unit.ts", symbol: "example", spdx: "MIT", tags: [],
});
const toolkit = [
  { scope: "user", kind: "plugin", name: "twinport@twinport" },
  { scope: "user", kind: "mcp", name: "twinport" },
] as const;

function setup() {
  const records = new Map<string, RunRecord>();
  const run = vi.fn(async (o: RunCodexOptions): Promise<CodexRunResult> => ({
    runId: o.runId!, taskId: o.taskId, arm: o.arm, agent: "codex",
    requestedModel: o.model, returnedModel: o.model, reasoningEffort: o.reasoningEffort,
    startedAt: "2026-12-08T09:00:00Z", endedAt: "2026-12-08T09:00:01Z", durationMs: 1000,
    exitCode: 0, signal: null, status: "completed", timedOut: false,
    usage: { input_tokens: 1000, cached_input_tokens: 0, output_tokens: 1000, reasoning_output_tokens: 0 },
    otherUsage: {}, turnsCompleted: 1, errorEvents: 0, transcripts: [], redactionFindings: [], authSync: "unchanged", args: [],
  }));
  const options: HarnessOptions = {
    config: { codingAgent: "codex", version: "0.172.0", model: "test-model", reasoningEffort: "high" },
    approval, price, tasks: [task("first"), task("second")], taskSetDigest: "1".repeat(64),
    toolkitCommit: "2".repeat(40), iteration: 1, repetitions: 1, now,
    toolkitEntries: toolkit,
    prepare: (task, arm) => ({
      prompt: task.id, snapshot: `/fake/${arm}`, snapshotDigest: "snapshot",
      inventory: arm === "toolkit" ? toolkit : [],
      armHome: { arm, codexHome: `/fake/home/${arm}`, realHome: "/fake/real", authDigest: "" },
    }),
    run,
    save: (record) => { records.set(record.runId, record); },
    previous: () => [...records.values()],
  };
  return { options, records, run };
}

describe("benchmark harness", () => {
  it("refuses to reserve a run when the vault would detect another Codex process", async () => {
    const f = setup();
    const beforeStart = () => assertNoLiveCodexForBenchmark(() => [{
      pid: process.pid + 1, name: "codex.exe", commandLine: "codex exec synthetic",
    }]);
    await expect(runBenchmark({ ...f.options, beforeStart })).rejects.toThrow(/scoring.*Codex CLI process/i);
    expect(f.records.size).toBe(0);
    expect(f.run).not.toHaveBeenCalled();
    expect(() => assertNoLiveCodexForBenchmark(() => [{ pid: process.pid, name: "node", commandLine: "" }])).not.toThrow();
  });

  it("requires runnable source tests for each selected task and a Toolkit report collector", () => {
    const tasks = [task("first"), task("second")];
    const run = async () => 1;
    const toolkitGateReports = async () => [];
    expect(() => requireBenchmarkMeasurements(tasks, undefined)).toThrow(/source tests.*first.*second.*Toolkit Gate reports/);
    expect(() => requireBenchmarkMeasurements(tasks, {
      sourceTests: { first: { total: 1, run }, second: { total: 0, run } }, toolkitGateReports,
    })).toThrow(/source tests.*second/);
    expect(() => requireBenchmarkMeasurements(tasks, {
      sourceTests: { first: { total: 1, run }, second: { total: 5, run } }, toolkitGateReports,
    })).not.toThrow();
  });

  it("detects a project MCP definition change even when the server name stays the same", () => {
    const root = mkdtempSync(join(tmpdir(), "twinport-config-"));
    try {
      const baseline = join(root, "baseline");
      const toolkit = join(root, "toolkit");
      mkdirSync(baseline);
      mkdirSync(toolkit);
      writeFileSync(join(baseline, ".mcp.json"), JSON.stringify({ mcpServers: { extra: { command: "first" } } }));
      writeFileSync(join(toolkit, ".mcp.json"), JSON.stringify({ mcpServers: { extra: { command: "second" } } }));
      expect(armDifferences(inspectArm(baseline, join(root, "home")), inspectArm(toolkit, join(root, "home")), []))
        .toEqual(["Toolkit missing project mcp extra", "Toolkit adds project mcp extra"]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses a production approval that exists only in the working tree", async () => {
    const root = mkdtempSync(join(tmpdir(), "twinport-approval-"));
    try {
      mkdirSync(join(root, "bench"));
      writeFileSync(join(root, "bench", "owner-approval.json"), JSON.stringify(approval));
      await expect(runApprovedBenchmark({ repoRoot: root })).rejects.toThrow(/missing approval.*committed/i);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("rejects absent and mismatched approvals before preparing or starting runs", async () => {
    const f = setup();
    const prepare = vi.fn(f.options.prepare);
    await expect(runBenchmark({ ...f.options, prepare, approval: undefined })).rejects.toThrow(/missing approval/);
    await expect(runBenchmark({ ...f.options, prepare, approval: { ...approval, model: "other" } })).rejects.toThrow(/missing approval/);
    expect(prepare).not.toHaveBeenCalled();
    expect(f.run).not.toHaveBeenCalled();
  });

  it("alternates first arms by original task position with the same prompt, tree and budget", async () => {
    const f = setup();
    const result = await runBenchmark({ ...f.options, repetitions: 2 });
    expect(f.run.mock.calls.map(([o]) => [o.taskId, o.arm, o.prompt, o.wallLimitMs])).toEqual([
      ["first", "baseline", "first", 1_200_000], ["first", "toolkit", "first", 1_200_000],
      ["first", "baseline", "first", 1_200_000], ["first", "toolkit", "first", 1_200_000],
      ["second", "toolkit", "second", 1_200_000], ["second", "baseline", "second", 1_200_000],
      ["second", "toolkit", "second", 1_200_000], ["second", "baseline", "second", 1_200_000],
    ]);
    expect(new Set(result.records.map((r) => r.snapshotDigest))).toEqual(new Set(["snapshot"]));
    expect(new Set(result.records.map((r) => r.tokenBudget))).toEqual(new Set(["not enforced"]));
  });

  it("retains an arm mismatch with differing entries without invoking the agent", async () => {
    const f = setup();
    const injected = { scope: "project", kind: "skill", name: "extra" } as const;
    const prepare: HarnessOptions["prepare"] = async (task, arm) => {
      const prepared = await f.options.prepare(task, arm);
      return arm === "toolkit" ? { ...prepared, inventory: [...prepared.inventory, injected] } : prepared;
    };
    const result = await runBenchmark({ ...f.options, prepare });
    expect(f.run).not.toHaveBeenCalled();
    expect(result.records).toHaveLength(4);
    for (const r of result.records) {
      expect(r).toMatchObject({ status: "failed", reason: "arm configuration mismatch", started: false });
      expect(r.differences?.join(" ")).toContain("extra");
    }
  });

  it("keeps a failed run and stops subsequent calls at the persisted count cap", async () => {
    const f = setup();
    f.run.mockRejectedValueOnce(new Error("spawn failed"));
    const options = { ...f.options, approval: { ...approval, spendingCap: { ...approval.spendingCap, runCountCap: 3 } } };
    const result = await runBenchmark(options);
    expect(result.stopped).toBe("run-count cap");
    expect(result.unpaired).toEqual([{ taskId: "second", baseline: 0, toolkit: 1 }]);
    expect(result.records[0]).toMatchObject({ status: "failed", reason: "failed to start", started: true });
    await runBenchmark(options);
    expect(f.run).toHaveBeenCalledTimes(3);
    expect(f.records.size).toBe(3);
  });

  it("includes the run that reaches the cost cap in the ledger", async () => {
    const f = setup();
    const result = await runBenchmark({
      ...f.options,
      approval: { ...approval, spendingCap: { kind: "cost", costCapUsd: 0.002, plan: null, runCountCap: null } },
    });
    expect(result.stopped).toBe("cost cap");
    expect(result.records[0]?.cost.usd).toBe(0.002);
    expect(f.run).toHaveBeenCalledTimes(1);
  });

  it("stops at the deadline without starting a run", async () => {
    const f = setup();
    const result = await runBenchmark({ ...f.options, now: () => new Date(approval.mergeGateDeadline) });
    expect(result.stopped).toBe("deadline");
    expect(f.run).not.toHaveBeenCalled();
  });

  it("uses the latest amendment's deadline for starting runs", async () => {
    const f = setup();
    const amended: OwnerApproval = {
      ...approval,
      amendments: [{
        date: "2026-12-09", approvedBy: "Owner", quotes: ["approved again"], mergeGateDeadline: "2026-12-09T16:30:00Z",
        codingAgent: { name: "codex", version: "0.172.0" }, model: "test-model", reasoningEffort: "high",
        spendingCap: approval.spendingCap,
      }],
    };
    const late = await runBenchmark({ ...f.options, approval: amended, now: () => new Date("2026-12-09T08:00:00Z") });
    expect(late.stopped).toBeUndefined();
    expect(f.run).toHaveBeenCalledTimes(4);
    const after = setup();
    const stopped = await runBenchmark({ ...after.options, approval: amended, now: () => new Date("2026-12-09T16:30:00Z") });
    expect(stopped.stopped).toBe("deadline");
    expect(after.run).not.toHaveBeenCalled();
  });
});
