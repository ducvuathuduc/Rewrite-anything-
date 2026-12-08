/**
 * Verifier verdict with the Stub_Gate — Requirements 6.5, 6.6.
 * A failed gate fails the overall verdict while the build result and the
 * test numbers stay as measured; the report lines name every marker hit
 * and copied answer. No network, no Go toolchain, no LLM.
 */
import { describe, expect, it } from "vitest";
import { verifierReportLines } from "../src/run.js";
import type { RunResult, Verdict } from "../src/types.js";
import { runStubGate } from "../src/verifier/stub-gate.js";
import { stubGateLines, verdictPassed } from "../src/verifier/index.js";

const TS_SOURCE = `export function addDays(date: Date, amount: number): Date {
  return new Date(date.getTime() + amount * 86400000);
}
`;

const TS_TEST = `import { addDays } from "./index.ts";

it("adds days", () => {
  expect(addDays(new Date(1986, 3, 7), 0)).toBe('Monday, April 7th, 1986');
});
`;

const STUBBED_GO = `package datefns

// TODO: leap years
func AddDays(days int) int {
	return days
}
`;

const CLEAN_GO = `package datefns

func AddDays(days int) int {
	return days
}
`;

const COPIED_GO = `package datefns

func AddDays(days int) string {
	return "Monday, April 7th, 1986"
}
`;

const CLEAN_TEST = "package datefns\n";

function gate(goCode: string) {
  return runStubGate({ functionName: "addDays", goCode, goTest: CLEAN_TEST, tsSource: TS_SOURCE, tsTest: TS_TEST });
}

const baseVerdict: Verdict = {
  functionName: "addDays",
  build: "pass",
  testsPassed: 5,
  testsTotal: 5,
  failingCases: [],
  durationMs: 1,
  arm: "without-sie",
  repairsUsed: 0,
  buildLog: "",
  testLog: "",
};

function runResult(v: Verdict): RunResult {
  return { runId: "r", functionName: "addDays", arm: "without-sie", status: "fail", verdict: v };
}

describe("verdictPassed (Requirement 6.5)", () => {
  it("a failed Stub_Gate fails the verdict; build and test numbers stay as measured", () => {
    const failing = gate(STUBBED_GO);
    expect(failing).toEqual({
      passed: false,
      markerHits: [{ marker: "TODO", file: "addDays.go", line: 3 }],
      copiedAnswers: [],
    });
    const verdict: Verdict = { ...baseVerdict, stubGate: failing };
    expect(verdictPassed(verdict)).toBe(false);
    expect(verdict.build).toBe("pass");
    expect(verdict.testsPassed).toBe(5);
    expect(verdict.testsTotal).toBe(5);
  });

  it("a passing gate or no gate at all passes", () => {
    expect(verdictPassed({ ...baseVerdict, stubGate: gate(CLEAN_GO) })).toBe(true);
    expect(verdictPassed(baseVerdict)).toBe(true);
  });

  it("build fail, 4 of 5, or 0 of 0 fails even with a passing gate", () => {
    const passing = gate(CLEAN_GO);
    expect(verdictPassed({ ...baseVerdict, build: "fail", stubGate: passing })).toBe(false);
    expect(verdictPassed({ ...baseVerdict, testsPassed: 4, stubGate: passing })).toBe(false);
    expect(verdictPassed({ ...baseVerdict, testsPassed: 0, testsTotal: 0, stubGate: passing })).toBe(false);
  });
});

describe("verifierReportLines with the Stub_Gate (Requirements 6.5, 6.6)", () => {
  it("lists a failed gate after the Go test cases line", () => {
    expect(verifierReportLines(runResult({ ...baseVerdict, stubGate: gate(STUBBED_GO) }))).toEqual([
      "- Compile: pass",
      "- Go test cases: 5 passed of 5 ported",
      "- Stub gate: failed (1 placeholder markers, 0 copied test answers)",
      "  - marker TODO in addDays.go line 3",
    ]);
  });

  it("lists a passing gate", () => {
    expect(verifierReportLines(runResult({ ...baseVerdict, stubGate: gate(CLEAN_GO) }))).toEqual([
      "- Compile: pass",
      "- Go test cases: 5 passed of 5 ported",
      "- Stub gate: passed",
    ]);
  });
});

describe("stubGateLines copied answers", () => {
  it("names the copied test answer and its line", () => {
    const g = gate(COPIED_GO);
    expect(g.passed).toBe(false);
    expect(stubGateLines("addDays", g)).toEqual([
      "- Stub gate: failed (0 placeholder markers, 1 copied test answers)",
      "  - copied test answer \"Monday, April 7th, 1986\" in addDays.go line 4",
    ]);
  });
});
