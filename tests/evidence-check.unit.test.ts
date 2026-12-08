import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit.js";
import { main, parseArgs, runEvidenceCheck, toOptions } from "../scripts/evidence-check.js";

const RUN = "run-test-001";

interface Fixture {
  root: string;
  evidenceDir: string;
  index: string;
}

/** Temp repo root with docs/evidence/<RUN>/results.json and an index. */
function fixture(readme: string, entries: unknown[], results: unknown = { verdict: { testsPassed: 5 } }): Fixture {
  const root = mkdtempSync(join(tmpdir(), "evidence-check-"));
  const evidenceDir = join(root, "docs", "evidence");
  mkdirSync(join(evidenceDir, RUN), { recursive: true });
  writeFileSync(join(evidenceDir, RUN, "results.json"), JSON.stringify(results));
  const index = join(evidenceDir, "evidence-index.json");
  writeFileSync(index, JSON.stringify({ entries }));
  writeFileSync(join(root, "README.md"), readme);
  return { root, evidenceDir, index };
}

function check(f: Fixture, extra: string[] = []) {
  return runEvidenceCheck(toOptions(parseArgs(["--root", f.root, ...extra])));
}

const entry = (over: Record<string, unknown> = {}) => ({
  id: "isValid.with-sie.tests-passed",
  number: "5",
  runId: RUN,
  file: `${RUN}/results.json`,
  field: "verdict.testsPassed",
  llmLabel: "live LLM",
  ...over,
});

describe("evidence-check", () => {
  it("passes on a clean README, index and audit chain, and prints counts", () => {
    const f = fixture("# T\n\nTests passed: 5<!--@isValid.with-sie.tests-passed-->/5\n", [entry()]);
    const log = new AuditLog(join(f.evidenceDir, RUN, "audit.jsonl"), RUN, []);
    log.append("test", "run_start", { fn: "isValid" });
    log.append("test", "verdict", { testsPassed: 5 });

    const out: string[] = [];
    const err: string[] = [];
    const code = main(["--root", f.root], (s) => out.push(s), (s) => err.push(s));
    expect(err).toEqual([]);
    expect(code).toBe(0);
    expect(out.join("\n")).toContain(`chain intact: ${RUN}/audit.jsonl (2 lines)`);
    expect(out.at(-1)).toBe("evidence-check: OK. 1 entries, 1 anchors in 1 file(s), 1 audit chain(s) intact.");
  });

  it("passes on an empty seed index and a README with no anchors", () => {
    const f = fixture("# T\n\nNo numbers yet.\n", []);
    const r = check(f);
    expect(r.ok).toBe(true);
    expect([r.entries, r.anchors, r.chains]).toEqual([0, 0, 0]);
  });

  it("fails with a clear message when the index file does not exist", () => {
    const f = fixture("# T\n", []);
    const err: string[] = [];
    const code = main(["--root", f.root, "--index", join(f.root, "nope.json")], () => {}, (s) => err.push(s));
    expect(code).toBe(1);
    expect(err[0]).toMatch(/nope\.json does not exist/);
  });

  it("fails on an anchor with no index entry", () => {
    const f = fixture("Calls: 7<!--@sie.calls-->\n", []);
    const r = check(f);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([
      'FAIL anchor-without-entry: run=- file=- field=- fileValue=- readmeValue="7" at=README.md:1 (anchor @sie.calls has no Evidence_Index entry)',
    ]);
  });

  it("fails on an index entry that no checked file publishes", () => {
    const f = fixture("# T\n", [entry()]);
    const r = check(f);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/^FAIL entry-not-published: run=run-test-001 /);
  });

  it("reports a mismatch with run id, file, field, file value and README value", () => {
    const f = fixture("Tests passed: 6<!--@isValid.with-sie.tests-passed-->/5\n", [entry()]);
    const r = check(f);
    expect(r.problems).toEqual([
      `FAIL mismatch: run=${RUN} file=${RUN}/results.json field=verdict.testsPassed fileValue=5 readmeValue="6" ` +
        `at=README.md:1 (entry isValid.with-sie.tests-passed: printed value differs from index number "5")`,
    ]);
  });

  it("fails on a missing field and on an unresolved entry", () => {
    const f = fixture("5<!--@isValid.with-sie.tests-passed-->\n", [entry({ field: "verdict.nope", unresolved: true })]);
    const r = check(f);
    expect(r.problems.map((p) => p.split(":")[0])).toEqual(["FAIL unresolved", "FAIL missing-field"]);
    expect(r.problems[1]).toContain("fileValue=<missing-field>");
  });

  it("fails when a mock LLM entry's line does not print \"mock LLM\"", () => {
    const md = "Case 2: 4<!--@format.tests-passed--> tests passed\nCase 2 (mock LLM): 4<!--@format.tests-passed-->\n";
    const f = fixture(md, [entry({ id: "format.tests-passed", number: "4", llmLabel: "mock LLM" })], {
      verdict: { testsPassed: 4 },
    });
    const r = check(f);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toMatch(/^FAIL mock-label-missing: .* at=README\.md:1 /);
  });

  it("checks anchors in --file documents too, and counts an entry published there", () => {
    const f = fixture("# T\n", [entry()]);
    writeFileSync(join(f.root, "deck.md"), "Slide: 5<!--@isValid.with-sie.tests-passed--> of 5\nOther: 9<!--@x.y-->\n");
    const r = check(f, ["--file", "deck.md"]);
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]).toContain("anchor @x.y has no Evidence_Index entry");
    expect(r.problems[0]).toContain("at=deck.md:2");
  });

  it("reports a tampered audit.jsonl with the first broken 1-based line", () => {
    const f = fixture("# T\n", []);
    const path = join(f.evidenceDir, RUN, "audit.jsonl");
    const log = new AuditLog(path, RUN, []);
    log.append("test", "run_start", { fn: "isValid" });
    log.append("test", "verdict", { testsPassed: 5 });
    log.append("test", "run_done", {});
    const lines = readFileSync(path, "utf-8").split("\n");
    lines[1] = lines[1]!.replace('"testsPassed":5', '"testsPassed":6');
    writeFileSync(path, lines.join("\n"));

    const r = check(f);
    expect(r.ok).toBe(false);
    expect(r.problems).toEqual([
      `FAIL chain-broken: run=${RUN} file=${RUN}/audit.jsonl field=hash fileValue=broken at line 2 readmeValue=- (first broken line 2)`,
    ]);
  });
});
