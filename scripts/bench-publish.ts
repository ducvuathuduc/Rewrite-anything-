/**
 * bench-publish: mirror benchmark evidence into docs/evidence/ and append the
 * Iteration_Log entry of one Iteration (tasks 25.1 and 25.6; Requirements
 * 21.2, 38.3, 38.4, 38.10).
 *
 * Usage:
 *   node dist-scripts/scripts/bench-publish.js --iteration <n> --status <completed|incomplete>
 *     [--reason <text>] [--change-summary <text>] [--change-commits <sha,...>]
 *     [--analysis-paths <p,...>] [--change-paths <p,...>] [--with-traces] [--root <dir>]
 *
 * Steps:
 *   1. Reads the private Cost_Ledger (`<bench home>/private/runs/run-records.jsonl`).
 *   2. Writes every run record of Iterations 1..n to
 *      docs/evidence/bench/run-records.jsonl (transcript paths made relative)
 *      and copies each run's redacted transcripts to docs/evidence/bench/transcripts/.
 *   3. Appends the Iteration_Log entry of Iteration n (unless it is there):
 *      its Toolkit commit, the Task_Set digest, per-split results in the
 *      Requirement 21.1 columns (Toolkit runs of n paired with the latest
 *      comparable Baseline runs), every run id of n, the change and the paths.
 *   4. For the Test_Split table of the last completed Iteration: writes
 *      docs/evidence/bench/table-numbers.json (each printed number with the run
 *      ids it sums) and replaces the `benchmark.*` Evidence_Index entries.
 *   5. With --with-traces: writes the Test_Split Held_Out_Traces of the
 *      published tasks to docs/evidence/bench/held-out/ (after the loop stops).
 *
 * Then commit, and run `node dist-scripts/scripts/bench-table.js` to write
 * docs/evidence/bench/benchmark-table.md from the committed files.
 */
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { benchPaths, fileDigest } from "../src/bench/held-out.js";
import { HELDOUT_KEY_ENV, openTrace, parseHeldOutKey, readEnvFileValue } from "../src/bench/held-out-vault.js";
import { appendIteration, readIterations, type IterationEntry } from "../src/bench/iteration-log.js";
import { readRunRecords, type RunRecord } from "../src/bench/run-record.js";
import { collectBenchmarkTable, selectPublicationRuns, type BenchmarkTableRun } from "../src/bench/table.js";
import { spawnSync } from "node:child_process";

const EVIDENCE = "docs/evidence";
export const RECORDS = `${EVIDENCE}/bench/run-records.jsonl`;
export const ITERATION_LOG = `${EVIDENCE}/loop/iteration-log.jsonl`;
export const TABLE_NUMBERS = `${EVIDENCE}/bench/table-numbers.json`;
const INDEX = `${EVIDENCE}/evidence-index.json`;

interface Args {
  root: string;
  iteration: number;
  status: "completed" | "incomplete";
  reason?: string;
  changeSummary: string;
  changeCommits: string[];
  analysisPaths: string[];
  changePaths: string[];
  withTraces: boolean;
}

function parseArgs(argv: readonly string[]): Args {
  const a: Partial<Args> & { withTraces: boolean } = { withTraces: false, changeSummary: "", changeCommits: [], analysisPaths: [], changePaths: [] };
  const list = (v: string) => v.split(",").map((s) => s.trim()).filter(Boolean);
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    const v = () => {
      const x = argv[++i];
      if (x === undefined) throw new Error(`${t} needs a value`);
      return x;
    };
    if (t === "--root") a.root = v();
    else if (t === "--iteration") a.iteration = Number(v());
    else if (t === "--status") a.status = v() as Args["status"];
    else if (t === "--reason") a.reason = v();
    else if (t === "--change-summary") a.changeSummary = v();
    else if (t === "--change-commits") a.changeCommits = list(v());
    else if (t === "--analysis-paths") a.analysisPaths = list(v());
    else if (t === "--change-paths") a.changePaths = list(v());
    else if (t === "--with-traces") a.withTraces = true;
    else throw new Error(`unknown argument: ${t}`);
  }
  if (!Number.isSafeInteger(a.iteration) || a.iteration! < 1) throw new Error("--iteration must be a positive integer");
  if (a.status !== "completed" && a.status !== "incomplete") throw new Error("--status must be completed or incomplete");
  return { root: resolve(a.root ?? "."), ...a } as Args;
}

/** Published form of a run record: no absolute transcript paths. */
function published(r: RunRecord): RunRecord {
  return { ...r, transcripts: r.transcripts.map((p) => `bench/transcripts/${basename(p)}`) };
}

/** Toolkit runs of `iteration` in `split`, paired with the latest comparable Baseline runs of the same tasks. */
export function pairedRuns(records: readonly RunRecord[], iteration: number, split: "dev" | "test"): BenchmarkTableRun[] {
  const own = records.filter((r) => r.iteration === iteration && r.split === split) as BenchmarkTableRun[];
  const toolkit = own.filter((r) => r.arm === "toolkit");
  if (toolkit.length === 0) return [];
  const ids = toolkit.map((r) => r.runId);
  if (split === "test") {
    return selectPublicationRuns(records.filter((r) => r.split === split && r.iteration >= 1) as BenchmarkTableRun[], {
      iteration, toolkitCommit: toolkit[0]!.toolkitCommit, runIds: ids,
    });
  }
  // Dev_Split: selectPublicationRuns reads the Test_Split only. Pair each task's Toolkit runs with the
  // latest earlier-or-equal Iteration's Baseline runs of that task under the same run configuration.
  const ref = toolkit[0]!;
  const same = (r: RunRecord) => r.taskSetDigest === ref.taskSetDigest && r.agent === ref.agent && r.agentVersion === ref.agentVersion
    && r.requestedModel === ref.requestedModel && r.reasoningEffort === ref.reasoningEffort && r.scorerVersion === ref.scorerVersion;
  const tasks = new Set(toolkit.map((r) => r.taskId));
  const baseline = records.filter((r) => r.arm === "baseline" && r.split === split && r.iteration >= 1 && r.iteration <= iteration
    && tasks.has(r.taskId) && same(r) && r.score) as BenchmarkTableRun[];
  const latest = new Map<string, number>();
  for (const r of baseline) latest.set(r.taskId, Math.max(latest.get(r.taskId) ?? 0, r.iteration));
  return [...baseline.filter((r) => r.iteration === latest.get(r.taskId)), ...toolkit];
}

function rowsOf(runs: readonly BenchmarkTableRun[]): IterationEntry["results"]["dev"] {
  return runs.length === 0 ? [] : collectBenchmarkTable(runs).rows;
}

const fieldOf = (id: string) => id.replace(/\./g, "_");

export function main(argv: readonly string[]): number {
  const a = parseArgs(argv);
  const paths = benchPaths();
  const ledger = readRunRecords(join(paths.runs, "run-records.jsonl"));
  const upTo = ledger.filter((r) => r.iteration >= 1 && r.iteration <= a.iteration);
  const mine = upTo.filter((r) => r.iteration === a.iteration);
  if (mine.length === 0) throw new Error(`no run records for iteration ${a.iteration}`);
  const unscored = mine.filter((r) => !r.score);
  if (unscored.length > 0) throw new Error(`runs without a score: ${unscored.map((r) => `${r.runId} (${r.scoreError ?? "not scored"})`).join(", ")}`);

  // 2. Run records and transcripts.
  mkdirSync(join(a.root, EVIDENCE, "bench", "transcripts"), { recursive: true });
  for (const r of upTo) {
    for (const t of r.transcripts) if (existsSync(t)) copyFileSync(t, join(a.root, EVIDENCE, "bench", "transcripts", basename(t)));
  }
  const sorted = [...upTo].sort((x, y) => x.iteration - y.iteration || (x.startedAt < y.startedAt ? -1 : x.startedAt > y.startedAt ? 1 : x.runId < y.runId ? -1 : 1));
  writeFileSync(join(a.root, RECORDS), sorted.map((r) => JSON.stringify(published(r)) + "\n").join(""));

  // 3. Iteration_Log.
  const logPath = join(a.root, ITERATION_LOG);
  const entries = readIterations(logPath);
  const toolkitCommit = mine.find((r) => r.arm === "toolkit")?.toolkitCommit ?? mine[0]!.toolkitCommit;
  if (!entries.some((e) => e.iteration === a.iteration)) {
    const entry: IterationEntry = {
      iteration: a.iteration, toolkitCommit, taskSetDigest: mine[0]!.taskSetDigest,
      results: { dev: rowsOf(pairedRuns(upTo, a.iteration, "dev")), test: rowsOf(pairedRuns(upTo, a.iteration, "test")) },
      runIds: mine.map((r) => r.runId).sort(),
      changeSummary: a.changeSummary, changeCommits: a.changeCommits,
      analysisPaths: a.analysisPaths, changePaths: a.changePaths,
      status: a.status, ...(a.reason ? { reason: a.reason } : {}),
    };
    mkdirSync(dirname(logPath), { recursive: true });
    appendIteration(logPath, entry);
  }

  // 4. Table numbers and Evidence_Index entries of the last completed Iteration's Test_Split.
  const completed = readIterations(logPath).filter((e) => e.status === "completed").sort((x, y) => y.iteration - x.iteration)[0];
  if (completed) {
    const runs = selectPublicationRuns(sorted.map(published) as BenchmarkTableRun[], completed);
    const table = collectBenchmarkTable(runs);
    const numbers: Record<string, { value: string; metric: string; arm: string; pair: string; runIds: string[] }> = {};
    for (const n of table.numbers) numbers[fieldOf(n.id)] = { value: n.value, metric: n.metric, arm: n.arm, pair: n.pair, runIds: n.runIds };
    writeFileSync(join(a.root, TABLE_NUMBERS), JSON.stringify({
      about: "Every number printed in benchmark-table.md, with the run ids of docs/evidence/bench/run-records.jsonl it is computed from (src/bench/table.ts).",
      iteration: completed.iteration, toolkitCommit: completed.toolkitCommit, numbers,
    }, null, 2) + "\n");
    const indexPath = join(a.root, INDEX);
    const index = JSON.parse(readFileSync(indexPath, "utf8").replace(/^\uFEFF/, "")) as { entries: { id: string }[] };
    const kept = index.entries.filter((e) => !e.id.startsWith("benchmark."));
    const added = table.numbers.map((n) => ({
      id: n.id, number: n.value, runId: n.runIds[0]!, llmLabel: "live LLM",
      file: "bench/table-numbers.json", field: `numbers.${fieldOf(n.id)}.value`,
    }));
    writeFileSync(indexPath, JSON.stringify({ ...index, entries: [...kept, ...added] }, null, 2) + "\n");
    process.stdout.write(`bench-publish: ${added.length} Evidence_Index entries for iteration ${completed.iteration}\n`);

    // 5. Held-out traces of the published Test_Split tasks.
    if (a.withTraces) {
      const common = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: a.root, encoding: "utf8" }).stdout?.trim();
      const raw = process.env[HELDOUT_KEY_ENV]?.trim() || readEnvFileValue(join(a.root, ".env"), HELDOUT_KEY_ENV)
        || (common ? readEnvFileValue(join(dirname(common), ".env"), HELDOUT_KEY_ENV) : undefined);
      if (!raw) throw new Error(`${HELDOUT_KEY_ENV} is unavailable`);
      const key = parseHeldOutKey(raw);
      try {
        mkdirSync(join(a.root, EVIDENCE, "bench", "held-out"), { recursive: true });
        for (const taskId of [...new Set(runs.map((r) => r.taskId))].sort()) {
          const bytes = openTrace(paths, taskId, key);
          writeFileSync(join(a.root, EVIDENCE, "bench", "held-out", `${taskId}.trace`), bytes);
          process.stdout.write(`bench-publish: held-out trace ${taskId} sha256 ${fileDigest(bytes)}\n`);
        }
      } finally {
        key.fill(0);
      }
    }
  }
  process.stdout.write(`bench-publish: ${sorted.length} run records, iteration ${a.iteration} ${a.status}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`bench-publish: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
