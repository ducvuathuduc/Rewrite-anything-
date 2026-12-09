/**
 * One-time sealing of the plaintext Held_Out_Traces into the vault (task
 * 23.4; Owner decision of 09/12/2026: held-out traces are only present while
 * scoring).
 *
 *   1. Key: TWINPORT_HELDOUT_KEY from the environment or the main checkout's
 *      gitignored `.env`. When there is none, a new random key is appended to
 *      that `.env` as `TWINPORT_HELDOUT_KEY=<64 hex>` (only after `git
 *      check-ignore` confirms the file is ignored) and read back. The key
 *      value is never printed.
 *   2. Every manifest task with a digest: the plaintext trace under
 *      `private\traces` must match the manifest digest; it is sealed into
 *      `private\vault\<id>.trace.enc`, the sealed file is read back from disk,
 *      decrypted and its digest checked again. A task already sealed with no
 *      plaintext left is only checked.
 *   3. Only when every task checks out: the plaintext traces are deleted, and
 *      so are the Recorder's plaintext copies (`private\runs\**\*.trace`).
 *
 * Usage (from the repo root, after npm run build:scripts):
 *   node dist-scripts/scripts/held-out-seal.js [--manifest <file>] [--env-file <file>]
 *
 * Exit codes: 0 sealed (or already sealed), 1 a failed check (nothing deleted), 2 usage error.
 */
import { spawnSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, rmdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_MANIFEST_PATH, benchPaths, fileDigest, parseManifest, traceFile } from "../src/bench/held-out.js";
import { HELDOUT_KEY_ENV, generateHeldOutKey, hasSealedTrace, openBytes, parseHeldOutKey, readEnvFileValue, sealTrace, vaultDir, vaultFile } from "../src/bench/held-out-vault.js";
import { findHeldOutKey, mainCheckoutRoot } from "./lib/heldout-key.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const USAGE = "usage: held-out-seal [--manifest <file>] [--env-file <file>]";
const log = (line: string): void => console.log(`held-out-seal: ${line}`);

function parseArgs(argv: string[]): { manifest: string; envFile?: string } | string {
  const a: { manifest: string; envFile?: string } = { manifest: DEFAULT_MANIFEST_PATH };
  for (let i = 0; i < argv.length; i++) {
    const x = argv[i];
    if (x === "--manifest" || x === "--env-file") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) return `${x} needs a value`;
      if (x === "--manifest") a.manifest = v;
      else a.envFile = v;
    } else if (x === "--help" || x === "-h") return "";
    else return `unknown argument ${x}`;
  }
  return a;
}

/** True when git ignores `file` in its checkout. */
function gitIgnored(file: string): boolean {
  const r = spawnSync("git", ["check-ignore", "-q", "--", file], { cwd: dirname(file), encoding: "utf8", windowsHide: true, timeout: 30_000 });
  return r.status === 0;
}

/** The key: found, or generated and appended to the gitignored `.env`. */
function obtainKey(envFile: string | undefined): { key: Buffer; source: string; created: boolean } {
  if (envFile === undefined) {
    const found = findHeldOutKey(REPO_ROOT);
    if (found !== undefined) return { ...found, created: false };
  } else {
    const v = readEnvFileValue(envFile, HELDOUT_KEY_ENV);
    if (v !== undefined && v !== "") return { key: parseHeldOutKey(v), source: envFile, created: false };
  }
  const target = envFile ?? join(mainCheckoutRoot(REPO_ROOT), ".env");
  if (!existsSync(target)) throw new Error(`${target} not found; create it (gitignored) or set ${HELDOUT_KEY_ENV}`);
  if (!gitIgnored(target)) throw new Error(`${target} is not ignored by git; refusing to write the key there`);
  const text = readFileSync(target, "utf8");
  const sep = text === "" || text.endsWith("\n") ? "" : text.includes("\r\n") ? "\r\n" : "\n";
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  appendFileSync(target, `${sep}${HELDOUT_KEY_ENV}=${generateHeldOutKey()}${eol}`);
  const back = readEnvFileValue(target, HELDOUT_KEY_ENV);
  if (back === undefined) throw new Error(`the key was appended to ${target} but cannot be read back`);
  return { key: parseHeldOutKey(back), source: target, created: true };
}

function runTraceCopies(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...runTraceCopies(p));
    else if (e.isFile() && e.name.endsWith(".trace")) out.push(p);
  }
  return out;
}

export function main(argv: string[]): number {
  const args = parseArgs(argv);
  if (typeof args === "string") {
    if (args === "") {
      console.log(USAGE);
      return 0;
    }
    console.error(`held-out-seal: ${args}\n${USAGE}`);
    return 2;
  }
  const paths = benchPaths();
  const manifest = parseManifest(readFileSync(resolve(args.manifest), "utf8"));
  const { key, source, created } = obtainKey(args.envFile);
  log(created ? `generated a new vault key and appended it to ${source} as ${HELDOUT_KEY_ENV} (value not printed)` : `using the vault key from ${source}`);

  const problems: string[] = [];
  const sealed: string[] = [];
  const plaintext: string[] = [];
  for (const t of manifest.tasks) {
    if (!("digest" in t)) continue;
    const plain = traceFile(paths, t.id);
    try {
      if (existsSync(plain)) {
        const bytes = readFileSync(plain);
        const d = fileDigest(bytes);
        if (d !== t.digest) {
          problems.push(`${t.id}: plaintext trace digest ${d} differs from the manifest digest ${t.digest}`);
          continue;
        }
        sealTrace(paths, t.id, bytes, key);
        plaintext.push(plain);
      } else if (!hasSealedTrace(paths, t.id)) {
        problems.push(`${t.id}: neither a plaintext trace nor a sealed trace exists`);
        continue;
      }
      const back = openBytes(t.id, readFileSync(vaultFile(paths, t.id)), key);
      const d = fileDigest(back);
      if (d !== t.digest) {
        problems.push(`${t.id}: decrypted trace digest ${d} differs from the manifest digest ${t.digest}`);
        continue;
      }
      sealed.push(t.id);
    } catch (e) {
      problems.push(`${t.id}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  if (problems.length > 0) {
    for (const p of problems) console.error(`FAIL ${p}`);
    log(`${problems.length} problem(s); no plaintext trace was deleted`);
    return 1;
  }

  for (const p of plaintext) rmSync(p, { force: true });
  const copies = runTraceCopies(paths.runs);
  for (const p of copies) rmSync(p, { force: true });
  if (existsSync(paths.traces) && readdirSync(paths.traces).length === 0) rmdirSync(paths.traces);
  const left = [...runTraceCopies(paths.traces), ...runTraceCopies(paths.runs)];
  if (left.length > 0) {
    for (const p of left) console.error(`FAIL plaintext trace still present: ${p}`);
    return 1;
  }
  log(`${sealed.length} trace(s) sealed and checked in ${vaultDir(paths)}; deleted ${plaintext.length} plaintext trace(s) and ${copies.length} Recorder copy(ies)`);
  log(`keep a second copy of ${HELDOUT_KEY_ENV} in a password manager: without it the vault does not open (the traces can be recorded again with held-out-record)`);
  log(`give ${HELDOUT_KEY_ENV} only to the scorer process; never to a Codex child, a snapshot or a committed file`);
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
    console.error(`held-out-seal: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
