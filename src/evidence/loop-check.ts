/**
 * Improvement_Loop part of the evidence check (task 25.4; Requirements 38.4, 38.5).
 *
 * When docs/evidence/loop/iteration-log.jsonl exists:
 *   - the Iteration_Log chain must be intact (1-based line of the first break);
 *   - Iteration numbers must run 1, 2, 3, ... with no gap;
 *   - every run id in the Iteration_Log must have a run record in
 *     docs/evidence/bench/run-records.jsonl (the published Cost_Ledger);
 *   - every run id of an Iteration (1 or more) in that ledger must appear in
 *     exactly one Iteration_Log entry.
 * Returns one message per problem; empty when the evidence is consistent.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AuditLog } from "../audit.js";

export const LOOP_LOG = join("loop", "iteration-log.jsonl");
export const BENCH_LEDGER = join("bench", "run-records.jsonl");

export function checkLoopEvidence(evidenceDir: string): { problems: string[]; info: string[] } {
  const problems: string[] = [];
  const info: string[] = [];
  const logPath = join(evidenceDir, LOOP_LOG);
  if (!existsSync(logPath)) return { problems, info };
  const chain = AuditLog.verifyChain(logPath);
  if (!chain.ok) problems.push(`loop: Iteration_Log chain broken at line ${chain.brokenLine} (${LOOP_LOG})`);

  const logRuns = new Map<string, number>();
  let expected = 1;
  const lines = readFileSync(logPath, "utf8").split(/\r?\n/).filter((l) => l.trim() !== "");
  lines.forEach((line, i) => {
    let detail: { iteration?: unknown; runIds?: unknown };
    try {
      detail = (JSON.parse(line) as { detail?: typeof detail }).detail ?? {};
    } catch {
      problems.push(`loop: Iteration_Log line ${i + 1} is not JSON`);
      return;
    }
    if (detail.iteration !== expected) problems.push(`loop: Iteration number gap at line ${i + 1}: expected ${expected}, found ${String(detail.iteration)}`);
    expected = typeof detail.iteration === "number" ? detail.iteration + 1 : expected + 1;
    for (const id of Array.isArray(detail.runIds) ? detail.runIds : []) {
      if (typeof id !== "string") continue;
      if (logRuns.has(id)) problems.push(`loop: run id ${id} appears in more than one Iteration_Log entry`);
      logRuns.set(id, detail.iteration as number);
    }
  });

  const ledgerPath = join(evidenceDir, BENCH_LEDGER);
  const ledger = new Map<string, number>();
  if (existsSync(ledgerPath)) {
    for (const line of readFileSync(ledgerPath, "utf8").split(/\r?\n/)) {
      if (!line.trim()) continue;
      const r = JSON.parse(line) as { runId: string; iteration: number };
      ledger.set(r.runId, r.iteration);
    }
  }
  for (const [id, it] of logRuns) if (!ledger.has(id)) problems.push(`loop: run id ${id} of Iteration ${it} has no run record in ${BENCH_LEDGER}`);
  for (const [id, it] of ledger) if (it >= 1 && !logRuns.has(id)) problems.push(`loop: Cost_Ledger run id ${id} (Iteration ${it}) has no Iteration_Log entry`);
  if (problems.length === 0) info.push(`loop: ${lines.length} Iteration_Log entries, ${logRuns.size} run ids, chain intact`);
  return { problems, info };
}
