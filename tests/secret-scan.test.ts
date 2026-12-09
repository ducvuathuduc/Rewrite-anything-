/**
 * Secret_Scan fixture tests (task 2.4; Requirements 15.5, 15.8, 15.10; the
 * Trace_File pair is task 5.5, Requirement 32.9).
 *
 * Runs scripts/secret-scan.ts as a child process (through the tsx loader, so
 * the test does not depend on a fresh `dist-scripts/` build) with
 * `--no-dotenv`, so the Owner's real `.env` is never read. Key values reach
 * the child only through its env and are obviously fake: they match none of
 * the scanner's key patterns, so these tests exercise the exact-value check.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { PATTERN_CHECKS } from "../scripts/secret-scan.js";
import { ALLOWLIST_REL_PATH, isAllowlisted, parseAllowlist } from "../scripts/lib/secret-allowlist.js";
import { KEY_ENV_NAMES } from "../src/config.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = "scripts/secret-scan.ts";
const PLANTED = "tests/fixtures/secret-scan/planted.txt";
const CLEAN = "tests/fixtures/secret-scan/clean.txt";
// Trace_File fixture pair (task 5.5; Requirement 32.9). Both are valid Trace_Files
// (tests/engine/trace-codec.test.ts parses them); the planted one holds the fake
// value in the captured stdout of the entry on line 3.
const TRACE_PLANTED = "tests/fixtures/secret-scan/trace-planted.jsonl";
const TRACE_CLEAN = "tests/fixtures/secret-scan/trace-clean.jsonl";

const FAKE_SIE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
const FAKE_FW = "FAKE_FW_VALUE_FOR_TEST_ONLY_9c2e";

type Keys = Partial<Record<(typeof KEY_ENV_NAMES)[number], string>>;

function scan(paths: string[], keys: Keys): { status: number | null; stdout: string; stderr: string } {
  // Start from the parent env with every key variable removed, so a real key
  // set in the developer's shell never reaches the child.
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of KEY_ENV_NAMES) delete env[name];
  Object.assign(env, keys);
  const r = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, "--paths", ...paths, "--no-dotenv"], {
    cwd: REPO_ROOT,
    env,
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
  });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

/** Every substring of `value` with length >= 8 (checking the length-8 ones
 *  covers the longer ones, which contain them). */
function substrings8(value: string): string[] {
  const out: string[] = [];
  for (let i = 0; i + 8 <= value.length; i++) out.push(value.slice(i, i + 8));
  return out;
}

function expectNoValueLeak(output: string): void {
  for (const v of [FAKE_SIE, FAKE_FW]) {
    for (const s of substrings8(v)) expect(output, `output contains "${s}"`).not.toContain(s);
  }
}

describe("Secret_Scan fixtures", () => {
  it("uses fake values that match no key pattern, so only the exact-value check can fire", () => {
    for (const v of [FAKE_SIE, FAKE_FW]) {
      for (const p of PATTERN_CHECKS) expect(p.js.test(v), `${p.name} matches ${v}`).toBe(false);
    }
  });

  it("reports planted.txt by path and line 3, exits 1 and never prints the value", { timeout: 60_000 }, () => {
    const r = scan([PLANTED], { SIE_API_KEY: FAKE_SIE, FIREWORKS_API_KEY: FAKE_FW });
    expect(r.status).toBe(1);
    expect(r.stdout.split(/\r?\n/).filter((l) => l !== "")).toEqual([`worktree:${PLANTED}:3: SIE_API_KEY value`]);
    expectNoValueLeak(r.stdout + r.stderr);
  });

  it("exits 0 on clean.txt when every check ran", { timeout: 60_000 }, () => {
    const r = scan([CLEAN], { SIE_API_KEY: FAKE_SIE, FIREWORKS_API_KEY: FAKE_FW });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("clean: 0 matches, every check ran");
    expectNoValueLeak(r.stdout + r.stderr);
  });

  it("exits 2 and names SIE_API_KEY as a check not run when SIE_API_KEY is unset", { timeout: 60_000 }, () => {
    const r = scan([CLEAN], { FIREWORKS_API_KEY: FAKE_FW });
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(/check not run: SIE_API_KEY value/);
    expect(r.stderr).toContain("INCOMPLETE");
    expect(r.stderr).not.toContain("clean: 0 matches");
    expectNoValueLeak(r.stdout + r.stderr);
  });

  it("reports trace-planted.jsonl (a Trace_File) by path and line 3, exits 1 and never prints the value", { timeout: 60_000 }, () => {
    const r = scan([TRACE_PLANTED], { SIE_API_KEY: FAKE_SIE, FIREWORKS_API_KEY: FAKE_FW });
    expect(r.status).toBe(1);
    expect(r.stdout.split(/\r?\n/).filter((l) => l !== "")).toEqual([`worktree:${TRACE_PLANTED}:3: SIE_API_KEY value`]);
    expectNoValueLeak(r.stdout + r.stderr);
  });

  it("exits 0 on trace-clean.jsonl (a redacted Trace_File) when every check ran", { timeout: 60_000 }, () => {
    const r = scan([TRACE_CLEAN], { SIE_API_KEY: FAKE_SIE, FIREWORKS_API_KEY: FAKE_FW });
    expect(r.status).toBe(0);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain("clean: 0 matches, every check ran");
    expectNoValueLeak(r.stdout + r.stderr);
  });

  it("exits 1 on a match even when another key's check did not run", { timeout: 60_000 }, () => {
    const r = scan([PLANTED], { SIE_API_KEY: FAKE_SIE });
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(`worktree:${PLANTED}:3: SIE_API_KEY value`);
    expect(r.stderr).toMatch(/check not run: FIREWORKS_API_KEY value/);
    expectNoValueLeak(r.stdout + r.stderr);
  });
});

// ---------------------------------------------------------------------------
// History allowlist (task 34.1, Owner decision 2026-12-09)
// ---------------------------------------------------------------------------

const TSX_LOADER = pathToFileURL(resolve(REPO_ROOT, "node_modules/tsx/dist/loader.mjs")).href;
const SCRIPT_ABS = resolve(REPO_ROOT, SCRIPT);
const ALLOWED_PATH = "tests/engine/engine-run.test.ts";
// Built at runtime so no source line in this repo matches a key pattern.
const KEY_NAME = ["SIE", "API", "KEY"].join("_");
const FAKE_HIST = ["planted", "history", "fake", "value", "0042"].join("-");
const FAKE_OTHER = ["another", "history", "fake", "value", "0077"].join("-");
const sha = (v: string) => createHash("sha256").update(v, "utf8").digest("hex");
const assignLine = (v: string) => `const envText = "${KEY_NAME}=${v}";\n`;

const tmpRepos: string[] = [];
afterEach(() => {
  for (const d of tmpRepos.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): void {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
}

function write(root: string, rel: string, text: string): void {
  mkdirSync(dirname(join(root, rel)), { recursive: true });
  writeFileSync(join(root, rel), text);
}

/** A temp repo with one commit holding `files`, then a second commit that
 *  removes them (so only history holds the value), plus an allowlist. */
function historyRepo(files: Record<string, string>, allowlist: unknown): string {
  const root = mkdtempSync(join(tmpdir(), "secret-scan-hist-"));
  tmpRepos.push(root);
  git(root, ["init", "-q", "-b", "main"]);
  write(root, ".gitignore", ".env\n");
  for (const [rel, text] of Object.entries(files)) write(root, rel, text);
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "--no-verify", "-m", "planted"]);
  for (const rel of Object.keys(files)) rmSync(join(root, rel));
  write(root, ALLOWLIST_REL_PATH, JSON.stringify(allowlist, null, 2));
  git(root, ["add", "-A"]);
  git(root, ["commit", "-q", "--no-verify", "-m", "clean tree"]);
  return root;
}

function entry(value: string, path = ALLOWED_PATH): Record<string, string> {
  return { sha256: sha(value), path, reason: "test fake", approvedBy: "Owner", date: "2026-12-09" };
}

function scanIn(cwd: string, args: string[]): { status: number | null; stdout: string; stderr: string } {
  const env: NodeJS.ProcessEnv = { ...process.env };
  for (const name of KEY_ENV_NAMES) delete env[name];
  Object.assign(env, { SIE_API_KEY: FAKE_SIE, FIREWORKS_API_KEY: FAKE_FW });
  const r = spawnSync(process.execPath, ["--import", TSX_LOADER, SCRIPT_ABS, ...args, "--no-dotenv"], {
    cwd,
    env,
    encoding: "utf8",
    timeout: 60_000,
    windowsHide: true,
  });
  if (r.error) throw r.error;
  return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function expectNoLeak(output: string, values: string[]): void {
  for (const v of values) for (const s of substrings8(v)) expect(output, `output contains "${s}"`).not.toContain(s);
}

describe("Secret_Scan history allowlist", () => {
  it("the committed allowlist is valid, holds hashes only, and only lists pattern-shaped fakes", () => {
    const text = readFileSync(resolve(REPO_ROOT, ALLOWLIST_REL_PATH), "utf8");
    const entries = parseAllowlist(JSON.parse(text));
    expect(entries.length).toBeGreaterThan(0);
    for (const e of entries) {
      expect(e.approvedBy).toBe("Owner");
      expect(Object.keys(e).sort()).toEqual(["approvedBy", "date", "path", "reason", "sha256"]);
    }
    // The known fake of commit 1b79eab, rebuilt at runtime, is the listed value.
    const known = ["planted", "secret", "value", "123"].join("-");
    const keyAssign = PATTERN_CHECKS.find((p) => p.name === "pattern key assignment")!;
    expect(isAllowlisted(entries, ALLOWED_PATH, keyAssign.js, `"${KEY_NAME}=${known}\\n"`)).toBe(true);
    expect(text).not.toContain(known);
  });

  it("rejects an entry with an extra field (no plaintext can ride along)", () => {
    expect(() => parseAllowlist([{ ...entry(FAKE_HIST), value: "x" }])).toThrow(/unknown field "value"/);
    expect(() => parseAllowlist([{ ...entry(FAKE_HIST), sha256: "ABC" }])).toThrow(/64 lowercase hex/);
  });

  it("--history suppresses the allowlisted value at the allowlisted path and prints the count and path", { timeout: 60_000 }, () => {
    const root = historyRepo({ [ALLOWED_PATH]: assignLine(FAKE_HIST) }, [entry(FAKE_HIST)]);
    const r = scanIn(root, ["--history"]);
    expect(r.stdout).toBe("");
    expect(r.status).toBe(0);
    expect(r.stderr).toContain(`history allowlist ${ALLOWLIST_REL_PATH} (1 entry): 1 history match(es) suppressed`);
    expectNoLeak(r.stdout + r.stderr, [FAKE_HIST, FAKE_SIE, FAKE_FW]);
  });

  it("--history still reports a different value at the allowlisted path", { timeout: 60_000 }, () => {
    const root = historyRepo({ [ALLOWED_PATH]: assignLine(FAKE_OTHER) }, [entry(FAKE_HIST)]);
    const r = scanIn(root, ["--history"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toMatch(new RegExp(`^[0-9a-f]{40}:${ALLOWED_PATH}:1: pattern key assignment`, "m"));
    expect(r.stderr).toContain("0 history match(es) suppressed");
    expectNoLeak(r.stdout + r.stderr, [FAKE_HIST, FAKE_OTHER]);
  });

  it("--history still reports the allowlisted value at another path, and a line with one listed and one unlisted value", { timeout: 60_000 }, () => {
    const root = historyRepo(
      {
        "src/other.ts": assignLine(FAKE_HIST),
        [ALLOWED_PATH]: `const a = "${KEY_NAME}=${FAKE_HIST}", b = "${KEY_NAME}=${FAKE_OTHER}";\n`,
      },
      [entry(FAKE_HIST)],
    );
    const r = scanIn(root, ["--history"]);
    expect(r.status).toBe(1);
    expect(r.stdout).toContain(":src/other.ts:1: pattern key assignment");
    expect(r.stdout).toContain(`:${ALLOWED_PATH}:1: pattern key assignment`);
    expectNoLeak(r.stdout + r.stderr, [FAKE_HIST, FAKE_OTHER]);
  });

  it("tree and staged scans ignore the allowlist", { timeout: 60_000 }, () => {
    const root = historyRepo({}, [entry(FAKE_HIST)]);
    write(root, ALLOWED_PATH, assignLine(FAKE_HIST));
    git(root, ["add", ALLOWED_PATH]);
    const staged = scanIn(root, ["--staged"]);
    expect(staged.status).toBe(1);
    expect(staged.stdout).toContain(`staged:${ALLOWED_PATH}:1: pattern key assignment`);
    expect(staged.stderr).not.toContain("suppressed");
    const all = scanIn(root, []); // tracked tree + staged + history
    expect(all.status).toBe(1);
    expect(all.stdout).toContain(`worktree:${ALLOWED_PATH}:1: pattern key assignment`);
    expect(all.stdout).toContain(`staged:${ALLOWED_PATH}:1: pattern key assignment`);
    expectNoLeak(staged.stdout + staged.stderr + all.stdout + all.stderr, [FAKE_HIST]);
  });

  it("refuses (exit 2) an allowlist entry that hashes a real key value", { timeout: 60_000 }, () => {
    const root = historyRepo({ [ALLOWED_PATH]: `const k = "${FAKE_SIE}";\n` }, [entry(FAKE_SIE)]);
    const r = scanIn(root, ["--history"]);
    expect(r.status).toBe(2);
    expect(r.stderr).toContain("real keys can never be allowlisted");
    expectNoLeak(r.stdout + r.stderr, [FAKE_SIE, FAKE_FW]);
  });
});
