/**
 * Improvement_Loop state machine (task 25.1; Requirements 38.1, 38.3, 38.7,
 * 38.11, 38.12).
 *
 * Each Iteration runs benchmark -> analysis -> change, then appends its
 * Iteration_Log entry. The loop is resumable: it starts at the Iteration after
 * the last logged one, and the benchmark step itself skips every run already in
 * the Cost_Ledger, so a restart never repeats a finished or failed run.
 *
 * Stops (Requirement 38.12): at the deadline or when the started-run count
 * reaches the Run-count cap no new Iteration or step starts. An Iteration whose
 * benchmark step did not finish every planned run is logged "incomplete".
 * A Task_Set digest that differs from Iteration 1's is logged "incomplete" with
 * "Task_Set changed" and stops the loop (Requirement 38.7).
 * Iteration 1 runs both arms; later Iterations run the Toolkit_Arm only and
 * pair with the Iteration 1 Baseline (Requirement 38.11), unless the caller
 * says the Baseline is stale (scorer, agent, model, effort or N changed).
 */
import type { Arm } from "./codex-driver.js";
import type { ChangeDone } from "./change-handoff.js";

export interface LoopDeps {
  now: () => Date;
  deadline: Date;
  runCap: number;
  /** Started runs in the Cost_Ledger, rebuilt from the records on every call. */
  startedRuns: () => number;
  taskSetDigest: () => string;
  /** Iterations already in the Iteration_Log, with their Task_Set digests. */
  logged: () => { iteration: number; taskSetDigest: string }[];
  /** True when a Baseline-relevant value changed since the last Baseline run. */
  baselineStale?: (iteration: number) => boolean;
  /** Runs the benchmark step; `finished` is false when a stop left planned runs unstarted. */
  benchmark: (iteration: number, arms: readonly Arm[]) => Promise<{ finished: boolean; reason?: string }>;
  /** Writes the findings file from Dev_Split data only; returns its path and the paths it read. */
  analyze: (iteration: number) => Promise<{ findings: string; paths: string[] }>;
  change: (iteration: number, findings: string) => Promise<ChangeDone & { paths?: string[] }>;
  record: (entry: {
    iteration: number; status: "completed" | "incomplete"; reason?: string;
    changeSummary: string; changeCommits: string[]; analysisPaths: string[]; changePaths: string[];
  }) => void;
  /** Stop after this many Iterations in this process (default unlimited). */
  maxIterations?: number;
}

export type LoopStop = "deadline" | "run-count cap" | "Task_Set changed" | "benchmark incomplete" | "max iterations";

export async function runLoop(d: LoopDeps): Promise<{ ran: number[]; stopped: LoopStop }> {
  const ran: number[] = [];
  const halted = (): LoopStop | undefined => {
    if (d.now().getTime() >= d.deadline.getTime()) return "deadline";
    if (d.startedRuns() >= d.runCap) return "run-count cap";
    return undefined;
  };
  for (;;) {
    const log = d.logged();
    const n = (log.at(-1)?.iteration ?? 0) + 1;
    if (d.maxIterations !== undefined && ran.length >= d.maxIterations) return { ran, stopped: "max iterations" };
    const first = log.find((e) => e.iteration === 1);
    if (first && first.taskSetDigest !== d.taskSetDigest()) {
      d.record({ iteration: n, status: "incomplete", reason: "Task_Set changed", changeSummary: "", changeCommits: [], analysisPaths: [], changePaths: [] });
      return { ran, stopped: "Task_Set changed" };
    }
    const stop = halted();
    if (stop) return { ran, stopped: stop };

    const arms: readonly Arm[] = n === 1 || d.baselineStale?.(n) ? ["baseline", "toolkit"] : ["toolkit"];
    const bench = await d.benchmark(n, arms);
    ran.push(n);
    if (!bench.finished) {
      d.record({ iteration: n, status: "incomplete", reason: bench.reason ?? "benchmark step stopped before every planned run", changeSummary: "", changeCommits: [], analysisPaths: [], changePaths: [] });
      return { ran, stopped: "benchmark incomplete" };
    }
    // The benchmark step finished, so the Iteration is completed even when a stop skips its later steps.
    if (halted()) {
      d.record({ iteration: n, status: "completed", changeSummary: "no change: stop reached after the benchmark step", changeCommits: [], analysisPaths: [], changePaths: [] });
      return { ran, stopped: halted()! };
    }
    const analysis = await d.analyze(n);
    const change = halted() ? { iteration: n, commits: [], summary: "no change: stop reached after the analysis step", paths: [] } : await d.change(n, analysis.findings);
    d.record({
      iteration: n, status: "completed", changeSummary: change.summary, changeCommits: change.commits,
      analysisPaths: analysis.paths, changePaths: change.paths ?? [],
    });
  }
}
