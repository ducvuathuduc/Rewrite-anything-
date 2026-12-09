import { existsSync, readFileSync } from "node:fs";
import { AuditLog, type AuditEvent } from "../audit.js";
import type { collectBenchmarkTable } from "./table.js";

type BenchmarkRows = ReturnType<typeof collectBenchmarkTable>["rows"];

export interface IterationEntry {
  iteration: number;
  toolkitCommit: string;
  taskSetDigest: string;
  results: { dev: BenchmarkRows; test: BenchmarkRows };
  runIds: readonly string[];
  changeSummary: string;
  changeCommits: readonly string[];
  analysisPaths: readonly string[];
  changePaths: readonly string[];
  status: "completed" | "incomplete";
  reason?: string;
}

const RUN_ID = "improvement-loop";
const ENGINE = "benchmark";
const GENESIS = "0".repeat(64);
const COMMIT = /^[0-9a-f]{40}$/;
const DIGEST = /^[0-9a-f]{64}$/;

function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(item => typeof item === "string" && item.trim() !== "");
}

function checkEntry(entry: IterationEntry, expected: number, seenRunIds: Set<string>): void {
  if (entry.iteration !== expected) throw new Error(`Expected iteration ${expected}; found ${entry.iteration}`);
  if (!COMMIT.test(entry.toolkitCommit) || !DIGEST.test(entry.taskSetDigest)) {
    throw new Error(`Invalid Toolkit commit or Task_Set digest for iteration ${expected}`);
  }
  if (entry.status !== "completed" && entry.status !== "incomplete") {
    throw new Error(`Invalid status for iteration ${expected}`);
  }
  if (entry.status === "incomplete" && (typeof entry.reason !== "string" || !entry.reason.trim())) {
    throw new Error(`An incomplete iteration needs a reason (iteration ${expected})`);
  }
  if (!entry.results || !Array.isArray(entry.results.dev) || !Array.isArray(entry.results.test) ||
      !strings(entry.runIds) || !strings(entry.analysisPaths) || !strings(entry.changePaths) ||
      typeof entry.changeSummary !== "string" || !strings(entry.changeCommits) ||
      entry.changeCommits.some(commit => !COMMIT.test(commit))) {
    throw new Error(`Invalid results, run ids, change summary or paths for iteration ${expected}`);
  }
  for (const runId of entry.runIds) {
    if (seenRunIds.has(runId)) throw new Error(`Duplicate run id ${runId} in iteration ${expected}`);
    seenRunIds.add(runId);
  }
}

function readLog(path: string): { entries: IterationEntry[]; lastHash: string; runIds: Set<string> } {
  const entries: IterationEntry[] = [];
  const runIds = new Set<string>();
  let lastHash = GENESIS;
  if (!existsSync(path)) return { entries, lastHash, runIds };

  const raw = readFileSync(path, "utf8");
  if (raw === "") return { entries, lastHash, runIds };
  const lines = raw.split("\n");
  if (lines.pop() !== "") throw new Error(`Unterminated Iteration Log at line ${lines.length + 1}`);
  for (const [index, line] of lines.entries()) {
    let event: AuditEvent;
    try {
      event = JSON.parse(line);
      if (!event || JSON.stringify(event) !== line || event.runId !== RUN_ID ||
          event.engine !== ENGINE || event.type !== "run_done" || !event.detail) {
        throw new Error("Invalid Iteration Log event");
      }
    } catch {
      throw new Error(`Invalid Iteration Log event at line ${index + 1}`);
    }
    const { previousHash, ...entry } = event.detail;
    if (lastHash !== previousHash) throw new Error(`Invalid previous hash at line ${index + 1}`);
    checkEntry(entry as unknown as IterationEntry, index + 1, runIds);
    entries.push(entry as unknown as IterationEntry);
    lastHash = event.hash;
  }
  const verification = AuditLog.verifyChain(path);
  if (!verification.ok) throw new Error(`Invalid Iteration Log chain at line ${verification.brokenLine}`);
  return { entries, lastHash, runIds };
}

export function readIterations(path: string): IterationEntry[] {
  return readLog(path).entries;
}

/** Called by the single Improvement_Loop writer while it owns the loop lock. */
export function appendIteration(path: string, entry: IterationEntry): void {
  const { entries, lastHash, runIds } = readLog(path);
  checkEntry(entry, entries.length + 1, runIds);
  new AuditLog(path, RUN_ID).append(ENGINE, "run_done", { ...entry, previousHash: lastHash });
}
