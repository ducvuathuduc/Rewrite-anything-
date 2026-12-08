// Child-process runner for one Case (task 4.1; Requirements 2.7, 2.8, 3.2, 3.7, 6.9;
// design "Runner harness protocol and pinned-environment injection").
//
// The parent starts a fresh child per Case, writes one Case line to its stdin,
// closes stdin and reads one Observation line from its stdout. Rules enforced
// here, for every adapter:
//
// - Environment (Requirement 6.9): the child gets only the user-declared
//   Pinned_Environment variables and the toolchain variables named in the
//   adapter's registry entry. Nothing else of the parent reaches it; provider
//   key variables are dropped even when a toolchain entry names them, and so
//   is any variable whose value equals a current key value.
// - Wall limit (Requirements 2.7, 2.8): 10 s from the spawn call. On the limit
//   the parent ends the child and every process it started (`taskkill /T /F`
//   on Windows, the child's process group on POSIX), waits up to 2 s for the
//   pipes to close, and reports a `throw` Observation of kind "timeout".
// - Stdout (Requirements 3.2, 3.7): a Unit's stdout above 1,048,576 bytes makes
//   the Case unrecordable. The harness flags it with `stdoutOverflow`; the
//   parent also stops reading and kills the child when the raw stdout grows
//   past what an Observation line holding a capped stdout can need.
//
// Language-neutral by rule (Requirement 2.2): the command comes from the adapter.

import { type ChildProcess, spawn, spawnSync } from "node:child_process";
import type { CaseEnv } from "../adapters/types.js";
import { KEY_ENV_NAMES } from "../config.js";
import {
  STDOUT_CAP_BYTES,
  buildCaseLine,
  encodeCaseLine,
  observationFromLine,
  parseObservationLine,
  stdoutLimitReason,
} from "./harness-protocol.js";
import type { Case, ObservationView, UnitSignature } from "./types.js";

/** Wall-clock limit per Case, from the start of the child process (Requirement 2.7). */
export const CASE_TIME_LIMIT_MS = 10_000;

/** Time allowed for the process tree to end after the limit (Requirement 2.8). */
export const KILL_GRACE_MS = 2_000;

/** Error kind of a Case that hit the wall limit; the Error_Map maps it to itself (Requirement 9.1). */
export const TIMEOUT_KIND = "timeout";

/** Stderr kept for diagnostics (the tail). */
const STDERR_KEEP_BYTES = 64 * 1024;

/**
 * Raw stdout the parent accepts before it stops the child: an Observation line
 * whose `stdout` field holds a capped Unit stdout, JSON-escaped at up to 6
 * bytes per byte, plus 1 MiB for the return value and mutated arguments.
 */
export function rawStdoutLimit(stdoutCapBytes: number = STDOUT_CAP_BYTES): number {
  return stdoutCapBytes * 6 + 1_048_576;
}

// ---------------------------------------------------------------------------
// Environment

export interface ChildEnvOptions {
  /** Names of parent variables the toolchain needs (`ToolchainReq.envVars`). */
  toolchainVars: readonly string[];
  /** User-declared Pinned_Environment variables. */
  vars: Readonly<Record<string, string>>;
  /** Parent environment to copy toolchain variables from; default `process.env`. */
  parentEnv?: NodeJS.ProcessEnv;
  /** Current key values (`currentKeyValues()`); a variable holding one is never passed. */
  keyValues?: readonly string[];
  /** Platform whose name rules apply; default `process.platform`. */
  platform?: NodeJS.Platform;
}

/**
 * The complete environment of a Case's child (Requirement 6.9): toolchain
 * variables copied from the parent, then the user-declared variables. Variable
 * names are matched without case on Windows, where the OS treats them so.
 */
export function childEnv(opts: ChildEnvOptions): Record<string, string> {
  const parent = opts.parentEnv ?? process.env;
  const win = (opts.platform ?? process.platform) === "win32";
  const fold = (n: string): string => (win ? n.toUpperCase() : n);
  const keyNames = new Set<string>(KEY_ENV_NAMES.map((n) => n.toUpperCase()));
  const keyValues = new Set((opts.keyValues ?? []).map((v) => v.trim()).filter((v) => v !== ""));
  const blocked = (name: string, value: string): boolean => keyNames.has(name.toUpperCase()) || keyValues.has(value.trim());

  const parentByName = new Map<string, [string, string]>();
  for (const [name, value] of Object.entries(parent)) {
    if (value !== undefined && !parentByName.has(fold(name))) parentByName.set(fold(name), [name, value]);
  }

  const out = new Map<string, [string, string]>();
  for (const wanted of opts.toolchainVars) {
    const hit = parentByName.get(fold(wanted));
    if (hit === undefined || blocked(hit[0], hit[1])) continue;
    out.set(fold(hit[0]), hit);
  }
  for (const [name, value] of Object.entries(opts.vars)) {
    if (blocked(name, value)) continue;
    out.set(fold(name), [name, value]);
  }
  return Object.fromEntries([...out.values()]);
}

// ---------------------------------------------------------------------------
// Process tree

/** Ends the child and every process it started; returns once the kill command has run. */
export function killTree(child: ChildProcess, platform: NodeJS.Platform = process.platform): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (platform === "win32") {
    // taskkill walks the parent-pid tree; /F forces, /T includes descendants.
    const r = spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true, timeout: KILL_GRACE_MS });
    if (r.error !== undefined || r.status !== 0) {
      try {
        child.kill("SIGKILL");
      } catch {
        // already gone
      }
    }
    return;
  }
  // POSIX: the child was spawned detached, so it leads its own process group.
  try {
    process.kill(-pid, "SIGKILL");
  } catch {
    try {
      child.kill("SIGKILL");
    } catch {
      // already gone
    }
  }
}

// ---------------------------------------------------------------------------
// One child run

export interface ChildCommand {
  /** Executable: an absolute path or a real executable on the child's PATH (no shell is used). */
  command: string;
  args: readonly string[];
  cwd: string;
}

export interface RunChildOptions {
  /** Text written to stdin, which is then closed. */
  stdin: string;
  env: Record<string, string>;
  timeoutMs?: number;
  /** Raw stdout bytes after which the child is stopped. */
  rawStdoutLimitBytes?: number;
  platform?: NodeJS.Platform;
}

export type ChildRun =
  | { kind: "exited"; code: number | null; signal: NodeJS.Signals | null; stdout: Buffer; stderr: string; elapsedMs: number }
  | {
      kind: "timeout";
      stderr: string;
      elapsedMs: number;
      /** Milliseconds from the kill to the closing of the child's pipes; undefined if they did not close within the grace. */
      treeEndedMs: number | undefined;
    }
  | { kind: "stdout limit"; stderr: string; elapsedMs: number }
  | { kind: "spawn error"; message: string };

/** Runs one child to completion, the wall limit or the stdout limit. Never rejects. */
export function runChild(cmd: ChildCommand, opts: RunChildOptions): Promise<ChildRun> {
  const platform = opts.platform ?? process.platform;
  const timeoutMs = opts.timeoutMs ?? CASE_TIME_LIMIT_MS;
  const rawLimit = opts.rawStdoutLimitBytes ?? rawStdoutLimit();

  return new Promise<ChildRun>((resolve) => {
    const started = Date.now();
    let child: ChildProcess;
    try {
      child = spawn(cmd.command, [...cmd.args], {
        cwd: cmd.cwd,
        env: opts.env,
        stdio: ["pipe", "pipe", "pipe"],
        shell: false,
        windowsHide: true,
        detached: platform !== "win32",
      });
    } catch (e) {
      resolve({ kind: "spawn error", message: e instanceof Error ? e.message : String(e) });
      return;
    }

    const out: Buffer[] = [];
    let outBytes = 0;
    let err = Buffer.alloc(0);
    let stopped: "timeout" | "stdout limit" | undefined;
    let killedAt = 0;
    let settled = false;
    let graceTimer: NodeJS.Timeout | undefined;

    const finish = (r: ChildRun): void => {
      if (settled) return;
      settled = true;
      clearTimeout(wallTimer);
      if (graceTimer !== undefined) clearTimeout(graceTimer);
      resolve(r);
    };
    const stderrText = (): string => err.toString("utf-8");

    const stop = (why: "timeout" | "stdout limit"): void => {
      if (stopped !== undefined) return;
      stopped = why;
      killedAt = Date.now();
      killTree(child, platform);
      // Pipes held open by an escaped descendant must not hang the run.
      graceTimer = setTimeout(() => {
        child.stdout?.destroy();
        child.stderr?.destroy();
        const elapsedMs = Date.now() - started;
        finish(why === "timeout" ? { kind: "timeout", stderr: stderrText(), elapsedMs, treeEndedMs: undefined } : { kind: "stdout limit", stderr: stderrText(), elapsedMs });
      }, KILL_GRACE_MS);
    };

    const wallTimer = setTimeout(() => stop("timeout"), timeoutMs);

    child.stdout!.on("data", (chunk: Buffer) => {
      if (stopped !== undefined) return;
      outBytes += chunk.length;
      if (outBytes > rawLimit) {
        stop("stdout limit");
        return;
      }
      out.push(chunk);
    });
    child.stderr!.on("data", (chunk: Buffer) => {
      err = Buffer.concat([err, chunk]);
      if (err.length > STDERR_KEEP_BYTES) err = err.subarray(err.length - STDERR_KEEP_BYTES);
    });
    // A child that exits before reading its stdin gives EPIPE; the exit is what counts.
    child.stdin!.on("error", () => undefined);
    child.on("error", (e) => {
      if (child.pid === undefined) finish({ kind: "spawn error", message: e.message });
    });
    child.on("close", (code, signal) => {
      const elapsedMs = Date.now() - started;
      if (stopped === "timeout") finish({ kind: "timeout", stderr: stderrText(), elapsedMs, treeEndedMs: Date.now() - killedAt });
      else if (stopped === "stdout limit") finish({ kind: "stdout limit", stderr: stderrText(), elapsedMs });
      else finish({ kind: "exited", code, signal, stdout: Buffer.concat(out), stderr: stderrText(), elapsedMs });
    });

    child.stdin!.end(opts.stdin, "utf-8");
  });
}

// ---------------------------------------------------------------------------
// One Case

export interface RunCaseOptions {
  /** Names of parent variables the toolchain needs (`ToolchainReq.envVars`). */
  toolchainVars: readonly string[];
  parentEnv?: NodeJS.ProcessEnv;
  keyValues?: readonly string[];
  timeoutMs?: number;
  stdoutCapBytes?: number;
  platform?: NodeJS.Platform;
}

function lastLines(text: string, n: number): string {
  const lines = text.replace(/\r\n/g, "\n").trimEnd().split("\n");
  return lines.slice(-n).join("\n");
}

/** The `throw`/`timeout` Observation of a Case over the wall limit (Requirement 2.8). */
export function timeoutObservation(timeoutMs: number = CASE_TIME_LIMIT_MS): ObservationView {
  return { kind: "throw", error: { kind: TIMEOUT_KIND, message: `Case exceeded the ${timeoutMs} ms time limit` }, stdout: "", mutated: [] };
}

/**
 * Runs one Case of a Unit in a fresh child under one zone and locale and turns
 * the child's answer into the adapter's CaseResult: an Observation, the
 * timeout Observation, or `missing` with the reason (Requirement 3.7).
 */
export async function runCaseInChild(
  cmd: ChildCommand,
  signature: UnitSignature,
  cs: Case,
  env: CaseEnv,
  opts: RunCaseOptions,
): Promise<ObservationView> {
  const timeoutMs = opts.timeoutMs ?? CASE_TIME_LIMIT_MS;
  const cap = opts.stdoutCapBytes ?? STDOUT_CAP_BYTES;
  const request = buildCaseLine(signature, cs, env);
  const run = await runChild(cmd, {
    stdin: `${encodeCaseLine(request)}\n`,
    env: childEnv({ toolchainVars: opts.toolchainVars, vars: env.vars, parentEnv: opts.parentEnv, keyValues: opts.keyValues, platform: opts.platform }),
    timeoutMs,
    rawStdoutLimitBytes: rawStdoutLimit(cap),
    platform: opts.platform,
  });

  switch (run.kind) {
    case "spawn error":
      return { kind: "missing", reason: `child process did not start: ${run.message}` };
    case "timeout":
      return timeoutObservation(timeoutMs);
    case "stdout limit":
      return { kind: "missing", reason: stdoutLimitReason(cap) };
    case "exited": {
      const text = run.stdout.toString("utf-8");
      const body = text.endsWith("\r\n") ? text.slice(0, -2) : text.endsWith("\n") ? text.slice(0, -1) : text;
      const exitText = run.code !== null ? `code ${run.code}` : `signal ${run.signal}`;
      const tail = run.stderr.trim() === "" ? "" : `; stderr: ${lastLines(run.stderr, 5)}`;
      if (body === "") return { kind: "missing", reason: `child exited with ${exitText} without reporting an outcome${tail}` };
      if (run.code !== 0) return { kind: "missing", reason: `child exited with ${exitText}${tail}` };
      if (body.includes("\n")) return { kind: "missing", reason: "child wrote more than one line to stdout" };
      const parsed = parseObservationLine(body);
      if (!parsed.ok) return { kind: "missing", reason: parsed.reason };
      return observationFromLine(parsed.line, request, cap);
    }
  }
}
