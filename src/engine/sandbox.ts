/**
 * Sandbox — the per-run sandbox output directory and the one door through
 * which the Toolkit engines (Recorder, Replayer, Fuzzer, MCP_Server,
 * Toolkit_CLI) act on the world.
 *
 * Every write, exec, git and network action goes through `Guard.check`
 * before it runs and is appended to the run's Audit_Log with the action,
 * the rule id and the outcome: allowed, gated or denied (Requirement 10.3).
 * A gated or denied action never runs: the caller gets a GuardBlockedError
 * that names the blocked action and the rule id, for the CLI output or the
 * MCP tool result (Requirement 10.9). The Recorder writes Trace_Files only
 * here, so the source checkout stays byte-identical (Requirement 3.8).
 *
 * Layout: `<runsDir>/<runId>/` holds `audit.jsonl`; `<runsDir>/<runId>/output/`
 * is the sandbox output directory, the only place the Guard lets a write go.
 * Creating those two directories and appending to the Audit_Log is the
 * run's own bookkeeping, as in the Legacy_CLI's run directory, and does not
 * pass through the Guard.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { AuditLog } from "../audit.js";
import { PROJECT_ROOT, RUNS_DIR } from "../config.js";
import { Guard } from "../guard.js";
import type { GuardAction, GuardDecision } from "../types.js";

/** The three Guard outcomes as the Audit_Log names them. */
export type GuardOutcome = "allowed" | "gated" | "denied";

export interface SandboxCheck extends GuardDecision {
  outcome: GuardOutcome;
  /** One-line description of the action, as recorded in the Audit_Log. */
  action: string;
}

export function outcomeOf(decision: GuardDecision): GuardOutcome {
  if (decision.decision === "allowed") return "allowed";
  return decision.decision === "needs-approval" ? "gated" : "denied";
}

/** A URL without its query, fragment or user info, so no token in them
 *  reaches the Audit_Log. */
function safeUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.protocol}//${u.host}${u.pathname}`;
  } catch {
    return "<malformed URL>";
  }
}

export function describeAction(action: GuardAction): string {
  switch (action.kind) {
    case "write":
      return `write ${action.path}`;
    case "read":
      return `read ${action.path}`;
    case "exec":
      return `exec ${[action.command, ...action.args].join(" ")}${action.cwd === undefined ? "" : ` (cwd ${action.cwd})`}`;
    case "git":
      return `git ${[action.command, ...(action.args ?? [])].join(" ")}`;
    case "network":
      return `network ${safeUrl(action.url)}`;
    case "pr":
      return `pr ${action.target}`;
  }
}

/** Thrown when the Guard gates or denies an action; the action did not run. */
export class GuardBlockedError extends Error {
  readonly ruleId: string;
  readonly outcome: "gated" | "denied";
  readonly action: string;

  constructor(readonly check: SandboxCheck) {
    const outcome = check.outcome === "gated" ? "gated" : "denied";
    super(`${outcome === "gated" ? "approval required" : "denied"}: ${check.action} [${check.ruleId}] ${check.reason}`);
    this.name = "GuardBlockedError";
    this.ruleId = check.ruleId;
    this.outcome = outcome;
    this.action = check.action;
  }
}

export interface SandboxOptions {
  /** Run id; becomes a directory name, so letters, digits, `.`, `_`, `-`. */
  runId: string;
  /** Parent of every run directory. Default: `<project>/runs`. */
  runsDir?: string;
  /** Read-only source checkout. The sandbox may not overlap it. */
  sourceDir: string;
  /** SIE and LLM endpoint hostnames (`allowedHosts(env)` in config.ts). */
  allowedHosts: string[];
  /** `--approve` was given when the process started. */
  approved: boolean;
  dryRun: boolean;
  /** Runner harness directory. Default: `<project>/harness`. */
  harnessDir?: string;
  /** Audit_Log to append to. Default: `<runDir>/audit.jsonl`. */
  audit?: AuditLog;
  /** Audit_Log `engine` field when a call does not name one. Default "guard". */
  engine?: string;
}

const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

function overlaps(a: string, b: string): boolean {
  const rel = relative(a, b);
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

export class Sandbox {
  readonly runId: string;
  /** `<runsDir>/<runId>`: holds the Audit_Log. */
  readonly runDir: string;
  /** The sandbox output directory. */
  readonly dir: string;
  readonly guard: Guard;
  readonly audit: AuditLog;
  private readonly engine: string;

  private constructor(opts: SandboxOptions, runDir: string, dir: string, audit: AuditLog) {
    this.runId = opts.runId;
    this.runDir = runDir;
    this.dir = dir;
    this.audit = audit;
    this.engine = opts.engine ?? "guard";
    this.guard = new Guard({
      sourceDir: opts.sourceDir,
      sandboxDir: dir,
      allowedHosts: opts.allowedHosts,
      approved: opts.approved,
      dryRun: opts.dryRun,
      harnessDir: opts.harnessDir ?? join(PROJECT_ROOT, "harness"),
    });
  }

  /** Creates the run directory and its sandbox output directory. Throws
   *  when the run id is not a plain name or the sandbox overlaps the
   *  source checkout. */
  static open(opts: SandboxOptions): Sandbox {
    if (!RUN_ID.test(opts.runId) || opts.runId.includes("..")) {
      throw new Error(`invalid run id: ${JSON.stringify(opts.runId)}`);
    }
    const runDir = resolve(opts.runsDir ?? RUNS_DIR, opts.runId);
    const dir = join(runDir, "output");
    const source = resolve(opts.sourceDir);
    if (overlaps(source, dir) || overlaps(dir, source)) {
      throw new Error(`sandbox ${dir} overlaps the source checkout ${source}`);
    }
    mkdirSync(dir, { recursive: true });
    const audit = opts.audit ?? new AuditLog(join(runDir, "audit.jsonl"), opts.runId);
    return new Sandbox(opts, runDir, dir, audit);
  }

  /** A path relative to the sandbox output directory, made absolute.
   *  Absolute paths stay as given; the Guard decides where they may go. */
  resolvePath(path: string): string {
    return isAbsolute(path) ? path : resolve(this.dir, path);
  }

  /** Asks the Guard and records the action, rule id and outcome. */
  check(action: GuardAction, engine: string = this.engine): SandboxCheck {
    const decision = this.guard.check(action);
    const result: SandboxCheck = { ...decision, outcome: outcomeOf(decision), action: describeAction(action) };
    this.audit.append(engine, "guard_decision", {
      action: result.action,
      kind: action.kind,
      decision: result.decision,
      outcome: result.outcome,
      ruleId: result.ruleId,
      reason: result.reason,
    });
    return result;
  }

  /** `check`, then throw GuardBlockedError unless the action is allowed. */
  require(action: GuardAction, engine?: string): SandboxCheck {
    const result = this.check(action, engine);
    if (result.outcome !== "allowed") throw new GuardBlockedError(result);
    return result;
  }

  /** Runs `run` only when the Guard allows `action`. */
  perform<T>(action: GuardAction, run: () => T, engine?: string): T {
    this.require(action, engine);
    return run();
  }

  /** Writes a file inside the sandbox; returns its absolute path. */
  writeFile(path: string, data: string | Uint8Array, engine?: string): string {
    const abs = this.resolvePath(path);
    return this.perform(
      { kind: "write", path: abs },
      () => {
        mkdirSync(dirname(abs), { recursive: true });
        writeFileSync(abs, data);
        return abs;
      },
      engine,
    );
  }

  /** Creates a directory inside the sandbox; returns its absolute path. */
  mkdir(path: string, engine?: string): string {
    const abs = this.resolvePath(path);
    return this.perform(
      { kind: "write", path: abs },
      () => {
        mkdirSync(abs, { recursive: true });
        return abs;
      },
      engine,
    );
  }

  /** Runs a child-process command. `cwd` defaults to the sandbox output
   *  directory; `run` receives the checked working directory and does the
   *  spawn (the child runner owns environment, limits and output caps). */
  exec<T>(command: string, args: string[], run: (cwd: string) => T, opts: { cwd?: string; engine?: string } = {}): T {
    const cwd = opts.cwd === undefined ? this.dir : this.resolvePath(opts.cwd);
    return this.perform({ kind: "exec", command, args, cwd }, () => run(cwd), opts.engine);
  }

  /** Runs a git action; `run` does the actual git call. */
  git<T>(command: string, args: string[], run: () => T, engine?: string): T {
    return this.perform({ kind: "git", command, args }, run, engine);
  }

  /** `fetch` after the Guard allows the URL. Redirects are refused unless
   *  the caller asks for "manual", so a redirect cannot reach a host the
   *  Guard did not check. */
  fetch(url: string, init: RequestInit = {}, engine?: string): Promise<Response> {
    const redirect: RequestInit["redirect"] = init.redirect === "manual" ? "manual" : "error";
    return this.perform({ kind: "network", url }, () => fetch(url, { ...init, redirect }), engine);
  }
}
