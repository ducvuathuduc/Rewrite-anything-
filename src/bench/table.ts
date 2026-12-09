import { type EvidenceEntry, numbersEqual } from "../evidence/numbers.js";
import { type CodexRunResult, type NotReported } from "./codex-driver.js";
import type { BenchArm, ScoreRecord } from "./scorer.js";

export interface BenchmarkTableRun extends Pick<CodexRunResult,
  "runId" | "taskId" | "arm" | "agent" | "requestedModel" | "returnedModel" |
  "reasoningEffort" | "status" | "startedAt" | "endedAt" | "usage"> {
  reason?: string;
  pair: string;
  agentVersion: string;
  taskSetDigest: string;
  toolkitCommit: string;
  iteration: number;
  scorerVersion: string;
  split?: "dev" | "test";
  score?: Pick<ScoreRecord, "runId" | "taskId" | "arm" | "pair" | "runStatus" |
    "atParity" | "build" | "tests" | "divergencesCaught" | "escapedDivergences">;
  cost: { label: "estimated"; usd: number | NotReported };
}

interface OptionalSum {
  sum: number;
  omitted: number;
}

interface Counts {
  n: number;
  parity: number;
  compile: number;
  testsPassed: number;
  testsTotal: number;
  caught: number;
  escaped: number;
  inputTokens: OptionalSum;
  outputTokens: OptionalSum;
  costUsd: OptionalSum;
  wallSeconds: number;
}

interface TableRow extends Counts {
  arm: BenchArm;
  pair: string;
  runIds: string[];
  parityRate: string | null;
  compileRate: string | null;
}

interface TableNumber {
  id: string;
  metric: string;
  value: string;
  arm: BenchArm | "both";
  pair: string;
  runIds: string[];
}

interface BenchmarkTable {
  rows: TableRow[];
  numbers: TableNumber[];
  markdown: string;
}

const ARMS = ["baseline", "toolkit"] as const;
const TOTAL = "All pairs";
const MATCHED_FIELDS = ["taskSetDigest", "agent", "agentVersion", "requestedModel", "reasoningEffort", "scorerVersion"] as const;

/** Select the Test_Split of the last completed iteration and comparable baseline evidence. */
export function selectPublicationRuns(
  runs: readonly BenchmarkTableRun[],
  iteration: { iteration: number; toolkitCommit: string; runIds: readonly string[] },
): BenchmarkTableRun[] {
  const iterationRunIds = new Set(iteration.runIds);
  // The publication evidence mirrors Test_Split runs, while the log also names Dev_Split runs.
  const toolkit = runs.filter((run) => run.arm === "toolkit" && run.split === "test" && iterationRunIds.has(run.runId));
  const reference = toolkit[0];
  if (!reference || toolkit.some((run) => run.iteration !== iteration.iteration || run.toolkitCommit !== iteration.toolkitCommit)) {
    throw new Error(`No matching Toolkit Test_Split evidence for completed iteration ${iteration.iteration}`);
  }

  const coverage = (batch: BenchmarkTableRun[]) => JSON.stringify(batch.map((run) => `${run.pair}/${run.taskId}`).sort());
  const expected = coverage(toolkit);
  const groups = new Map<number, BenchmarkTableRun[]>();
  for (const run of runs) {
    if (run.arm !== "baseline" || run.split !== "test" || run.iteration > iteration.iteration ||
        !MATCHED_FIELDS.every((key) => run[key] === reference[key])) continue;
    const group = groups.get(run.iteration) ?? [];
    group.push(run);
    groups.set(run.iteration, group);
  }
  for (const number of [...groups.keys()].sort((a, b) => b - a)) {
    const baseline = groups.get(number)!;
    if (coverage(baseline) === expected && baseline.every((run) => run.score)) return [...baseline, ...toolkit];
  }
  throw new Error(`No matching Baseline Test_Split evidence for completed iteration ${iteration.iteration}`);
}

function countsFor(runs: readonly BenchmarkTableRun[]): Counts {
  const counts: Counts = {
    n: runs.length, parity: 0, compile: 0, testsPassed: 0, testsTotal: 0, caught: 0, escaped: 0,
    inputTokens: { sum: 0, omitted: 0 }, outputTokens: { sum: 0, omitted: 0 },
    costUsd: { sum: 0, omitted: 0 }, wallSeconds: 0,
  };
  for (const run of runs) {
    const { score, runId, status, arm, pair, taskId } = run;
    if (!score || score.runId !== runId || score.arm !== arm || score.pair !== pair ||
        score.taskId !== taskId || score.runStatus !== status) {
      throw new Error(`Missing or inconsistent score for ${arm} ${pair} ${runId}`);
    }
    if (status === "completed") {
      counts.parity += Number(score.atParity);
      counts.compile += Number(score.build === "passed");
      counts.testsPassed += score.tests.passed;
    }
    counts.testsTotal += score.tests.total;
    if (typeof score.divergencesCaught === "number") counts.caught += score.divergencesCaught;
    counts.escaped += score.escapedDivergences;

    add(counts.inputTokens, run.usage.input_tokens);
    add(counts.outputTokens, run.usage.output_tokens);
    add(counts.costUsd, run.cost.usd);

    const elapsed = Date.parse(run.endedAt) - Date.parse(run.startedAt);
    if (!Number.isFinite(elapsed) || elapsed < 0) throw new Error(`Invalid wall time for ${arm} ${pair} ${runId}`);
    counts.wallSeconds += Math.floor(elapsed / 1000);
  }
  return counts;
}

function add(target: OptionalSum, value: number | NotReported): void {
  if (value === "not reported") target.omitted++;
  else target.sum += value;
}

function makeRow(arm: BenchArm, pair: string, runs: readonly BenchmarkTableRun[]): TableRow {
  const counts = countsFor(runs);
  const { n, parity, compile } = counts;
  return {
    ...counts, arm, pair, runIds: runs.map((run) => run.runId),
    parityRate: n === 0 ? null : (parity / n).toFixed(2),
    compileRate: n === 0 ? null : (compile / n).toFixed(2),
  };
}

/** Compute all rows and list the numeric fields the Evidence_Index must back. */
export function collectBenchmarkTable(runs: readonly BenchmarkTableRun[]): BenchmarkTable {
  const sorted = [...runs].sort((a, b) => a.runId < b.runId ? -1 : a.runId > b.runId ? 1 : 0);
  const allIds = sorted.map((run) => run.runId);
  if (new Set(allIds).size !== sorted.length) throw new Error("Duplicate benchmark run id");
  const reference = sorted.find((run) => run.arm === "toolkit") ?? sorted[0];
  if (!reference) throw new Error("No scored benchmark runs");
  if (sorted.some((run) => !MATCHED_FIELDS.every((key) => run[key] === reference[key]))) {
    throw new Error("Benchmark runs have incomparable configurations");
  }

  const numbers: TableNumber[] = [];
  // Requirement 20.9: a task with unequal run counts per arm is listed as unpaired and left out of both arms.
  const unpaired: { taskId: string; baseline: number; toolkit: number }[] = [];
  for (const taskId of [...new Set(sorted.map((run) => run.taskId))].sort()) {
    const baseline = sorted.filter((run) => run.taskId === taskId && run.arm === "baseline").length;
    const toolkit = sorted.filter((run) => run.taskId === taskId && run.arm === "toolkit").length;
    if (baseline !== toolkit) unpaired.push({ taskId, baseline, toolkit });
  }
  const unpairedIds = new Set(unpaired.map((u) => u.taskId));
  const paired = sorted.filter((run) => !unpairedIds.has(run.taskId));
  if (paired.length === 0) throw new Error("No paired benchmark runs");
  const mark = (arm: TableNumber["arm"], pair: string, runIds: string[], metric: string, value: string | number) => {
    const scope = pair === TOTAL ? "total" : pair.replace("->", "-to-");
    const id = `benchmark.${arm}.${scope}.${metric}`;
    numbers.push({ id, metric, arm, pair, runIds: runIds.length ? runIds : allIds, value: String(value) });
    return `${value}<!--@${id}-->`;
  };
  const iteration = mark("both", TOTAL, allIds, "iteration", reference.iteration);
  const models = [...new Set(paired.map((run) => run.returnedModel).filter((model) => model !== "not reported"))].sort();
  const firstDate = paired.map((run) => run.startedAt).sort()[0]!.slice(0, 10);
  const lastDate = paired.map((run) => run.endedAt).sort().at(-1)!.slice(0, 10);
  const rows: TableRow[] = [];
  const pairs = [...new Set(paired.map((run) => run.pair))].sort();
  for (const pair of pairs) {
    for (const arm of ARMS) rows.push(makeRow(arm, pair, paired.filter((run) => run.arm === arm && run.pair === pair)));
  }
  for (const arm of ARMS) rows.push(makeRow(arm, TOTAL, paired.filter((run) => run.arm === arm)));

  const lines = [
    "# Benchmark table", "",
    `Iteration ${iteration}. Toolkit commit \`${reference.toolkitCommit}\`. Task set SHA-256 \`${reference.taskSetDigest}\`.`,
    `Agent ${reference.agent} ${reference.agentVersion}. Requested model ${reference.requestedModel}, reasoning effort ${reference.reasoningEffort}. Provider model ${models.join(", ") || "not reported"}. Scorer ${reference.scorerVersion}.`,
    `Run dates ${firstDate} to ${lastDate} UTC.`, "",
    "| Arm | Language pair | N | Parity rate | Compile rate | Tests passed / total | Divergences caught | Escaped divergences | Input tokens | Output tokens | Estimated cost (USD) | Wall time (s) |",
    "| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
  ];
  for (const row of rows) {
    const { arm, pair, runIds, n } = row;
    const metric = (name: string, value: string | number) => mark(arm, pair, runIds, name, value);
    const rate = (name: string, count: number, fraction: string | null) => {
      const ratio = `${metric(`${name}-count`, count)}/${metric(`${name}-n`, n)}`;
      return `${ratio} (${fraction === null ? "not applicable" : metric(`${name}-rate`, fraction)})`;
    };
    const partial = (name: string, { sum, omitted }: OptionalSum, formatted: string | number = sum) => {
      const value = omitted === n ? "not reported" : metric(name, formatted);
      return omitted === 0 ? value : `${value} (${metric(`${name}-omitted`, omitted)} omitted)`;
    };
    const cells = [
      arm, pair, metric("n", n), rate("parity", row.parity, row.parityRate), rate("compile", row.compile, row.compileRate),
      `${metric("tests-passed", row.testsPassed)}/${metric("tests-total", row.testsTotal)}`,
      arm === "baseline" ? "not applicable" : metric("divergences-caught", row.caught),
      metric("escaped-divergences", row.escaped), partial("input-tokens", row.inputTokens),
      partial("output-tokens", row.outputTokens),
      partial("cost-usd", row.costUsd, row.costUsd.sum.toFixed(4)),
      metric("wall-seconds", row.wallSeconds),
    ];
    lines.push(`| ${cells.join(" | ")} |`);
  }
  const omissions: string[] = [];
  for (const run of paired) {
    const missing = [];
    if (run.usage.input_tokens === "not reported") missing.push("input tokens");
    if (run.usage.output_tokens === "not reported") missing.push("output tokens");
    if (run.cost.usd === "not reported") missing.push("estimated cost");
    if (missing.length) omissions.push(`- \`${run.runId}\` (${run.arm}, ${run.pair}) has ${missing.join(", ")} marked not reported.`);
  }
  if (omissions.length) lines.push("", "### Provider omissions", "", ...omissions);
  if (unpaired.length) {
    lines.push("", "### Unpaired tasks", "", "Left out of the Parity rate and the totals of both arms (run counts per arm):", "");
    for (const u of unpaired) lines.push(`- \`${u.taskId}\`: baseline ${u.baseline}, toolkit ${u.toolkit}`);
  }
  const mismatched = paired.filter((run) => run.returnedModel !== "not reported" && !run.returnedModel.includes(run.requestedModel));
  const unreported = paired.filter((run) => run.returnedModel === "not reported");
  if (mismatched.length || unreported.length) {
    lines.push("", "### Model check", "");
    for (const run of mismatched) lines.push(`- \`${run.runId}\` (${run.arm}, ${run.pair}): model mismatch, requested ${run.requestedModel}, returned ${run.returnedModel}.`);
    if (unreported.length) lines.push(`- The provider returned no model name for ${unreported.length} of ${paired.length} runs; they are marked not reported.`);
  }
  const failed = paired.filter((run) => run.status === "failed");
  if (failed.length) {
    lines.push("", "### Failed runs", "", "Kept as failed, counted in N, not at parity and not compiled (Requirement 20.6):", "");
    for (const run of failed) lines.push(`- \`${run.runId}\` (${run.arm}, ${run.pair}, ${run.taskId}): ${run.reason ?? "failed"}.`);
  }
  const noTests = [...new Set(paired.filter((run) => run.score!.tests.total === 0).map((run) => run.taskId))].sort();
  if (noTests.length) {
    lines.push("", "### Ported source tests", "", `${noTests.length} of ${new Set(paired.map((run) => run.taskId)).size} tasks have no committed source-test suite, so their tests total is 0 and the Tests column covers the other tasks only.`);
  }
  return { rows, numbers, markdown: lines.join("\n") + "\n" };
}

export function renderBenchmarkTable(
  table: BenchmarkTable,
  entries: readonly EvidenceEntry[],
  readNumber: (entry: EvidenceEntry) => unknown,
): string {
  const entriesById = new Map(entries.map((entry) => [entry.id, entry]));
  for (const { id, metric, value, arm, pair, runIds } of table.numbers) {
    const entry = entriesById.get(id);
    const location = `${metric} ${arm} ${pair} ${runIds.join(", ")}`;
    if (!entry || entry.unresolved || !runIds.includes(entry.runId)) {
      throw new Error(`${location}: no resolved Evidence_Index entry @${id}`);
    }
    if (!numbersEqual(value, entry.number) || !numbersEqual(entry.number, readNumber(entry))) {
      throw new Error(`${location}: missing or mismatched evidence field ${entry.file}#${entry.field} for @${id}`);
    }
  }
  return table.markdown;
}
