/**
 * Stub_Gate tests — Requirements 6.1, 6.2, 6.3, 6.4, 6.6, 6.7, 6.8.
 * Marker ports fail with exact (marker, file, line) hits; copied-answer
 * ports fail with the exact literal and line; clean ports and the real
 * isValid/format fixtures pass. No network, no LLM, no go toolchain.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { FORMAT_GO, FORMAT_GO_TEST, ISVALID_GO, ISVALID_GO_TEST } from "../src/analyst/fixtures.js";
import { runStubGate, scanStubMarkers } from "../src/verifier/stub-gate.js";

const STUBBED_GO = `package datefns

// TODO: handle leap years
func AddDays(t time.Time, days int) time.Time {
	if days == 0 {
		return t // stub
	}
	return t.AddDate(0, 0, days)
}

// stubborn stubFn my_stub ErrUnimplemented TODOs are not markers
func MustAdd(t time.Time, days int) time.Time {
	if days < 0 {
		panic("todo")
	}
	return t.AddDate(0, 0, days)
}
`;

const STUBBED_TEST = `package datefns

import "testing"

func TestAddDays(t *testing.T) {
	// FIXME: cover month boundaries
	// Stub returns a wrong date on purpose
	_ = t
}
`;

const COPIED_GO_TEST = `package datefns

import "testing"

func TestAddDays(t *testing.T) {
	_ = t
}
`;

const COPIED_TS_SOURCE = `export function addDays(date: Date, amount: number): Date {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError("Invalid time value");
  }
  return new Date(date.getTime() + amount * 86400000);
}
`;

const COPIED_TS_TEST = `import { addDays } from "./index.ts";

it("adds days", () => {
  const result = addDays(new Date(1986, 3, 7), 0);
  expect(result).toBe('Monday, April 7th, 1986');
  expect(result2).toBe('1986');
  expect(() => addDays(new Date(NaN), 1)).toThrow('Invalid time value');
});
`;

const COPIED_GO = `package datefns

// This comment cites Monday, April 7th, 1986 and is not a literal.
func AddDays(t time.Time, days int) (string, error) {
	if days == 0 {
		return "Monday, April 7th, 1986", nil
	}
	return "", errors.New("Invalid time value")
}

var year = "1986"
`;

const CLEAN_TS_SOURCE = `export function repeat(s: string, n: number): string {
  return s.repeat(n);
}
`;

const CLEAN_TS_TEST = `import { repeat } from "./index.ts";

it("repeats", () => {
  expect(repeat("ab", 2)).toBe("abab");
});
`;

const CLEAN_GO = `package datefns

import "strings"

func Repeat(s string, n int) string {
	return strings.Repeat(s, n)
}
`;

const CLEAN_TEST = `package datefns

import "testing"

func TestRepeat(t *testing.T) {
	if Repeat("ab", 2) != "abab" {
		t.Fatal("unexpected result")
	}
}
`;

describe("Stub_Gate marker scan", () => {
  it("fails a stubbed port and lists every marker with file and line", () => {
    const result = runStubGate({
      functionName: "addDays",
      goCode: STUBBED_GO,
      goTest: STUBBED_TEST,
      tsSource: COPIED_TS_SOURCE,
      tsTest: COPIED_TS_TEST,
    });
    expect(result.passed).toBe(false);
    expect(result.markerHits).toEqual([
      { marker: "TODO", file: "addDays.go", line: 3 },
      { marker: "stub", file: "addDays.go", line: 6 },
      { marker: 'panic("todo")', file: "addDays.go", line: 14 },
      { marker: "TODO", file: "addDays.go", line: 14 },
      { marker: "FIXME", file: "addDays_test.go", line: 6 },
      { marker: "stub", file: "addDays_test.go", line: 7 },
    ]);
  });
});

describe("Stub_Gate copied-answer scan", () => {
  it("fails a port that copies a TS test answer into the Go code", () => {
    const result = runStubGate({
      functionName: "addDays",
      goCode: COPIED_GO,
      goTest: COPIED_GO_TEST,
      tsSource: COPIED_TS_SOURCE,
      tsTest: COPIED_TS_TEST,
    });
    expect(result.markerHits).toEqual([]);
    expect(result.passed).toBe(false);
    expect(result.copiedAnswers).toEqual([{ text: "Monday, April 7th, 1986", line: 6 }]);
  });
});

describe("Stub_Gate clean port", () => {
  it("passes a port with no marker and no copied answer", () => {
    const result = runStubGate({
      functionName: "repeat",
      goCode: CLEAN_GO,
      goTest: CLEAN_TEST,
      tsSource: CLEAN_TS_SOURCE,
      tsTest: CLEAN_TS_TEST,
    });
    expect(result).toEqual({ passed: true, markerHits: [], copiedAnswers: [] });
  });
});

describe("Stub_Gate real fixtures", () => {
  it("passes the isValid fixture", () => {
    const tsSource = readFileSync(
      new URL("../vendor/date-fns/pkgs/core/src/isValid/index.ts", import.meta.url),
      "utf8",
    );
    const tsTest = readFileSync(
      new URL("../vendor/date-fns/pkgs/core/src/isValid/test.ts", import.meta.url),
      "utf8",
    );
    const result = runStubGate({
      functionName: "isValid",
      goCode: ISVALID_GO,
      goTest: ISVALID_GO_TEST,
      tsSource,
      tsTest,
    });
    expect(result).toEqual({ passed: true, markerHits: [], copiedAnswers: [] });
  });

  it("passes the format fixture", () => {
    const tsSource = readFileSync(
      new URL("../vendor/date-fns/pkgs/core/src/format/index.ts", import.meta.url),
      "utf8",
    );
    const tsTest = readFileSync(
      new URL("../vendor/date-fns/pkgs/core/src/format/test.ts", import.meta.url),
      "utf8",
    );
    const result = runStubGate({
      functionName: "format",
      goCode: FORMAT_GO,
      goTest: FORMAT_GO_TEST,
      tsSource,
      tsTest,
    });
    expect(result).toEqual({ passed: true, markerHits: [], copiedAnswers: [] });
  });
});

// Requirement 10.6 of the polyglot-parity-toolkit spec: P0 language markers.
const STUBBED_PY = `def add_days(d, n):
    pass

async def fetch(
    url: str,
) -> dict[str, int]:
    """Fetch a page.

    pass
    """
    ...

def one_liner(x): pass

def parse(s):
    raise NotImplementedError("later")

def keep(x):
    pass
    return x

def real(x):
    if x:
        pass
    return x

class Proto:
    @abstractmethod
    def area(self):
        pass

    @overload
    def get(self, k: int) -> int: ...
`;

const STUBBED_TS = `export function addDays(d: Date, n: number): Date {
  throw new Error("Not Implemented");
}
export const f = () => { throw Error('not implemented') };
export function g(): never {
  throw new Error("not implemented yet: " + name);
}
`;

describe("Stub_Gate P0 language markers (scanStubMarkers)", () => {
  it("flags pass/ellipsis-only Python bodies and raise NotImplementedError with 1-based lines", () => {
    expect(scanStubMarkers([{ file: "port/datefns.py", text: STUBBED_PY }])).toEqual([
      { marker: "pass-only body", file: "port/datefns.py", line: 2 },
      { marker: "ellipsis-only body", file: "port/datefns.py", line: 11 },
      { marker: "pass-only body", file: "port/datefns.py", line: 13 },
      { marker: "raise NotImplementedError", file: "port/datefns.py", line: 16 },
    ]);
  });

  it("flags JS/TS throw new Error(\"not implemented\") in any letter case", () => {
    expect(scanStubMarkers([{ file: "src/addDays.ts", text: STUBBED_TS }])).toEqual([
      { marker: 'throw new Error("not implemented")', file: "src/addDays.ts", line: 2 },
      { marker: "not implemented", file: "src/addDays.ts", line: 2 },
      { marker: 'throw new Error("not implemented")', file: "src/addDays.ts", line: 4 },
      { marker: "not implemented", file: "src/addDays.ts", line: 4 },
      { marker: "not implemented", file: "src/addDays.ts", line: 6 },
    ]);
  });

  it("applies language markers by file extension and keeps the Go markers", () => {
    const hits = scanStubMarkers([
      { file: "a.go", text: "func F() {\n\tpanic(\"todo\")\n}\n" },
      { file: "b.js", text: "def f():\n    pass\n" },
      { file: "c.py", text: 'throw new Error("not implemented")\n' },
    ]);
    expect(hits).toEqual([
      { marker: 'panic("todo")', file: "a.go", line: 2 },
      { marker: "TODO", file: "a.go", line: 2 },
      { marker: "not implemented", file: "c.py", line: 1 },
    ]);
  });

  it("passes clean Python and TypeScript ports", () => {
    const py = "def add_days(d, n):\n    \"\"\"Add n days.\"\"\"\n    return d + n\n";
    const ts = "export function addDays(d: number, n: number): number {\n  return d + n;\n}\n";
    expect(scanStubMarkers([{ file: "x.py", text: py }, { file: "x.ts", text: ts }])).toEqual([]);
  });
});
