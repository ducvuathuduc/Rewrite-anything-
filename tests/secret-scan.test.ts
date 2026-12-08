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
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { PATTERN_CHECKS } from "../scripts/secret-scan.js";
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
