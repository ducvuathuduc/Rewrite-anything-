import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ArmEntry } from "./arm-check.js";
import type { ModelPrice } from "./approval.js";
import { NOT_REPORTED, type CodexRunResult, type CodexUsage, type NotReported } from "./codex-driver.js";
import type { ScoreRecord } from "./scorer.js";
import type { PairName, SplitName } from "./task-set.js";

export interface RunRecord extends Omit<CodexRunResult, "reason"> {
  reason?: string;
  started: boolean;
  agentVersion: string;
  taskSetDigest: string;
  toolkitCommit: string;
  iteration: number;
  pair: PairName;
  split?: SplitName;
  repetition: number;
  promptDigest: string;
  snapshotDigest: string;
  tokenBudget: "not enforced";
  wallLimitMs: number;
  inventory: readonly ArmEntry[];
  differences?: string[];
  scorerVersion: string;
  score?: ScoreRecord;
  /** Why scoring failed after its retries; the run then has no score. */
  scoreError?: string;
  /** Operator note on the record (for example why a smoke run was relabelled). */
  note?: string;
  cost: RunCost;
}

interface RunCost {
  label: "estimated";
  usd: number | NotReported;
  usage: CodexUsage;
}

export function estimatedCost(result: CodexRunResult, price: ModelPrice | undefined): RunCost {
  const usage = result.usage;
  const absent: RunCost = { label: "estimated", usd: NOT_REPORTED, usage };
  if (price?.label !== "estimated" || price.inputPerMTok === null || price.outputPerMTok === null) return absent;
  const input = usage.input_tokens;
  const output = usage.output_tokens;
  const cached = usage.cached_input_tokens;
  if (input === NOT_REPORTED || output === NOT_REPORTED || cached === NOT_REPORTED || cached > input) return absent;
  if (cached > 0 && price.cachedInputPerMTok === null) return absent;
  const written = result.otherUsage.cache_write_input_tokens ?? 0;
  if (written > 0 && price.cacheWrite30mPerMTok == null) return absent;
  const usd = ((input - cached) * price.inputPerMTok + cached * (price.cachedInputPerMTok ?? 0)
    + written * (price.cacheWrite30mPerMTok ?? 0) + output * price.outputPerMTok) / 1_000_000;
  return { label: "estimated", usd, usage };
}

export function readRunRecords(path: string): RunRecord[] {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8").split(/\r?\n/).filter((line) => line.trim() !== "").map((line) => JSON.parse(line) as RunRecord);
}

/** Reserve a started run before the agent call. Completion replaces only that reservation. */
export function saveRunRecord(path: string, record: RunRecord): void {
  const previous = readRunRecords(path);
  const pos = previous.findIndex((r) => r.runId === record.runId);
  if (pos < 0) previous.push(record);
  else previous[pos] = record;
  mkdirSync(dirname(path), { recursive: true });
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, previous.map((r) => JSON.stringify(r) + "\n").join(""), { flag: "wx", mode: 0o600 });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
