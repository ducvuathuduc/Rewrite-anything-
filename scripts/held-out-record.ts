/**
 * Held_Out_Trace recorder and verifier (task 22.5; Requirements 19.4, 19.6,
 * 19.7, 38.8; design "Benchmark_Harness" and "Dev/Test split and held-out
 * storage").
 *
 * Record (default): for every task of the Task_Set (or the `--task`/`--only` ids):
 *   1. Check out the task's repository at its pinned commit into the bench
 *      cache (`%LOCALAPPDATA%\twinport-bench\cache`), cloned over HTTPS with no
 *      credential helper and no prompt. A group whose task files all sit in a
 *      top-level directory gets a sparse checkout of the root files and those
 *      directories; otherwise the whole tree. When the root package.json lists
 *      dependencies, they are installed with `npm install --omit=dev
 *      --ignore-scripts` (a Unit may import a published package).
 *   2. Read the Unit_Signature with the source adapter of the task's pair
 *      (`createDefaultRegistry`), run the pair's source scanner (any signal:
 *      the task is missing), plan the Fuzzer Cases with the held-out seed and
 *      case budget, and record the trace twice with the engine's Recorder,
 *      each time in a fresh sandbox under the private runs directory. The
 *      Real_Inputs are the adapter's harvest plus the private fixture file of
 *      the task, when there is one (literal calls copied from the upstream
 *      tests that the adapter cannot harvest).
 *   3. Accept the trace only when both recordings succeed with the same digest
 *      and file text, at least 1 Real_Input and 50 Generated_Inputs have an
 *      Observation, every parameter with an Edge_Set has Edge_Set Cases
 *      recorded, and an "error-path" task has a throw Observation. An accepted
 *      trace is sealed into the vault (`private\vault`, AES-256-GCM, task
 *      23.4) and the Recorder's plaintext copies are deleted; any other task is
 *      marked missing in the manifest with its reason printed.
 *   4. Rewrite bench/held-out-manifest.json (task id and digest, or missing)
 *      and the private record log (counts per task).
 *
 * --checkout-only: step 1 only (fill the cache); no recording, no manifest.
 *
 * --verify: decrypt every sealed trace the manifest lists in memory (vault key
 * from TWINPORT_HELDOUT_KEY or the main checkout's .env), recompute its
 * SHA-256, check it parses with an intact digest and the manifest seed, fail
 * on any plaintext trace left outside the vault, check the manifest lists
 * exactly the Task_Set ids, print missing tasks; exit 0 when
 * no problem is found (missing tasks are reported, not failures), 1 otherwise.
 *
 * Usage (from the repo root):
 *   npm run build && npm run build:scripts
 *   node dist-scripts/scripts/held-out-record.js [--task <id>]... [--only <id,id,...>] [--task-set <file>] [--manifest <file>]
 *   node dist-scripts/scripts/held-out-record.js --verify [--task-set <file>] [--manifest <file>]
 *
 * Exit codes: 0 success, 1 a failed check, 2 usage error.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { AdapterPair } from "../src/adapters/types.js";
import {
  type BenchPaths,
  DEFAULT_MANIFEST_PATH,
  HELD_OUT_CASE_BUDGET,
  HELD_OUT_PINNED,
  HELD_OUT_SEED,
  type RecordingFacts,
  type TraceFacts,
  acceptanceProblems,
  benchPaths,
  buildManifest,
  fileDigest,
  fixtureFile,
  heldOutSeedProblem,
  parseManifest,
  printManifest,
  privateLocationProblems,
  traceFile,
  verifyManifest,
} from "../src/bench/held-out.js";
import { type BenchmarkTask, normaliseRepoUrl, validateTaskSet } from "../src/bench/task-set.js";
import { canonicalEquals } from "../src/engine/canonical.js";
import { Fuzzer } from "../src/engine/fuzzer.js";
import { fixtureEvidence } from "../src/engine/fixture-file.js";
import { type RecordResult, record } from "../src/engine/recorder.js";
import { fromScan, mustRefuse } from "../src/engine/refuse.js";
import { Sandbox } from "../src/engine/sandbox.js";
import type { Toolchain } from "../src/engine/trace-codec.js";
import type { PinnedEnv, TraceEntry } from "../src/engine/types.js";
import { runGit } from "./task-set-verify.js";
import { hasSealedTrace, openTrace, sealTrace, vaultFile } from "../src/bench/held-out-vault.js";
import { findHeldOutKey } from "./lib/heldout-key.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const DEFAULT_TASK_SET = "bench/task-set.json";
const USAGE =
  "usage: held-out-record [--task <id>]... [--only <id,id,...>] [--checkout-only] [--task-set <file>] [--manifest <file>]\n" +
  "       held-out-record --verify [--task-set <file>] [--manifest <file>]";

const log = (line: string): void => console.log(`held-out-record: ${line}`);

type AdaptersModule = typeof import("../src/adapters/index.js");

/**
 * The adapter registry of the package build (`dist/`), the same code the CLI,
 * the MCP_Server and the scorer run. The adapters find their runner harnesses
 * relative to their own module file (`<package root>/harness`), which only
 * holds for `dist/`, not for this script's `dist-scripts/` copy of `src/`.
 */
async function loadAdapters(): Promise<AdaptersModule> {
  const file = join(REPO_ROOT, "dist", "adapters", "index.js");
  if (!existsSync(file)) throw new Error(`${file} not found: run npm run build first`);
  return (await import(pathToFileURL(file).href)) as AdaptersModule;
}

// ---------------------------------------------------------------------------
// Checkouts

function lastLine(s: string): string {
  const lines = s.trim().split(/\r?\n/).filter(Boolean);
  return lines.length > 0 ? lines[lines.length - 1] : "no output";
}

function checkoutDir(paths: BenchPaths, repo: string, commit: string): string {
  const slug = normaliseRepoUrl(repo)
    .replace(/^https:\/\/[^/]+\//, "")
    .replace(/[^A-Za-z0-9._-]+/g, "-");
  return join(paths.cache, `${slug}-${commit.slice(0, 12)}`);
}

/** Checks out `repo` at `commit` into the cache (reused when HEAD already is `commit`); returns the checkout root. */
function ensureCheckout(paths: BenchPaths, repo: string, commit: string, files: readonly string[]): string {
  const dir = checkoutDir(paths, repo, commit);
  const ready = `${dir}.ready`;
  if (existsSync(ready) && existsSync(dir) && runGit(["rev-parse", "HEAD"], dir).stdout.trim() === commit) return dir;
  rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
  rmSync(ready, { force: true });
  mkdirSync(paths.cache, { recursive: true });
  log(`cloning ${repo} at ${commit}`);
  const clone = runGit(["clone", "--quiet", "--filter=blob:none", "--no-checkout", "--depth", "1", "--", repo, dir]);
  if (clone.status !== 0) throw new Error(`git clone ${repo} failed without credentials: ${lastLine(clone.stderr)}`);
  const hasCommit = (): boolean => runGit(["cat-file", "-e", `${commit}^{commit}`], dir).status === 0;
  if (!hasCommit()) {
    runGit(["fetch", "--quiet", "--filter=blob:none", "--depth", "1", "origin", commit], dir);
    if (!hasCommit()) throw new Error(`commit ${commit} was not found in ${repo}`);
  }
  const tops = files.map((f) => (f.includes("/") ? f.split("/")[0] : undefined));
  const sparse = tops.every((t) => t !== undefined);
  const args = sparse ? ["-c", "core.sparseCheckout=true", "checkout", "--quiet", "--detach", commit] : ["checkout", "--quiet", "--detach", commit];
  if (sparse) {
    const infoDir = join(dir, ".git", "info");
    mkdirSync(infoDir, { recursive: true });
    writeFileSync(join(infoDir, "sparse-checkout"), ["/*", "!/*/", ...new Set(tops.map((t) => `/${t}/`))].join("\n") + "\n");
  }
  const co = runGit(args, dir);
  const head = runGit(["rev-parse", "HEAD"], dir).stdout.trim();
  if (co.status !== 0 || head !== commit) throw new Error(`checkout of ${commit} failed: ${lastLine(co.stderr)}`);
  installDependencies(dir);
  writeFileSync(ready, `${commit}\n`);
  return dir;
}

/** Installs the production dependencies of a root package.json that lists any; no install scripts run. */
function installDependencies(dir: string): void {
  const pkgPath = join(dir, "package.json");
  if (!existsSync(pkgPath)) return;
  let deps: Record<string, unknown> = {};
  try {
    deps = (JSON.parse(readFileSync(pkgPath, "utf8")) as { dependencies?: Record<string, unknown> }).dependencies ?? {};
  } catch {
    return;
  }
  if (Object.keys(deps).length === 0) return;
  log(`installing ${Object.keys(deps).join(", ")} in ${dir}`);
  const r = spawnSync("npm install --omit=dev --ignore-scripts --no-audit --no-fund --no-package-lock", {
    cwd: dir,
    shell: true,
    encoding: "utf8",
    timeout: 600_000,
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`npm install failed in ${dir}: ${lastLine(`${r.stderr ?? ""}${r.error?.message ?? ""}`)}`);
}

// ---------------------------------------------------------------------------
// Recording one task

/**
 * Pins the Python interpreter to an absolute path (TWINPORT_PYTHON) when it is
 * not set. A launcher shim such as the Windows Python install manager's
 * `python` reads %LOCALAPPDATA% to find its runtimes; a child that does not
 * get that variable (the source scanner's) would start the launcher's
 * download-and-install flow in its working directory, the task checkout.
 */
function pinPythonInterpreter(): void {
  if ((process.env.TWINPORT_PYTHON ?? "").trim() !== "") return;
  const launcher = process.platform === "win32" ? "python" : "python3";
  const r = spawnSync(launcher, ["-c", "import sys; print(sys.executable)"], { encoding: "utf8", timeout: 60_000, windowsHide: true });
  const exe = (r.stdout ?? "").trim();
  if (r.status === 0 && exe !== "" && existsSync(exe)) {
    process.env.TWINPORT_PYTHON = exe;
    log(`TWINPORT_PYTHON=${exe}`);
  }
}

function sourceToolchain(pair: AdapterPair): Toolchain {
  const req = pair.toolchains.find((t) => t.adapter === "source");
  if (req === undefined) return { name: "unknown", version: "unknown" };
  const r = spawnSync(req.versionQuery.command, req.versionQuery.args, { encoding: "utf8", timeout: 60_000, windowsHide: true });
  if (r.status !== 0) throw new Error(`source toolchain ${req.name} not found: ${r.error?.message ?? lastLine(r.stderr ?? "")}. ${req.installHint}`);
  return { name: req.name, version: lastLine(`${r.stdout}${r.stderr}`) };
}

const argsKey = (e: { args: unknown }): string => JSON.stringify(e.args);

/** Distinct Cases of an origin with at least one Observation. */
function observedCases(entries: readonly TraceEntry[], origin: "real" | "generated"): Set<string> {
  return new Set(entries.filter((e) => e.origin === origin && "obs" in e).map(argsKey));
}

interface TaskOutcome {
  id: string;
  status: "recorded" | "missing";
  digest?: string;
  problems: string[];
  counts?: Record<string, number>;
}

function pinnedEnv(): PinnedEnv {
  return { ...HELD_OUT_PINNED, zones: [...HELD_OUT_PINNED.zones], locales: [...HELD_OUT_PINNED.locales], vars: {}, defaults: [] };
}

async function recordTask(paths: BenchPaths, task: BenchmarkTask, repoRoot: string, adapters: AdaptersModule, key: Buffer): Promise<TaskOutcome> {
  const registry = adapters.createDefaultRegistry();
  try {
    const pair = registry.get(task.pair);
    const source = pair.source();
    const unit = { file: task.file, symbol: task.symbol };
    const toolchain = sourceToolchain(pair);
    const fixturePath = fixtureFile(paths, task.id);
    const fixture = existsSync(fixturePath) ? { path: `${task.id}.fixture.jsonl`, text: readFileSync(fixturePath) } : undefined;
    const signature = await source.readSignature(repoRoot, unit, fixture === undefined ? undefined : fixtureEvidence(fixture.text));

    let nondeterminism = 0;
    if (pair.scanner !== undefined) {
      const signals = (await pair.scanner(repoRoot, signature)).map(fromScan);
      if (mustRefuse(signals)) {
        const where = signals.map((s) => `${s.kind} at ${s.file}:${s.line}`).join("; ");
        return { id: task.id, status: "missing", problems: [`source scan reports ${signals.length} Nondeterminism_Signal(s): ${where}`] };
      }
      nondeterminism += signals.length;
    }

    const plan = new Fuzzer({ seed: HELD_OUT_SEED, caseBudget: HELD_OUT_CASE_BUDGET, typeMap: pair.typeMap }).plan(signature);

    const once = async (run: string): Promise<RecordResult> => {
      const runId = `${task.id}-${run}`;
      rmSync(join(paths.runs, runId), { recursive: true, force: true, maxRetries: 3 });
      const sandbox = Sandbox.open({
        runId,
        runsDir: paths.runs,
        sourceDir: repoRoot,
        allowedHosts: [],
        approved: true,
        dryRun: false,
        harnessDir: join(REPO_ROOT, "harness"),
        engine: "held-out",
      });
      return record({
        repoRoot,
        unit,
        adapter: source,
        env: pinnedEnv(),
        seed: HELD_OUT_SEED,
        commit: task.commit,
        toolchain,
        sandbox,
        generated: plan.cases,
        tracePath: "held-out.trace",
        keyValues: [],
        ...(fixture === undefined ? {} : { fixture }),
      });
    };
    const facts = (r: RecordResult): RecordingFacts =>
      r.status === "recorded" ? { status: r.status, digest: r.digest, text: r.text } : { status: r.status, message: r.message };

    log(`${task.id}: recording (${plan.cases.length} Generated_Inputs planned, ${plan.summary.unrepresentable} unrepresentable)`);
    const first = await once("a");
    const second = first.status === "recorded" ? await once("b") : first;
    // The Recorder wrote plaintext copies into the two sandboxes: the trace
    // lives only in the vault (task 23.4), so they go now.
    for (const run of ["a", "b"]) rmSync(join(paths.runs, `${task.id}-${run}`, "output", "held-out.trace"), { force: true });

    let traceFacts: TraceFacts | undefined;
    let counts: Record<string, number> | undefined;
    if (first.status === "recorded") {
      const entries = first.entries;
      const edgeByParam = new Map<number, { planned: number; recorded: number }>();
      for (const pc of plan.planned) {
        if (pc.kind !== "edge" || pc.unrepresentable !== undefined || pc.param === undefined) continue;
        const row = edgeByParam.get(pc.param) ?? { planned: 0, recorded: 0 };
        row.planned++;
        if (entries.some((e) => "obs" in e && e.origin === "generated" && e.args.length === pc.case.args.length && e.args.every((a, i) => canonicalEquals(a, pc.case.args[i])))) row.recorded++;
        edgeByParam.set(pc.param, row);
      }
      const rows = [...edgeByParam.values()];
      const uncovered = [...edgeByParam.entries()].filter(([, r]) => r.planned > 0 && r.recorded === 0).map(([p]) => signature.params[p]?.name ?? `arg${p}`);
      const throws = entries.filter((e) => "obs" in e && e.obs.kind === "throw").length;
      traceFacts = {
        real: observedCases(entries, "real").size,
        generated: observedCases(entries, "generated").size,
        uncoveredEdgeParams: uncovered,
        combosWithoutObservation: first.byCombo.filter((c) => c.real + c.generated === 0).map((c) => `${c.zone} / ${c.locale}`),
        throws,
        errorPath: task.tags.some((t) => t.tag === "error-path"),
        nondeterminism,
      };
      counts = {
        realInputs: traceFacts.real,
        generatedInputs: traceFacts.generated,
        edgeCasesPlanned: rows.reduce((s, r) => s + r.planned, 0),
        edgeCasesRecorded: rows.reduce((s, r) => s + r.recorded, 0),
        entries: entries.length,
        observations: first.counts.real + first.counts.generated,
        unrecordable: first.counts.unrecordable,
        throws,
        combos: HELD_OUT_PINNED.zones.length * HELD_OUT_PINNED.locales.length,
        skippedRealInputs: first.skippedRealInputs,
        duplicateRealInputs: first.duplicateRealInputs,
        unrepresentable: plan.summary.unrepresentable,
      };
    }
    const problems = acceptanceProblems(facts(first), facts(second), traceFacts);
    if (problems.length > 0 || first.status !== "recorded") return { id: task.id, status: "missing", problems, ...(counts === undefined ? {} : { counts }) };

    const bytes = Buffer.from(first.text, "utf8");
    sealTrace(paths, task.id, bytes, key);
    rmSync(traceFile(paths, task.id), { force: true });
    return { id: task.id, status: "recorded", digest: fileDigest(openTrace(paths, task.id, key)), problems: [], ...(counts === undefined ? {} : { counts }) };
  } finally {
    registry.disposeAll();
  }
}

// ---------------------------------------------------------------------------
// Main

interface Args {
  verify: boolean;
  checkoutOnly: boolean;
  tasks: string[];
  taskSet: string;
  manifest: string;
}

function parseArgs(argv: string[]): Args | string {
  const a: Args = { verify: false, checkoutOnly: false, tasks: [], taskSet: DEFAULT_TASK_SET, manifest: DEFAULT_MANIFEST_PATH };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    const value = (): string | undefined => argv[++i];
    if (x === "--verify") a.verify = true;
    else if (x === "--checkout-only") a.checkoutOnly = true;
    else if (x === "--task" || x === "--only" || x === "--task-set" || x === "--manifest") {
      const v = value();
      if (v === undefined || v.startsWith("--")) return `${x} needs a value`;
      if (x === "--task") a.tasks.push(v);
      else if (x === "--only") for (const id of v.split(",")) a.tasks.push(id);
      else if (x === "--task-set") a.taskSet = v;
      else a.manifest = v;
    } else if (x === "--help" || x === "-h") return "";
    else return `unknown argument ${x}`;
  }
  if (a.verify && a.tasks.length > 0) return "--task and --only cannot be combined with --verify";
  return a;
}

function loadTasks(file: string): BenchmarkTask[] {
  const parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as unknown;
  const result = validateTaskSet(parsed);
  if (!result.ok || result.taskSet === undefined) {
    throw new Error(`Task_Set ${file} fails its schema checks; run task-set-verify first`);
  }
  return result.taskSet.tasks;
}

function locationProblems(paths: BenchPaths, extra: readonly string[]): string[] {
  return privateLocationProblems(paths.private, [
    { label: "repository", path: REPO_ROOT },
    { label: "bench cache of task checkouts", path: paths.cache },
    ...extra.map((p) => ({ label: "task checkout", path: p })),
  ]);
}

function verify(args: Args, paths: BenchPaths): number {
  const ids = loadTasks(resolve(args.taskSet)).map((t) => t.id);
  const manifest = parseManifest(readFileSync(resolve(args.manifest), "utf8"));
  const found = findHeldOutKey(REPO_ROOT);
  // Traces are read from the vault only, decrypted in memory (task 23.4).
  const readSealed = (id: string): Uint8Array | undefined => {
    if (existsSync(traceFile(paths, id))) throw new Error("a plaintext trace is present outside the vault; run held-out-seal");
    if (!hasSealedTrace(paths, id)) return undefined;
    if (found === undefined) throw new Error("no vault key: set TWINPORT_HELDOUT_KEY or add it to the main checkout's .env");
    return openTrace(paths, id, found.key);
  };
  const report = verifyManifest(manifest, paths, ids, undefined, readSealed);
  if (found !== undefined) log(`vault key from ${found.source}`);
  for (const p of locationProblems(paths, [])) report.problems.push({ id: "<private>", problem: p });
  for (const id of report.verified) log(`OK ${id}`);
  for (const id of report.missing) log(`MISSING ${id} (marked missing in the manifest)`);
  for (const p of report.problems) console.error(`FAIL ${p.id}: ${p.problem}`);
  log(`seed ${manifest.seed}: ${report.verified.length} verified, ${report.missing.length} missing, ${report.problems.length} problem(s)`);
  return report.problems.length === 0 ? 0 : 1;
}

async function recordAll(args: Args, paths: BenchPaths): Promise<number> {
  const seedProblem = heldOutSeedProblem(HELD_OUT_SEED);
  if (seedProblem !== undefined) {
    console.error(`FAIL <seed>: ${seedProblem}`);
    return 1;
  }
  const all = loadTasks(resolve(args.taskSet));
  const unknown = args.tasks.filter((id) => !all.some((t) => t.id === id));
  if (unknown.length > 0) {
    console.error(`held-out-record: unknown task id(s): ${unknown.join(", ")}`);
    return 2;
  }
  const selected = args.tasks.length === 0 ? all : all.filter((t) => args.tasks.includes(t.id));
  const found = args.checkoutOnly ? undefined : findHeldOutKey(REPO_ROOT);
  if (!args.checkoutOnly && found === undefined) {
    console.error("held-out-record: no vault key: run held-out-seal once, or set TWINPORT_HELDOUT_KEY");
    return 1;
  }
  for (const d of [paths.inputs, paths.runs, paths.testSplit]) mkdirSync(d, { recursive: true });
  pinPythonInterpreter();

  // Previous manifest digests stay for tasks not selected this time.
  const manifestPath = resolve(args.manifest);
  const digests = new Map<string, string>();
  if (existsSync(manifestPath)) {
    for (const t of parseManifest(readFileSync(manifestPath, "utf8")).tasks) if ("digest" in t) digests.set(t.id, t.digest);
  }
  const logPath = paths.recordLog;
  const recordLog: Record<string, unknown> = existsSync(logPath) ? (JSON.parse(readFileSync(logPath, "utf8")) as Record<string, unknown>) : {};

  const groups = new Map<string, BenchmarkTask[]>();
  for (const t of selected) {
    const key = `${normaliseRepoUrl(t.repo)} ${t.commit}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  let failures = 0;
  for (const group of groups.values()) {
    let root: string | undefined;
    let error: string | undefined;
    try {
      root = ensureCheckout(paths, group[0].repo, group[0].commit, group.map((t) => t.file));
      const where = locationProblems(paths, [root]);
      if (where.length > 0) throw new Error(where.join("; "));
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
    for (const task of group) {
      let outcome: TaskOutcome;
      if (args.checkoutOnly) {
        if (root === undefined) failures++;
        log(`checkout ${root ?? `failed: ${error}`} for ${task.id}`);
        continue;
      }
      if (root === undefined) outcome = { id: task.id, status: "missing", problems: [error ?? "no checkout"] };
      else {
        try {
          outcome = await recordTask(paths, task, root, await loadAdapters(), (found as NonNullable<typeof found>).key);
        } catch (e) {
          outcome = { id: task.id, status: "missing", problems: [e instanceof Error ? e.message : String(e)] };
        }
      }
      if (outcome.status === "recorded" && outcome.digest !== undefined) {
        digests.set(task.id, outcome.digest);
        log(`RECORDED ${task.id} ${JSON.stringify(outcome.counts)}`);
      } else {
        digests.delete(task.id);
        rmSync(traceFile(paths, task.id), { force: true });
        rmSync(vaultFile(paths, task.id), { force: true });
        failures++;
        console.error(`MISSING ${task.id}: ${outcome.problems.join("; ")}${outcome.counts === undefined ? "" : ` ${JSON.stringify(outcome.counts)}`}`);
      }
      recordLog[task.id] = { status: outcome.status, problems: outcome.problems, counts: outcome.counts ?? null, digest: outcome.digest ?? null, seed: HELD_OUT_SEED };
      writeFileSync(logPath, `${JSON.stringify(recordLog, null, 2)}\n`);
    }
  }

  if (args.checkoutOnly) return failures;
  const manifest = buildManifest(
    all.map((t) => t.id),
    digests,
  );
  writeFileSync(manifestPath, printManifest(manifest));
  const recorded = manifest.tasks.filter((t) => "digest" in t).length;
  log(`manifest ${args.manifest}: ${recorded} recorded, ${manifest.tasks.length - recorded} missing (seed ${HELD_OUT_SEED})`);
  return failures === 0 ? 0 : 1;
}

export async function main(argv: string[]): Promise<number> {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    if (args === "") {
      console.log(USAGE);
      return 0;
    }
    console.error(`held-out-record: ${args}\n${USAGE}`);
    return 2;
  }
  const paths = benchPaths();
  const where = locationProblems(paths, []);
  if (where.length > 0) {
    for (const p of where) console.error(`FAIL <private>: ${p}`);
    return 1;
  }
  return args.verify ? verify(args, paths) : recordAll(args, paths);
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      console.error(`held-out-record: ${e instanceof Error ? e.message : String(e)}`);
      process.exitCode = 1;
    },
  );
}
