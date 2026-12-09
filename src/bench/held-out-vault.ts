/**
 * Held_Out_Trace vault (task 23.4; Requirements 19.4, 20.3, 38.8; Owner
 * decision of 09/12/2026 on held-out isolation).
 *
 * The Codex sandbox can read `%LOCALAPPDATA%\twinport-bench\private\`, so a
 * plaintext Held_Out_Trace there could be read by either arm. At rest every
 * trace is sealed with AES-256-GCM:
 *
 *   %LOCALAPPDATA%\twinport-bench\private\vault\<task id>.trace.enc
 *     bytes 0..3    magic "TWV1"
 *     bytes 4..15   96-bit random IV
 *     bytes 16..31  128-bit GCM tag
 *     bytes 32..    ciphertext of the Trace_File bytes
 *   The additional authenticated data is "twinport-held-out-v1:<task id>",
 *   so a sealed file renamed to another task id does not open.
 *
 * The key is 32 random bytes written as 64 hex characters in the environment
 * variable TWINPORT_HELDOUT_KEY. Only the scorer process gets it: `loadDotEnv`
 * (src/config.ts) never loads it, and `withoutHeldOutKey` removes it from a
 * child environment (the Codex driver passes its child env through it). The
 * key is never written to the repository, a task snapshot or a log.
 *
 * `withHeldOutTrace` is the only way a plaintext trace reaches the disk: it
 * refuses while any Codex CLI process is alive, decrypts into a fresh
 * directory under the private directory, checks the digest the manifest
 * states, runs the callback and deletes the plaintext in `finally`.
 *
 * Language-neutral (Requirement 2.2) and free of Task_Set ids, repo URLs and
 * source file names (Requirement 38.9).
 */
import { spawnSync } from "node:child_process";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type BenchPaths, benchPaths, fileDigest } from "./held-out.js";

/** Environment variable that holds the vault key (64 hex characters). */
export const HELDOUT_KEY_ENV = "TWINPORT_HELDOUT_KEY";

const MAGIC = Buffer.from("TWV1", "ascii");
const IV_BYTES = 12;
const TAG_BYTES = 16;
const HEADER_BYTES = MAGIC.length + IV_BYTES + TAG_BYTES;
const KEY_HEX = /^[0-9a-fA-F]{64}$/;
const TASK_ID = /^[a-z0-9][a-z0-9-]*$/;

/** Thrown when the vault cannot give a trace: no key, a wrong key, a damaged file, a live Codex process. */
export class VaultError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "VaultError";
  }
}

function safeId(taskId: string): string {
  if (!TASK_ID.test(taskId)) throw new VaultError(`task id ${JSON.stringify(taskId)} is not a file-name-safe id`);
  return taskId;
}

export const vaultDir = (paths: BenchPaths): string => join(paths.private, "vault");
export const vaultFile = (paths: BenchPaths, taskId: string): string => join(vaultDir(paths), `${safeId(taskId)}.trace.enc`);
/** Parent of the per-call plaintext directories of `withHeldOutTrace`. */
export const scoringDir = (paths: BenchPaths): string => join(paths.private, "scoring");

const aad = (taskId: string): Buffer => Buffer.from(`twinport-held-out-v1:${taskId}`, "utf8");

// ---------------------------------------------------------------------------
// Key

/** A new random key as 64 hex characters. Never log the return value. */
export function generateHeldOutKey(): string {
  return randomBytes(32).toString("hex");
}

/** Parses a key text (64 hex characters); throws a VaultError that does not contain the text. */
export function parseHeldOutKey(text: string): Buffer {
  const t = text.trim();
  if (!KEY_HEX.test(t)) throw new VaultError(`${HELDOUT_KEY_ENV} must be 64 hex characters (a 32-byte key)`);
  return Buffer.from(t, "hex");
}

/** The key from the environment; throws when it is not set or malformed. */
export function heldOutKeyFromEnv(env: NodeJS.ProcessEnv = process.env): Buffer {
  const v = env[HELDOUT_KEY_ENV];
  if (v === undefined || v.trim() === "") throw new VaultError(`${HELDOUT_KEY_ENV} is not set; only the scorer process gets it`);
  return parseHeldOutKey(v);
}

/** The value of `name` in a KEY=value file, or undefined. Quotes are stripped as `loadDotEnv` does. */
export function readEnvFileValue(file: string, name: string): string | undefined {
  if (!existsSync(file)) return undefined;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m !== null && m[1] === name) return m[2].trim().replace(/^["']|["']$/g, "");
  }
  return undefined;
}

/** A copy of `env` without the vault key, for every child process (the Codex CLI above all). */
export function withoutHeldOutKey(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const k of Object.keys(out)) if (k.toUpperCase() === HELDOUT_KEY_ENV) delete out[k];
  return out;
}

// ---------------------------------------------------------------------------
// Seal and open

/** Encrypts Trace_File bytes for one task. */
export function sealBytes(taskId: string, plaintext: Uint8Array, key: Buffer): Buffer {
  if (key.length !== 32) throw new VaultError("the vault key must be 32 bytes");
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  cipher.setAAD(aad(safeId(taskId)));
  const body = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  return Buffer.concat([MAGIC, iv, cipher.getAuthTag(), body]);
}

/** Decrypts sealed bytes of one task; throws a VaultError on a wrong key, a wrong task id or damaged bytes. */
export function openBytes(taskId: string, sealed: Uint8Array, key: Buffer): Buffer {
  if (key.length !== 32) throw new VaultError("the vault key must be 32 bytes");
  const buf = Buffer.from(sealed);
  if (buf.length < HEADER_BYTES || !buf.subarray(0, MAGIC.length).equals(MAGIC)) throw new VaultError(`sealed trace of ${taskId} has no vault header`);
  const iv = buf.subarray(MAGIC.length, MAGIC.length + IV_BYTES);
  const tag = buf.subarray(MAGIC.length + IV_BYTES, HEADER_BYTES);
  const decipher = createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAAD(aad(safeId(taskId)));
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(buf.subarray(HEADER_BYTES)), decipher.final()]);
  } catch {
    throw new VaultError(`sealed trace of ${taskId} does not open: wrong key, wrong task id or damaged file`);
  }
}

/** Seals a trace into the vault (written to a temporary name, then renamed). Returns the vault file path. */
export function sealTrace(paths: BenchPaths, taskId: string, plaintext: Uint8Array, key: Buffer): string {
  const file = vaultFile(paths, taskId);
  mkdirSync(vaultDir(paths), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, sealBytes(taskId, plaintext, key), { mode: 0o600 });
  renameSync(tmp, file);
  return file;
}

/** True when the vault holds a sealed trace for the task. */
export function hasSealedTrace(paths: BenchPaths, taskId: string): boolean {
  return existsSync(vaultFile(paths, taskId));
}

/** Decrypts a sealed trace into memory (never to disk). */
export function openTrace(paths: BenchPaths, taskId: string, key: Buffer): Buffer {
  const file = vaultFile(paths, taskId);
  if (!existsSync(file)) throw new VaultError(`no sealed trace for ${taskId} in the vault`);
  return openBytes(taskId, readFileSync(file), key);
}

// ---------------------------------------------------------------------------
// Codex process check

export interface ProcessInfo {
  pid: number;
  /** Image name, for example "codex.exe". */
  name: string;
  /** Full command line when the platform gives it; "" otherwise. */
  commandLine: string;
  /** Parent process id, when the platform gives it. */
  ppid?: number;
}

/** Lists the processes of this machine; throws when the list cannot be read (the vault then refuses). */
export type ProcessLister = () => ProcessInfo[];

/** True for a Codex CLI process: image name codex[...] or a Node process running the @openai/codex package. */
export function isCodexProcess(p: ProcessInfo): boolean {
  const image = basename(p.name.replace(/\\/g, "/")).toLowerCase().replace(/\.exe$/, "");
  if (image === "codex" || image.startsWith("codex-") || image.startsWith("codex_")) return true;
  return /[\\/]@openai[\\/]codex[\\/]/i.test(p.commandLine);
}

/** The machine's processes: CIM on Windows (name and command line), `ps` elsewhere. */
export const systemProcesses: ProcessLister = () => {
  if (process.platform === "win32") {
    const script = "Get-CimInstance Win32_Process | ForEach-Object { [string]$_.ProcessId + [char]9 + [string]$_.ParentProcessId + [char]9 + $_.Name + [char]9 + $_.CommandLine }";
    const r = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], { encoding: "utf8", timeout: 60_000, windowsHide: true, maxBuffer: 64 * 1024 * 1024 });
    if (r.status !== 0 || typeof r.stdout !== "string") throw new VaultError(`the process list could not be read: ${r.error?.message ?? `exit code ${r.status}`}`);
    return r.stdout
      .split(/\r?\n/)
      .filter((l) => l.trim() !== "")
      .map((l) => {
        const [pid, ppid, name, ...rest] = l.split("\t");
        return { pid: Number(pid), ppid: Number(ppid), name: name ?? "", commandLine: rest.join("\t") };
      });
  }
  const r = spawnSync("ps", ["-A", "-o", "pid=,ppid=,comm=,args="], { encoding: "utf8", timeout: 60_000, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0 || typeof r.stdout !== "string") throw new VaultError(`the process list could not be read: ${r.error?.message ?? `exit code ${r.status}`}`);
  return r.stdout
    .split(/\n/)
    .filter((l) => l.trim() !== "")
    .map((l) => {
      const m = /^\s*(\d+)\s+(\d+)\s+(\S+)\s*(.*)$/.exec(l);
      return m === null ? { pid: -1, name: l.trim(), commandLine: "" } : { pid: Number(m[1]), ppid: Number(m[2]), name: m[3], commandLine: m[4] };
    });
};

/** Live Codex CLI processes other than this one; a list that cannot be read throws. */
export function liveCodexProcesses(list: ProcessLister = systemProcesses): ProcessInfo[] {
  let all: ProcessInfo[];
  try {
    all = list();
  } catch (e) {
    throw e instanceof VaultError ? e : new VaultError(`the process list could not be read: ${e instanceof Error ? e.message : String(e)}`);
  }
  return all.filter((p) => p.pid !== process.pid && isCodexProcess(p));
}

/**
 * Processes of `all` that are one of `roots` or descend from one of them by
 * parent id. A root that has exited still roots its orphans: their parent id
 * keeps naming it. Used so the vault considers only the Codex processes the
 * Benchmark_Harness started (and everything they started), not a Codex
 * desktop app or another session on the same machine.
 */
export function processTree(all: readonly ProcessInfo[], roots: Iterable<number>): ProcessInfo[] {
  const inTree = new Set(roots);
  if (inTree.size === 0) return [];
  const children = new Map<number, ProcessInfo[]>();
  for (const p of all) {
    if (p.ppid === undefined || !Number.isFinite(p.ppid) || p.ppid === p.pid) continue;
    const list = children.get(p.ppid) ?? [];
    list.push(p);
    children.set(p.ppid, list);
  }
  const out: ProcessInfo[] = [];
  const seen = new Set<number>();
  const queue = [...inTree];
  for (const p of all) if (inTree.has(p.pid) && !seen.has(p.pid)) { seen.add(p.pid); out.push(p); }
  while (queue.length > 0) {
    const pid = queue.shift()!;
    for (const child of children.get(pid) ?? []) {
      if (seen.has(child.pid) || child.pid === process.pid) continue;
      seen.add(child.pid);
      out.push(child);
      queue.push(child.pid);
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Scoring window

export interface HeldOutOptions {
  /** Default `benchPaths()`. */
  paths?: BenchPaths;
  /** Default `heldOutKeyFromEnv()`. */
  key?: Buffer;
  /** SHA-256 the manifest states for the trace; a decrypted trace with another digest is refused. */
  expectedDigest?: string;
  /** Default `systemProcesses`. */
  listProcesses?: ProcessLister;
  /**
   * The processes that must have exited before the trace opens. When given it
   * replaces the machine-wide Codex check: the harness passes the process
   * trees of the Codex runs it started for this task (`processTree`).
   */
  liveProcesses?: () => ProcessInfo[];
}

/**
 * Decrypts the task's Held_Out_Trace to a temporary file, runs `fn` with its
 * path and deletes the plaintext afterwards, also when `fn` throws. Refuses
 * (VaultError) while any Codex CLI process is alive, before decrypting.
 */
export async function withHeldOutTrace<T>(taskId: string, fn: (tracePath: string) => Promise<T> | T, opts: HeldOutOptions = {}): Promise<T> {
  const paths = opts.paths ?? benchPaths();
  const live = opts.liveProcesses !== undefined ? opts.liveProcesses() : liveCodexProcesses(opts.listProcesses ?? systemProcesses);
  if (live.length > 0) {
    const names = live.map((p) => `${p.name} (pid ${p.pid})`).join(", ");
    throw new VaultError(`refusing to open the Held_Out_Trace of ${taskId}: ${live.length} Codex CLI process(es) alive: ${names}`);
  }
  const key = opts.key ?? heldOutKeyFromEnv();
  const plaintext = openTrace(paths, taskId, key);
  if (opts.expectedDigest !== undefined) {
    const actual = fileDigest(plaintext);
    if (actual !== opts.expectedDigest) throw new VaultError(`Held_Out_Trace of ${taskId} has digest ${actual}, the manifest states ${opts.expectedDigest}`);
  }
  mkdirSync(scoringDir(paths), { recursive: true });
  const dir = mkdtempSync(join(scoringDir(paths), `${safeId(taskId)}-`));
  const file = join(dir, `${taskId}.trace`);
  try {
    writeFileSync(file, plaintext, { mode: 0o600 });
    plaintext.fill(0);
    return await fn(file);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}
