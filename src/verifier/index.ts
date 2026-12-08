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
  skippingCases: string[];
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
  const skippingCases: string[] = [];
  let skipped = 0;
  for (const e of leaves) {
    if (e.status === "PASS") passingCases.push(e.name);
    else if (e.status === "FAIL") failingCases.push(e.name);
    else {
      skipped += 1;
      skippingCases.push(e.name);
    }
  }
  return { passed: passingCases.length, failed: failingCases.length, skipped, failingCases, passingCases, skippingCases };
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

/** Potemkin/stub gate — static checks on the generated Go code and tests.
 *  A port can compile and pass its own tests while being fake: the model
 *  writes both the code and the tests, so it can return constants and
 *  assert them. This gate catches the cheap fakes deterministically (no
 *  LLM, no test run — it reads the code):
 *  - panic()/TODO/"not implemented"/process-exit in the implementation;
 *  - an exported function that ignores ALL its inputs (a constant return);
 *  - a test file with no Test function, or with tests but no assertion.
 *  Returns a list of findings; empty means the port looks genuine. The
 *  unused-input rule skips options-only parameters and zero-arg functions. */
export function detectPotemkin(code: string, tests: string): string[] {
  const findings: string[] = [];
  if (/panic\s*\(/.test(code)) findings.push("implementation calls panic()");
  if (/not implemented/i.test(code)) findings.push("implementation says 'not implemented'");
  if (/\b(TODO|FIXME|XXX)\b/.test(code)) findings.push("implementation contains a TODO/FIXME/XXX marker");
  if (/\b(os\.Exit|log\.Fatal)\b/.test(code)) findings.push("implementation exits the process (os.Exit/log.Fatal)");

  for (const m of code.matchAll(/func\s+(?:\([^)]*\)\s*)?([A-Z][A-Za-z0-9_]*)\s*\(([^)]*)\)/g)) {
    const name = m[1];
    const paramNames = m[2]
      .split(",")
      .map((p) => p.trim().split(/\s+/)[0])
      .filter((n) => n !== "" && n !== "_" && !/^(options?|opts)$/i.test(n));
    if (paramNames.length === 0) continue;
    const after = code.slice((m.index ?? 0) + m[0].length);
    const nextFunc = after.search(/\nfunc\s/);
    const body = nextFunc === -1 ? after : after.slice(0, nextFunc);
    const unused = paramNames.filter((p) => !new RegExp(`\\b${p}\\b`).test(body));
    if (unused.length === paramNames.length) {
      findings.push(`${name} ignores all its inputs (${unused.join(", ")}) — constant return, stub`);
    }
  }

  const hasTests = /func\s+Test[A-Z]/.test(tests);
  const hasAssertion = /\bt\.(Errorf?|Fatalf?)\b|require\.|assert\.|\bif\b[^{]*(!=|==)/.test(tests);
  if (!hasTests) findings.push("test file defines no Test function");
  else if (!hasAssertion) findings.push("test file has no assertion (no t.Error/t.Fatal/require/assert/comparison)");

  return findings;
}

/** JS-only features that legitimately cannot be ported (a skip naming one
 *  of these is a DOCUMENTED skip, not a hole): cross-realm/iframe
 *  objects, instanceof/type-guard assertions, custom locales, TZDate,
 *  Intl, Symbol/Proxy, browser/DOM APIs. A skip whose reason names none
 *  of these is undocumented — the case is presumed portable and the run
 *  fails (the isValid invalid-date skip, "Go has no Invalid Date value",
 *  was wrong: the port's `any` input represents invalid dates fine). */
export const JS_ONLY_SKIP_PATTERN = /iframe|instanceof|type[- ]guard|custom locale|tzdate|intl\.|symbol|proxy|browser|\bdom\b|window\.|document\./i;

/** All skip reasons in a Go test file: `t.Skip("...")` calls and table
 *  `skip: "..."` entries, in file order. */
export function extractSkipReasons(testText: string): string[] {
  const reasons: string[] = [];
  for (const m of testText.matchAll(/t\.Skip\(\s*"([^"]+)"\s*\)/g)) reasons.push(m[1]);
  for (const m of testText.matchAll(/\bskip:\s*"([^"]+)"/g)) reasons.push(m[1]);
  return reasons;
}

/** Split skipped subtests into documented (reason names a JS-only
 *  feature) and undocumented, pairing skips to reasons in order (table
 *  order is run order for the generated table tests). */
export function splitDocumentedSkips(skippedNames: string[], reasons: string[]): { documented: string[]; undocumented: string[] } {
  const documented: string[] = [];
  const undocumented: string[] = [];
  skippedNames.forEach((name, i) => {
    if (i < reasons.length && JS_ONLY_SKIP_PATTERN.test(reasons[i])) documented.push(name);
    else undocumented.push(name);
  });
  return { documented, undocumented };
}

export interface VerifyOptions {
  goBin?: string;
  arm?: Arm;
  repairsUsed?: number;
  /** TS test source for the behaviour diff; when omitted the diff is skipped. */
  tsTestText?: string;
  goTestText?: string;
  /** Generated implementation source for the Potemkin gate. */
  goCodeText?: string;
}

export async function verify(goModuleDir: string, functionName: string, opts: VerifyOptions = {}): Promise<Verdict> {
  const goBin = opts.goBin ?? "go";
  const started = Date.now();

  const build = await runCommand(goBin, ["build", "./..."], goModuleDir);
  const buildLog = build.stdout + build.stderr;
  const buildPass = build.exitCode === 0;

  let testLog = "";
  let parsed: GoTestParse = { passed: 0, failed: 0, skipped: 0, failingCases: [], passingCases: [], skippingCases: [] };
  let testsTotal = 0;
  if (buildPass) {
    const test = await runCommand(goBin, ["test", "./...", "-v"], goModuleDir);
    testLog = test.stdout + test.stderr;
    parsed = parseGoTestVerbose(testLog);
    testsTotal = parsed.passed + parsed.failed;
  }

  const failingCases = [...parsed.failingCases];
  // A skipped case is an unproven case, not a pass — UNLESS the skip is
  // documented with a reason naming a JS-only feature (isDate's iframe
  // cases). Undocumented skips fail the run and trigger a repair; the
  // split-generation isValid run (run-mxe17m3z-85a7f2: 4/4 "passed" with
  // 1 skipped) is what exposed the hole.
  const { documented: documentedSkips, undocumented: undocumentedSkips } =
    opts.goTestText !== undefined
      ? splitDocumentedSkips(parsed.skippingCases, extractSkipReasons(opts.goTestText))
      : { documented: [] as string[], undocumented: parsed.skippingCases };
  for (const s of undocumentedSkips) failingCases.push(`skipped: ${s}`);
  for (const s of documentedSkips) failingCases.push(`skipped-documented: ${s}`);
  if (opts.tsTestText !== undefined && opts.goTestText !== undefined) {
    const missing = compareCaseLists(extractTsCaseNames(opts.tsTestText), extractGoCaseNames(opts.goTestText));
    for (const m of missing) {
      failingCases.push(`missing-case: ${m}`);
    }
  }

  // Potemkin gate: runs even when build + tests pass — a stub can pass
  // its own tests. Findings fail the run (the runner checks them).
  const potemkinFindings =
    opts.goCodeText !== undefined && opts.goTestText !== undefined ? detectPotemkin(opts.goCodeText, opts.goTestText) : [];
  for (const f of potemkinFindings) failingCases.push(`potemkin: ${f}`);

  return {
    functionName,
    build: buildPass ? "pass" : "fail",
    testsPassed: parsed.passed,
    testsTotal,
    testsSkipped: parsed.skipped,
    skippedDocumented: documentedSkips,
    failingCases,
    potemkinFindings,
    durationMs: Date.now() - started,
    arm: opts.arm ?? "with-sie",
    repairsUsed: opts.repairsUsed ?? 0,
    buildLog,
    testLog,
  };
}
