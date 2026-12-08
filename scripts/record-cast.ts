/**
 * Terminal recorder for native Windows shells (task 15.3; Requirement 5.3).
 *
 * asciinema and `script` do not run in PowerShell or cmd. This script spawns
 * one command, captures its stdout and stderr through pipes, and writes an
 * asciicast v2 file that `agg` renders to the Demo_GIF.
 *
 * Usage:
 *   node dist-scripts/scripts/record-cast.js --cols <n> --rows <n> --out <file.cast>
 *        [--no-dotenv] -- <command> [args...]
 *
 *   --cols <n>    terminal width in the cast header, 1..100 (Requirement 5.3)
 *   --rows <n>    terminal height in the cast header, 1..500
 *   --out <file>  cast file to write
 *   --no-dotenv   read key values from the process environment only, not
 *                 from `<repo>/.env`
 *
 * What the cast holds:
 *   - a first frame at t=0 with `$ <command>`, so the command line is visible;
 *   - every stdout and stderr line in the order the recorder received it,
 *     stamped with the real time since start (seconds, 6 decimals).
 * Output is line-buffered per stream: a line becomes one event when its
 * newline arrives (a partial line is flushed when the command exits). Each
 * line passes through redact() with currentKeyValues() before it is stored or
 * echoed, so a key value split across two pipe chunks is still caught.
 * Newlines become CRLF, because the output came through a pipe and a
 * terminal emulator needs the carriage return. The child runs with
 * FORCE_COLOR=0 and NO_COLOR=1: the agent prints plain text, and plain text
 * renders the same in every player.
 *
 * Before writing, the whole cast is checked again: if redact() would still
 * change it, or any key value appears in it, nothing is written.
 *
 * Exit codes: 0 cast written and the command exited 0; 1 not written
 * (refused by the redaction check, spawn or write error); 2 usage error;
 * 3 cast written but the command exited non-zero.
 */
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { fileURLToPath } from "node:url";
import { KEY_ENV_NAMES, currentKeyValues } from "../src/config.js";
import { redact } from "./lib/redact.js";

export const MAX_COLS = 100;
export const MAX_ROWS = 500;

export interface CastHeader {
  version: 2;
  width: number;
  height: number;
  timestamp: number;
}

/** asciicast v2 output event: [seconds since start, "o", text]. */
export type CastEvent = [number, "o", string];

export type StreamName = "stdout" | "stderr";

export class UsageError extends Error {}
export class RefusedError extends Error {}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Lone LF and CRLF both become CRLF. */
export function toCrlf(text: string): string {
  return text.replace(/\r?\n/g, "\r\n");
}

/** The command as shown on the first frame: arguments with spaces, quotes
 *  or shell metacharacters are double-quoted. */
export function formatCommand(argv: readonly string[]): string {
  return argv
    .map((a) => (a === "" || /[\s"'`$&|;<>()*?!]/.test(a) ? `"${a.replace(/(["\\$`])/g, "\\$1")}"` : a))
    .join(" ");
}

/**
 * Collects output chunks into redacted cast events. One instance per
 * recording; `push` and `finish` take the time in seconds since start.
 */
export class CastRecorder {
  readonly events: CastEvent[] = [];
  private readonly keys: string[];
  private readonly decoders: Record<StreamName, StringDecoder> = {
    stdout: new StringDecoder("utf8"),
    stderr: new StringDecoder("utf8"),
  };
  private readonly pending: Record<StreamName, string> = { stdout: "", stderr: "" };
  private lastTime = 0;

  constructor(keys: readonly string[], command: readonly string[], private readonly echo?: (s: string) => void) {
    this.keys = [...keys];
    this.emit(0, `$ ${formatCommand(command)}\n`);
  }

  push(stream: StreamName, chunk: Buffer | string, t: number): void {
    const text = typeof chunk === "string" ? chunk : this.decoders[stream].write(chunk);
    if (text === "") return;
    const all = this.pending[stream] + text;
    const nl = all.lastIndexOf("\n");
    if (nl < 0) {
      this.pending[stream] = all;
      return;
    }
    this.pending[stream] = all.slice(nl + 1);
    this.emit(t, all.slice(0, nl + 1));
  }

  /** Flushes partial lines and decoder tails (the command has exited). */
  finish(t: number): void {
    for (const s of ["stdout", "stderr"] as const) {
      const rest = this.pending[s] + this.decoders[s].end();
      this.pending[s] = "";
      if (rest !== "") this.emit(t, rest);
    }
  }

  private emit(t: number, raw: string): void {
    const time = round6(Math.max(t, this.lastTime));
    this.lastTime = time;
    const text = toCrlf(redact(raw, this.keys));
    this.events.push([time, "o", text]);
    this.echo?.(text);
  }
}

/** Throws RefusedError when the joined cast text still holds anything that
 *  redact() replaces, or any key value. */
export function assertClean(events: readonly CastEvent[], keys: readonly string[]): void {
  const joined = events.map((e) => e[2]).join("");
  const usable = keys.filter((k) => k.trim() !== "");
  if (redact(joined, [...usable]) !== joined || usable.some((k) => joined.includes(k))) {
    throw new RefusedError("redaction check failed: the cast would still contain a key or a header value; not written");
  }
}

/** asciicast v2 text: the header line, then one JSON array per event. */
export function toCastText(header: CastHeader, events: readonly CastEvent[]): string {
  return [JSON.stringify(header), ...events.map((e) => JSON.stringify(e))].join("\n") + "\n";
}

export interface RecordOptions {
  cols: number;
  rows: number;
  command: string[];
  keys: readonly string[];
  cwd?: string;
  /** Receives each redacted event text (the live echo). */
  echo?: (s: string) => void;
}

export interface RecordResult {
  header: CastHeader;
  events: CastEvent[];
  exitCode: number;
}

/** Spawns the command and records it. Rejects on spawn failure. */
export function record(opts: RecordOptions): Promise<RecordResult> {
  checkSize("cols", opts.cols, MAX_COLS);
  checkSize("rows", opts.rows, MAX_ROWS);
  if (opts.command.length === 0) throw new UsageError("no command given");
  const startedAt = Date.now();
  const t0 = process.hrtime.bigint();
  const now = () => Number(process.hrtime.bigint() - t0) / 1e9;
  const rec = new CastRecorder(opts.keys, opts.command, opts.echo);
  return new Promise((resolvePromise, reject) => {
    const child = spawn(opts.command[0]!, opts.command.slice(1), {
      cwd: opts.cwd ?? process.cwd(),
      env: {
        ...process.env,
        FORCE_COLOR: "0",
        NO_COLOR: "1",
        COLUMNS: String(opts.cols),
        LINES: String(opts.rows),
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    child.stdout.on("data", (c: Buffer) => rec.push("stdout", c, now()));
    child.stderr.on("data", (c: Buffer) => rec.push("stderr", c, now()));
    child.on("error", (e) => reject(e));
    child.on("close", (code, signal) => {
      rec.finish(now());
      resolvePromise({
        header: { version: 2, width: opts.cols, height: opts.rows, timestamp: Math.floor(startedAt / 1000) },
        events: rec.events,
        exitCode: code ?? (signal ? 128 : 1),
      });
    });
  });
}

function checkSize(name: string, n: number, max: number): void {
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} must be a whole number of at least 1`);
  if (n > max) throw new UsageError(`--${name} ${n} is over the limit of ${max}`);
}

export interface Args {
  cols: number;
  rows: number;
  out: string;
  noDotEnv: boolean;
  command: string[];
}

const USAGE = "usage: record-cast --cols <n<=100> --rows <n> --out <file.cast> [--no-dotenv] -- <command> [args...]";

export function parseArgs(argv: string[]): Args {
  const dash = argv.indexOf("--");
  const own = dash < 0 ? argv : argv.slice(0, dash);
  const command = dash < 0 ? [] : argv.slice(dash + 1);
  let cols: number | undefined;
  let rows: number | undefined;
  let out: string | undefined;
  let noDotEnv = false;
  const num = (flag: string, v: string | undefined): number => {
    if (v === undefined || !/^\d+$/.test(v)) throw new UsageError(`${flag} needs a whole number\n${USAGE}`);
    return Number(v);
  };
  for (let i = 0; i < own.length; i++) {
    const t = own[i]!;
    if (t === "--cols") cols = num(t, own[++i]);
    else if (t === "--rows") rows = num(t, own[++i]);
    else if (t === "--out") {
      out = own[++i];
      if (out === undefined || out.startsWith("--")) throw new UsageError(`--out needs a file path\n${USAGE}`);
    } else if (t === "--no-dotenv") noDotEnv = true;
    else throw new UsageError(`unknown argument: ${t}\n${USAGE}`);
  }
  if (cols === undefined) throw new UsageError(`--cols is required\n${USAGE}`);
  if (rows === undefined) throw new UsageError(`--rows is required\n${USAGE}`);
  if (out === undefined) throw new UsageError(`--out is required\n${USAGE}`);
  if (command.length === 0) throw new UsageError(`no command after --\n${USAGE}`);
  checkSize("cols", cols, MAX_COLS);
  checkSize("rows", rows, MAX_ROWS);
  return { cols, rows, out, noDotEnv, command };
}

/** The repo root: the nearest directory above this file holding package.json. */
function repoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "package.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) return process.cwd();
    dir = up;
  }
}

/** Key values from the process environment only (--no-dotenv). */
function envKeyValues(): string[] {
  return KEY_ENV_NAMES.map((n) => (process.env[n] ?? "").trim()).filter((v) => v !== "");
}

/** Records, checks and writes the cast. Returns the exit code. */
export async function main(
  argv: string[],
  echo: (s: string) => void = (s) => process.stdout.write(s),
  err: (s: string) => void = (s) => process.stderr.write(`record-cast: ${s}\n`),
): Promise<number> {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 2;
  }
  let keys: string[] = [];
  try {
    keys = args.noDotEnv ? envKeyValues() : currentKeyValues(repoRoot());
    const r = await record({ cols: args.cols, rows: args.rows, command: args.command, keys, echo });
    assertClean(r.events, keys);
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    const tmp = `${out}.tmp-${process.pid}`;
    writeFileSync(tmp, toCastText(r.header, r.events), "utf8");
    renameSync(tmp, out);
    const last = r.events[r.events.length - 1]![0];
    err(`wrote ${args.out}: ${r.events.length} events, ${last.toFixed(1)} s, ${args.cols}x${args.rows}, command exit ${r.exitCode}`);
    return r.exitCode === 0 ? 0 : 3;
  } catch (e) {
    const ne = e as NodeJS.ErrnoException;
    const msg = e instanceof Error ? (ne.code && ne.path ? `${ne.code}: ${ne.path}` : e.message) : String(e);
    err(`ERROR ${redact(msg, keys)}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  void main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
