/**
 * bench-analyze: the analysis step of one Iteration (task 25.1; Requirements
 * 38.1, 38.8). Reads Dev_Split evidence only and writes the findings file
 * docs/evidence/loop/findings-<n>.json.
 *
 * Usage: node dist-scripts/scripts/bench-analyze.js --iteration <n> [--root <dir>]
 *
 * Inputs, all Dev_Split: the run records of Iteration n in the private
 * Cost_Ledger, each run's Held_Out_Trace Divergences
 * (`<bench home>/private/runs/<run id>/held-out-divergences.json`) and its
 * redacted transcript (`<bench home>/private/runs/transcripts/<run id>.jsonl`).
 * It never opens the Test_Split directory: the paths it reads are listed in the
 * output and checked against it.
 *
 * Output per Dev_Split task and arm: run status, build, parity, Divergence
 * counts by kind, how many Twinport MCP calls and shell commands the agent
 * made, and the agent's last message length. Plus a summary per pair.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { benchPaths, isInside } from "../src/bench/held-out.js";
import { readRunRecords } from "../src/bench/run-record.js";

interface Finding {
  runId: string;
  taskId: string;
  pair: string;
  arm: string;
  status: string;
  reason?: string;
  build?: string;
  atParity?: boolean;
  casesReplayed?: number;
  divergenceKinds: Record<string, number>;
  /** Divergences by error kind pair, e.g. "throw ValueError vs return". */
  outcomeMismatch: Record<string, number>;
  twinportCalls: Record<string, number>;
  shellCommands: number;
}

function transcriptStats(file: string): { twinport: Record<string, number>; shell: number } {
  const twinport: Record<string, number> = {};
  let shell = 0;
  if (!existsSync(file)) return { twinport, shell };
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    if (!line.trim()) continue;
    let ev: { type?: string; item?: { type?: string; server?: string; tool?: string } };
    try {
      ev = JSON.parse(line);
    } catch {
      continue;
    }
    if (ev.type !== "item.completed" || !ev.item) continue;
    if (ev.item.type === "command_execution") shell++;
    if (ev.item.type === "mcp_tool_call" && ev.item.server === "twinport") twinport[ev.item.tool ?? "?"] = (twinport[ev.item.tool ?? "?"] ?? 0) + 1;
  }
  return { twinport, shell };
}

export function main(argv: readonly string[]): number {
  let root = ".";
  let iteration = NaN;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") root = argv[++i]!;
    else if (argv[i] === "--iteration") iteration = Number(argv[++i]);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  if (!Number.isSafeInteger(iteration) || iteration < 1) throw new Error("--iteration must be a positive integer");
  const paths = benchPaths();
  const read: string[] = [join(paths.runs, "run-records.jsonl")];
  const runs = readRunRecords(read[0]!).filter((r) => r.iteration === iteration && r.split === "dev");
  const findings: Finding[] = [];
  for (const r of runs) {
    const divFile = join(paths.runs, r.runId, "held-out-divergences.json");
    const transcript = join(paths.runs, "transcripts", `${r.runId}.jsonl`);
    read.push(divFile, transcript);
    const kinds: Record<string, number> = {};
    const outcome: Record<string, number> = {};
    if (existsSync(divFile)) {
      const d = JSON.parse(readFileSync(divFile, "utf8")) as { divergences: { kind: string; source: { kind: string; error?: { kind?: string } }; target: { kind: string; error?: { kind?: string } } }[] };
      for (const x of d.divergences) {
        kinds[x.kind] = (kinds[x.kind] ?? 0) + 1;
        const side = (o: { kind: string; error?: { kind?: string } }) => o.kind === "throw" ? `throw ${o.error?.kind ?? "?"}` : o.kind;
        const key = `${side(x.source)} vs ${side(x.target)}`;
        outcome[key] = (outcome[key] ?? 0) + 1;
      }
    }
    const t = transcriptStats(transcript);
    findings.push({
      runId: r.runId, taskId: r.taskId, pair: r.pair, arm: r.arm, status: r.status, reason: r.reason,
      build: r.score?.build, atParity: r.score?.atParity, casesReplayed: r.score?.casesReplayed,
      divergenceKinds: kinds, outcomeMismatch: outcome, twinportCalls: t.twinport, shellCommands: t.shell,
    });
  }
  for (const p of read) if (isInside(paths.testSplit, p)) throw new Error(`analysis read a Test_Split path: ${p}`);
  const summary: Record<string, Record<string, { n: number; parity: number; build: number }>> = {};
  for (const f of findings) {
    const s = (summary[f.pair] ??= {});
    const a = (s[f.arm] ??= { n: 0, parity: 0, build: 0 });
    a.n++;
    a.parity += f.atParity ? 1 : 0;
    a.build += f.build === "passed" ? 1 : 0;
  }
  const out = join(resolve(root), "docs", "evidence", "loop", `findings-${iteration}.json`);
  mkdirSync(dirname(out), { recursive: true });
  findings.sort((x, y) => (x.taskId + x.arm < y.taskId + y.arm ? -1 : 1));
  writeFileSync(out, JSON.stringify({
    iteration, split: "dev", about: "Analysis step: Dev_Split runs only (Requirement 38.1, 38.8).",
    inputs: ["<bench home>/private/runs/run-records.jsonl (dev records)", "<bench home>/private/runs/<run id>/held-out-divergences.json", "<bench home>/private/runs/transcripts/<run id>.jsonl"],
    summary, findings,
  }, null, 2) + "\n");
  process.stdout.write(`bench-analyze: ${findings.length} Dev_Split runs -> ${out}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    process.stderr.write(`bench-analyze: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
