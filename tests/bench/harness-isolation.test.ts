import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pyGoPair } from "../../src/adapters/pairs/py-go.js";
import { jsTsPair } from "../../src/adapters/pairs/js-ts.js";
import { armDifferences } from "../../src/bench/arm-check.js";
import { parsePromptInput, toolkitLoadedEntries } from "../../src/bench/arm-probe.js";
import type { OwnerApproval } from "../../src/bench/approval.js";
import type { CodexRunResult, RunCodexOptions } from "../../src/bench/codex-driver.js";
import { HarnessProcesses, quotaWait, removeUnitTests, runBenchmark, type HarnessOptions } from "../../src/bench/harness.js";
import { type BenchPaths, benchPaths } from "../../src/bench/held-out.js";
import { type ProcessInfo, VaultError, processTree, sealTrace, withHeldOutTrace } from "../../src/bench/held-out-vault.js";
import { taskPrompt } from "../../src/bench/prompt.js";
import type { RunRecord } from "../../src/bench/run-record.js";
import type { ScoreRecord } from "../../src/bench/scorer.js";
import type { BenchmarkTask } from "../../src/bench/task-set.js";

// Task 23.3: isolation of the held-out data and of the arms (Requirements 19.4, 20.1, 20.2, 20.3, 20.8).

const desktop: ProcessInfo = { pid: 900, ppid: 1, name: "codex.exe", commandLine: "codex app" };
const sandbox: ProcessInfo = { pid: 901, ppid: 1, name: "codex-windows-sandbox-service.exe", commandLine: "" };

describe("process tree of harness-started Codex runs", () => {
  it("holds the roots and their descendants, also orphans of an exited root, and nothing else", () => {
    const all: ProcessInfo[] = [
      desktop, sandbox,
      { pid: 10, ppid: 5, name: "node.exe", commandLine: "codex.js exec" },
      { pid: 11, ppid: 10, name: "codex.exe", commandLine: "" },
      { pid: 12, ppid: 11, name: "go.exe", commandLine: "go build" },
      { pid: 21, ppid: 20, name: "python.exe", commandLine: "orphan of exited root 20" },
      { pid: 30, ppid: 900, name: "node.exe", commandLine: "child of the desktop app" },
    ];
    expect(processTree(all, [10]).map((p) => p.pid).sort()).toEqual([10, 11, 12]);
    expect(processTree(all, [20]).map((p) => p.pid)).toEqual([21]);
    expect(processTree(all, [])).toEqual([]);
  });

  it("HarnessProcesses reports live processes per task only", () => {
    const list = () => [desktop, { pid: 41, ppid: 40, name: "codex.exe", commandLine: "" }];
    const p = new HarnessProcesses(list);
    expect(p.live("a")).toEqual([]);
    p.add("a", 40);
    expect(p.live("a").map((x) => x.pid)).toEqual([41]);
    expect(p.live("b")).toEqual([]);
  });
});

describe("vault check scoped to the harness process tree", () => {
  let root: string;
  let paths: BenchPaths;
  const key = randomBytes(32);
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "twinport-iso-"));
    paths = benchPaths(root);
    sealTrace(paths, "t1", Buffer.from("trace"), key);
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  it("opens while an unrelated Codex desktop process runs, and refuses while a harness run of the task is alive", async () => {
    const machine = [desktop, sandbox];
    const processes = new HarnessProcesses(() => machine);
    expect(await withHeldOutTrace("t1", (f) => readFileSync(f, "utf8"), { paths, key, liveProcesses: () => processes.live("t1") })).toBe("trace");
    processes.add("t1", 50);
    machine.push({ pid: 50, ppid: 1, name: "node.exe", commandLine: "codex.js exec" });
    await expect(withHeldOutTrace("t1", () => "x", { paths, key, liveProcesses: () => processes.live("t1") })).rejects.toThrow(VaultError);
    // Without the scoped check the machine-wide rule still refuses on the desktop app.
    await expect(withHeldOutTrace("t1", () => "x", { paths, key, listProcesses: () => [desktop] })).rejects.toThrow(VaultError);
  });
});

describe("arm probe", () => {
  const doc = (skills: string[], tools: string[]) => JSON.stringify([
    { type: "message", content: [{ type: "input_text", text: ["<skills_instructions>", "### Skill roots", "- `r0` = `C:/u/.agents/skills`", "- `r1` = `C:/home/plugins/cache/twinport/twinport/0.1.0/skills`", "### Available skills", ...skills].join("\n") }] },
    { type: "message", content: [{ type: "input_text", text: ["<tools>", "Deferred tool namespaces:", ...tools, "</tools>"].join("\n") }] },
  ]);

  it("reads skills with their root, MCP namespaces and plugins from the model-visible input", () => {
    const entries = parsePromptInput(doc(["- aws: AWS help (file: r0/aws/SKILL.md)", "- twinport:port: Port with Twinport. (file: r1/port/SKILL.md)"],
      ["- mcp__codex_apps__gmail: Gmail tools", "- mcp__twinport"]), "C:/home", "C:/snap");
    expect(entries.map((e) => `${e.scope} ${e.kind} ${e.name} ${e.fingerprint?.split(":").slice(0, 3).join(":")}`).sort()).toEqual([
      "user mcp codex_apps loaded", "user mcp twinport loaded", "user plugin twinport@twinport loaded",
      "user skill aws loaded:user:missing", "user skill twinport:port loaded:plugin:twinport@twinport",
    ]);
  });

  it("flags a Twinport skill or server in the Baseline_Arm and an extra entry in the Toolkit_Arm", () => {
    const base = parsePromptInput(doc([], ["- mcp__twinport"]), "C:/home", "C:/snap");
    expect(armDifferences(base, base, [{ scope: "user", kind: "mcp", name: "twinport", fingerprint: "loaded" }]).join(" ")).toContain("Baseline loads Toolkit component");
    const additions = toolkitLoadedEntries("plugins/codex", "twinport@twinport", "twinport");
    expect(additions.filter((e) => e.kind === "skill").length).toBeGreaterThan(0);
    expect(armDifferences([], [...additions, { scope: "user", kind: "mcp", name: "extra", fingerprint: "loaded" }], additions)).toEqual(["Toolkit adds user mcp extra"]);
  });
});

describe("snapshot and prompt", () => {
  it("removes tests and fixtures that name the Unit and keeps the Unit's source", () => {
    const dir = mkdtempSync(join(tmpdir(), "twinport-snap-"));
    try {
      const put = (rel: string, text: string) => { mkdirSync(join(dir, rel, ".."), { recursive: true }); writeFileSync(join(dir, rel), text); };
      put("lib/unit.py", "def leap(y): return y % 4 == 0\n");
      put("lib/test/test_unit.py", "assert leap(2000)\n");
      put("lib/test/test_other.py", "assert other(1)\n");
      put("lib/unit.test.js", "leap(4)\n");
      put("lib/helper.py", "leap(8)\n");
      expect(removeUnitTests(dir, { file: "lib/unit.py", symbol: "leap" })).toEqual(["lib/test/test_unit.py", "lib/unit.test.js"]);
      expect(existsSync(join(dir, "lib/unit.py"))).toBe(true);
      expect(existsSync(join(dir, "lib/helper.py"))).toBe(true);
      expect(existsSync(join(dir, "lib/test/test_other.py"))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("states the port contract from the pair and names no held-out input", () => {
    const go = taskPrompt({ file: "Lib/m.py", symbol: "_some_func", pair: "python->go" }, pyGoPair());
    expect(go).toContain("exported function `SomeFunc`");
    expect(go).toContain("ValueError -> ErrValue");
    const ts = taskPrompt({ file: "index.js", symbol: "parse", pair: "javascript->typescript" }, jsTsPair());
    expect(ts).toContain("named export `parse`");
    expect(ts).not.toContain("go.mod");
  });
});

describe("concurrent tasks", () => {
  it("quotaWait waits for the 5-hour window to reset at 80 % and starts below it", () => {
    const dir = mkdtempSync(join(tmpdir(), "twinport-quota-"));
    try {
      const file = join(dir, "a", "sessions", "rollout-1.jsonl");
      mkdirSync(join(dir, "a", "sessions"), { recursive: true });
      const line = (p: number, w: number) => JSON.stringify({ payload: { type: "token_count", rate_limits: { primary: { used_percent: p, resets_at: 1_000 }, secondary: { used_percent: w, resets_at: 9_000 } } } });
      writeFileSync(file, `${line(10, 10)}\n${line(85, 50)}\n`);
      expect(quotaWait(dir, 500_000)).toBe(560_000);
      writeFileSync(file, `${line(79, 50)}\n`);
      expect(quotaWait(dir, 500_000)).toBe(0);
      writeFileSync(file, `${line(10, 96)}\n`);
      expect(quotaWait(dir, 500_000)).toBe(8_560_000);
      expect(quotaWait(join(dir, "none"))).toBe(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  const approval: OwnerApproval = {
    schemaVersion: 1, codingAgent: { name: "codex", version: "0.172.0" }, model: "m", reasoningEffort: "high",
    spendingCap: { kind: "subscription", plan: "p", runCountCap: 100, costCapUsd: null },
    mergeGateDeadline: "2026-12-08T12:00:00Z", priceTable: "bench/prices.json",
    approval: { approvedBy: "Owner", date: "2026-12-08", quote: "ok" },
  };
  const task = (id: string): BenchmarkTask => ({ id, pair: "typescript->go", repo: "https://example.com/u", commit: "0".repeat(40), file: "u.ts", symbol: "u", spdx: "MIT", tags: [] });

  it("runs up to the concurrency limit, alternates arms by position and scores a task only after both of its arms returned", async () => {
    const events: string[] = [];
    let running = 0;
    let peak = 0;
    const records = new Map<string, RunRecord>();
    const run = vi.fn(async (o: RunCodexOptions): Promise<CodexRunResult> => {
      running++;
      peak = Math.max(peak, running);
      events.push(`start ${o.taskId} ${o.arm}`);
      await new Promise((r) => setTimeout(r, 20));
      running--;
      events.push(`end ${o.taskId} ${o.arm}`);
      return {
        runId: o.runId!, taskId: o.taskId, arm: o.arm, agent: "codex", requestedModel: o.model, returnedModel: o.model,
        reasoningEffort: o.reasoningEffort, startedAt: "2026-12-08T09:00:00Z", endedAt: "2026-12-08T09:00:01Z", durationMs: 1000,
        exitCode: 0, signal: null, status: "completed", timedOut: false,
        usage: { input_tokens: 1, cached_input_tokens: 0, output_tokens: 1, reasoning_output_tokens: 0 },
        otherUsage: {}, turnsCompleted: 1, errorEvents: 0, transcripts: [], redactionFindings: [], authSync: "unchanged", args: [],
      };
    });
    const options: HarnessOptions = {
      config: { codingAgent: "codex", version: "0.172.0", model: "m", reasoningEffort: "high" },
      approval, price: undefined, tasks: ["a", "b", "c", "d"].map(task), taskSetDigest: "1".repeat(64), toolkitCommit: "2".repeat(40),
      iteration: 1, repetitions: 1, now: () => new Date("2026-12-08T09:00:00Z"), toolkitEntries: [], concurrency: 3,
      prepare: (t, arm) => ({ prompt: t.id, snapshot: `/s/${arm}`, snapshotDigest: "d", inventory: [], armHome: { arm, codexHome: "/h", realHome: "/r", authDigest: "" } }),
      run,
      score: async (record) => {
        events.push(`score ${record.taskId} ${record.arm}`);
        return { atParity: true } as unknown as ScoreRecord;
      },
      save: (r) => { records.set(r.runId, r); },
      previous: () => [...records.values()],
    };
    const result = await runBenchmark(options);
    expect(result.records).toHaveLength(8);
    expect(peak).toBe(3);
    for (const id of ["a", "b", "c", "d"]) {
      const firstScore = events.indexOf(events.find((e) => e.startsWith(`score ${id}`))!);
      expect(events.indexOf(`end ${id} baseline`)).toBeLessThan(firstScore);
      expect(events.indexOf(`end ${id} toolkit`)).toBeLessThan(firstScore);
    }
    expect(events.filter((e) => e.startsWith("start a"))).toEqual(["start a baseline", "start a toolkit"]);
    expect(events.filter((e) => e.startsWith("start b"))).toEqual(["start b toolkit", "start b baseline"]);
  });
});
