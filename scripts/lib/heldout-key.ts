/**
 * Where the scripts find the Held_Out_Trace vault key (task 23.4): the
 * TWINPORT_HELDOUT_KEY environment variable, else the gitignored `.env` of the
 * main checkout (the worktree's own `.env` first, when it has one). Never log,
 * print or write a value returned from here.
 */
import { spawnSync } from "node:child_process";
import { dirname, join, resolve } from "node:path";
import { HELDOUT_KEY_ENV, parseHeldOutKey, readEnvFileValue } from "../../src/bench/held-out-vault.js";

/** The main checkout's root: the parent of the common git directory (the same for every worktree). */
export function mainCheckoutRoot(repoRoot: string): string {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: repoRoot, encoding: "utf8", windowsHide: true, timeout: 30_000 });
  const dir = (r.stdout ?? "").trim();
  if (r.status !== 0 || dir === "") return repoRoot;
  return dirname(resolve(dir));
}

/** `.env` files searched for the key, in order. */
export function envFileCandidates(repoRoot: string): string[] {
  const main = join(mainCheckoutRoot(repoRoot), ".env");
  const own = join(repoRoot, ".env");
  return resolve(own).toLowerCase() === resolve(main).toLowerCase() ? [main] : [own, main];
}

export interface FoundKey {
  key: Buffer;
  /** "environment" or the `.env` path; safe to print. */
  source: string;
}

/** The vault key, or undefined when none is configured; throws (without the value) when one is malformed. */
export function findHeldOutKey(repoRoot: string, env: NodeJS.ProcessEnv = process.env): FoundKey | undefined {
  const v = (env[HELDOUT_KEY_ENV] ?? "").trim();
  if (v !== "") return { key: parseHeldOutKey(v), source: "environment" };
  for (const file of envFileCandidates(repoRoot)) {
    const fromFile = readEnvFileValue(file, HELDOUT_KEY_ENV);
    if (fromFile !== undefined && fromFile !== "") return { key: parseHeldOutKey(fromFile), source: file };
  }
  return undefined;
}
