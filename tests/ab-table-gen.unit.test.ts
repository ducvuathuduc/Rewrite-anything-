import { describe, expect, it } from "vitest";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ABRow, parseAbTable } from "../src/ab.js";
import { AuditLog } from "../src/audit.js";
import { main, runAbTable, withSieAuditProblem } from "../scripts/ab-table.js";
import { runEvidenceCheck, parseArgs as checkArgs, toOptions } from "../scripts/evidence-check.js";
import { type EvidenceEntry, extractAnchors, numbersEqual, resolveField } from "../scripts/lib/numbers.js";

type Arm = "with-sie" | "without-sie";
type AuditKind = "live" | "scaffold" | "none" | "cached";

interface RunSpec {
  runId: string;
  arm: Arm;
  fn?: string;
  model?: string;
  audit?: AuditKind;
  row?: Partial<ABRow>;
}

const CALLS_WITH = { retrieve: 1, rerank: 1, classify: 0, extract: 1, "guard check": 0 };
const CALLS_NONE = { retrieve: 0, rerank: 0, classify: 0, extract: 0, "guard check": 0 };

function row(s: RunSpec): ABRow {
  const withSie = s.arm === "with-sie";
  return {
    functionName: s.fn ?? "isValid",
    arm: s.arm,
    model: s.model ?? "accounts/fireworks/models/test-model",
    compile: "pass",
    testsPassed: withSie ? 5 : 4,
    testsTotal: 5,
    inputTokens: withSie ? 3248 : 2100,
    outputTokens: 812,
    timeMs: 1234,
    repairs: withSie ? 0 : 1,
    runId: s.runId,
    n: 1,
    sieCredit: withSie ? "credit not reported; retrieve 1, rerank 1, classify 0, extract 1, guard check 0" : "0",
    templateId: "tpl-abc123def456",
    temperature: 0,
    outputTokenLimit: 4096,
    contextSource: withSie ? "sie" : "none",
    ...s.row,
  };
}

/** Writes docs/evidence/<runId>/{results.json,audit.jsonl} the way src/ab.ts and src/run.ts do. */
function writeRun(evidenceDir: string, s: RunSpec): void {
  const dir = join(evidenceDir, s.runId);
  mkdirSync(dir, { recursive: true });
  const r = row(s);
  const model = s.model ?? r.model;
  const settings = { model, templateId: r.templateId, temperature: r.temperature, outputTokenLimit: r.outputTokenLimit, contextBlock: s.arm === "with-sie" ? "sie" : "none" };
  const results = {
    runId: s.runId,
    functionName: r.functionName,
    arm: s.arm,
    status: "pass",
    settings,
    sieCalls: s.arm === "with-sie" ? CALLS_WITH : CALLS_NONE,
    abRow: r,
  };
  writeFileSync(join(dir, "results.json"), JSON.stringify(results, null, 2));

  const log = new AuditLog(join(dir, "audit.jsonl"), s.runId, []);
  log.append("cli", "run_start", { functionName: r.functionName, runId: s.runId });
  const kind = s.audit ?? (s.arm === "with-sie" ? "live" : "none");
  if (kind === "none") {
    log.append("researcher", "tool_call", { tool: "no-context", functionName: r.functionName });
  } else if (kind === "scaffold") {
    log.append("researcher", "tool_call", { tool: "local-scaffold-context", functionName: r.functionName });
  } else {
    log.append("guard", "guard_decision", { action: "network api.superlinked.com", decision: "allowed" });
    log.append("researcher", "sie_call", {
      functionName: r.functionName,
      capabilities: ["retrieve", "rerank", "extract"],
      chunks: 3,
      ...(kind === "cached" ? { cached: true } : {}),
    });
  }
  log.append("analyst", "llm_call", { functionName: r.functionName, model, inputTokens: r.inputTokens, outputTokens: r.outputTokens });
  log.append("verifier", "verdict", { functionName: r.functionName, build: "pass", testsPassed: r.testsPassed });
  log.append("cli", "run_done", { functionName: r.functionName, status: "pass" });
}

interface Fixture {
  root: string;
  evidenceDir: string;
  index: string;
}

function fixture(runs: RunSpec[], entries: unknown[] = [], opts: { abRuns?: boolean; index?: boolean } = {}): Fixture {
  const root = mkdtempSync(join(tmpdir(), "ab-table-gen-"));
  const evidenceDir = join(root, "docs", "evidence");
  mkdirSync(evidenceDir, { recursive: true });
  for (const s of runs) writeRun(evidenceDir, s);
  if (opts.abRuns !== false) {
    writeFileSync(
      join(evidenceDir, "ab-runs.json"),
      JSON.stringify(runs.map((s) => ({ functionName: s.fn ?? "isValid", arm: s.arm, runId: s.runId }))),
    );
  }
  const index = join(evidenceDir, "evidence-index.json");
  if (opts.index !== false) writeFileSync(index, JSON.stringify({ entries }, null, 2));
  return { root, evidenceDir, index };
}

function run(f: Fixture): { code: number; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const code = main(["--root", f.root], (s) => out.push(s), (s) => err.push(s));
  return { code, out, err };
}

const entries = (f: Fixture): EvidenceEntry[] => (JSON.parse(readFileSync(f.index, "utf-8")) as { entries: EvidenceEntry[] }).entries;
const PAIR: RunSpec[] = [
  { runId: "run-20261208-with", arm: "with-sie" },
  { runId: "run-20261208-without", arm: "without-sie" },
];

describe("ab-table generator", () => {
  it("writes the table and one resolvable index entry per anchor", () => {
    const other = { id: "readme.functions", number: "253", runId: "run-20261208-with", file: "run-20261208-with/results.json", field: "abRow.repairs" };
    const f = fixture(PAIR, [other]);
    const r = run(f);
    expect(r.err).toEqual([]);
    expect(r.code).toBe(0);

    const md = readFileSync(join(f.evidenceDir, "ab-table.md"), "utf-8");
    expect(parseAbTable(md).map((x) => x.runId)).toEqual(["run-20261208-with", "run-20261208-without"]);

    const ab = entries(f).filter((e) => e.id.startsWith("ab-"));
    const anchorIds = [...new Set(extractAnchors(md).map((a) => a.id))];
    expect(ab.map((e) => e.id).sort()).toEqual(anchorIds.sort());
    for (const e of ab) {
      const v = resolveField(f.evidenceDir, e.file, e.field);
      expect(v.ok, `${e.id} ${e.file} ${e.field}`).toBe(true);
      expect(numbersEqual(e.number, v.ok ? v.value : undefined), e.id).toBe(true);
      expect(e.llmLabel).toBe("live LLM");
    }
    const byId = new Map(ab.map((e) => [e.id, e]));
    expect(byId.get("ab-isValid-with-sie-run-20261208-with-tests-passed")).toMatchObject({
      number: "5",
      file: "run-20261208-with/results.json",
      field: "abRow.testsPassed",
    });
    expect(byId.get("ab-isValid-with-sie-run-20261208-with-time-ms")).toMatchObject({ number: "1234 ms", field: "abRow.timeMs" });
    expect(byId.get("ab-isValid-with-sie-run-20261208-with-sie-guard-check")?.field).toBe("sieCalls.guard check");
    expect(byId.get("ab-isValid-without-sie-run-20261208-without-sie-calls")).toMatchObject({ number: "0", field: "abRow.sieCredit" });
    expect(entries(f)[0]).toEqual(other);
  });

  it("replaces entries by id on a re-run, drops stale ab- entries, and passes evidence-check", () => {
    const stale = { id: "ab-isValid-with-sie-run-old-tests-passed", number: "1", runId: "run-old", file: "run-old/results.json", field: "abRow.testsPassed" };
    const prior = { id: "ab-isValid-with-sie-run-20261208-with-tests-passed", number: "9", runId: "x", file: "x/results.json", field: "x" };
    const f = fixture(PAIR, [stale, prior]);
    expect(run(f).code).toBe(0);
    const first = entries(f);
    expect(run(f).code).toBe(0);
    const second = entries(f);
    expect(second).toEqual(first);
    expect(new Set(second.map((e) => e.id)).size).toBe(second.length);
    expect(second.some((e) => e.id === stale.id)).toBe(false);
    expect(second[0]).toMatchObject({ id: prior.id, number: "5", field: "abRow.testsPassed" });

    writeFileSync(join(f.root, "README.md"), "# T\n");
    const check = runEvidenceCheck(toOptions(checkArgs(["--root", f.root, "--file", "docs/evidence/ab-table.md"])));
    expect(check.problems).toEqual([]);
    expect(check.chains).toBe(2);
  });

  it("cites ab-table.json for N above 1 and labels mock LLM rows", () => {
    const f = fixture([
      { runId: "run-a", arm: "with-sie", model: "mock-fixture" },
      { runId: "run-b", arm: "with-sie", model: "mock-fixture" },
      { runId: "run-c", arm: "without-sie", model: "mock-fixture" },
    ]);
    expect(run(f).code).toBe(0);
    const byId = new Map(entries(f).map((e) => [e.id, e]));
    expect(byId.get("ab-isValid-with-sie-run-b-n")).toMatchObject({ number: "2", file: "ab-table.json", field: "rows[1].n" });
    expect(byId.get("ab-isValid-without-sie-run-c-n")).toMatchObject({ number: "1", file: "run-c/results.json", field: "abRow.n" });
    const n = resolveField(f.evidenceDir, "ab-table.json", "rows[1].n");
    expect(n).toEqual({ ok: true, value: 2 });
    expect([...byId.values()].every((e) => e.llmLabel === "mock LLM")).toBe(true);
  });

  for (const [kind, msg] of [
    ["scaffold", /local scaffold/],
    ["none", /no-context path/],
    ["cached", /marked cache or mock/],
  ] as const) {
    it(`exits 1 and writes nothing when the with-SIE audit shows ${kind} context`, () => {
      const f = fixture([{ runId: "run-w", arm: "with-sie", audit: kind }, PAIR[1]!]);
      const before = readFileSync(f.index, "utf-8");
      const r = run(f);
      expect(r.code).toBe(1);
      expect(r.err.join("\n")).toMatch(/run-w: with-SIE run shows no live SIE call/);
      expect(r.err.join("\n")).toMatch(msg);
      expect(existsSync(join(f.evidenceDir, "ab-table.md"))).toBe(false);
      expect(readFileSync(f.index, "utf-8")).toBe(before);
    });
  }

  it("requires a researcher sie_call with capabilities", () => {
    expect(withSieAuditProblem([])).toBe("no sie_call event");
    const ev = (detail: Record<string, unknown>, engine = "researcher") =>
      ({ ts: "", runId: "r", engine, type: "sie_call", detail, hash: "" }) as const;
    expect(withSieAuditProblem([ev({ capabilities: ["retrieve"] })])).toBeNull();
    expect(withSieAuditProblem([ev({ capabilities: [] })])).toMatch(/name no capability/);
    expect(withSieAuditProblem([ev({ capabilities: ["retrieve"], source: "recorded" })])).toMatch(/cache or mock/);
    expect(withSieAuditProblem([ev({ capabilities: ["retrieve"] }, "test")])).toMatch(/cache or mock/);
  });

  it("exits 1 when a without-SIE run made SIE calls", () => {
    const f = fixture([PAIR[0]!, { runId: "run-x", arm: "without-sie", audit: "live" }]);
    const r = run(f);
    expect(r.code).toBe(1);
    expect(r.err.join("\n")).toMatch(/run-x: without-SIE run made SIE calls \(1 sie_call event/);
  });

  it("exits 1 with a clear message when ab-runs.json or the index is missing", () => {
    const noRuns = run(fixture(PAIR, [], { abRuns: false }));
    expect(noRuns.code).toBe(1);
    expect(noRuns.err.join("\n")).toMatch(/docs\/evidence\/ab-runs\.json does not exist/);

    const noIndex = run(fixture(PAIR, [], { index: false }));
    expect(noIndex.code).toBe(1);
    expect(noIndex.err.join("\n")).toMatch(/docs\/evidence\/evidence-index\.json does not exist/);
  });

  it("exits 1 when a listed run has no audit.jsonl or does not match ab-runs.json", () => {
    const f = fixture(PAIR);
    writeFileSync(
      join(f.evidenceDir, "ab-runs.json"),
      JSON.stringify([
        { functionName: "isValid", arm: "with-sie", runId: "run-missing" },
        { functionName: "format", arm: "without-sie", runId: "run-20261208-without" },
      ]),
    );
    const r = runAbTable({ root: f.root, evidenceDir: f.evidenceDir });
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/run-missing: missing run-missing\/results\.json, run-missing\/audit\.jsonl/);
    expect(r.problems.join("\n")).toMatch(/ab-runs\.json says format\/without-sie/);
  });
});
