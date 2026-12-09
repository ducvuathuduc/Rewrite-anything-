/**
 * Secret_Scan history allowlist (task 34.1, Owner decision of 2026-12-09).
 *
 * `docs/secret-scan-allowlist.json` lists known fake values that old commits
 * hold (for example a planted test value that the current tree now builds at
 * runtime). Each entry names the file path and the SHA-256 of the exact
 * matched value, never the value itself.
 *
 * Rules (enforced by secret-scan.ts and here):
 *   - the allowlist applies to `--history` findings only; tree, staged,
 *     --paths and --commit scans ignore it;
 *   - it suppresses only key *pattern* findings, never an exact key-value
 *     finding ("<NAME> value"), so a real key read from the environment or
 *     `.env` can never be allowlisted;
 *   - a finding is suppressed only when its path equals the entry path and
 *     the SHA-256 of every pattern match on that line equals an entry hash for
 *     that path; a different value on the same path is still reported;
 *   - an entry whose hash equals the SHA-256 of a real key value, or of a
 *     substring of one that a pattern could match, is rejected (exit 2).
 *
 * File format: a JSON array of
 *   { "sha256": "<64 lowercase hex>", "path": "<repo-relative, />",
 *     "reason": "...", "approvedBy": "...", "date": "YYYY-MM-DD" }
 * Unknown fields are rejected, so the file cannot carry a plaintext value.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export const ALLOWLIST_REL_PATH = "docs/secret-scan-allowlist.json";

export interface AllowlistEntry {
  sha256: string;
  path: string;
  reason: string;
  approvedBy: string;
  date: string;
}

export class AllowlistError extends Error {}

const FIELDS = ["sha256", "path", "reason", "approvedBy", "date"] as const;

export function sha256Hex(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

/** Validates parsed JSON as an allowlist. Throws AllowlistError naming the
 *  entry index and field; never echoes a field value. */
export function parseAllowlist(data: unknown): AllowlistEntry[] {
  if (!Array.isArray(data)) throw new AllowlistError("allowlist must be a JSON array");
  return data.map((e, i) => {
    if (typeof e !== "object" || e === null || Array.isArray(e)) throw new AllowlistError(`entry ${i} is not an object`);
    const rec = e as Record<string, unknown>;
    for (const k of Object.keys(rec)) {
      if (!(FIELDS as readonly string[]).includes(k)) throw new AllowlistError(`entry ${i} has unknown field "${k}"`);
    }
    for (const k of FIELDS) {
      if (typeof rec[k] !== "string" || (rec[k] as string).trim() === "") throw new AllowlistError(`entry ${i} needs a non-empty string "${k}"`);
    }
    const entry = rec as unknown as AllowlistEntry;
    if (!/^[0-9a-f]{64}$/.test(entry.sha256)) throw new AllowlistError(`entry ${i} "sha256" must be 64 lowercase hex characters`);
    if (entry.path.includes("\\") || entry.path.startsWith("/") || entry.path.split("/").includes("..")) {
      throw new AllowlistError(`entry ${i} "path" must be repo-relative with "/" separators`);
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(entry.date)) throw new AllowlistError(`entry ${i} "date" must be YYYY-MM-DD`);
    return entry;
  });
}

/** Reads `<root>/docs/secret-scan-allowlist.json`; a missing file is an empty
 *  allowlist. */
export function loadAllowlist(root: string): AllowlistEntry[] {
  const p = join(root, ALLOWLIST_REL_PATH);
  if (!existsSync(p)) return [];
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(p, "utf8"));
  } catch (e) {
    throw new AllowlistError(`cannot read ${ALLOWLIST_REL_PATH}: ${e instanceof SyntaxError ? "invalid JSON" : ((e as NodeJS.ErrnoException).code ?? "error")}`);
  }
  return parseAllowlist(data);
}

/** Rejects any entry whose hash equals the hash of a real key value or of a
 *  substring of one (a pattern match inside a real key). */
export function assertNoRealKeyEntries(entries: readonly AllowlistEntry[], keyValues: readonly string[]): void {
  if (entries.length === 0) return;
  const hashes = new Set(entries.map((e) => e.sha256));
  for (const v of keyValues) {
    if (v === "") continue;
    // A pattern needs at least 20 value characters, so only substrings of
    // that length or more can be a pattern match taken from a real key.
    for (let i = 0; i < v.length; i++) {
      for (let j = v.length; j - i >= Math.min(20, v.length); j--) {
        if (hashes.has(sha256Hex(v.slice(i, j)))) {
          throw new AllowlistError(`${ALLOWLIST_REL_PATH} holds the hash of a real key value; real keys can never be allowlisted`);
        }
      }
    }
  }
}

/** The matched value of every non-overlapping match of `re` in `line`: the
 *  trailing run of key characters `[A-Za-z0-9._-]` of the match. For the key
 *  assignment pattern that is the assigned value (after `=`, `:` or a quote);
 *  for `sk-`/`fw_` it is the whole token; for `Bearer` the token after it. */
export function matchedValues(re: RegExp, line: string): string[] {
  const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : re.flags + "g");
  const out: string[] = [];
  for (const m of line.matchAll(g)) out.push(/[A-Za-z0-9._-]*$/.exec(m[0])![0]);
  return out;
}

/** True when the line's pattern finding at `path` is allowlisted: at least one
 *  match, and every matched value's hash is listed for that path. */
export function isAllowlisted(entries: readonly AllowlistEntry[], path: string, re: RegExp, line: string): boolean {
  if (entries.length === 0) return false;
  const forPath = new Set(entries.filter((e) => e.path === path).map((e) => e.sha256));
  if (forPath.size === 0) return false;
  const values = matchedValues(re, line);
  return values.length > 0 && values.every((v) => forPath.has(sha256Hex(v)));
}
