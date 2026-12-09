/**
 * Codex CLI driver for the Benchmark_Harness (task 23.2; Requirements 20.1,
 * 20.4, 20.6, 20.10, 32.3, 32.8; design "Benchmark_Harness on Codex CLI").
 *
 * One call of `runCodex` is one Coding_Agent run of one arm:
 *
 *   codex exec -m <model> -c model_reasoning_effort=<effort> --json
 *     -s workspace-write -C <snapshot> --skip-git-repo-check -
 *
 * with the task prompt on stdin (`-`), `CODEX_HOME` set to the arm's own home
 * (written by `writeArmConfig`), and a child environment built from an
 * explicit allowlist. Token counts come from `turn.completed.usage` in the
 * JSONL event stream; a count that is absent is "not reported". The run has a
 * 1200 s wall limit; at the limit the whole process tree is killed and the
 * driver returns within 10 s of the limit.
 *
 * `--ignore-user-config` (design text) is NOT passed by default: on
 * codex-cli 0.172.0 `codex exec --help` says it skips `$CODEX_HOME/config.toml`,
 * which is exactly the per-arm file that carries the Toolkit_Arm's plugin and
 * MCP server. The per-arm CODEX_HOME already keeps the machine's own
 * `~/.codex/config.toml` out of both arms. `ignoreUserConfig: true` restores
 * the flag.
 *
 * Auth: the arm home gets a copy of `auth.json` from the user's real Codex
 * home only (never into the repo or a snapshot; its contents are never
 * logged). Codex may refresh the tokens during a run; the driver copies the
 * real file in before each run and writes a refreshed copy back afterwards
 * when the real file has not changed meanwhile, so the Owner's login keeps
 * working.
 */
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join, resolve } from "node:path";
import { benchPaths, isInside } from "./held-out.js";
import { type TranscriptFinding, TRANSCRIPT_KEY_ENV_NAMES, TRANSCRIPT_REDACTION_REASON, collectKeyValues, writeRedactedTranscripts } from "./transcript-redact.js";

export const CODING_AGENT_NAME = "codex";
export const WALL_LIMIT_MS = 1_200_000;
export const KILL_GRACE_MS = 10_000;
export const NOT_REPORTED = "not reported" as const;
export type NotReported = typeof NOT_REPORTED;

export type Arm = "baseline" | "toolkit";

export type FailureReason = "failed to start" | "crashed" | "non-zero exit" | "wall-time limit" | typeof TRANSCRIPT_REDACTION_REASON;

export interface CodexUsage {
  input_tokens: number | NotReported;
  cached_input_tokens: number | NotReported;
  output_tokens: number | NotReported;
  reasoning_output_tokens: number | NotReported;
}

export const USAGE_FIELDS: readonly (keyof CodexUsage)[] = ["input_tokens", "cached_input_tokens", "output_tokens", "reasoning_output_tokens"];

// ---------------------------------------------------------------------------
// JSONL event stream

export interface ParsedEvents {
  /** Sum over every `turn.completed.usage`; a field missing from any of
   *  them (or no `turn.completed` at all) is "not reported". */
  usage: CodexUsage;
  /** Numeric usage fields outside USAGE_FIELDS (codex-cli 0.172.0 also
   *  reports `cache_write_input_tokens`), summed over the turns. */
  otherUsage: Record<string, number>;
  turnsCompleted: number;
  /** Last model name the stream carried, else "not reported". */
  model: string | NotReported;
  threadId?: string;
  /** `error` / `turn.failed` events seen. Messages are not kept: they may
   *  hold unredacted text. */
  errorEvents: number;
  /** Non-empty lines that were not JSON objects. */
  badLines: number;
}

function modelOf(ev: Record<string, unknown>): string | undefined {
  const candidates: unknown[] = [ev.model];
  for (const k of ["turn", "thread", "info", "response", "usage"]) {
    const inner = ev[k];
    if (inner !== null && typeof inner === "object") candidates.push((inner as Record<string, unknown>).model);
  }
  for (const c of candidates) if (typeof c === "string" && c.trim() !== "") return c.trim();
  return undefined;
}

export function parseCodexEvents(stdout: string): ParsedEvents {
  const sums: Record<keyof CodexUsage, number> = { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0, reasoning_output_tokens: 0 };
  const missing = new Set<keyof CodexUsage>();
  const otherUsage: Record<string, number> = {};
  let turnsCompleted = 0;
  let model: string | undefined;
  let threadId: string | undefined;
  let errorEvents = 0;
  let badLines = 0;
  for (const raw of stdout.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "") continue;
    let ev: unknown;
    try {
      ev = JSON.parse(line);
    } catch {
      badLines++;
      continue;
    }
    if (ev === null || typeof ev !== "object" || Array.isArray(ev)) {
      badLines++;
      continue;
    }
    const e = ev as Record<string, unknown>;
    model = modelOf(e) ?? model;
    if (e.type === "thread.started" && typeof e.thread_id === "string") threadId = e.thread_id;
    if (e.type === "error" || e.type === "turn.failed") errorEvents++;
    if (e.type === "turn.completed") {
      turnsCompleted++;
      const u = e.usage !== null && typeof e.usage === "object" ? (e.usage as Record<string, unknown>) : {};
      for (const f of USAGE_FIELDS) {
        const v = u[f];
        if (typeof v === "number" && Number.isFinite(v) && v >= 0) sums[f] += v;
        else missing.add(f);
      }
      for (const [k, v] of Object.entries(u)) {
        if ((USAGE_FIELDS as readonly string[]).includes(k) || typeof v !== "number" || !Number.isFinite(v)) continue;
        otherUsage[k] = (otherUsage[k] ?? 0) + v;
      }
    }
  }
  const usage = {} as CodexUsage;
  for (const f of USAGE_FIELDS) usage[f] = turnsCompleted === 0 || missing.has(f) ? NOT_REPORTED : sums[f];
  return { usage, otherUsage, turnsCompleted, model: model ?? NOT_REPORTED, threadId, errorEvents, badLines };
}

// ---------------------------------------------------------------------------
// Command line and child environment

export interface CodexArgsOptions {
  model: string;
  reasoningEffort: string;
  snapshot: string;
  ignoreUserConfig?: boolean;
}

/** Arguments after `codex`. The prompt goes on stdin (the trailing `-`). */
export function buildCodexArgs(o: CodexArgsOptions): string[] {
  const args = ["exec", "-m", o.model, "-c", `model_reasoning_effort=${o.reasoningEffort}`, "--json", "-s", "workspace-write", "-C", o.snapshot, "--skip-git-repo-check"];
  if (o.ignoreUserConfig) args.push("--ignore-user-config");
  args.push("-");
  return args;
}

/** Variables a Codex child may inherit (OS, temp, locale, proxy and
 *  certificate settings, and toolchain homes the ported code builds with).
 *  Provider keys are never on this list: on the Owner's subscription Codex
 *  authenticates from `$CODEX_HOME/auth.json`. */
export const CHILD_ENV_ALLOWLIST: readonly string[] = [
  "PATH", "PATHEXT", "SystemRoot", "SystemDrive", "windir", "ComSpec", "TEMP", "TMP", "TMPDIR",
  "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "HOME", "APPDATA", "LOCALAPPDATA", "ProgramData",
  "ProgramFiles", "ProgramFiles(x86)", "ProgramW6432", "CommonProgramFiles", "CommonProgramFiles(x86)", "CommonProgramW6432",
  "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "OS", "USERNAME", "USERDOMAIN", "COMPUTERNAME",
  "USER", "LOGNAME", "SHELL", "LANG", "LC_ALL", "LC_CTYPE", "TERM", "TZ",
  "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy",
  "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS",
  "GOROOT", "GOPATH", "GOCACHE", "GOMODCACHE", "GOBIN", "CARGO_HOME", "RUSTUP_HOME", "JAVA_HOME", "PYTHONUTF8",
];

const KEYISH_NAME = /(API_KEY|_TOKEN|_SECRET|PASSWORD)$/i;

export interface ChildEnvOptions {
  codexHome: string;
  /** Paths the child must never see (the held-out private directory). */
  heldOutPaths: readonly string[];
  /** Key values; a variable holding one is dropped whatever its name. */
  keyValues: readonly string[];
  /** Extra allowlisted names (never a key name). */
  extraNames?: readonly string[];
}

function containsPath(value: string, p: string): boolean {
  const norm = (s: string) => (process.platform === "win32" ? s.toLowerCase() : s).replace(/\\/g, "/");
  const needle = norm(resolve(p));
  return needle !== "" && norm(value).includes(needle);
}

/** The child environment: allowlisted names only (case-insensitive on
 *  Windows), minus key names, key values and anything naming a held-out path,
 *  plus CODEX_HOME. */
export function buildChildEnv(parent: NodeJS.ProcessEnv, o: ChildEnvOptions): NodeJS.ProcessEnv {
  const fold = (s: string) => (process.platform === "win32" ? s.toUpperCase() : s);
  const allowed = new Set([...CHILD_ENV_ALLOWLIST, ...(o.extraNames ?? [])].map(fold));
  const keyNames = new Set(TRANSCRIPT_KEY_ENV_NAMES.map(fold));
  const values = new Set(o.keyValues.filter((v) => v.trim() !== "").map((v) => v.trim()));
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(parent)) {
    if (value === undefined) continue;
    const n = fold(name);
    if (!allowed.has(n) || keyNames.has(n) || KEYISH_NAME.test(name)) continue;
    if (values.has(value.trim()) || [...values].some((k) => value.includes(k))) continue;
    if (o.heldOutPaths.some((p) => containsPath(value, p))) continue;
    out[name] = value;
  }
  out.CODEX_HOME = o.codexHome;
  return out;
}

export interface CodexCommand {
  command: string;
  /** Arguments placed before the `exec ...` arguments (e.g. the codex.js path). */
  prefixArgs: string[];
}

/**
 * How to start Codex without a shell. On Windows the npm shim `codex.cmd`
 * cannot be spawned without `cmd.exe` (which would re-parse the arguments),
 * so the shim's own target is used: `node <dir>/node_modules/@openai/codex/bin/codex.js`.
 */
export function resolveCodexCommand(env: NodeJS.ProcessEnv = process.env): CodexCommand {
  if (process.platform !== "win32") return { command: "codex", prefixArgs: [] };
  const pathVar = env.PATH ?? env.Path ?? "";
  for (const dir of pathVar.split(delimiter)) {
    if (dir.trim() === "") continue;
    if (!existsSync(join(dir, "codex.cmd"))) continue;
    const script = join(dir, "node_modules", "@openai", "codex", "bin", "codex.js");
    if (!existsSync(script)) continue;
    const localNode = join(dir, "node.exe");
    return { command: existsSync(localNode) ? localNode : process.execPath, prefixArgs: [script] };
  }
  throw new Error("codex is not on PATH (looked for codex.cmd with node_modules/@openai/codex/bin/codex.js beside it)");
}

// ---------------------------------------------------------------------------
// Arm home (CODEX_HOME) and auth

export const ARM_MARKER = ".twinport-arm";
export const AUTH_FILE = "auth.json";

export function realCodexHome(): string {
  return join(homedir(), ".codex");
}

function digest(bytes: Buffer | string): string {
  return createHash("sha256").update(bytes).digest("hex");
}

function fileDigestOrNull(p: string): string | null {
  return existsSync(p) ? digest(readFileSync(p)) : null;
}

/** String values in an auth.json long enough to be tokens, for redaction. */
export function authTokenValues(authPath: string): string[] {
  if (!existsSync(authPath)) return [];
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") {
      if (v.length >= 20) out.push(v);
    } else if (Array.isArray(v)) v.forEach(walk);
    else if (v !== null && typeof v === "object") Object.values(v).forEach(walk);
  };
  try {
    walk(JSON.parse(readFileSync(authPath, "utf-8")));
  } catch {
    return [];
  }
  return out;
}

export interface ArmHome {
  arm: Arm;
  codexHome: string;
  realHome: string;
  /** SHA-256 of the auth.json last copied into the arm home. */
  authDigest: string;
}

/** Copy the real auth.json into the arm home (atomic). */
export function copyAuthIn(home: ArmHome): void {
  const src = join(home.realHome, AUTH_FILE);
  if (!existsSync(src)) throw new Error(`no ${AUTH_FILE} in the real Codex home; run \`codex login\` first`);
  const dst = join(home.codexHome, AUTH_FILE);
  const tmp = `${dst}.tmp-${process.pid}`;
  copyFileSync(src, tmp);
  renameSync(tmp, dst);
  home.authDigest = digest(readFileSync(dst));
}

export type AuthSync = "unchanged" | "synced" | "conflict";

/** After a run: when Codex refreshed the arm's auth.json and the real one is
 *  still the copy we took, write the refreshed file back (atomic). When the
 *  real one changed too, leave both alone ("conflict"). */
export function syncAuthBack(home: ArmHome): AuthSync {
  const armAuth = join(home.codexHome, AUTH_FILE);
  const realAuth = join(home.realHome, AUTH_FILE);
  const armNow = fileDigestOrNull(armAuth);
  if (armNow === null || armNow === home.authDigest) return "unchanged";
  if (fileDigestOrNull(realAuth) !== home.authDigest) return "conflict";
  const tmp = `${realAuth}.tmp-twinport-${process.pid}`;
  copyFileSync(armAuth, tmp);
  renameSync(tmp, realAuth);
  home.authDigest = armNow;
  return "synced";
}

/** Runs a `codex` subcommand with CODEX_HOME set (injectable for tests). */
export type CodexCli = (args: string[], env: NodeJS.ProcessEnv) => { status: number | null; stderr: string };

export function defaultCodexCli(cmd: CodexCommand = resolveCodexCommand()): CodexCli {
  return (args, env) => {
    const r = spawnSync(cmd.command, [...cmd.prefixArgs, ...args], { env, encoding: "utf-8", timeout: 120_000, windowsHide: true });
    return { status: r.status, stderr: r.error ? String(r.error.message) : (r.stderr ?? "") };
  };
}

export interface ToolkitArmComponents {
  /** Root of the local plugin marketplace (holds `.agents/plugins/marketplace.json`). */
  marketplaceRoot: string;
  /** Plugin id as `<plugin>@<marketplace>`. */
  pluginId: string;
  mcpName: string;
  /** When omitted, the MCP server comes from the plugin's own `.mcp.json` (no `codex mcp add`). */
  mcpCommand?: string;
  mcpArgs?: string[];
}

export interface ArmConfigOptions {
  arm: Arm;
  /** The arm's CODEX_HOME (outside the repo, the snapshots and the held-out dir). */
  codexHome: string;
  /** Required for the Toolkit_Arm, refused for the Baseline_Arm. */
  toolkit?: ToolkitArmComponents;
  /** Directories the arm home must not be inside (repo root, snapshots). */
  forbiddenRoots: readonly string[];
  heldOutPaths?: readonly string[];
  realHome?: string;
  cli?: CodexCli;
  env?: NodeJS.ProcessEnv;
}

const CONFIG_HEADER = "# Written by Twinport's Benchmark_Harness (src/bench/codex-driver.ts). Per-arm Codex home.\n"
  // Same in both arms. Without a Windows sandbox mode codex-cli 0.172.0 blocks every shell command under
  // workspace-write; "elevated" needs a per-home setup helper, "unelevated" uses a restricted token.
  // Same in both arms: wait for every MCP server's own startup timeout instead of a shared 1 s grace, so a
  // server that starts in 2 s is in the first tool catalog of the session (and of the arm probe).
  + "mcp_optional_startup_grace_ms = 0\n"
  + (process.platform === "win32" ? "[windows]\nsandbox = \"unelevated\"\n" : "");

/**
 * Create the arm's CODEX_HOME from scratch: the auth file copied from the
 * real Codex home and a config.toml that holds nothing for the Baseline_Arm
 * and exactly the Twinport plugin and MCP server for the Toolkit_Arm
 * (installed with `codex plugin marketplace add`, `codex plugin add` and
 * `codex mcp add`). An existing arm home is replaced only when it carries the
 * arm marker; any other non-empty directory is refused.
 */
export function writeArmConfig(o: ArmConfigOptions): ArmHome {
  const codexHome = resolve(o.codexHome);
  for (const root of [...o.forbiddenRoots, ...(o.heldOutPaths ?? [benchPaths().private])]) {
    if (isInside(root, codexHome) || isInside(codexHome, root)) throw new Error(`arm home ${codexHome} overlaps ${root}`);
  }
  if (o.arm === "baseline" && o.toolkit) throw new Error("the Baseline_Arm takes no Toolkit components");
  if (o.arm === "toolkit" && !o.toolkit) throw new Error("the Toolkit_Arm needs the Twinport plugin and MCP server");
  if (existsSync(codexHome) && readdirSync(codexHome).length > 0) {
    if (!existsSync(join(codexHome, ARM_MARKER))) throw new Error(`${codexHome} is not empty and is not a Twinport arm home`);
    rmSync(codexHome, { recursive: true, force: true });
  }
  mkdirSync(codexHome, { recursive: true });
  writeFileSync(join(codexHome, ARM_MARKER), `${o.arm}\n`, "utf-8");
  writeFileSync(join(codexHome, "config.toml"), CONFIG_HEADER, "utf-8");
  const home: ArmHome = { arm: o.arm, codexHome, realHome: resolve(o.realHome ?? realCodexHome()), authDigest: "" };
  copyAuthIn(home);
  if (o.toolkit) {
    const t = o.toolkit;
    const cli = o.cli ?? defaultCodexCli();
    const env = buildChildEnv(o.env ?? process.env, { codexHome, heldOutPaths: o.heldOutPaths ?? [benchPaths().private], keyValues: collectKeyValues({ env: o.env }) });
    const steps: [string, string[]][] = [
      ["marketplace add", ["plugin", "marketplace", "add", t.marketplaceRoot]],
      ["plugin add", ["plugin", "add", t.pluginId]],
    ];
    if (t.mcpCommand !== undefined) steps.push(["mcp add", ["mcp", "add", t.mcpName, "--", t.mcpCommand, ...(t.mcpArgs ?? [])]]);
    for (const [label, args] of steps) {
      const r = cli(args, env);
      if (r.status !== 0) throw new Error(`codex ${label} failed in the Toolkit_Arm home (exit ${r.status})`);
    }
  }
  return home;
}

// ---------------------------------------------------------------------------
// Process tree stop

function killTree(pid: number): void {
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true, timeout: KILL_GRACE_MS });
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* already gone */
      }
    }
  }
}

// ---------------------------------------------------------------------------
// One run

export interface RunCodexOptions {
  taskId: string;
  arm: Arm;
  prompt: string;
  model: string;
  reasoningEffort: string;
  /** The task's working-tree snapshot (`-C`). */
  snapshot: string;
  armHome: ArmHome;
  /** Directory the redacted transcripts go to; omitted → none written. */
  transcriptDir?: string;
  /** Default: the bench home's private directory. */
  heldOutPaths?: readonly string[];
  /** Default: collectKeyValues over the env, `repoRoot/.env` and the arm's auth tokens. */
  keyValues?: readonly string[];
  repoRoot?: string;
  wallLimitMs?: number;
  killGraceMs?: number;
  ignoreUserConfig?: boolean;
  codex?: CodexCommand;
  env?: NodeJS.ProcessEnv;
  extraEnvNames?: readonly string[];
  runId?: string;
  /** Test hook passed to writeRedactedTranscripts. */
  redactFn?: (text: string, keys: readonly string[]) => string;
  now?: () => Date;
  /** Called with the Codex process id right after it starts (the harness tracks its process tree). */
  onSpawn?: (pid: number) => void;
}

export interface CodexRunResult {
  runId: string;
  taskId: string;
  arm: Arm;
  agent: typeof CODING_AGENT_NAME;
  requestedModel: string;
  /** Provider-returned model name, or "not reported". */
  returnedModel: string | NotReported;
  reasoningEffort: string;
  /** UTC, to the second. */
  startedAt: string;
  endedAt: string;
  durationMs: number;
  exitCode: number | null;
  signal: string | null;
  status: "completed" | "failed";
  reason?: FailureReason;
  timedOut: boolean;
  /** Milliseconds from the wall limit to the driver's return (timed-out runs). */
  stopAfterLimitMs?: number;
  usage: CodexUsage;
  otherUsage: Record<string, number>;
  turnsCompleted: number;
  errorEvents: number;
  transcripts: string[];
  redactionFindings: TranscriptFinding[];
  authSync: AuthSync;
  args: string[];
  /** The event stream or stderr reported a rate or usage limit (HTTP 429 or "rate limit"). */
  rateLimited?: boolean;
}

const utcSecond = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

function assertNoHeldOut(o: RunCodexOptions, heldOut: readonly string[]): void {
  for (const p of heldOut) {
    for (const [label, dir] of [["snapshot", o.snapshot], ["arm home", o.armHome.codexHome]] as const) {
      if (isInside(p, dir) || isInside(dir, p)) throw new Error(`${label} ${dir} overlaps the held-out directory`);
    }
    if (containsPath(o.prompt, p)) throw new Error("the prompt names the held-out directory");
  }
}

export async function runCodex(o: RunCodexOptions): Promise<CodexRunResult> {
  const now = o.now ?? (() => new Date());
  const wallLimitMs = o.wallLimitMs ?? WALL_LIMIT_MS;
  const killGraceMs = o.killGraceMs ?? KILL_GRACE_MS;
  const heldOut = o.heldOutPaths ?? [benchPaths().private];
  if (!isAbsolute(o.snapshot)) throw new Error("snapshot must be an absolute path");
  assertNoHeldOut(o, heldOut);
  const runId = o.runId ?? randomUUID();
  const parentEnv = o.env ?? process.env;

  copyAuthIn(o.armHome);
  const keys = [
    ...(o.keyValues ?? collectKeyValues({ env: parentEnv, root: o.repoRoot })),
    ...authTokenValues(join(o.armHome.codexHome, AUTH_FILE)),
  ];
  const args = buildCodexArgs({ model: o.model, reasoningEffort: o.reasoningEffort, snapshot: o.snapshot, ignoreUserConfig: o.ignoreUserConfig });
  const env = buildChildEnv(parentEnv, { codexHome: o.armHome.codexHome, heldOutPaths: heldOut, keyValues: keys, extraNames: o.extraEnvNames });

  const started = now();
  const t0 = Date.now();
  const out: Buffer[] = [];
  const err: Buffer[] = [];
  let spawnError = false;
  let timedOut = false;
  let limitAt = 0;
  let exitCode: number | null = null;
  let signal: string | null = null;

  await new Promise<void>((done) => {
    let finished = false;
    const timers: NodeJS.Timeout[] = [];
    const finish = () => {
      if (finished) return;
      finished = true;
      for (const t of timers) clearTimeout(t);
      done();
    };
    let child: ReturnType<typeof spawn>;
    try {
      const cmd = o.codex ?? resolveCodexCommand(parentEnv);
      child = spawn(cmd.command, [...cmd.prefixArgs, ...args], {
        cwd: o.snapshot,
        env,
        stdio: ["pipe", "pipe", "pipe"],
        windowsHide: true,
        detached: process.platform !== "win32",
      });
    } catch {
      spawnError = true;
      finish();
      return;
    }
    child.stdout?.on("data", (b: Buffer) => out.push(b));
    if (child.pid !== undefined) o.onSpawn?.(child.pid);
    child.stderr?.on("data", (b: Buffer) => err.push(b));
    child.on("error", () => {
      spawnError = true;
      finish();
    });
    child.on("exit", (code, sig) => {
      exitCode = code;
      signal = sig;
      // A grandchild may hold the pipes open; do not wait on it for long.
      timers.push(setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        finish();
      }, timedOut ? Math.max(0, killGraceMs - (Date.now() - limitAt)) : 2_000));
    });
    child.on("close", finish);
    child.stdin?.on("error", () => {});
    child.stdin?.end(o.prompt, "utf-8");
    timers.push(
      setTimeout(() => {
        timedOut = true;
        limitAt = Date.now();
        if (child.pid !== undefined) killTree(child.pid);
        // Return within the grace period whatever the tree does.
        timers.push(setTimeout(() => {
          child.stdout?.destroy();
          child.stderr?.destroy();
          finish();
        }, Math.max(0, killGraceMs - (Date.now() - limitAt) - 250)));
      }, wallLimitMs),
    );
  });

  const ended = now();
  const durationMs = Date.now() - t0;
  const stopAfterLimitMs = timedOut ? Date.now() - limitAt : undefined;
  const stdout = Buffer.concat(out).toString("utf-8");
  const stderr = Buffer.concat(err).toString("utf-8");
  const parsed = parseCodexEvents(stdout);

  let reason: FailureReason | undefined;
  if (spawnError) reason = "failed to start";
  else if (timedOut) reason = "wall-time limit";
  else if (signal !== null) reason = "crashed";
  else if (exitCode !== 0) reason = "non-zero exit";

  let transcripts: string[] = [];
  let redactionFindings: TranscriptFinding[] = [];
  if (o.transcriptDir !== undefined) {
    const w = writeRedactedTranscripts(
      [
        { path: join(o.transcriptDir, `${runId}.jsonl`), text: stdout },
        { path: join(o.transcriptDir, `${runId}.stderr.txt`), text: stderr },
      ],
      keys,
      { redactFn: o.redactFn },
    );
    if (w.ok) transcripts = w.paths;
    else {
      reason = w.reason;
      redactionFindings = w.findings;
    }
  }

  let authSync: AuthSync;
  try {
    authSync = syncAuthBack(o.armHome);
  } catch {
    authSync = "conflict";
  }

  return {
    runId,
    taskId: o.taskId,
    arm: o.arm,
    agent: CODING_AGENT_NAME,
    requestedModel: o.model,
    returnedModel: parsed.model,
    reasoningEffort: o.reasoningEffort,
    startedAt: utcSecond(started),
    endedAt: utcSecond(ended),
    durationMs,
    exitCode,
    signal,
    status: reason === undefined ? "completed" : "failed",
    reason,
    timedOut,
    stopAfterLimitMs,
    usage: parsed.usage,
    otherUsage: parsed.otherUsage,
    turnsCompleted: parsed.turnsCompleted,
    errorEvents: parsed.errorEvents,
    transcripts,
    redactionFindings,
    authSync,
    args,
    rateLimited: RATE_LIMIT.test(stderr) || parsed.errorEvents > 0 && RATE_LIMIT.test(stdout),
  };
}

/** Text of a rate or usage limit in Codex output. */
export const RATE_LIMIT = /\b429\b|rate[ _-]?limit|usage[ _-]?limit|too many requests/i;
