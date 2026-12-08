/**
 * Verifier — proves the port works. It runs commands and reads exit codes.
 * It never reads model text as proof.
 *
 * Per function: (a) `go build ./...` in the sandbox module;
 * (b) `go test ./... -v` in the sandbox module; (c) behaviour diff:
 * TS test case names vs Go table-test case names, with the missing ones
 * named. Output is a Verdict with the raw command logs saved to disk by
 * the caller. No LLM in this module.
 */
import { execFile } from "node:child_process";
import type { Arm, Verdict } from "../types.js";
import { runStubGate } from "./stub-gate.js";
import type { StubGateResult } from "./stub-gate.js";

export interface RunCommandResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function runCommand(
  command: string,
  args: string[],
  cwd: string,
  timeoutMs = 120_000,
): Promise<RunCommandResult> {
  return new Promise((resolve) => {
    execFile(command, args, { cwd, timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024 }, (err, stdout, stderr) => {
      resolve({
        exitCode: err ? (typeof err.code === "number" ? err.code : 1) : 0,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
      });
    });
  });
}

export interface GoTestParse {
  passed: number;
  failed: number;
  skipped: number;
  failingCases: string[];
  passingCases: string[];
}

/** Parse `go test -v` output. Counts --- PASS / --- FAIL / --- SKIP lines.
 *  A parent test line (e.g. `--- FAIL: TestIsValid`) is excluded when its
 *  subtests (`TestIsValid/...`) are present, so each test is counted once. */
export function parseGoTestVerbose(output: string): GoTestParse {
  const entries: { status: string; name: string }[] = [];
  for (const line of output.split("\n")) {
    const m = line.match(/^\s*--- (PASS|FAIL|SKIP):\s+(\S+)/);
    if (!m) continue;
    entries.push({ status: m[1], name: m[2] });
  }
  const names = new Set(entries.map((e) => e.name));
  const isParent = (name: string) => [...names].some((n) => n !== name && n.startsWith(name + "/"));
  const leaves = entries.filter((e) => !isParent(e.name));
  const passingCases: string[] = [];
  const failingCases: string[] = [];
  let skipped = 0;
  for (const e of leaves) {
    if (e.status === "PASS") passingCases.push(e.name);
    else if (e.status === "FAIL") failingCases.push(e.name);
    else skipped += 1;
  }
  return { passed: passingCases.length, failed: failingCases.length, skipped, failingCases, passingCases };
}

/** TS test case names from `it("...")` / `test("...")` / `describe("...")`. */
export function extractTsCaseNames(testText: string): string[] {
  const names: string[] = [];
  for (const m of testText.matchAll(/\b(?:it|test)\s*\(\s*["'`]([^"'`]+)["'`]/g)) {
    names.push(m[1]);
  }
  return names;
}

/** Go table-test case names from `name: "..."` entries and t.Run("..."). */
export function extractGoCaseNames(testText: string): string[] {
  const names: string[] = [];
  for (const m of testText.matchAll(/\bname:\s*["'`]([^"'`]+)["'`]/g)) names.push(m[1]);
  for (const m of testText.matchAll(/\bt\.Run\(\s*["'`]([^"'`]+)["'`]/g)) names.push(m[1]);
  return [...new Set(names)];
}

/** TS cases with no Go table entry, by name. Empty means full coverage. */
export function compareCaseLists(tsCases: string[], goCases: string[]): string[] {
  const go = new Set(goCases.map((c) => c.toLowerCase()));
  return tsCases.filter((c) => !go.has(c.toLowerCase()));
}

export interface VerifyOptions {
  goBin?: string;
  arm?: Arm;
  repairsUsed?: number;
  /** TS test source for the behaviour diff; when omitted the diff is skipped. */
  tsTestText?: string;
  goTestText?: string;
  /** Texts for the Stub_Gate; when present the gate runs and its result lands in the verdict. */
  stubGate?: { goCode: string; goTest: string; tsSource: string; tsTest: string };
}

export async function verify(goModuleDir: string, functionName: string, opts: VerifyOptions = {}): Promise<Verdict> {
  const goBin = opts.goBin ?? "go";
  const started = Date.now();

  const build = await runCommand(goBin, ["build", "./..."], goModuleDir);
  const buildLog = build.stdout + build.stderr;
  const buildPass = build.exitCode === 0;

  let testLog = "";
  let parsed: GoTestParse = { passed: 0, failed: 0, skipped: 0, failingCases: [], passingCases: [] };
  let testsTotal = 0;
  if (buildPass) {
    const test = await runCommand(goBin, ["test", "./...", "-v"], goModuleDir);
    testLog = test.stdout + test.stderr;
    parsed = parseGoTestVerbose(testLog);
    testsTotal = parsed.passed + parsed.failed;
  }

  const failingCases = [...parsed.failingCases];
  if (opts.tsTestText !== undefined && opts.goTestText !== undefined) {
    const missing = compareCaseLists(extractTsCaseNames(opts.tsTestText), extractGoCaseNames(opts.goTestText));
    for (const m of missing) {
      failingCases.push(`missing-case: ${m}`);
    }
  }

  const verdict: Verdict = {
    functionName,
    build: buildPass ? "pass" : "fail",
    testsPassed: parsed.passed,
    testsTotal,
    failingCases,
    durationMs: Date.now() - started,
    arm: opts.arm ?? "with-sie",
    repairsUsed: opts.repairsUsed ?? 0,
    buildLog,
    testLog,
  };
  // The gate runs on the generated texts whether or not the build passed;
  // it never changes the measured build and test numbers.
  if (opts.stubGate) {
    verdict.stubGate = runStubGate({ functionName, ...opts.stubGate });
  }
  return verdict;
}

/** Overall pass = build pass, every ported test passes, and the Stub_Gate
 *  passed when it ran (Requirement 6.5). */
export function verdictPassed(v: Verdict): boolean {
  return v.build === "pass" && v.testsTotal > 0 && v.testsPassed === v.testsTotal && (v.stubGate === undefined || v.stubGate.passed);
}

/** Run-report lines for the Stub_Gate: one line when it passed, or the
 *  marker hits and copied answers in the order the gate returned them. */
export function stubGateLines(functionName: string, g: StubGateResult): string[] {
  if (g.passed) return ["- Stub gate: passed"];
  return [
    `- Stub gate: failed (${g.markerHits.length} placeholder markers, ${g.copiedAnswers.length} copied test answers)`,
    ...g.markerHits.map((h) => `  - marker ${h.marker} in ${h.file} line ${h.line}`),
    ...g.copiedAnswers.map((c) => `  - copied test answer "${c.text}" in ${functionName}.go line ${c.line}`),
  ];
}
