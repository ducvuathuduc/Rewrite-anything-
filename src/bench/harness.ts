import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, delimiter, dirname, join, relative, resolve } from "node:path";
import { createDefaultRegistry } from "../adapters/index.js";
import { approvalMatches, effectiveApproval, validateOwnerApproval, validatePriceTable, type DriverConfig, type ModelPrice, type OwnerApproval, type PriceTable } from "./approval.js";
import { armDifferences, inspectArm, skillsAt, type ArmEntry } from "./arm-check.js";
import { probeArm, toolkitLoadedEntries } from "./arm-probe.js";
import { PORT_DIR, taskPrompt } from "./prompt.js";
import { collectKeyValues } from "./transcript-redact.js";
import {
  NOT_REPORTED, WALL_LIMIT_MS, buildChildEnv, resolveCodexCommand, runCodex, writeArmConfig,
  type Arm, type ArmHome, type CodexRunResult, type RunCodexOptions,
} from "./codex-driver.js";
import { benchPaths, fileDigest, fixtureFile, heldOutSeedProblem, isInside, parseManifest, privateLocationProblems } from "./held-out.js";
import { HELDOUT_KEY_ENV, liveCodexProcesses, openTrace, parseHeldOutKey, processTree, readEnvFileValue, systemProcesses, type ProcessInfo, type ProcessLister } from "./held-out-vault.js";
import { SOURCE_TESTS_PATH, collectToolkitGateReports, parseSourceTests, runPortedSourceTests } from "./measurements.js";
import { estimatedCost, readRunRecords, saveRunRecord, type RunRecord } from "./run-record.js";
import { SCORER_VERSION, portPresent, scoreRun, type ScoreRecord, type ToolkitGateReport } from "./scorer.js";
import { formatError, isLicenceFileName, licenceMatches, symbolInSource, validateTaskSet, type BenchmarkTask, type SplitName } from "./task-set.js";
import { parseTrace } from "../engine/trace-codec.js";

export interface PreparedArm {
  prompt: string;
  snapshot: string;
  snapshotDigest: string;
  inventory: readonly ArmEntry[];
  armHome: ArmHome;
  transcriptDir?: string;
  inventoryProblem?: string;
  gateRunsDir?: string;
  /** Parent environment of the run (the Toolkit_Arm adds its MCP shim directory to PATH). */
  env?: NodeJS.ProcessEnv;
}

export interface HarnessOptions {
  config: DriverConfig & { version: string };
  approval: OwnerApproval | undefined;
  price: ModelPrice | undefined;
  /** Full Task_Set order, including tasks filtered by select. */
  tasks: readonly BenchmarkTask[];
  select?: (task: BenchmarkTask) => boolean;
  taskSetDigest: string;
  toolkitCommit: string;
  iteration: number;
  repetitions: number;
  toolkitEntries: readonly ArmEntry[];
  toolkitSkills?: readonly ArmEntry[];
  prepare: (task: BenchmarkTask, arm: Arm, repetition: number) => Promise<PreparedArm> | PreparedArm;
  run?: typeof runCodex;
  beforeStart?: () => void;
  hasPort?: (prepared: PreparedArm) => boolean;
  score?: (record: RunRecord, task: BenchmarkTask, prepared: PreparedArm) => Promise<ScoreRecord>;
  save: (record: RunRecord) => void;
  previous: () => RunRecord[];
  now?: () => Date;
  /** Arms to run (default both). Later Iterations run the Toolkit_Arm only. */
  arms?: readonly Arm[];
  /** Tasks run at the same time (default 1). */
  concurrency?: number;
  /** Called with each Codex process id the harness starts. */
  onSpawn?: (taskId: string, pid: number) => void;
  /** Called after every run of a task repetition has returned, before scoring (stops leftover processes). */
  afterTask?: (taskId: string) => Promise<void> | void;
  rateLimitPauseMs?: number;
  /** Milliseconds to wait before the next start because the subscription quota is near its limit (0 to start now). */
  quotaWaitMs?: () => number;
  scoreRetryMs?: number;
  log?: (line: string) => void;
}

export interface HarnessResult {
  records: RunRecord[];
  unpaired: { taskId: string; baseline: number; toolkit: number }[];
  stopped?: "run-count cap" | "cost cap" | "deadline";
  recordsPath?: string;
  /** Requested tasks that were not run, with the reason. */
  excluded?: { taskId: string; reason: string }[];
}

export function requireApproval(o: Pick<HarnessOptions, "approval" | "config">): OwnerApproval {
  const errors = approvalMatches(o.approval, o.config);
  if (o.approval && o.approval.codingAgent.version !== o.config.version) errors.push("Codex CLI version differs");
  if (!o.approval || errors.length > 0) throw new Error(`missing approval: ${errors.join(", ")}`);
  return effectiveApproval(o.approval);
}

function notStarted(o: HarnessOptions, task: BenchmarkTask, arm: Arm, time: Date): CodexRunResult {
  const instant = time.toISOString().replace(/\.\d{3}Z$/, "Z");
  return {
    runId: randomUUID(), taskId: task.id, arm, agent: "codex",
    requestedModel: o.config.model, returnedModel: NOT_REPORTED, reasoningEffort: o.config.reasoningEffort,
    startedAt: instant, endedAt: instant, durationMs: 0, exitCode: null, signal: null,
    status: "failed", timedOut: false, usage: {
      input_tokens: NOT_REPORTED, cached_input_tokens: NOT_REPORTED,
      output_tokens: NOT_REPORTED, reasoning_output_tokens: NOT_REPORTED,
    },
    otherUsage: {}, turnsCompleted: 0, errorEvents: 0, transcripts: [],
    redactionFindings: [], authSync: "unchanged", args: [],
  };
}

function stopReason(approval: OwnerApproval, previous: readonly RunRecord[], now: Date): HarnessResult["stopped"] {
  if (now.getTime() >= Date.parse(approval.mergeGateDeadline)) return "deadline";
  const cap = approval.spendingCap;
  const started = previous.filter((r) => r.started);
  // A new approval may lower the count budget. The benchmark still has a hard maximum of 400 starts.
  const maximum = cap.runCountCap ?? 400;
  if (started.length >= Math.min(maximum, 400)) return "run-count cap";
  if (cap.kind === "cost") {
    if (started.some((record) => record.cost.usd === NOT_REPORTED)) {
      throw new Error("cost cap cannot be checked because a started run has no reported cost");
    }
    if (started.reduce((sum, r) => sum + Number(r.cost.usd), 0) >= cap.costCapUsd!) return "cost cap";
  }
}

/** Scoring attempts when a process of the task's runs is still alive (the vault refuses until it exits). */
const SCORE_ATTEMPTS = 3;
const SCORE_RETRY_MS = 5_000;
/** New starts pause this long after a run reports a rate or usage limit. */
export const RATE_LIMIT_PAUSE_MS = 300_000;

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

/**
 * Runs the selected tasks, at most `concurrency` tasks at a time. Within one
 * task the arms run one after the other in the order of Requirement 20.7, and
 * the task's runs are scored only after every Codex process of that task has
 * exited (the vault check gets the task's process trees, `afterTask`).
 */
export async function runBenchmark(o: HarnessOptions): Promise<HarnessResult> {
  const approval = requireApproval(o);
  if (!Number.isSafeInteger(o.repetitions) || o.repetitions < 1) throw new Error("repetitions must be a positive integer");
  // Iteration 0 is the smoke run of task 23.9, outside the Improvement_Loop.
  if (!Number.isSafeInteger(o.iteration) || o.iteration < 0) throw new Error("iteration must be a whole number");
  const concurrency = o.concurrency ?? 1;
  if (!Number.isSafeInteger(concurrency) || concurrency < 1) throw new Error("concurrency must be a positive integer");
  const arms: readonly Arm[] = o.arms ?? ["baseline", "toolkit"];
  if (arms.length === 0 || arms.some((arm) => arm !== "baseline" && arm !== "toolkit")) throw new Error("arms must name baseline and/or toolkit");
  const now = o.now ?? (() => new Date());
  const run = o.run ?? runCodex;
  const prior = o.previous();
  const selected = new Set(o.tasks.filter((task) => o.select?.(task) ?? true).map((task) => task.id));
  const active = (r: RunRecord) => r.taskSetDigest === o.taskSetDigest && r.iteration === o.iteration && selected.has(r.taskId);
  let stopped: HarnessResult["stopped"];
  const result = (): HarnessResult => {
    const records = prior.filter(active);
    const unpaired = arms.length < 2 ? [] : [...selected].flatMap((taskId) => {
      const count = (arm: Arm) => records.filter((r) => r.taskId === taskId && r.arm === arm).length;
      const baseline = count("baseline");
      const toolkit = count("toolkit");
      return baseline === toolkit ? [] : [{ taskId, baseline, toolkit }];
    });
    return { records, unpaired, stopped };
  };
  if (approval.spendingCap.kind === "cost" && o.price?.label !== "estimated") {
    throw new Error("cost cap needs an estimated price for the approved model");
  }
  stopped = stopReason(approval, prior, now());
  if (stopped) return result();

  let halted = false;
  let pauseUntil = 0;
  const canStart = async (): Promise<boolean> => {
    while (!halted && !stopped && Date.now() < pauseUntil) await sleep(Math.min(5_000, pauseUntil - Date.now()));
    // Subscription pacing: wait for the quota window to reset instead of starting a run that would fail on it.
    for (let wait = o.quotaWaitMs?.() ?? 0; wait > 0 && !halted && !stopped; wait = o.quotaWaitMs?.() ?? 0) {
      o.log?.(`subscription quota near its limit; waiting ${Math.ceil(wait / 60_000)} min before the next start`);
      await sleep(Math.min(wait, 60_000));
      stopped = stopReason(approval, prior, now());
    }
    if (halted || stopped) return false;
    stopped = stopReason(approval, prior, now());
    return !stopped;
  };

  async function runTask(position: number, task: BenchmarkTask): Promise<void> {
    const order = (position % 2 === 0 ? ["baseline", "toolkit"] as const : ["toolkit", "baseline"] as const).filter((arm) => arms.includes(arm));
    for (let repetition = 1; repetition <= o.repetitions; repetition++) {
      const slots = prior.filter((r) => active(r) && r.taskId === task.id && r.repetition === repetition);
      const pending = order.filter((arm) => !slots.some((r) => r.arm === arm));
      if (pending.length === 0) continue;
      if (!(await canStart())) return;

      const baseline = await o.prepare(task, "baseline", repetition);
      const toolkit = await o.prepare(task, "toolkit", repetition);
      const differences = armDifferences(baseline.inventory, toolkit.inventory, o.toolkitEntries, o.toolkitSkills);
      if (baseline.inventoryProblem) differences.push(baseline.inventoryProblem);
      if (toolkit.inventoryProblem) differences.push(toolkit.inventoryProblem);
      if (baseline.prompt !== toolkit.prompt) differences.push("task prompt differs");
      if (baseline.snapshotDigest !== toolkit.snapshotDigest) differences.push("snapshot tree digest differs");
      for (const record of slots) {
        if (record.snapshotDigest !== baseline.snapshotDigest || record.promptDigest !== fileDigest(baseline.prompt)
          || record.agentVersion !== o.config.version || record.requestedModel !== o.config.model
          || record.reasoningEffort !== o.config.reasoningEffort || record.toolkitCommit !== o.toolkitCommit) {
          differences.push(`run configuration differs from recorded run ${record.runId}`);
        }
      }

      const toScore: { record: RunRecord; prepared: PreparedArm }[] = [];
      for (const arm of pending) {
        if (!(await canStart())) break;
        const time = now();
        if (differences.length === 0) o.beforeStart?.();
        const prepared = arm === "baseline" ? baseline : toolkit;
        const seed = notStarted(o, task, arm, time);
        const record: RunRecord = {
          ...seed, started: differences.length === 0,
          reason: differences.length === 0 ? "interrupted run" : "arm configuration mismatch",
          agentVersion: o.config.version, taskSetDigest: o.taskSetDigest, toolkitCommit: o.toolkitCommit,
          iteration: o.iteration, pair: task.pair, split: task.split, repetition, promptDigest: fileDigest(prepared.prompt),
          snapshotDigest: prepared.snapshotDigest, tokenBudget: "not enforced", wallLimitMs: WALL_LIMIT_MS,
          inventory: prepared.inventory, differences: differences.length === 0 ? undefined : differences,
          scorerVersion: SCORER_VERSION, cost: estimatedCost(seed, o.price),
        };
        o.save(record);
        prior.push(record);

        if (record.started) {
          let completed: CodexRunResult;
          try {
            completed = await run({
              taskId: task.id, arm, runId: record.runId, model: o.config.model, reasoningEffort: o.config.reasoningEffort,
              snapshot: prepared.snapshot, prompt: prepared.prompt, armHome: prepared.armHome,
              transcriptDir: prepared.transcriptDir, wallLimitMs: WALL_LIMIT_MS, env: prepared.env,
              onSpawn: (pid) => o.onSpawn?.(task.id, pid),
            } satisfies RunCodexOptions);
          } catch {
            completed = { ...seed, reason: "failed to start" };
          }
          Object.assign(record, completed, { reason: completed.reason, cost: estimatedCost(completed, o.price) });
          if (record.reason === "non-zero exit" && o.hasPort?.(prepared)) {
            record.status = "completed";
            record.reason = undefined;
          }
          o.save(record);
          if (completed.rateLimited) {
            pauseUntil = Date.now() + (o.rateLimitPauseMs ?? RATE_LIMIT_PAUSE_MS);
            o.log?.(`rate or usage limit reported by run ${record.runId}; pausing new starts`);
          }
        }
        toScore.push({ record, prepared });
        if (record.reason === "transcript redaction") {
          halted = true;
          break;
        }
      }

      await o.afterTask?.(task.id);
      if (o.score) {
        for (const { record, prepared } of toScore) {
          for (let attempt = 1; ; attempt++) {
            try {
              record.score = await o.score(record, task, prepared);
              delete record.scoreError;
              break;
            } catch (error) {
              record.scoreError = error instanceof Error ? error.message : String(error);
              if (attempt >= SCORE_ATTEMPTS) break;
              await o.afterTask?.(task.id);
              await sleep(o.scoreRetryMs ?? SCORE_RETRY_MS);
            }
          }
          o.save(record);
          o.log?.(`${task.id} ${record.arm} ${record.status}${record.reason ? ` (${record.reason})` : ""}: ${record.score ? `parity ${record.score.atParity}, build ${record.score.build}` : `not scored: ${record.scoreError}`}`);
        }
      }
      if (halted) return;
    }
  }

  const queue = [...o.tasks.entries()].filter(([, task]) => selected.has(task.id));
  const worker = async () => {
    for (let next = queue.shift(); next && !halted && !stopped; next = queue.shift()) await runTask(next[0], next[1]);
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, queue.length)) }, worker));
  stopped ??= stopReason(approval, prior, now());
  return result();
}

export interface ApprovedBenchmarkOptions {
  repoRoot: string;
  taskId?: string;
  split?: SplitName;
  repetitions?: number;
  iteration?: number;
  measurements?: BenchmarkMeasurements;
  arms?: readonly Arm[];
  concurrency?: number;
  log?: (line: string) => void;
}

export interface BenchmarkMeasurements {
  /** Fixed source-test suite and denominator per task, supplied by the benchmark operator. */
  sourceTests: Readonly<Record<string, {
    total: number;
    run: (portDir: string) => Promise<number>;
  }>>;
  /** Returns the verified intermediate Toolkit reports for this run. An empty list means the collector observed no reports. */
  toolkitGateReports: (
    task: BenchmarkTask, runId: string, snapshot: string, gateRunsDir: string,
  ) => Promise<readonly ToolkitGateReport[]>;
}

export function requireBenchmarkMeasurements(
  tasks: readonly BenchmarkTask[], measurements: BenchmarkMeasurements | undefined,
): BenchmarkMeasurements {
  const missing = tasks.filter(({ id }) => {
    const tests = measurements?.sourceTests[id];
    return !tests || !Number.isSafeInteger(tests.total) || tests.total < 1 || typeof tests.run !== "function";
  }).map(({ id }) => id);
  const problems = missing.length === 0 ? [] : [`source tests missing for ${missing.join(", ")}`];
  if (typeof measurements?.toolkitGateReports !== "function") problems.push("Toolkit Gate reports collector missing");
  if (!measurements || problems.length > 0) throw new Error(`benchmark measurement inputs unavailable: ${problems.join(", ")}`);
  return measurements;
}

export function assertNoLiveCodexForBenchmark(list?: ProcessLister): void {
  const active = liveCodexProcesses(list);
  if (active.length === 0) return;
  const processes = active.map(({ name, pid }) => `${name} (PID ${pid})`).join(", ");
  throw new Error(`benchmark scoring requires every external Codex CLI process to exit. Active: ${processes}`);
}

const TOOLKIT_PLUGIN_ID = "twinport@twinport";
const TOOLKIT_MCP_NAME = "twinport";
/** Static config entries of the Toolkit_Arm home: the plugin (its MCP server comes from the plugin's .mcp.json). */
const toolkitEntries: readonly ArmEntry[] = [{ scope: "user", kind: "plugin", name: TOOLKIT_PLUGIN_ID }, { scope: "user", kind: "mcp", name: TOOLKIT_MCP_NAME }];

function git(cwd: string, args: string[], publicRemote = false): string | undefined {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "Never" };
  const call = spawnSync("git", [...(publicRemote ? ["-c", "credential.helper="] : []), ...args], {
    cwd, encoding: "utf8", env, windowsHide: true, timeout: 120_000, maxBuffer: 8 * 1024 * 1024,
  });
  return call.status === 0 ? call.stdout : undefined;
}

function committed(repoRoot: string, tree: string, path: string, description: string): string {
  const text = git(repoRoot, ["show", `${tree}:${path}`]);
  if (text === undefined) throw new Error(`${description} must be committed (${path})`);
  return text;
}

function treeDigest(root: string): string {
  const hash = createHash("sha256");
  function visit(dir: string): void {
    for (const name of readdirSync(dir).sort()) {
      const file = join(dir, name);
      const path = relative(root, file).replace(/\\/g, "/");
      if (path === ".git" || path === ".codex/config.toml" || path === ".mcp.json") continue;
      const stat = lstatSync(file);
      if (stat.isDirectory()) {
        visit(file);
      } else {
        const content = stat.isSymbolicLink() ? readlinkSync(file) : readFileSync(file);
        hash.update(JSON.stringify([path, stat.isSymbolicLink(), stat.mode & 0o111, fileDigest(content)]) + "\n");
      }
    }
  }
  visit(root);
  return hash.digest("hex");
}

function publicCheckout(task: BenchmarkTask, destination: string, cwd: string, cacheRoot?: string): void {
  // The pinned checkout the Held_Out_Traces were recorded from, when present (`<owner>-<repo>-<commit 12>` + `.ready`).
  if (cacheRoot !== undefined) {
    const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(task.repo);
    const cached = m ? join(cacheRoot, `${m[1]}-${m[2]}-${task.commit.slice(0, 12)}`) : undefined;
    if (cached && existsSync(`${cached}.ready`) && readFileSync(`${cached}.ready`, "utf8").trim() === task.commit
      && git(cached, ["rev-parse", "HEAD"])?.trim() === task.commit) {
      cpSync(cached, destination, { recursive: true, verbatimSymlinks: true, filter: (file) => !isInside(join(cached, ".git"), file) });
      return;
    }
  }
  for (const args of [
    ["clone", "--quiet", "--no-checkout", "--filter=blob:none", "--depth=1", "--", task.repo, destination],
    ["-C", destination, "fetch", "--quiet", "--depth=1", "origin", task.commit],
    ["-C", destination, "checkout", "--quiet", "--detach", task.commit],
  ]) {
    if (git(cwd, args, true) === undefined) throw new Error(`${task.id}: pinned public checkout failed at git ${args.find((a) => ["clone", "fetch", "checkout"].includes(a))}`);
  }
  const head = git(destination, ["rev-parse", "HEAD"])?.trim();
  if (head !== task.commit) throw new Error(`${task.id}: checkout is not at the pinned commit`);
}

function lockLedger(path: string): () => void {
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, `${process.pid}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const pid = Number(readFileSync(path, "utf8").trim());
    if (!Number.isSafeInteger(pid) || pid < 1) throw new Error("benchmark ledger lock is unreadable");
    try {
      process.kill(pid, 0);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ESRCH") throw err;
      // The recorded owner has exited. Remove its lock under this separate recovery lock.
      const recovery = `${path}.recovery`;
      writeFileSync(recovery, "", { flag: "wx" });
      try {
        if (existsSync(path) && Number(readFileSync(path, "utf8").trim()) === pid) rmSync(path);
        writeFileSync(path, `${process.pid}\n`, { flag: "wx", mode: 0o600 });
      } finally {
        rmSync(recovery, { force: true });
      }
      return () => rmSync(path, { force: true });
    }
    throw new Error(`benchmark ledger is in use by PID ${pid}`);
  }
  return () => rmSync(path, { force: true });
}

/** Path segments and file names of tests and fixtures, removed from the agent's snapshot when they name the Unit. */
const TEST_DIR = /^(?:tests?|__tests__|spec|specs|fixtures?|__fixtures__|testdata)$/i;
const TEST_FILE = /(?:^test[^/]*\.\w+$|[._-](?:test|spec)s?\.\w+$|^tests?\.\w+$|tester\.\w+$)/i;
const TEXT_LIMIT = 4 * 1024 * 1024;

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Removes from a snapshot every test or fixture file that names the Unit's
 * symbol, so neither arm sees the upstream tests the Real_Inputs of the
 * Held_Out_Trace were harvested from. The Unit's own source file stays.
 * Returns the removed repository-relative paths.
 */
export function removeUnitTests(snapshot: string, task: Pick<BenchmarkTask, "file" | "symbol">, extra: readonly string[] = []): string[] {
  const symbol = new RegExp(`(?<![\\w$])${escapeRegExp(task.symbol)}(?![\\w$])`);
  const removed: string[] = [];
  const unitFile = task.file.replace(/\\/g, "/");
  const visit = (dir: string, inTestDir: boolean) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === ".git" || entry.name === "node_modules") continue;
      const full = join(dir, entry.name);
      const rel = relative(snapshot, full).replace(/\\/g, "/");
      if (entry.isDirectory()) {
        visit(full, inTestDir || TEST_DIR.test(entry.name));
        continue;
      }
      if (!entry.isFile() || rel === unitFile) continue;
      const looksLikeTest = inTestDir || TEST_FILE.test(entry.name) || extra.includes(rel);
      if (!looksLikeTest) continue;
      const stat = lstatSync(full);
      if (!extra.includes(rel) && (stat.size > TEXT_LIMIT || !symbol.test(readFileSync(full, "latin1")))) continue;
      rmSync(full, { force: true });
      removed.push(rel);
    }
  };
  visit(snapshot, false);
  return removed.sort();
}

/** Process ids of the Codex runs the harness started, per task. */
export class HarnessProcesses {
  private readonly roots = new Map<string, Set<number>>();
  constructor(private readonly list: ProcessLister = systemProcesses) {}

  add(taskId: string, pid: number): void {
    const set = this.roots.get(taskId) ?? new Set<number>();
    set.add(pid);
    this.roots.set(taskId, set);
  }

  /** Live processes in the trees of the task's Codex runs. */
  live(taskId: string): ProcessInfo[] {
    const roots = this.roots.get(taskId);
    if (!roots || roots.size === 0) return [];
    return processTree(this.list(), roots);
  }

  /** Stops every live process left in the task's trees. */
  stopLeftovers(taskId: string): void {
    for (const p of this.live(taskId)) {
      if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(p.pid), "/T", "/F"], { windowsHide: true, timeout: 10_000 });
      else {
        try {
          process.kill(p.pid, "SIGKILL");
        } catch {
          /* already gone */
        }
      }
    }
  }
}

/** Environment with `dir` first on PATH (whatever the case of the PATH name). */
function withPathFirst(env: NodeJS.ProcessEnv, dir: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  const name = Object.keys(out).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
  out[name] = `${dir}${delimiter}${out[name] ?? ""}`;
  return out;
}

/** A `twinport-mcp` command on the arm's PATH that starts this checkout's built MCP server for one task. */
function writeMcpShim(dir: string, mcpEntry: string, gateRunsDir: string): void {
  mkdirSync(dir, { recursive: true });
  const node = process.execPath;
  if (process.platform === "win32") {
    writeFileSync(join(dir, "twinport-mcp.cmd"), `@"${node}" "${mcpEntry}" --approve --runs-dir "${gateRunsDir}" %*\r\n`);
  } else {
    const file = join(dir, "twinport-mcp");
    writeFileSync(file, `#!/bin/sh\nexec "${node}" "${mcpEntry}" --approve --runs-dir "${gateRunsDir}" "$@"\n`, { mode: 0o755 });
  }
}

const PROBE_ATTEMPTS = 2;
/** Start no run while the 5-hour subscription window is at or above this share, or the weekly one at or above WEEKLY_STOP. */
export const QUOTA_PAUSE_PERCENT = 80;
export const WEEKLY_STOP_PERCENT = 95;

/**
 * Wait before the next start, from the newest `rate_limits` event Codex wrote
 * into a session file under `homes` (codex-cli 0.172.0 records the plan's
 * 5-hour and weekly windows with `used_percent` and `resets_at`).
 */
export function quotaWait(homes: string, nowMs = Date.now()): number {
  let newest: { file: string; mtime: number } | undefined;
  const visit = (dir: string, depth: number) => {
    if (depth > 8 || !existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) visit(p, depth + 1);
      else if (e.isFile() && /^rollout-.*\.jsonl$/.test(e.name)) {
        const mtime = lstatSync(p).mtimeMs;
        if (!newest || mtime > newest.mtime) newest = { file: p, mtime };
      }
    }
  };
  visit(homes, 0);
  if (!newest) return 0;
  const lines = readFileSync(newest.file, "utf8").split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.includes('"rate_limits"')) continue;
    try {
      const limits = (JSON.parse(lines[i]!) as { payload?: { rate_limits?: Record<string, { used_percent?: number; resets_at?: number } | null> } }).payload?.rate_limits;
      const until = (w: { used_percent?: number; resets_at?: number } | null | undefined, limit: number) =>
        w && typeof w.used_percent === "number" && w.used_percent >= limit && typeof w.resets_at === "number" ? w.resets_at * 1000 + 60_000 - nowMs : 0;
      return Math.max(0, until(limits?.primary, QUOTA_PAUSE_PERCENT), until(limits?.secondary, WEEKLY_STOP_PERCENT));
    } catch {
      return 0;
    }
  }
  return 0;
}

/** Production adapter. Every input that authorizes spending is read from the same committed tree. */
export async function runApprovedBenchmark(o: ApprovedBenchmarkOptions): Promise<HarnessResult> {
  const root = resolve(o.repoRoot);
  const log = o.log ?? (() => {});
  const head = git(root, ["rev-parse", "HEAD"])?.trim();
  if (!head) throw new Error("missing approval: bench/owner-approval.json must be committed");
  const raw: unknown = JSON.parse(committed(root, head, "bench/owner-approval.json", "missing approval: owner approval"));
  const approvalProblems = validateOwnerApproval(raw);
  if (approvalProblems.length > 0) throw new Error(`missing approval: ${approvalProblems.join(", ")}`);
  const approved = raw as OwnerApproval;
  const approval = effectiveApproval(approved);
  const paths = benchPaths();
  const recordsPath = join(paths.runs, "run-records.jsonl");
  if (Date.now() >= Date.parse(approval.mergeGateDeadline)) return { records: [], unpaired: [], stopped: "deadline", recordsPath };

  const command = resolveCodexCommand();
  const version = spawnSync(command.command, [...command.prefixArgs, "--version"], { encoding: "utf-8", windowsHide: true, timeout: 20_000, stdio: ["ignore", "pipe", "pipe"] });
  const detected = version.status === 0 ? /^codex-cli\s+(\S+)\s*$/.exec(version.stdout)?.[1] : undefined;
  if (!detected) throw new Error("missing approval: installed Codex CLI version could not be verified");
  const config = { codingAgent: "codex", version: detected, model: approval.model, reasoningEffort: approval.reasoningEffort };
  requireApproval({ approval: approved, config });

  const rawPrices: unknown = JSON.parse(committed(root, head, approval.priceTable, "price table"));
  const priceProblems = validatePriceTable(rawPrices);
  if (priceProblems.length > 0) throw new Error(`price table: ${priceProblems.join(", ")}`);
  const price = (rawPrices as PriceTable).models[config.model];
  const taskSet = committed(root, head, "bench/task-set.json", "task set");
  const validated = validateTaskSet(JSON.parse(taskSet));
  if (!validated.taskSet) throw new Error(validated.errors.map(formatError).join("\n"));
  const taskSetCommitTime = git(root, ["log", "-1", "--format=%ct", head, "--", "bench/task-set.json"])?.trim();
  if (!taskSetCommitTime || Number(taskSetCommitTime) >= Math.floor(Date.now() / 1000)) throw new Error("task set must be committed before the first scored run");
  const taskSetDigest = fileDigest(taskSet);
  const manifest = parseManifest(committed(root, head, "bench/held-out-manifest.json", "held-out manifest"));
  const seedProblem = heldOutSeedProblem(manifest.seed);
  if (seedProblem) throw new Error(seedProblem);
  const digests = new Map(manifest.tasks.flatMap((entry) => "digest" in entry ? [[entry.id, entry.digest] as const] : []));
  const tasks = validated.taskSet.tasks;
  const requested = (task: BenchmarkTask) => (!o.taskId || task.id === o.taskId) && (!o.split || task.split === o.split);
  // A task with no accepted Held_Out_Trace cannot be scored, so it is not run in either arm.
  const excluded = tasks.filter((task) => requested(task) && !digests.has(task.id)).map((task) => ({ taskId: task.id, reason: "no accepted Held_Out_Trace" }));
  const select = (task: BenchmarkTask) => requested(task) && digests.has(task.id);
  const selected = tasks.filter(select);
  for (const e of excluded) log(`${e.taskId}: not run (${e.reason})`);
  if (selected.length === 0) throw new Error("no benchmark tasks match the requested task and split");
  const sourceSuites = o.measurements === undefined
    ? parseSourceTests(committed(root, head, SOURCE_TESTS_PATH, "source-test manifest"), selected, { optional: true })
    : undefined;
  const suppliedMeasurements = o.measurements && requireBenchmarkMeasurements(selected, o.measurements);
  // Agent-visible directories (snapshots, arm homes, MCP shims) live outside the bench home under neutral
  // names, so neither a working directory nor CODEX_HOME points an agent at the cache or the private data.
  const agentRoot = process.env.TWINPORT_AGENT_ROOT?.trim() || join(tmpdir(), "tpw");
  const workspaceParent = join(agentRoot, "w");
  const overlap = privateLocationProblems(paths.private, [
    { label: "benchmark repository", path: root }, { label: "agent workspaces", path: workspaceParent },
  ]);
  if (overlap.length > 0) throw new Error(overlap.join("\n"));
  const release = lockLedger(join(paths.runs, "benchmark.lock"));
  let workspace: string | undefined;
  let key: Buffer | undefined;
  const registry = createDefaultRegistry();
  try {
    const stopped = stopReason(approval, readRunRecords(recordsPath), new Date());
    if (stopped) return { records: [], unpaired: [], stopped, recordsPath, excluded };
    const commonDir = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.trim();
    const rawKey = process.env[HELDOUT_KEY_ENV]?.trim() || readEnvFileValue(join(root, ".env"), HELDOUT_KEY_ENV)
      || (commonDir ? readEnvFileValue(join(dirname(commonDir), ".env"), HELDOUT_KEY_ENV) : undefined);
    if (!rawKey) throw new Error(`held-out vault key ${HELDOUT_KEY_ENV} is unavailable`);
    const vaultKey = key = parseHeldOutKey(rawKey);
    // Both arms and the scorer get the same Go toolchain: GO_BIN from the environment or a .env, first on PATH.
    const goBinPath = process.env.GO_BIN?.trim() || readEnvFileValue(join(root, ".env"), "GO_BIN")
      || (commonDir ? readEnvFileValue(join(dirname(commonDir), ".env"), "GO_BIN") : undefined);
    if (goBinPath) process.env.GO_BIN = goBinPath;
    const armEnv = goBinPath ? withPathFirst(process.env, dirname(goBinPath)) : process.env;
    const traceProblems: string[] = [];
    for (const task of selected) {
      const digest = digests.get(task.id)!;
      let bytes: Buffer | undefined;
      try {
        bytes = openTrace(paths, task.id, vaultKey);
        const trace = parseTrace(bytes);
        if (fileDigest(bytes) !== digest || !trace.ok || trace.meta.seed !== manifest.seed
          || trace.meta.commit !== task.commit || trace.meta.counts.real < 1 || trace.meta.counts.generated < 50
          || (task.tags.some((tag) => tag.tag === "error-path") && !trace.entries.some((e) => "obs" in e && e.obs.kind === "throw"))) {
          traceProblems.push(`${task.id}: held-out trace verification failed`);
        }
      } catch {
        traceProblems.push(`${task.id}: held-out trace unavailable`);
      } finally {
        bytes?.fill(0);
      }
    }
    if (traceProblems.length > 0) throw new Error(traceProblems.join("\n"));

    mkdirSync(workspaceParent, { recursive: true });
    const staging = workspace = mkdtempSync(join(workspaceParent, "r"));
    const mcpEntry = join(root, "dist", "mcp", "main.js");
    if (!existsSync(mcpEntry)) throw new Error("built Twinport MCP entry is missing. Run npm run build");
    const armsHome = join(agentRoot, "h", basename(staging));
    const marketplaceRoot = join(armsHome, "marketplace");
    cpSync(join(root, ".agents", "plugins"), join(marketplaceRoot, ".agents", "plugins"), { recursive: true });
    const pluginSource = join(root, "plugins", "codex");
    cpSync(pluginSource, join(marketplaceRoot, "plugins", "codex"), { recursive: true });
    // The server is registered once in the arm home (below), so the plugin copy declares none.
    writeFileSync(join(marketplaceRoot, "plugins", "codex", ".mcp.json"), JSON.stringify({ mcpServers: {} }, null, 2) + "\n");
    const checkouts = new Map<string, string>();
    const checkoutProblems: string[] = [];
    for (const task of selected) {
      const identity = `${task.repo}\n${task.commit}`;
      let checkout = checkouts.get(identity);
      try {
        if (!checkout) {
          checkout = join(staging, `source-${fileDigest(identity).slice(0, 20)}`);
          log(`cloning ${task.repo} at ${task.commit.slice(0, 12)}`);
          publicCheckout(task, checkout, staging, paths.cache);
          checkouts.set(identity, checkout);
        }
        const checkoutRoot = checkout;
        const sourceFile = join(checkoutRoot, task.file);
        if (!existsSync(sourceFile) || !symbolInSource(task.symbol, readFileSync(sourceFile, "utf8"))) throw new Error("source file or symbol is missing");
        const suite = sourceSuites?.get(task.id);
        if (suite) {
          const testFile = realpathSync(join(checkoutRoot, suite.sourceFile));
          if (!isInside(realpathSync(checkoutRoot), testFile)) throw new Error("test file lies outside the pinned checkout");
          const lines = readFileSync(testFile, "utf8").split(/\r?\n/);
          if (suite.tests.some(({ line }) => !lines[line - 1]?.trim())) throw new Error("source-test line does not exist at the pinned commit");
        }
        if (!readdirSync(checkoutRoot).map((name) => [name, join(checkoutRoot, name)] as const).some(([name, path]) => isLicenceFileName(name)
          && lstatSync(path).isFile() && licenceMatches(task.spdx, readFileSync(path, "utf8")))) {
          throw new Error(`pinned checkout is missing a matching ${task.spdx} licence`);
        }
      } catch (error) {
        checkoutProblems.push(`${task.id}: ${error instanceof Error ? error.message : "checkout validation failed"}`);
      }
    }
    if (checkoutProblems.length > 0) throw new Error(checkoutProblems.join("\n"));
    const source = (task: BenchmarkTask) => checkouts.get(`${task.repo}\n${task.commit}`)!;
    const measurements: BenchmarkMeasurements = suppliedMeasurements ?? {
      sourceTests: Object.fromEntries(selected.map((task) => {
        const suite = sourceSuites!.get(task.id);
        if (!suite) return [task.id, { total: 0, run: async () => 0 }];
        return [task.id, {
          total: suite.tests.length,
          async run(portDir: string) {
            const pairs = createDefaultRegistry();
            try {
              const pair = pairs.get(task.pair);
              const cases = suite.tests.flatMap(({ assertions }) => assertions.map(({ args }) => ({ origin: "real" as const, args })));
              const signature = await pair.source().readSignature(source(task), task, cases);
              return await runPortedSourceTests(suite, portDir, signature, pair.target());
            } finally {
              pairs.disposeAll();
            }
          },
        }];
      })),
      toolkitGateReports: async (task, _runId, snapshot, gateRunsDir) => collectToolkitGateReports(gateRunsDir, task, snapshot),
    };
    const processes = new HarnessProcesses();
    const loadedAdditions = toolkitLoadedEntries(pluginSource, TOOLKIT_PLUGIN_ID, TOOLKIT_MCP_NAME);
    const probe = (snapshot: string, codexHome: string, env: NodeJS.ProcessEnv, expectMcp?: string): { inventory: ArmEntry[]; problem?: string } => {
      const childEnv = buildChildEnv(env, { codexHome, heldOutPaths: [paths.private], keyValues: collectKeyValues({ env, root }) });
      let problem = "";
      let last: ArmEntry[] | undefined;
      for (let attempt = 1; attempt <= PROBE_ATTEMPTS + 1; attempt++) {
        try {
          last = [...inspectArm(snapshot, codexHome), ...probeArm({ codex: command, codexHome, cwd: snapshot, env: childEnv })];
          // A server that is slow to start under load can miss one probe; probe again before comparing arms.
          if (expectMcp === undefined || last.some((e) => e.kind === "mcp" && e.name === expectMcp && e.fingerprint === "loaded")) return { inventory: last };
        } catch (error) {
          problem = error instanceof Error ? error.message : String(error);
        }
      }
      return last ? { inventory: last } : { inventory: [], problem };
    };
    const result = await runBenchmark({
      config, approval: approved, price, tasks, select, taskSetDigest, toolkitCommit: head, iteration: o.iteration ?? 1,
      repetitions: o.repetitions ?? 1, toolkitEntries: [...toolkitEntries, ...loadedAdditions],
      toolkitSkills: [...skillsAt(join(pluginSource, "skills"), "user"), ...loadedAdditions.filter((e) => e.kind === "skill")],
      arms: o.arms, concurrency: o.concurrency, log,
      prepare(task, arm, repetition) {
        // Opaque names: a snapshot's path does not say which task or arm it holds.
        const cell = fileDigest(`${staging}\n${task.id}\n${arm}\n${repetition}`).slice(0, 16);
        const snapshot = join(staging, `s-${cell}`);
        const base = source(task);
        cpSync(base, snapshot, { recursive: true, verbatimSymlinks: true, filter: (file) => !isInside(join(base, ".git"), file) });
        const removed = removeUnitTests(snapshot, task, sourceSuites?.get(task.id) ? [sourceSuites.get(task.id)!.sourceFile] : []);
        if (arm === "baseline") log(`${task.id}: snapshot without ${removed.length} test or fixture file(s) naming the Unit`);
        const codexHome = join(armsHome, `h-${cell}`);
        let env: NodeJS.ProcessEnv = armEnv;
        let gateRunsDir: string | undefined;
        let armHome: ArmHome;
        if (arm === "baseline") {
          armHome = writeArmConfig({ arm: "baseline", codexHome, forbiddenRoots: [root, staging], heldOutPaths: [paths.private] });
        } else {
          gateRunsDir = join(armsHome, `g-${cell}`);
          mkdirSync(gateRunsDir, { recursive: true });
          const shimDir = join(armsHome, `b-${cell}`);
          writeMcpShim(shimDir, mcpEntry, gateRunsDir);
          env = withPathFirst(armEnv, shimDir);
          armHome = writeArmConfig({
            arm: "toolkit", codexHome, forbiddenRoots: [root, staging], heldOutPaths: [paths.private], env,
            toolkit: { marketplaceRoot, pluginId: TOOLKIT_PLUGIN_ID, mcpName: TOOLKIT_MCP_NAME },
          });
          // The Toolkit's MCP server, registered once at user level with its tools pre-approved:
          // codex exec cannot answer an approval prompt ("MCP tool call requires approval, but
          // approval policy is never"), so without this every Twinport tool call is refused.
          appendFileSync(join(armHome.codexHome, "config.toml"),
            `\n[mcp_servers.${TOOLKIT_MCP_NAME}]\ncommand = "twinport-mcp"\nargs = []\nstartup_timeout_sec = 120\ndefault_tools_approval_mode = "approve"\n`);
        }
        const { inventory, problem } = probe(snapshot, armHome.codexHome, env, arm === "toolkit" ? TOOLKIT_MCP_NAME : undefined);
        return {
          prompt: taskPrompt(task, registry.get(task.pair)),
          snapshot, snapshotDigest: treeDigest(snapshot), armHome, env,
          inventory, inventoryProblem: problem === undefined ? undefined : `${arm} plugin, Skill or MCP configuration could not be inspected: ${problem}`,
          gateRunsDir,
          transcriptDir: join(task.split === "test" ? paths.testSplit : paths.runs, "transcripts"),
        };
      },
      onSpawn: (taskId, pid) => processes.add(taskId, pid),
      quotaWaitMs: () => quotaWait(join(agentRoot, "h")),
      afterTask: (taskId) => processes.stopLeftovers(taskId),
      run: (options) => runCodex({ ...options, repoRoot: root, heldOutPaths: [paths.private], codex: command }),
      hasPort: (prepared) => portPresent(join(prepared.snapshot, PORT_DIR)),
      score: async (record, task, prepared) => {
        const portDir = join(prepared.snapshot, PORT_DIR);
        const fixture = fixtureFile(paths, task.id);
        const sourceTests = measurements.sourceTests[task.id];
        const toolkitGateReports = record.arm === "toolkit" && record.status === "completed"
          ? await measurements.toolkitGateReports(task, record.runId, prepared.snapshot, prepared.gateRunsDir!)
          : undefined;
        if (record.arm === "toolkit" && record.status === "completed" && !Array.isArray(toolkitGateReports)) {
          throw new Error(`${task.id} run ${record.runId}: Toolkit Gate report collection did not return a list`);
        }
        const score = await scoreRun({
          runId: record.runId, taskId: task.id, arm: record.arm, pair: task.pair, unit: task,
          repoRoot: source(task), fixtureText: record.status === "completed" && existsSync(fixture) ? readFileSync(fixture) : undefined,
          portDir, runStatus: record.status, claimedDone: record.exitCode === 0,
          testsTotal: sourceTests.total, toolkitGateReports,
          heldOutDigest: digests.get(task.id)!,
        }, {
          vault: { paths, key: vaultKey, liveProcesses: () => processes.live(task.id) },
          onDivergences: (divergences) => {
            // Private: Dev_Split under runs/ (read by the analysis step), Test_Split under test-split/ (never read by it).
            const dir = join(task.split === "test" ? paths.testSplit : paths.runs, record.runId);
            mkdirSync(dir, { recursive: true });
            writeFileSync(join(dir, "held-out-divergences.json"), JSON.stringify({ runId: record.runId, taskId: task.id, divergences }, null, 2) + "\n");
          },
        });
        if (score.build === "passed" && sourceTests.total > 0) {
          const passed = await sourceTests.run(portDir);
          if (!Number.isSafeInteger(passed) || passed < 0 || passed > sourceTests.total) {
            throw new Error(`${task.id} run ${record.runId}: invalid source-test pass count`);
          }
          score.tests = { passed, total: sourceTests.total, source: "run" };
        }
        if (portPresent(portDir)) {
          const destination = join(task.split === "test" ? paths.testSplit : paths.runs, record.runId, "port");
          cpSync(portDir, destination, { recursive: true, verbatimSymlinks: true });
        }
        return score;
      },
      previous: () => readRunRecords(recordsPath),
      save: (record) => saveRunRecord(recordsPath, record),
    });
    return { ...result, recordsPath, excluded };
  } finally {
    try {
      key?.fill(0);
      registry.disposeAll();
      if (workspace) rmSync(workspace, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
      if (workspace) rmSync(join(agentRoot, "h", basename(workspace)), { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    } finally {
      release();
    }
  }
}
