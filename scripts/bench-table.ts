import childProcess from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fileDigest } from "../src/bench/held-out.js";
import { collectBenchmarkTable, renderBenchmarkTable, selectPublicationRuns, type BenchmarkTableRun } from "../src/bench/table.js";
import { type EvidenceIndex, resolveField } from "./lib/numbers.js";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const EVIDENCE = "docs/evidence";
const TASK_SET = "bench/task-set.json";
const RECORDS = `${EVIDENCE}/bench/run-records.jsonl`;
const ITERATION_LOG = `${EVIDENCE}/loop/iteration-log.jsonl`;
const OUTPUT = `${EVIDENCE}/bench/benchmark-table.md`;
const USAGE = "usage: bench-table [<committed-runs.jsonl> <committed-iteration-log.jsonl>]\n"
  + "       bench-table --smoke <committed-runs.jsonl>";

interface IterationEvidence {
  iteration: number;
  toolkitCommit: string;
  taskSetDigest: string;
  runIds: string[];
  status: "completed" | "incomplete";
}

function jsonLines<T>(raw: string): T[] {
  return raw.replace(/^\uFEFF/, "").split(/\r?\n/).filter((line) => line.trim()).map((line) => JSON.parse(line) as T);
}

/** Read only the blob named by a pinned tree, even when its worktree copy is dirty. */
function committedFile(root: string, head: string, path: string): string {
  const gitPath = relative(root, resolve(root, path)).replace(/\\/g, "/");
  if (!gitPath || gitPath === ".." || gitPath.startsWith("../") || isAbsolute(gitPath)) {
    throw new Error(`Evidence path must stay inside the repository: ${path}`);
  }
  try {
    return childProcess.execFileSync("git", ["show", `${head}:${gitPath}`], {
      cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    throw new Error(`No committed evidence file at ${gitPath}`);
  }
}

export function latestCompletedIteration(raw: string): IterationEvidence {
  const completed = jsonLines<IterationEvidence | { detail: IterationEvidence }>(raw)
    .map((entry) => "detail" in entry ? entry.detail : entry)
    .filter((entry) => entry.status === "completed").sort((a, b) => b.iteration - a.iteration);
  if (!completed[0]) throw new Error("No completed benchmark iteration");
  return completed[0];
}

export function generateFromCommittedEvidence(root: string, runPath: string, iterationPath?: string): string {
  const head = childProcess.execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  const read = (path: string) => committedFile(root, head, path);
  const records = jsonLines<BenchmarkTableRun>(read(runPath));
  const iteration = iterationPath ? latestCompletedIteration(read(iterationPath)) : undefined;
  const runs = iteration ? selectPublicationRuns(records, iteration) : records;
  const digest = fileDigest(read(TASK_SET));
  if ((iteration && iteration.taskSetDigest !== digest) || runs.some((run) => run.taskSetDigest !== digest)) {
    throw new Error("Task_Set digest differs from committed benchmark evidence");
  }
  const taskSetCommittedAt = childProcess.execFileSync("git", ["log", "-1", "--format=%cI", head, "--", TASK_SET], {
    cwd: root, encoding: "utf8",
  }).trim();
  if (!taskSetCommittedAt || runs.some((run) => Date.parse(taskSetCommittedAt) >= Date.parse(run.startedAt))) {
    throw new Error("The Task_Set commit must precede the first scored run");
  }

  const table = collectBenchmarkTable(runs);
  let indexText: string;
  try {
    indexText = read(`${EVIDENCE}/evidence-index.json`);
  } catch {
    indexText = '{"entries":[]}';
  }
  const index = JSON.parse(indexText.replace(/^\uFEFF/, "")) as EvidenceIndex;
  const temp = mkdtempSync(join(tmpdir(), "twinport-table-"));
  try {
    const cached = new Map<string, boolean>();
    return renderBenchmarkTable(table, index.entries, (entry) => {
      const file = entry.file.split("#", 1)[0]!;
      const path = resolve(temp, file);
      const inside = relative(temp, path);
      if (!inside || inside === ".." || inside.startsWith("..\\") || inside.startsWith("../") || isAbsolute(inside)) return undefined;
      if (!cached.has(path)) {
        let content: string;
        try {
          content = read(`${EVIDENCE}/${file}`);
        } catch {
          cached.set(path, false);
          return undefined;
        }
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, content);
        cached.set(path, true);
      }
      if (!cached.get(path)) return undefined;
      const field = resolveField(temp, entry.file, entry.field);
      return field.ok ? field.value : undefined;
    });
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

function writeTable(root: string, markdown: string): void {
  const path = resolve(root, OUTPUT);
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(temp, markdown, { flag: "wx" });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function runBenchTable(
  args: readonly string[],
  root: string,
  io: { out: (text: string) => void; err: (text: string) => void },
): number {
  const [first, second, ...extra] = args.length ? args : [RECORDS, ITERATION_LOG];
  if (!first || !second || extra.length || second.startsWith("--") || (first.startsWith("--") && first !== "--smoke")) {
    io.err(`${USAGE}\n`);
    return 2;
  }
  try {
    if (first === "--smoke") io.out(generateFromCommittedEvidence(root, second));
    else {
      writeTable(root, generateFromCommittedEvidence(root, first, second));
      io.out(`${OUTPUT}\n`);
    }
    return 0;
  } catch (error) {
    io.err(`bench-table: ${error instanceof Error ? error.message : String(error)}\n`);
    return 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = runBenchTable(process.argv.slice(2), ROOT, {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
