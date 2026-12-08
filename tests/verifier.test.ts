import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FORMAT_GO, FORMAT_GO_TEST, ISVALID_GO, ISVALID_GO_TEST } from "../src/analyst/fixtures.js";
import { goBin } from "../src/config.js";
import { compareCaseLists, extractGoCaseNames, extractTsCaseNames, parseGoTestVerbose, verify } from "../src/verifier/index.js";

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

  it("missing TS cases are reported as failing cases", async () => {
    const dir = moduleDir(ISVALID_GO, ISVALID_GO_TEST);
    const ts = `it("returns true if the given date is valid", () => {}); it("a case go never covers", () => {});`;
    const v = await verify(dir, "isValid", { goBin: goBin(), tsTestText: ts, goTestText: ISVALID_GO_TEST });
    expect(v.failingCases).toContain("missing-case: a case go never covers");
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
