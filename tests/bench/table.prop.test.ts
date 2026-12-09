import fc from "fast-check";
import childProcess from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { runBenchTable } from "../../scripts/bench-table.js";
import { fileDigest } from "../../src/bench/held-out.js";
import { extractAnchors, type EvidenceEntry } from "../../src/evidence/numbers.js";
import { collectBenchmarkTable, renderBenchmarkTable, selectPublicationRuns, type BenchmarkTableRun } from "../../src/bench/table.js";

const combinations = [
  ["baseline", "typescript->go"],
  ["toolkit", "typescript->go"],
  ["baseline", "python->go"],
  ["toolkit", "python->go"],
] as const;

const samples = fc.array(fc.record({
  group: fc.integer({ min: 0, max: 3 }),
  outcome: fc.constantFrom("parity", "different", "failed"),
  testCount: fc.nat(100),
  inputTokens: fc.oneof(fc.nat(1000), fc.constant("not reported" as const)),
  outputTokens: fc.oneof(fc.nat(1000), fc.constant("not reported" as const)),
  usd: fc.oneof(fc.nat(1000).map((n) => n / 1_000_000), fc.constant("not reported" as const)),
  seconds: fc.integer({ min: 1, max: 59 }),
}), { minLength: 1, maxLength: 30 });

function makeRuns(input: fc.ArbitraryValue<typeof samples>): BenchmarkTableRun[] {
  // Each sample is one task run once in both arms, so every task is paired (Requirement 20.9).
  return input.flatMap((sample, index) => (["baseline", "toolkit"] as const).map((arm) => {
    const pair = combinations[sample.group]![1];
    const runId = `run-${index}-${arm}`;
    const taskId = `task-${index}`;
    const atParity = sample.outcome === "parity";
    const status = sample.outcome === "failed" ? "failed" : "completed";
    return {
      runId, taskId, arm, pair, status,
      startedAt: "2026-12-01T23:59:00Z", endedAt: `2026-12-02T00:00:${String(sample.seconds).padStart(2, "0")}Z`,
      agent: "codex", agentVersion: "0.172.0", returnedModel: "synthetic-model",
      requestedModel: "synthetic-model", reasoningEffort: "high", taskSetDigest: "a".repeat(64),
      toolkitCommit: "b".repeat(40), iteration: 1, scorerVersion: "fixture-scorer",
      usage: {
        input_tokens: sample.inputTokens, output_tokens: sample.outputTokens,
        cached_input_tokens: "not reported", reasoning_output_tokens: "not reported",
      },
      cost: { label: "estimated", usd: sample.usd },
      score: {
        runId, taskId, arm, pair, atParity, runStatus: status,
        build: status === "failed" ? "not run" : "passed",
        tests: { passed: atParity ? sample.testCount : 0, total: sample.testCount, source: status === "failed" ? "not run" : "run" },
        divergencesCaught: arm === "toolkit" ? 2 : "not applicable",
        escapedDivergences: sample.outcome === "different" ? 1 : 0,
      },
    };
  }));
}

// Feature: polyglot-parity-toolkit, 14 - Benchmark_Table generation
it("renders the same bytes, resolves every numeric anchor, and recomputes both totals", () => {
  fc.assert(fc.property(samples, (input) => {
    const runs = makeRuns(input);
    const table = collectBenchmarkTable(runs);
    const index = table.numbers.map(({ id, value, runIds }): EvidenceEntry => ({
      id, number: value, runId: runIds[0]!, file: "fixture.json", field: id,
    }));
    const numbers = new Map(index.map((entry) => [entry.field, entry.number]));
    const readNumber = (entry: EvidenceEntry) => numbers.get(entry.field);
    const output = renderBenchmarkTable(table, index, readNumber);
    expect(renderBenchmarkTable(collectBenchmarkTable([...runs].reverse()), index, readNumber)).toBe(output);
    expect(extractAnchors(output).map(({ id, value }) => [id, value]))
      .toEqual(table.numbers.map(({ id, value }) => [id, value]));

    for (const arm of ["baseline", "toolkit"] as const) {
      const armRuns = runs.filter((run) => run.arm === arm);
      const rows = table.rows.filter((row) => row.arm === arm && row.pair !== "All pairs");
      const total = table.rows.find((row) => row.arm === arm && row.pair === "All pairs")!;
      expect(total.n).toBe(armRuns.length);
      expect(total.n).toBe(rows.reduce((n, row) => n + row.n, 0));
      expect(total.parity).toBe(armRuns.filter((run) => run.score!.atParity).length);
      expect(total.compile).toBe(armRuns.filter((run) => run.status !== "failed").length);
      expect(total.testsPassed).toBe(armRuns.reduce((n, run) => n + run.score!.tests.passed, 0));
      expect(total.testsTotal).toBe(armRuns.reduce((n, run) => n + run.score!.tests.total, 0));
      expect(total.escaped).toBe(armRuns.reduce((n, run) => n + run.score!.escapedDivergences, 0));
      expect(total.wallSeconds).toBe(armRuns.reduce((n, run) => n + 60 + Number(run.endedAt.slice(17, 19)), 0));
      const usage = armRuns.map((run) => run.usage.input_tokens);
      expect(total.inputTokens.omitted).toBe(usage.filter((tokens) => tokens === "not reported").length);
      expect(total.inputTokens.sum).toBe(usage.reduce<number>((n, tokens) => n + (typeof tokens === "number" ? tokens : 0), 0));
      expect(total.outputTokens.omitted).toBe(armRuns.filter((run) => run.usage.output_tokens === "not reported").length);
      expect(total.costUsd.omitted).toBe(armRuns.filter((run) => run.cost.usd === "not reported").length);
      expect(total.costUsd.sum).toBeCloseTo(armRuns.reduce((n, run) => n + (typeof run.cost.usd === "number" ? run.cost.usd : 0), 0));
      expect(total.caught).toBe(arm === "toolkit" ? armRuns.length * 2 : 0);
      expect(total.parityRate).toBe(armRuns.length === 0 ? null : (total.parity / armRuns.length).toFixed(2));
      expect(total.compileRate).toBe(armRuns.length === 0 ? null : (total.compile / armRuns.length).toFixed(2));
    }

    const firstRunMetric = table.numbers.find((number) => number.metric === "parity-count" && number.runIds.length > 0)!;
    const missingEntry = index.filter(({ id }) => id !== firstRunMetric.id);
    const diagnostic = `${firstRunMetric.metric} ${firstRunMetric.arm} ${firstRunMetric.pair} ${firstRunMetric.runIds.join(", ")}`;
    expect(() => renderBenchmarkTable(table, missingEntry, readNumber)).toThrow(diagnostic);
    expect(() => renderBenchmarkTable(table, index, (entry) => entry.id === firstRunMetric.id ? undefined : readNumber(entry)))
      .toThrow(diagnostic);
  }), { numRuns: 100 });
});

it("selects only completed-iteration Test_Split runs with comparable baseline evidence", () => {
  const record = {
    outcome: "parity" as const, testCount: 4, inputTokens: 10, outputTokens: 5,
    usd: 0.00001, seconds: 11,
  };
  const [baseline, toolkit] = makeRuns([{ ...record, group: 0 }, { ...record, group: 1 }]) as [
    BenchmarkTableRun, BenchmarkTableRun,
  ];
  const publishedToolkit: BenchmarkTableRun = { ...toolkit, taskId: baseline.taskId, split: "test", iteration: 2 };
  const baselineTest: BenchmarkTableRun = { ...baseline, split: "test" };
  const iteration = { iteration: 2, toolkitCommit: toolkit.toolkitCommit, runIds: [toolkit.runId, "toolkit-dev"] };
  expect(selectPublicationRuns([
    baselineTest, publishedToolkit,
    { ...baselineTest, runId: "newer-incomparable", iteration: 2, agentVersion: "0.0.0" },
    { ...baselineTest, runId: "future", iteration: 3 },
    { ...publishedToolkit, runId: "toolkit-dev", split: "dev" },
  ], iteration)).toEqual([baselineTest, publishedToolkit]);
  expect(selectPublicationRuns([baselineTest, publishedToolkit], iteration)).toEqual([baselineTest, publishedToolkit]);
  expect(() => selectPublicationRuns([baseline, publishedToolkit], iteration))
    .toThrow("No matching Baseline Test_Split");
});

it("uses committed input and leaves existing output intact when a cited file is missing", () => {
  const record = {
    outcome: "parity" as const, testCount: 5, inputTokens: 3, outputTokens: 7, usd: 0.0002, seconds: 10,
  };
  const taskSet = "{}";
  const taskSetDigest = fileDigest(taskSet);
  const runs = makeRuns([{ ...record, group: 0 }, { ...record, group: 1 }]).map((run) => ({
    ...run, split: "test" as const, taskId: "test-task", score: { ...run.score!, taskId: "test-task" }, taskSetDigest,
  }));
  const table = collectBenchmarkTable(runs);
  const index = table.numbers.map(({ id, value, runIds }, i) => ({
    id, number: value, runId: runIds[0], file: "summary.json", field: `numbers[${i}]`,
  }));
  const iteration = {
    iteration: 1, toolkitCommit: runs[0]!.toolkitCommit, taskSetDigest, runIds: runs.map((run) => run.runId),
    status: "completed",
  };
  const blobs = new Map([
    ["bench/task-set.json", taskSet],
    ["docs/evidence/bench/run-records.jsonl", runs.map((run) => JSON.stringify(run)).join("\n")],
    ["docs/evidence/loop/iteration-log.jsonl", [
      JSON.stringify({ detail: iteration }),
      JSON.stringify({ detail: { ...iteration, iteration: 2, status: "incomplete" } }),
    ].join("\n")],
    ["docs/evidence/evidence-index.json", JSON.stringify({ entries: index })],
  ]);
  const git = vi.spyOn(childProcess, "execFileSync").mockImplementation((_file, args) => {
    if (args[0] === "rev-parse") return "dummy-head\n";
    if (args[0] === "log") return "2026-11-30T00:00:00Z\n";
    const path = args[1]!.split(":").slice(1).join(":");
    const data = blobs.get(path);
    if (data === undefined) throw new Error(`Not committed: ${path}`);
    return data;
  });
  const root = mkdtempSync(join(tmpdir(), "bench-table-test-"));
  try {
    const evidence = join(root, "docs", "evidence");
    mkdirSync(join(evidence, "bench"), { recursive: true });
    const output = join(evidence, "bench", "benchmark-table.md");
    writeFileSync(output, "Existing table\n");
    writeFileSync(join(evidence, "summary.json"), JSON.stringify({ numbers: index.map((entry) => entry.number) }));
    const io = { out: vi.fn(), err: vi.fn() };
    const args: string[] = [];
    expect(runBenchTable(args, root, io)).toBe(1);
    expect(io.err).toHaveBeenCalledWith(expect.stringContaining("iteration both All pairs run-0-baseline, run-0-toolkit, run-1-baseline, run-1-toolkit"));
    expect(readFileSync(output, "utf8")).toBe("Existing table\n");

    blobs.set("docs/evidence/summary.json", JSON.stringify({ numbers: index.map((entry) => entry.number) }));
    expect(runBenchTable(args, root, io)).toBe(0);
    expect(readFileSync(output, "utf8")).toBe(table.markdown);
  } finally {
    git.mockRestore();
    rmSync(root, { recursive: true, force: true });
  }
});
