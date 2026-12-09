/**
 * Merge_Gate runner (task 34.1; Requirements 1.3, 1.8, 32.4).
 *
 * Usage: node dist-scripts/scripts/merge-gate.js   (or `npm run merge-gate`)
 *
 * Runs on the current HEAD of the repository that holds the working
 * directory, and only on a clean tree: when `git status --porcelain` is not
 * empty it lists the dirty paths, runs no step, writes nothing and exits 2.
 *
 * Steps, in order (DEFAULT_STEPS); every step runs even after a failure:
 *   checks            npm run checks
 *   parity-suite      npx vitest run tests/engine tests/adapters tests/harness tests/pairs
 *   claude-plugin     claude plugin validate plugins/claude
 *   catalog-check     node dist-scripts/scripts/catalog-check.js
 *   site-build        npm run site-build
 *   site-check        node dist-scripts/scripts/site-check.js
 *   evidence-check    npm run evidence-check (the check extended by Requirement 33)
 *   legacy-cli        npx vitest run tests/legacy-cli-regression.test.ts
 *   secret-scan       npm run secret-scan -- --history (scans `git rev-list --all`)
 *   hooks-path        git config core.hooksPath, which must print `.githooks`
 *   tree-clean-after  git status --porcelain, which must print nothing (a step
 *                     changed a tracked file, e.g. a stale committed site build)
 *   head-unchanged    git rev-parse HEAD, which must print the starting SHA
 *                     (Requirement 1.8: a head change voids the run)
 *
 * Record: docs/evidence/merge-gate/<head sha>.json with the head SHA, the
 * pass/fail verdict and, per step, its id, command, exit code and duration.
 * A step with an expected output that ran with exit 0 but printed something
 * else is recorded with exit code 1 and a note.
 *
 * Exit codes: 0 every step exited 0; 1 at least one step failed;
 * 2 the gate could not start (not a git repository, dirty tree).
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export interface GateStep {
  id: string;
  /** A fixed command line, run through the shell in the repository root. */
  command: string;
  /** When set, the step passes only if trimmed stdout equals this text. */
  expectStdout?: string;
}

export interface ExecResult {
  status: number | null;
  stdout: string;
  error?: string;
}

/** Runs one command line in `cwd`. `capture` pipes stdout (needed for
 *  `expectStdout`); otherwise output streams to the console. */
export type Exec = (command: string, cwd: string, capture: boolean) => ExecResult;

export interface StepRecord {
  id: string;
  command: string;
  exitCode: number;
  durationMs: number;
  note?: string;
}

export interface GateRecord {
  headSha: string;
  passed: boolean;
  startedAt: string;
  finishedAt: string;
  steps: StepRecord[];
}

export interface GateOptions {
  /** Any directory inside the repository (default: cwd). */
  cwd?: string;
  /** Builds the step list from the starting head SHA (default: defaultSteps). */
  steps?: (headSha: string) => GateStep[];
  exec?: Exec;
  now?: () => number;
  log?: (line: string) => void;
}

export interface GateOutcome {
  exitCode: number;
  record?: GateRecord;
  evidencePath?: string;
  dirtyPaths?: string[];
}

export const EVIDENCE_DIR = "docs/evidence/merge-gate";

export function defaultSteps(headSha: string): GateStep[] {
  return [
    { id: "checks", command: "npm run checks" },
    { id: "parity-suite", command: "npx vitest run tests/engine tests/adapters tests/harness tests/pairs" },
    { id: "claude-plugin", command: "claude plugin validate plugins/claude" },
    { id: "catalog-check", command: "node dist-scripts/scripts/catalog-check.js" },
    { id: "site-build", command: "npm run site-build" },
    { id: "site-check", command: "node dist-scripts/scripts/site-check.js" },
    { id: "evidence-check", command: "npm run evidence-check" },
    { id: "legacy-cli", command: "npx vitest run tests/legacy-cli-regression.test.ts" },
    { id: "secret-scan", command: "npm run secret-scan -- --history" },
    { id: "hooks-path", command: "git config core.hooksPath", expectStdout: ".githooks" },
    { id: "tree-clean-after", command: "git status --porcelain", expectStdout: "" },
    { id: "head-unchanged", command: "git rev-parse HEAD", expectStdout: headSha },
  ];
}

export const defaultExec: Exec = (command, cwd, capture) => {
  const r = spawnSync(command, {
    cwd,
    shell: true,
    encoding: "utf8",
    stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    maxBuffer: 1 << 26,
    windowsHide: true,
  });
  return { status: r.status, stdout: r.stdout ?? "", error: r.error?.message };
};

function git(cwd: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const r = spawnSync("git", args, { cwd, encoding: "utf8", windowsHide: true });
  return { status: r.error ? null : r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? (r.error?.message ?? "") };
}

/** Paths from `git status --porcelain` (untracked files included). */
export function dirtyPaths(root: string): string[] {
  const r = git(root, ["status", "--porcelain", "--untracked-files=all"]);
  if (r.status !== 0) throw new Error(`git status failed: ${r.stderr.trim()}`);
  return r.stdout
    .split("\n")
    .map((l) => l.replace(/\r$/, ""))
    .filter((l) => l !== "")
    .map((l) => l.slice(3));
}

/** Runs one step and returns its record; never throws. */
export function runStep(step: GateStep, root: string, exec: Exec, now: () => number): StepRecord {
  const capture = step.expectStdout !== undefined;
  const t0 = now();
  let r: ExecResult;
  try {
    r = exec(step.command, root, capture);
  } catch (e) {
    r = { status: null, stdout: "", error: e instanceof Error ? e.message : String(e) };
  }
  const durationMs = Math.max(0, Math.round(now() - t0));
  const rec: StepRecord = { id: step.id, command: step.command, exitCode: r.status ?? -1, durationMs };
  if (r.status === null) rec.note = `could not run${r.error ? `: ${r.error}` : ""}`;
  else if (capture && r.status === 0) {
    const got = r.stdout.trim();
    if (got !== step.expectStdout) {
      rec.exitCode = 1;
      rec.note = `expected output ${JSON.stringify(step.expectStdout)}, got ${JSON.stringify(got.slice(0, 200))}`;
    }
  } else if (capture) {
    rec.note = `expected output ${JSON.stringify(step.expectStdout)}`;
  }
  return rec;
}

export function runMergeGate(opts: GateOptions = {}): GateOutcome {
  const log = opts.log ?? ((l: string) => process.stderr.write(l + "\n"));
  const exec = opts.exec ?? defaultExec;
  const now = opts.now ?? Date.now;
  const cwd = opts.cwd ?? process.cwd();

  const top = git(cwd, ["rev-parse", "--show-toplevel"]);
  if (top.status !== 0) {
    log(`merge-gate: ERROR not inside a git repository: ${top.stderr.trim()}`);
    return { exitCode: 2 };
  }
  const root = resolve(top.stdout.trim());
  const head = git(root, ["rev-parse", "--verify", "HEAD"]);
  if (head.status !== 0) {
    log("merge-gate: ERROR HEAD has no commit");
    return { exitCode: 2 };
  }
  const headSha = head.stdout.trim();

  let dirty: string[];
  try {
    dirty = dirtyPaths(root);
  } catch (e) {
    log(`merge-gate: ERROR ${e instanceof Error ? e.message : String(e)}`);
    return { exitCode: 2 };
  }
  if (dirty.length > 0) {
    log(`merge-gate: FAIL the working tree is not clean (${dirty.length} path(s)); commit or stash first:`);
    for (const p of dirty) log(`  ${p}`);
    log("merge-gate: no step ran and no record was written");
    return { exitCode: 2, dirtyPaths: dirty };
  }

  log(`merge-gate: head ${headSha}, clean tree`);
  const startedAt = new Date(now()).toISOString();
  const steps = (opts.steps ?? defaultSteps)(headSha);
  const records: StepRecord[] = [];
  for (const step of steps) {
    log(`merge-gate: [${step.id}] ${step.command}`);
    const rec = runStep(step, root, exec, now);
    records.push(rec);
    log(`merge-gate: [${step.id}] exit ${rec.exitCode} in ${rec.durationMs} ms${rec.note ? ` (${rec.note})` : ""}`);
  }
  const passed = records.every((r) => r.exitCode === 0);
  const record: GateRecord = { headSha, passed, startedAt, finishedAt: new Date(now()).toISOString(), steps: records };

  const evidencePath = join(root, ...EVIDENCE_DIR.split("/"), `${headSha}.json`);
  mkdirSync(join(root, ...EVIDENCE_DIR.split("/")), { recursive: true });
  writeFileSync(evidencePath, JSON.stringify(record, null, 2) + "\n");

  log("merge-gate: summary");
  for (const r of records) log(`  ${r.exitCode === 0 ? "PASS" : "FAIL"}  exit ${String(r.exitCode).padStart(3)}  ${r.id}`);
  const failed = records.filter((r) => r.exitCode !== 0).map((r) => r.id);
  log(`merge-gate: record ${EVIDENCE_DIR}/${headSha}.json`);
  log(passed ? `merge-gate: PASS on ${headSha}` : `merge-gate: FAIL on ${headSha}: ${failed.join(", ")}`);
  return { exitCode: passed ? 0 : 1, record, evidencePath };
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  if (process.argv.length > 2) {
    process.stderr.write("usage: merge-gate (no arguments)\n");
    process.exitCode = 2;
  } else process.exitCode = runMergeGate().exitCode;
}
