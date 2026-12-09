import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { createDefaultRegistry } from "../adapters/index.js";
import { approvalMatches, effectiveApproval, validateOwnerApproval, validatePriceTable, type DriverConfig, type ModelPrice, type OwnerApproval, type PriceTable } from "./approval.js";
import { armDifferences, inspectArm, skillsAt, type ArmEntry } from "./arm-check.js";
import {
  NOT_REPORTED, WALL_LIMIT_MS, resolveCodexCommand, runCodex, writeArmConfig,
  type Arm, type ArmHome, type CodexRunResult, type RunCodexOptions,
} from "./codex-driver.js";
import { benchPaths, fileDigest, fixtureFile, heldOutSeedProblem, isInside, parseManifest, privateLocationProblems } from "./held-out.js";
import { HELDOUT_KEY_ENV, liveCodexProcesses, openTrace, parseHeldOutKey, readEnvFileValue, type ProcessLister } from "./held-out-vault.js";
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
}

export interface HarnessResult {
  records: RunRecord[];
  unpaired: { taskId: string; baseline: number; toolkit: number }[];
  stopped?: "run-count cap" | "cost cap" | "deadline";
  recordsPath?: string;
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

/** Sequential by design. The scorer runs after the agent has exited, before another starts. */
export async function runBenchmark(o: HarnessOptions): Promise<HarnessResult> {
  const approval = requireApproval(o);
  if (!Number.isSafeInteger(o.repetitions) || o.repetitions < 1) throw new Error("repetitions must be a positive integer");
  if (!Number.isSafeInteger(o.iteration) || o.iteration < 1) throw new Error("iteration must be a positive integer");
  const now = o.now ?? (() => new Date());
  const run = o.run ?? runCodex;
  const prior = o.previous();
  const selected = new Set(o.tasks.filter((task) => o.select?.(task) ?? true).map((task) => task.id));
  const active = (r: RunRecord) => r.taskSetDigest === o.taskSetDigest && r.iteration === o.iteration && selected.has(r.taskId);
  const result = (stopped?: HarnessResult["stopped"]): HarnessResult => {
    const records = prior.filter(active);
    const unpaired = [...selected].flatMap((taskId) => {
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
  const startStop = stopReason(approval, prior, now());
  if (startStop) return result(startStop);
  for (const [position, task] of o.tasks.entries()) {
    if (!selected.has(task.id)) continue;
    const order: readonly Arm[] = position % 2 === 0 ? ["baseline", "toolkit"] : ["toolkit", "baseline"];
    for (let repetition = 1; repetition <= o.repetitions; repetition++) {
      const slots = prior.filter((r) => active(r) && r.taskId === task.id && r.repetition === repetition);
      const pending = order.filter((arm) => !slots.some((r) => r.arm === arm));
      if (pending.length === 0) continue;
      const beforePrepare = stopReason(approval, prior, now());
      if (beforePrepare) return result(beforePrepare);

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

      for (const arm of pending) {
        const time = now();
        const stop = stopReason(approval, prior, time);
        if (stop) return result(stop);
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
              transcriptDir: prepared.transcriptDir, wallLimitMs: WALL_LIMIT_MS,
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
        }

        if (o.score) {
          record.score = await o.score(record, task, prepared);
          o.save(record);
        }
        if (record.reason === "transcript redaction") return result();
      }
    }
  }
  return result(stopReason(approval, prior, now()));
}

export interface ApprovedBenchmarkOptions {
  repoRoot: string;
  taskId?: string;
  split?: SplitName;
  repetitions?: number;
  iteration?: number;
  measurements?: BenchmarkMeasurements;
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

const toolkitEntries: readonly ArmEntry[] = [
  { scope: "user", kind: "plugin", name: "twinport@twinport" },
  { scope: "user", kind: "mcp", name: "twinport" },
];
const PORT_DIR = "twinport-benchmark-port";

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

function publicCheckout(task: BenchmarkTask, destination: string, cwd: string): void {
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

/** Production adapter. Every input that authorizes spending is read from the same committed tree. */
export async function runApprovedBenchmark(o: ApprovedBenchmarkOptions): Promise<HarnessResult> {
  const root = resolve(o.repoRoot);
  const head = git(root, ["rev-parse", "HEAD"])?.trim();
  if (!head) throw new Error("missing approval: bench/owner-approval.json must be committed");
  const raw: unknown = JSON.parse(committed(root, head, "bench/owner-approval.json", "missing approval: owner approval"));
  const approvalProblems = validateOwnerApproval(raw);
  if (approvalProblems.length > 0) throw new Error(`missing approval: ${approvalProblems.join(", ")}`);
  const approval = effectiveApproval(raw as OwnerApproval);
  const paths = benchPaths();
  const recordsPath = join(paths.runs, "run-records.jsonl");
  if (Date.now() >= Date.parse(approval.mergeGateDeadline)) return { records: [], unpaired: [], stopped: "deadline", recordsPath };
  assertNoLiveCodexForBenchmark();

  const command = resolveCodexCommand();
  const version = spawnSync(command.command, [...command.prefixArgs, "--version"], { encoding: "utf-8", windowsHide: true, timeout: 20_000 });
  const detected = version.status === 0 ? /^codex-cli\s+(\S+)\s*$/.exec(version.stdout)?.[1] : undefined;
  if (!detected) throw new Error("missing approval: installed Codex CLI version could not be verified");
  const config = { codingAgent: "codex", version: detected, model: approval.model, reasoningEffort: approval.reasoningEffort };
  requireApproval({ approval, config });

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
  const select = (task: BenchmarkTask) => (!o.taskId || task.id === o.taskId) && (!o.split || task.split === o.split);
  const tasks = validated.taskSet.tasks;
  const selected = tasks.filter(select);
  if (selected.length === 0) throw new Error("no benchmark tasks match the requested task and split");
  const sourceSuites = o.measurements === undefined
    ? parseSourceTests(committed(root, head, SOURCE_TESTS_PATH, "source-test manifest"), selected)
    : undefined;
  const suppliedMeasurements = o.measurements && requireBenchmarkMeasurements(selected, o.measurements);
  const manifest = parseManifest(committed(root, head, "bench/held-out-manifest.json", "held-out manifest"));
  const seedProblem = heldOutSeedProblem(manifest.seed);
  if (seedProblem) throw new Error(seedProblem);
  const digests = new Map(manifest.tasks.flatMap((entry) => "digest" in entry ? [[entry.id, entry.digest] as const] : []));
  const workspaceParent = join(paths.home, "workspaces");
  const overlap = privateLocationProblems(paths.private, [
    { label: "benchmark repository", path: root }, { label: "agent workspaces", path: workspaceParent },
  ]);
  if (overlap.length > 0) throw new Error(overlap.join("\n"));
  const release = lockLedger(join(paths.runs, "benchmark.lock"));
  let workspace: string | undefined;
  let key: Buffer | undefined;
  try {
    const stopped = stopReason(approval, readRunRecords(recordsPath), new Date());
    if (stopped) return { records: [], unpaired: [], stopped, recordsPath };
    const commonDir = git(root, ["rev-parse", "--path-format=absolute", "--git-common-dir"])?.trim();
    const rawKey = process.env[HELDOUT_KEY_ENV]?.trim() || readEnvFileValue(join(root, ".env"), HELDOUT_KEY_ENV)
      || (commonDir ? readEnvFileValue(join(dirname(commonDir), ".env"), HELDOUT_KEY_ENV) : undefined);
    if (!rawKey) throw new Error(`held-out vault key ${HELDOUT_KEY_ENV} is unavailable`);
    const vaultKey = key = parseHeldOutKey(rawKey);
    const traceProblems: string[] = [];
    for (const task of selected) {
      const digest = digests.get(task.id);
      if (!digest) {
        traceProblems.push(`${task.id}: no accepted held-out trace digest`);
        continue;
      }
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
    const staging = workspace = mkdtempSync(join(workspaceParent, "bench-"));
    const mcpEntry = join(root, "dist", "mcp", "main.js");
    if (!existsSync(mcpEntry)) throw new Error("built Twinport MCP entry is missing. Run npm run build");
    const baselineHome = writeArmConfig({
      arm: "baseline", codexHome: join(staging, "baseline-home"), forbiddenRoots: [root], heldOutPaths: [paths.private],
    });
    const marketplaceRoot = join(staging, "marketplace");
    cpSync(join(root, ".agents", "plugins"), join(marketplaceRoot, ".agents", "plugins"), { recursive: true });
    const bundledPlugin = join(marketplaceRoot, "plugins", "codex");
    cpSync(join(root, "plugins", "codex"), bundledPlugin, { recursive: true });
    // The benchmark registers the same server once with a run-local audit destination.
    writeFileSync(join(bundledPlugin, ".mcp.json"), JSON.stringify({ mcpServers: {} }));
    const checkouts = new Map<string, string>();
    const checkoutProblems: string[] = [];
    for (const task of selected) {
      const identity = `${task.repo}\n${task.commit}`;
      let checkout = checkouts.get(identity);
      try {
        if (!checkout) {
          checkout = join(staging, `source-${fileDigest(identity).slice(0, 20)}`);
          publicCheckout(task, checkout, staging);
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
        const suite = sourceSuites!.get(task.id)!;
        return [task.id, {
          total: suite.tests.length,
          async run(portDir: string) {
            const registry = createDefaultRegistry();
            try {
              const pair = registry.get(task.pair);
              const cases = suite.tests.flatMap(({ assertions }) => assertions.map(({ args }) => ({ origin: "real" as const, args })));
              const signature = await pair.source().readSignature(source(task), task, cases);
              return await runPortedSourceTests(suite, portDir, signature, pair.target());
            } finally {
              registry.disposeAll();
            }
          },
        }];
      })),
      toolkitGateReports: async (task, _runId, snapshot, gateRunsDir) => collectToolkitGateReports(gateRunsDir, task, snapshot),
    };
    const result = await runBenchmark({
      config, approval, price, tasks, select, taskSetDigest, toolkitCommit: head, iteration: o.iteration ?? 1,
      repetitions: o.repetitions ?? 1, toolkitEntries, toolkitSkills: skillsAt(join(root, "plugins", "codex", "skills"), "user"),
      prepare(task, arm, repetition) {
        const snapshot = join(staging, `${task.id}-${arm}-${repetition}`);
        const base = source(task);
        cpSync(base, snapshot, { recursive: true, verbatimSymlinks: true, filter: (file) => !isInside(join(base, ".git"), file) });
        const gateRunsDir = arm === "toolkit" ? join(staging, `${task.id}-gates-${repetition}`) : undefined;
        if (gateRunsDir !== undefined) mkdirSync(gateRunsDir);
        const armHome = gateRunsDir === undefined ? baselineHome : writeArmConfig({
          arm: "toolkit", codexHome: join(staging, `${task.id}-toolkit-home-${repetition}`),
          forbiddenRoots: [root], heldOutPaths: [paths.private],
          toolkit: {
            marketplaceRoot, pluginId: "twinport@twinport", mcpName: "twinport", mcpCommand: process.execPath,
            mcpArgs: [mcpEntry, "--approve", "--runs-dir", gateRunsDir],
          },
        });
        let inventory: ArmEntry[] = [];
        let inventoryProblem: string | undefined;
        try {
          inventory = inspectArm(snapshot, armHome.codexHome);
        } catch {
          inventoryProblem = `${arm} plugin, Skill or MCP configuration could not be inspected`;
        }
        return {
          prompt: `Port ${task.symbol} in ${task.file} for the ${task.pair} language pair. Write the complete, runnable target port in ${PORT_DIR}/. Preserve observable behaviour and validate the port with the tools available to you. Report the result.`,
          snapshot, snapshotDigest: treeDigest(snapshot), armHome,
          inventory, inventoryProblem, gateRunsDir,
          transcriptDir: join(task.split === "test" ? paths.testSplit : paths.runs, "transcripts"),
        };
      },
      beforeStart: assertNoLiveCodexForBenchmark,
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
        }, { vault: { paths, key: vaultKey } });
        if (score.build === "passed") {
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
    return { ...result, recordsPath };
  } finally {
    try {
      key?.fill(0);
      if (workspace) rmSync(workspace, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 });
    } finally {
      release();
    }
  }
}
