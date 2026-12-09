/**
 * loop: entry of the resumable Improvement_Loop (tasks 25.1, 25.5).
 *
 * Usage: node dist-scripts/scripts/loop.js [--concurrency <1-3>] [--max-iterations <n>]
 *        [--change-timeout-min <m>] [--root <dir>]
 *
 * Wires src/bench/loop.ts to the real steps, from the repository root:
 *   benchmark  `node dist/toolkit-cli.js bench --iteration <n> --arms ... --concurrency <c>`
 *   analysis   scripts/bench-analyze.ts (Dev_Split only)
 *   change     runs/loop/change-request-<n>.json, then waits for change-done-<n>.json
 *   record     scripts/bench-publish.ts (run records, Iteration_Log entry, table numbers)
 * State: runs/loop/state.json (ignored). Deadline and cap: the effective
 * Owner approval in bench/owner-approval.json.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { effectiveApproval, validateOwnerApproval, type OwnerApproval } from "../src/bench/approval.js";
import { awaitChange, writeChangeRequest } from "../src/bench/change-handoff.js";
import { benchPaths, fileDigest } from "../src/bench/held-out.js";
import { readIterations } from "../src/bench/iteration-log.js";
import { runLoop } from "../src/bench/loop.js";
import { readRunRecords } from "../src/bench/run-record.js";
import { main as analyze } from "./bench-analyze.js";
import { ITERATION_LOG, main as publish } from "./bench-publish.js";

export async function main(argv: readonly string[]): Promise<number> {
  let root = ".";
  let concurrency = 3;
  let maxIterations: number | undefined;
  let changeTimeoutMin = 45;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--root") root = argv[++i]!;
    else if (t === "--concurrency") concurrency = Number(argv[++i]);
    else if (t === "--max-iterations") maxIterations = Number(argv[++i]);
    else if (t === "--change-timeout-min") changeTimeoutMin = Number(argv[++i]);
    else throw new Error(`unknown argument: ${t}`);
  }
  root = resolve(root);
  const raw: unknown = JSON.parse(readFileSync(join(root, "bench", "owner-approval.json"), "utf8"));
  const problems = validateOwnerApproval(raw);
  if (problems.length > 0) throw new Error(`owner approval: ${problems.join("; ")}`);
  const approval = effectiveApproval(raw as OwnerApproval);
  const loopDir = join(root, "runs", "loop");
  mkdirSync(loopDir, { recursive: true });
  const state = (s: Record<string, unknown>) => writeFileSync(join(loopDir, "state.json"), JSON.stringify({ at: new Date().toISOString(), ...s }, null, 2) + "\n");
  const ledger = () => readRunRecords(join(benchPaths().runs, "run-records.jsonl"));
  const log = (line: string) => process.stderr.write(`[${new Date().toISOString().slice(0, 19)}Z] loop: ${line}\n`);

  const result = await runLoop({
    now: () => new Date(),
    deadline: new Date(approval.mergeGateDeadline),
    runCap: approval.spendingCap.runCountCap ?? 400,
    startedRuns: () => ledger().filter((r) => r.started).length,
    taskSetDigest: () => fileDigest(readFileSync(join(root, "bench", "task-set.json"))),
    logged: () => readIterations(join(root, ITERATION_LOG)),
    maxIterations,
    async benchmark(n, arms) {
      state({ iteration: n, step: "benchmark", arms });
      log(`iteration ${n}: benchmark step (${arms.join(", ")})`);
      const r = spawnSync(process.execPath, ["dist/toolkit-cli.js", "bench", "--iteration", String(n), "--arms", arms.length === 2 ? "both" : arms[0]!, "--concurrency", String(concurrency)], {
        cwd: root, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"], maxBuffer: 64 * 1024 * 1024,
      });
      let stopped: string | undefined;
      try {
        stopped = (JSON.parse(r.stdout) as { stopped?: string }).stopped;
      } catch {
        return { finished: false, reason: `benchmark step exited ${r.status} without a result` };
      }
      return stopped ? { finished: false, reason: stopped } : { finished: true };
    },
    async analyze(n) {
      state({ iteration: n, step: "analysis" });
      analyze(["--root", root, "--iteration", String(n)]);
      const findings = `docs/evidence/loop/findings-${n}.json`;
      return { findings, paths: [findings] };
    },
    async change(n, findings) {
      state({ iteration: n, step: "awaiting-change", findings });
      writeChangeRequest(loopDir, {
        iteration: n, findings, requestedAt: new Date().toISOString(),
        allowed: ["templates/skills/**", "templates/agents/**", "src/adapters/**", "src/engine/fuzzer.ts", "src/engine/edge-set.ts", "src/bench/**"],
        forbidden: [benchPaths().private, benchPaths().testSplit],
      });
      log(`iteration ${n}: waiting for runs/loop/change-done-${n}.json`);
      return awaitChange(loopDir, n, changeTimeoutMin * 60_000);
    },
    record(e) {
      state({ iteration: e.iteration, step: "record", status: e.status });
      const args = ["--root", root, "--iteration", String(e.iteration), "--status", e.status, "--change-summary", e.changeSummary || "none"];
      if (e.reason) args.push("--reason", e.reason);
      if (e.changeCommits.length) args.push("--change-commits", e.changeCommits.join(","));
      if (e.analysisPaths.length) args.push("--analysis-paths", e.analysisPaths.join(","));
      if (e.changePaths.length) args.push("--change-paths", e.changePaths.join(","));
      publish(args);
    },
  });
  state({ step: "stopped", ...result });
  log(`stopped (${result.stopped}) after iterations ${result.ran.join(", ") || "none"}`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((code) => { process.exitCode = code; }, (error) => {
    process.stderr.write(`loop: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
