import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FORMAT_GO, FORMAT_GO_TEST, ISVALID_GO, ISVALID_GO_TEST } from "../src/analyst/fixtures.js";
import { goBin } from "../src/config.js";
import { compareCaseLists, detectPotemkin, extractGoCaseNames, extractTsCaseNames, parseGoTestVerbose, verify } from "../src/verifier/index.js";

const FORMAT_TS_TEST = readFileSync(
  new URL("../vendor/date-fns/pkgs/core/src/format/test.ts", import.meta.url),
  "utf8",
);

const SAMPLE_VERBOSE = `
=== RUN   TestIsValid
=== RUN   TestIsValid/returns_true_if_the_given_date_is_valid
--- PASS: TestIsValid/returns_true_if_the_given_date_is_valid (0.00s)
=== RUN   TestIsValid/returns_false_if_the_given_date_is_invalid
--- FAIL: TestIsValid/returns_false_if_the_given_date_is_invalid (0.00s)
=== RUN   TestIsValid/accepts_a_timestamp
--- SKIP: TestIsValid/accepts_a_timestamp (0.00s)
--- FAIL: TestIsValid (0.00s)
FAIL
FAIL\tdatefns-port\t0.123s
`;

describe("verifier parsing", () => {
  it("parses go test -v output into counts", () => {
    const p = parseGoTestVerbose(SAMPLE_VERBOSE);
    expect(p.passed).toBe(1);
    expect(p.failed).toBe(1);
    expect(p.skipped).toBe(1);
    expect(p.failingCases).toEqual(["TestIsValid/returns_false_if_the_given_date_is_invalid"]);
  });

  it("extracts TS case names and Go table names, names the missing ones", () => {
    const ts = `it("returns true", () => {}); test('accepts a timestamp', () => {}); it("treats null", () => {});`;
    const go = `cases := []struct{ name string }{ {name: "returns true"}, {name: "accepts a timestamp"} }`;
    const missing = compareCaseLists(extractTsCaseNames(ts), extractGoCaseNames(go));
    expect(missing).toEqual(["treats null"]);
  });

  it("empty TS list means nothing missing", () => {
    expect(compareCaseLists([], ["a"])).toEqual([]);
  });
});

describe("Potemkin/stub gate (detectPotemkin)", () => {
  const REAL_TESTS = `package datefns
import "testing"
func TestIsValid(t *testing.T) {
  if got := IsValid(time.Now()); got != true { t.Errorf("got %v", got) }
}`;
  it("flags panic, not-implemented, and TODO markers", () => {
    expect(detectPotemkin(`package datefns\nfunc IsValid(d int) bool { panic("not implemented") }`, REAL_TESTS)).toContain(
      "implementation calls panic()",
    );
    expect(detectPotemkin(`package datefns\n// TODO: implement\nfunc IsValid(d int) bool { return d > 0 }`, REAL_TESTS)).toContain(
      "implementation contains a TODO/FIXME/XXX marker",
    );
  });
  it("flags an exported function that ignores all its inputs", () => {
    const stub = `package datefns\nfunc IsValid(date int, valid bool) bool { return true }`;
    expect(detectPotemkin(stub, REAL_TESTS).some((f) => f.includes("ignores all its inputs"))).toBe(true);
  });
  it("does not flag a real implementation, and skips options-only params", () => {
    expect(detectPotemkin(ISVALID_GO, ISVALID_GO_TEST)).toEqual([]);
    const optsOnly = `package datefns\nfunc Today(options map[string]any) int { return 42 }`;
    expect(detectPotemkin(optsOnly, REAL_TESTS)).toEqual([]);
  });
  it("flags a test file with no assertion", () => {
    const code = `package datefns\nfunc IsValid(d int) bool { return d > 0 }`;
    const vacuous = `package datefns\nimport "testing"\nfunc TestIsValid(t *testing.T) { _ = IsValid(1) }`;
    expect(detectPotemkin(code, vacuous)).toContain("test file has no assertion (no t.Error/t.Fatal/require/assert/comparison)");
    expect(detectPotemkin(code, `package datefns`)).toContain("test file defines no Test function");
  });
});

describe("verifier end-to-end (real go build + go test)", () => {
  function moduleDir(code: string, tests: string): string {
    const dir = mkdtempSync(join(tmpdir(), "gomod-"));
    writeFileSync(join(dir, "go.mod"), "module datefns-port\n\ngo 1.23\n");
    writeFileSync(join(dir, "isValid.go"), code);
    writeFileSync(join(dir, "isValid_test.go"), tests);
    return dir;
  }

  it("isValid fixture: build passes, 5/5 tests pass", async () => {
    const dir = moduleDir(ISVALID_GO, ISVALID_GO_TEST);
    const v = await verify(dir, "isValid", { goBin: goBin() });
    expect(v.build).toBe("pass");
    expect(v.testsPassed).toBe(5);
    expect(v.testsTotal).toBe(5);
    expect(v.failingCases).toEqual([]);
  });

  it("broken Go code: build fails, zero tests run", async () => {
    const dir = moduleDir("package datefns\nfunc Broken( {", ISVALID_GO_TEST);
    const v = await verify(dir, "isValid", { goBin: goBin() });
    expect(v.build).toBe("fail");
    expect(v.testsTotal).toBe(0);
    expect(v.buildLog).toMatch(/error|expected/i);
  });

  it("failing test: build passes, failing case named", async () => {
    const badTests = ISVALID_GO_TEST.replace("want: false", "want: true");
    const dir = moduleDir(ISVALID_GO, badTests);
    const v = await verify(dir, "isValid", { goBin: goBin() });
    expect(v.build).toBe("pass");
    expect(v.testsPassed).toBeLessThan(v.testsTotal);
    expect(v.failingCases.length).toBeGreaterThan(0);
    expect(v.failingCases[0]).toContain("TestIsValid");
  });

  it("a skipped subtest fails the run (unproven case, not a pass)", async () => {
    const skipFile = `package datefns
import (
\t"testing"
\t"time"
)
func TestIsValid(t *testing.T) {
\tt.Run("returns true if the given date is valid", func(t *testing.T) {
\t\tif got := IsValid(time.Date(2014, time.February, 11, 0, 0, 0, 0, time.UTC)); got != true {
\t\t\tt.Errorf("got %v", got)
\t\t}
\t})
\tt.Run("returns false if the given date is invalid", func(t *testing.T) {
\t\tt.Skip("not asserting this one")
\t})
}`;
    const dir = moduleDir(ISVALID_GO, skipFile);
    const v = await verify(dir, "isValid", { goBin: goBin(), goTestText: skipFile });
    expect(v.testsPassed).toBe(1);
    expect(v.testsSkipped).toBe(1);
    expect(v.skippedDocumented).toEqual([]);
    expect(v.failingCases.some((f) => f.startsWith("skipped:"))).toBe(true);
  });

  it("documented skips (reason names a JS-only feature) do not fail the run", async () => {
    const docFile = `package datefns
import (
\t"testing"
\t"time"
)
func TestIsValid(t *testing.T) {
\tcases := []struct {
\t\tname  string
\t\tinput any
\t\twant  bool
\t\tskip  string
\t}{
\t\t{name: "returns true if the given date is valid", input: time.Date(2014, time.February, 11, 0, 0, 0, 0, time.UTC), want: true},
\t\t{name: "ensures that the passed argument is an instance of Date", input: time.Now(), want: true, skip: "TypeScript type-guard assertion has no Go runtime equivalent"},
\t\t{name: "returns true for a date passed from another iframe", input: time.Now(), want: true, skip: "requires a browser iframe; not applicable in Go"},
\t}
\tfor _, tc := range cases {
\t\tt.Run(tc.name, func(t *testing.T) {
\t\t\tif tc.skip != "" {
\t\t\t\tt.Skip(tc.skip)
\t\t\t}
\t\t\tif got := IsValid(tc.input); got != tc.want {
\t\t\t\tt.Errorf("got %v", got)
\t\t\t}
\t\t})
\t}
}`;
    const dir = moduleDir(ISVALID_GO, docFile);
    const v = await verify(dir, "isValid", { goBin: goBin(), goTestText: docFile });
    expect(v.testsPassed).toBe(1);
    expect(v.testsSkipped).toBe(2);
    expect(v.skippedDocumented).toHaveLength(2);
    expect(v.failingCases.some((f) => f.startsWith("skipped:"))).toBe(false);
    expect(v.failingCases.filter((f) => f.startsWith("skipped-documented:"))).toHaveLength(2);
  });

  it("missing TS cases are reported as failing cases", async () => {
    const dir = moduleDir(ISVALID_GO, ISVALID_GO_TEST);
    const ts = `it("returns true if the given date is valid", () => {}); it("a case go never covers", () => {});`;
    const v = await verify(dir, "isValid", { goBin: goBin(), tsTestText: ts, goTestText: ISVALID_GO_TEST });
    expect(v.failingCases).toContain("missing-case: a case go never covers");
  });

  it("Potemkin gate: a stub that passes its own tests still fails verification", async () => {
    const stubCode = `package datefns\nimport "time"\nfunc IsValid(date time.Time, valid bool) bool { return true }`;
    const stubTests = "package datefns\nimport (\n\t\"testing\"\n\t\"time\"\n)\nfunc TestIsValid(t *testing.T) {\n\tif !IsValid(time.Now(), true) {\n\t\tt.Error(\"expected true\")\n\t}\n}";
    const dir = moduleDir(stubCode, stubTests);
    const v = await verify(dir, "isValid", { goBin: goBin(), goCodeText: stubCode, goTestText: stubTests });
    expect(v.build).toBe("pass");
    expect(v.testsPassed).toBe(1);
    expect(v.potemkinFindings.length).toBeGreaterThan(0);
    expect(v.failingCases.some((f) => f.startsWith("potemkin:"))).toBe(true);
  });

  it("format fixture: build passes, 105/105 tests pass, only the 3 documented TS cases missing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "gomod-"));
    writeFileSync(join(dir, "go.mod"), "module datefns-port\n\ngo 1.23\n");
    writeFileSync(join(dir, "format.go"), FORMAT_GO);
    writeFileSync(join(dir, "format_test.go"), FORMAT_GO_TEST);
    const v = await verify(dir, "format", { goBin: goBin(), tsTestText: FORMAT_TS_TEST, goTestText: FORMAT_GO_TEST });
    expect(v.build).toBe("pass");
    expect(v.testsPassed).toBe(105);
    expect(v.testsTotal).toBe(105);
    // The 3 not-ported cases (custom locale, localize preprocessor,
    // `in`/TZDate context) are listed in format.go and the fixture header.
    expect(v.failingCases).toEqual([
      "missing-case: allows to pass a custom locale",
      "missing-case: allows a localize preprocessor",
      "missing-case: allows to specify the context",
    ]);
  });
});
