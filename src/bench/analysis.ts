import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseTrace, type TraceCounts } from "../engine/trace-codec.js";
import type { Divergence, DivergenceKind, ParityReport } from "../engine/types.js";
import type { RunRecord } from "./run-record.js";
import type { BenchmarkTask } from "./task-set.js";

type AnalysisTask = Pick<BenchmarkTask, "id" | "split" | "file" | "symbol" | "pair" | "commit">;
type AnalysisRun = Pick<RunRecord, "runId" | "taskId" | "split" | "pair" | "started" | "status">;
type AnalysisReport = Pick<ParityReport, "unit" | "pair"> & { divergences: readonly Pick<Divergence, "kind">[] };

interface DevArtifacts {
  trace: string | Uint8Array;
  reports: readonly AnalysisReport[];
}

interface DevFinding {
  runId: string;
  pair: AnalysisRun["pair"];
  status: AnalysisRun["status"];
  cases: TraceCounts;
  divergences: Partial<Record<DivergenceKind, number>>;
}

/** Read only evidence that the committed Task_Set assigns to Dev_Split. */
export async function writeDevFindings(
  path: string,
  tasks: readonly AnalysisTask[],
  runs: readonly AnalysisRun[],
  loadDevArtifacts: (runId: string, taskId: string) => Promise<DevArtifacts>,
): Promise<DevFinding[]> {
  const devTasks = new Map(tasks.filter(task => task.split === "dev").map(task => [task.id, task]));
  const selected = runs.filter(run => run.started && run.split === "dev").map(run => {
    const task = devTasks.get(run.taskId);
    if (!task || run.pair !== task.pair) throw new Error(`Invalid Dev_Split run ${run.runId}`);
    return { run, task };
  });

  const findings: DevFinding[] = [];
  for (const { run, task } of selected) {
    const { trace, reports } = await loadDevArtifacts(run.runId, task.id);
    const parsed = parseTrace(trace);
    const unit = `${task.file}#${task.symbol}`;
    if (!parsed.ok || parsed.meta.commit !== task.commit || parsed.meta.unit !== unit) {
      throw new Error(`Invalid Dev_Split trace for ${run.runId}`);
    }
    const divergences: DevFinding["divergences"] = {};
    for (const report of reports) {
      if (report.pair !== task.pair || report.unit !== unit) {
        throw new Error(`Invalid Dev_Split report for ${run.runId}`);
      }
      for (const { kind } of report.divergences) divergences[kind] = (divergences[kind] ?? 0) + 1;
    }
    findings.push({ runId: run.runId, pair: run.pair, status: run.status, cases: parsed.meta.counts, divergences });
  }

  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(findings, null, 2) + "\n", "utf8");
  return findings;
}
