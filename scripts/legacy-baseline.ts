/**
 * Legacy_CLI baseline (task 1.4; Requirements 1.7, 18.5, 23.8).
 *
 * Runs the Legacy_CLI (`node dist/cli.js`) built at commit 9860492 in the
 * legacy worktree (`..\gg-wt\legacy-9860492` next to the main checkout) on a
 * fixed list of argument lists that make no LLM call and no network call:
 * help output, invalid flags, flag acceptance under `--dry-run`, `plan`,
 * `report` and the Refuse_Path. It writes each exit code to
 * tests/fixtures/legacy-cli/baseline.json; tests/legacy-cli-regression.test.ts
 * runs the same argument lists against the current build and compares.
 *
 * Every case runs in a fresh sandbox root, so the CLI's PROJECT_ROOT (the
 * parent of dist/) holds only what the case needs:
 *   - a copy of the build's dist/ and a package.json with "type": "module";
 *   - no .env, and a child env with every SIE_, FIREWORKS_, STEPFUN_ and
 *     LEBREL_ variable removed, so no LLM or SIE key reaches the CLI;
 *   - vendor/date-fns: tests/fixtures/mini-src plus a minimal .git whose HEAD
 *     is a fixed SHA, so `plan` runs end to end without the real checkout;
 *   - fixture-plan.json (passed with --plan) and runs/fixture-run/report.md;
 *   - no-network.mjs, preloaded with `node --import`, which replaces global
 *     fetch (the only network path in src/) with a function that throws.
 * The sandbox sits in <checkout>/node_modules/.cache/legacy-cli/, so the
 * build resolves typescript and zod from that checkout's own node_modules,
 * and the run writes nothing git tracks. It is deleted after each case.
 *
 * Usage (from the repo root):
 *   npm run build:scripts && node dist-scripts/scripts/legacy-baseline.js
 *     [--legacy <legacy worktree>] [--out <baseline.json>]
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** The Legacy_CLI baseline commit (Requirement 1.7). */
export const LEGACY_COMMIT = "9860492";

/** Placeholder for the sandbox root inside case arguments. */
export const ROOT_TOKEN = "{root}";

/** Fixed HEAD SHA of the sandbox's vendor/date-fns fake git dir. */
const FIXTURE_SHA = "9860492000000000000000000000000000000000";

/** Marker no-network.mjs prints when the CLI attempts a network call. */
export const NETWORK_BLOCKED_MARKER = "legacy-cli sandbox: network call blocked";

export type CaseGroup = "help" | "invalid-flag" | "flag-acceptance" | "plan" | "report" | "refuse-path";

export interface CliCase {
  id: string;
  group: CaseGroup;
  /** Arguments after `node dist/cli.js`; ROOT_TOKEN is the sandbox root. */
  args: string[];
}

export interface CaseResult extends CliCase {
  exitCode: number;
  /** stderr names a rejected or malformed flag. */
  flagError: boolean;
  /** Files under runs/<run-id>/output after the run (Refuse_Path: zero). */
  outputFiles: number;
}

export interface Baseline {
  legacyCommit: string;
  generatedBy: string;
  cases: CaseResult[];
}

const PLAN = `${ROOT_TOKEN}/fixture-plan.json`;

/** The argument lists. None reaches an LLM or SIE call: every path either
 *  exits before the client is built, stops at a missing key, returns at
 *  --dry-run, or is refused before the LLM (the mock client is never called). */
export const LEGACY_CASES: CliCase[] = [
  { id: "no-args", group: "help", args: [] },
  { id: "help-flag", group: "help", args: ["--help"] },
  { id: "help-word", group: "help", args: ["help"] },
  { id: "unknown-command", group: "help", args: ["frobnicate"] },

  { id: "model-without-id", group: "invalid-flag", args: ["migrate", "alpha", "--model"] },
  { id: "migrate-no-function", group: "invalid-flag", args: ["migrate"] },
  { id: "migrate-bad-difficulty", group: "invalid-flag", args: ["migrate", "alpha", "--difficulty", "bogus", "--plan", PLAN] },
  { id: "migrate-unknown-function", group: "invalid-flag", args: ["migrate", "nosuchfn", "--dry-run", "--plan", PLAN] },
  { id: "migrate-missing-plan", group: "invalid-flag", args: ["migrate", "alpha", "--dry-run", "--plan", `${ROOT_TOKEN}/no-such-plan.json`] },
  { id: "migrate-both-live-llms", group: "invalid-flag", args: ["migrate", "alpha", "--difficulty", "trivial", "--arm", "without-sie", "--stepfun-llm", "--fireworks-llm", "--plan", PLAN] },
  { id: "migrate-no-lebrel-key", group: "invalid-flag", args: ["migrate", "alpha", "--difficulty", "trivial", "--arm", "without-sie", "--plan", PLAN] },
  { id: "migrate-no-fireworks-key", group: "invalid-flag", args: ["migrate", "alpha", "--difficulty", "trivial", "--arm", "without-sie", "--fireworks-llm", "--plan", PLAN] },
  { id: "migrate-no-stepfun-key", group: "invalid-flag", args: ["migrate", "alpha", "--difficulty", "trivial", "--arm", "without-sie", "--stepfun-llm", "--plan", PLAN] },
  { id: "migrate-no-sie-key", group: "invalid-flag", args: ["migrate", "alpha", "--difficulty", "trivial", "--mock-llm", "--plan", PLAN] },
  { id: "ab-no-function", group: "invalid-flag", args: ["ab"] },
  { id: "ab-bad-difficulty", group: "invalid-flag", args: ["ab", "alpha", "--difficulty", "bogus", "--plan", PLAN] },
  { id: "ab-unknown-function", group: "invalid-flag", args: ["ab", "nosuchfn", "--plan", PLAN] },
  { id: "demo-bad-difficulty", group: "invalid-flag", args: ["demo", "--difficulty", "bogus", "--plan", PLAN] },
  { id: "demo-difficulty-without-label", group: "invalid-flag", args: ["demo", "--difficulty", "--plan", PLAN] },
  { id: "demo-missing-plan", group: "invalid-flag", args: ["demo", "--plan", `${ROOT_TOKEN}/no-such-plan.json`] },

  { id: "migrate-dry-run-all-flags", group: "flag-acceptance", args: ["migrate", "alpha", "--dry-run", "--approve", "--arm", "without-sie", "--local-context", "--mock-llm", "--model", "auto", "--difficulty", "trivial", "--plan", PLAN] },
  { id: "migrate-dry-run-with-sie", group: "flag-acceptance", args: ["migrate", "alpha", "--dry-run", "--arm", "with-sie", "--plan", PLAN] },
  { id: "migrate-dry-run-fireworks", group: "flag-acceptance", args: ["migrate", "alpha", "--dry-run", "--fireworks-llm", "--model", "auto", "--plan", PLAN] },
  { id: "migrate-dry-run-stepfun", group: "flag-acceptance", args: ["migrate", "alpha", "--dry-run", "--stepfun-llm", "--model", "step-5", "--plan", PLAN] },

  { id: "plan", group: "plan", args: ["plan"] },

  { id: "report-no-id", group: "report", args: ["report"] },
  { id: "report-missing-run", group: "report", args: ["report", "no-such-run"] },
  { id: "report-fixture-run", group: "report", args: ["report", "fixture-run"] },

  { id: "refuse-override-without-sie", group: "refuse-path", args: ["migrate", "alpha", "--difficulty", "ambiguous", "--mock-llm", "--arm", "without-sie", "--plan", PLAN] },
  { id: "refuse-override-local-context", group: "refuse-path", args: ["migrate", "alpha", "--difficulty", "ambiguous", "--mock-llm", "--local-context", "--plan", PLAN] },
  { id: "refuse-plan-ambiguous", group: "refuse-path", args: ["migrate", "delta", "--mock-llm", "--arm", "without-sie", "--approve", "--plan", PLAN] },
];

/** Env-var prefixes stripped from the child env: LLM and SIE keys, base URLs
 *  and models; GIT_ so a git hook's GIT_DIR cannot redirect `plan`. */
const STRIPPED_PREFIXES = ["SIE_", "FIREWORKS_", "STEPFUN_", "LEBREL_", "GIT_"];

/** `base` without any LLM/SIE key or setting, git hook variables or NODE_OPTIONS. */
export function childEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(base)) {
    const upper = name.toUpperCase();
    if (upper === "NODE_OPTIONS") continue;
    if (STRIPPED_PREFIXES.some((p) => upper.startsWith(p))) continue;
    out[name] = value;
  }
  return out;
}

/** stderr lines that reject or question a flag. */
const FLAG_ERROR = /(--[a-z][a-z-]*\b.*\b(must|needs|requires)\b|use one of --|unknown (flag|option)|unrecognized (flag|option))/i;

export function isFlagError(stderr: string): boolean {
  return FLAG_ERROR.test(stderr);
}

function fixturePlan(): object {
  const unit = (name: string, difficulty: string, internalDeps: string[]) => ({
    name,
    sourcePath: `pkgs/core/src/${name}`,
    sourceLines: 3,
    testLines: 3,
    internalDeps,
    externalDeps: [],
    callers: [],
    difficulty,
  });
  return {
    repo: "date-fns/date-fns",
    commitSha: FIXTURE_SHA,
    module: "pkgs/core/src",
    generatedAt: "2026-12-04T00:00:00.000Z",
    functions: [unit("alpha", "pending", []), unit("beta", "pending", ["alpha"]), unit("delta", "ambiguous", [])],
    order: ["alpha", "beta"],
    ambiguous: ["delta"],
  };
}

const NO_NETWORK_PRELOAD = [
  "// Preloaded by scripts/legacy-baseline.ts: the Legacy_CLI regression cases",
  "// make no network call; any fetch is reported and fails.",
  "globalThis.fetch = async (input) => {",
  `  process.stderr.write(${JSON.stringify(NETWORK_BLOCKED_MARKER)} + ": " + String(input) + "\\n");`,
  '  throw new Error("network call blocked by the legacy-cli sandbox");',
  "};",
  "",
].join("\n");

export interface SandboxSources {
  /** The build's dist/ directory (holds cli.js). */
  distDir: string;
  /** Checkout whose node_modules the build resolves; the sandbox goes in its node_modules/.cache. */
  checkout: string;
  /** tests/fixtures/mini-src: becomes vendor/date-fns/pkgs/core/src. */
  miniSrc: string;
}

/** A fresh sandbox root for one case. Delete it with removeSandbox. */
export function makeSandbox(src: SandboxSources): string {
  const nodeModules = join(src.checkout, "node_modules");
  if (!existsSync(nodeModules)) throw new Error(`no node_modules in ${src.checkout}; run npm ci there`);
  if (!existsSync(join(src.distDir, "cli.js"))) throw new Error(`no cli.js in ${src.distDir}; build it first`);
  const parent = join(nodeModules, ".cache", "legacy-cli");
  mkdirSync(parent, { recursive: true });
  const root = mkdtempSync(join(parent, "case-"));
  cpSync(src.distDir, join(root, "dist"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "legacy-cli-sandbox", private: true, type: "module" }) + "\n");
  const vendor = join(root, "vendor", "date-fns");
  cpSync(src.miniSrc, join(vendor, "pkgs", "core", "src"), { recursive: true });
  mkdirSync(join(vendor, ".git", "objects"), { recursive: true });
  mkdirSync(join(vendor, ".git", "refs"), { recursive: true });
  writeFileSync(join(vendor, ".git", "HEAD"), FIXTURE_SHA + "\n");
  writeFileSync(join(root, "fixture-plan.json"), JSON.stringify(fixturePlan(), null, 2) + "\n");
  mkdirSync(join(root, "runs", "fixture-run"), { recursive: true });
  writeFileSync(join(root, "runs", "fixture-run", "report.md"), "# Migration report — alpha\n\n- Run: fixture-run\n- Status: refused\n");
  writeFileSync(join(root, "no-network.mjs"), NO_NETWORK_PRELOAD);
  if (existsSync(join(root, ".env"))) throw new Error(`sandbox ${root} has a .env`);
  return root;
}

export function removeSandbox(root: string): void {
  rmSync(root, { recursive: true, force: true });
}

function countFiles(dir: string): number {
  if (!existsSync(dir)) return 0;
  let n = 0;
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    n += statSync(p).isDirectory() ? countFiles(p) : 1;
  }
  return n;
}

/** Files under runs/<run-id>/output for every run the case created. */
function outputFileCount(root: string): number {
  const runs = join(root, "runs");
  if (!existsSync(runs)) return 0;
  return readdirSync(runs).reduce((n, id) => n + countFiles(join(runs, id, "output")), 0);
}

export interface RunOutput {
  exitCode: number;
  flagError: boolean;
  outputFiles: number;
  networkBlocked: boolean;
  stdout: string;
  stderr: string;
}

/** Run one case in a fresh sandbox built from `src`, then delete the sandbox. */
export function runCase(src: SandboxSources, c: CliCase, timeoutMs = 60_000): RunOutput {
  const root = makeSandbox(src);
  try {
    const args = c.args.map((a) => a.split(ROOT_TOKEN).join(root));
    const preload = pathToFileURL(join(root, "no-network.mjs")).href;
    const r = spawnSync(process.execPath, ["--import", preload, join(root, "dist", "cli.js"), ...args], {
      cwd: root,
      env: childEnv(process.env),
      encoding: "utf-8",
      timeout: timeoutMs,
    });
    if (r.error) throw r.error;
    if (r.status === null) throw new Error(`case ${c.id}: killed by ${r.signal ?? "unknown signal"}`);
    const stderr = r.stderr ?? "";
    return {
      exitCode: r.status,
      flagError: isFlagError(stderr),
      outputFiles: outputFileCount(root),
      networkBlocked: stderr.includes(NETWORK_BLOCKED_MARKER),
      stdout: r.stdout ?? "",
      stderr,
    };
  } finally {
    removeSandbox(root);
  }
}

function git(cwd: string, args: string[]): string {
  const r = spawnSync("git", args, { cwd, encoding: "utf-8", env: childEnv(process.env) });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed in ${cwd}: ${(r.stderr ?? "").trim()}`);
  return r.stdout.trim();
}

function argValue(argv: string[], name: string): string | undefined {
  const i = argv.indexOf(name);
  if (i < 0) return undefined;
  const v = argv[i + 1];
  if (!v || v.startsWith("--")) throw new Error(`${name} needs a path`);
  return v;
}

function main(argv: string[]): number {
  const repo = resolve(git(process.cwd(), ["rev-parse", "--show-toplevel"]));
  const mainCheckout = dirname(resolve(git(process.cwd(), ["rev-parse", "--path-format=absolute", "--git-common-dir"])));
  const legacy = resolve(argValue(argv, "--legacy") ?? join(dirname(mainCheckout), "gg-wt", `legacy-${LEGACY_COMMIT}`));
  const out = resolve(argValue(argv, "--out") ?? join(repo, "tests", "fixtures", "legacy-cli", "baseline.json"));

  const head = git(legacy, ["rev-parse", "HEAD"]);
  if (!head.startsWith(LEGACY_COMMIT)) throw new Error(`legacy worktree ${legacy} is at ${head}, not ${LEGACY_COMMIT}`);
  if (existsSync(join(legacy, ".env"))) throw new Error(`refusing to run: ${join(legacy, ".env")} exists; remove it so no key can load`);
  const src: SandboxSources = { distDir: join(legacy, "dist"), checkout: legacy, miniSrc: join(repo, "tests", "fixtures", "mini-src") };

  const cases: CaseResult[] = [];
  for (const c of LEGACY_CASES) {
    const r = runCase(src, c);
    if (r.networkBlocked) throw new Error(`case ${c.id} attempted a network call; it does not belong in the baseline`);
    cases.push({ ...c, exitCode: r.exitCode, flagError: r.flagError, outputFiles: r.outputFiles });
    console.log(`${c.id}: exit ${r.exitCode}${r.flagError ? " (flag error)" : ""}`);
  }
  const baseline: Baseline = { legacyCommit: head, generatedBy: "scripts/legacy-baseline.ts", cases };
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(baseline, null, 2) + "\n");
  console.log(`wrote ${cases.length} cases to ${out}`);
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`legacy-baseline: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
