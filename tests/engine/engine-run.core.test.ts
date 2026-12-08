/**
 * Engine run core paths with the fixture Adapter_Pair (task 10.1):
 * record -> replay -> diff -> fuzz (+ shrink) -> gate, the Audit_Log verdict
 * entry, the Cost_Ledger zeros and "no SIE" label, the Parity_Report, the
 * Patch_Artifact only at "parity", and the Refuse_Path. Requirements 5.3-5.6,
 * 5.11, 5.12, 6.5, 6.6, 8.6, 10.1, 10.2, 10.4, 10.5, 10.7, 10.10.
 * (Task 10.3 adds the full integration suite.)
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { TypeMapRow } from "../../src/adapters/types.js";
import { AuditLog } from "../../src/audit.js";
import { type EngineRunOptions, runEngine } from "../../src/engine/engine-run.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import type { PinnedEnv } from "../../src/engine/types.js";
import {
  type FixtureProject,
  addUnit,
  createFixtureSource,
  createFixtureTarget,
  fixtureErrorMap,
  fixtureTypeMap,
} from "../helpers/fixture-adapters.js";

const ENV: PinnedEnv = {
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC", "Asia/Ho_Chi_Minh"],
  locales: ["vi-VN"],
  seed: 1,
  vars: {},
  defaults: ["instant", "seed", "vars"],
};

const config = (over: Partial<RunConfig> = {}): RunConfig => ({
  pinned: ENV,
  caseBudget: 3,
  fuzzSeed: 7,
  floatTolerance: {},
  messageMatching: [],
  ...over,
});

let root: string;
let audit: AuditLog;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-engine-"));
  mkdirSync(join(root, "source"));
  mkdirSync(join(root, "harness"));
  mkdirSync(join(root, "port"));
  writeFileSync(join(root, "port", "math.fx"), "fn add(a, b) = a + b\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function sandbox(approved = true): Sandbox {
  const runId = "run-1";
  audit = new AuditLog(join(root, "runs", runId, "audit.jsonl"), runId, []);
  return Sandbox.open({
    runId,
    runsDir: join(root, "runs"),
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved,
    dryRun: false,
    harnessDir: join(root, "harness"),
    audit,
  });
}

function options(project: FixtureProject, symbol: string, over: Partial<EngineRunOptions> = {}): EngineRunOptions {
  const typeMap = over.pair?.typeMap ?? fixtureTypeMap();
  return {
    unit: { file: "src/math.fx", symbol },
    repoRoot: join(root, "source"),
    source: createFixtureSource(project),
    target: createFixtureTarget(project),
    portDir: join(root, "port"),
    pair: { pair: "fixsrc->fixtgt", typeMap, errorMap: fixtureErrorMap() },
    config: config(),
    sandbox: sandbox(),
    commit: "0".repeat(40),
    toolchain: { name: "fixsrc", version: "1.0.0" },
    sieConfigured: false,
    keyValues: [],
    ...over,
  };
}

const verdicts = () => AuditLog.readAll(audit.filePath).filter((e) => e.type === "verdict" && e.engine === "parity-gate");

describe("runEngine", () => {
  it("gives parity for a correct port, logs one verdict and writes one Patch_Artifact", async () => {
    const project = { units: [addUnit("add")] };
    const r = await runEngine(options(project, "add"));
    expect(r.status).toBe("verdict");
    if (r.status !== "verdict") return;
    expect(r).toMatchObject({ verdict: "parity", exitCode: 0 });
    const rep = r.report;
    // 2 Real_Inputs + 20 Edge_Set + 4 tuples + 3 random, under 2 zones.
    expect(rep.counts).toEqual({ real: 4, generated: 54, unrecordable: 0, replayed: 58, notReplayed: 0 });
    expect(rep.fuzz).toMatchObject({ seed: 7, edgeCases: 24, tupleCases: 4, randomCases: 3, unrepresentable: 0 });
    expect(rep.byCombo).toEqual([
      { zone: "UTC", locale: "vi-VN", real: 2, generated: 27, replayed: 29 },
      { zone: "Asia/Ho_Chi_Minh", locale: "vi-VN", real: 2, generated: 27, replayed: 29 },
    ]);
    expect(rep).toMatchObject({ numericPolicyText: "exact", context: "no SIE", divergenceCount: 0 });

    const trace = parseTrace(readFileSync(r.tracePath!));
    expect(trace.ok && trace.meta.digest).toBe(rep.traceDigest);

    const v = verdicts();
    expect(v).toHaveLength(1);
    expect(v[0].detail).toMatchObject({
      unit: "src/math.fx#add",
      verdict: "parity",
      counts: { real: 4, generated: 54, unrecordable: 0 },
      divergences: 0,
      traceDigest: rep.traceDigest,
      numericPolicy: "exact",
      context: "no SIE",
    });
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);

    const body = r.files.patch!.prBody;
    expect(body).toContain(rep.traceDigest);
    expect(body).toContain("- Divergences: 0");
    expect(body).toContain("- Fuzzer seed: 7");
    expect(body).toContain("4 Real_Input, 54 Generated_Input");
    expect(readFileSync(r.files.patch!.patchPath, "utf8")).toContain("+fn add(a, b) = a + b");

    const cost = JSON.parse(readFileSync(r.files.costLedger, "utf8"));
    expect(cost).toMatchObject({ context: "no SIE", run: { llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000" } });
    expect(cost.units[0]).toMatchObject({ unit: "src/math.fx#add", llm: [], sieCalls: { encode: 0, rerank: 0, classify: 0, extract: 0, guard: 0 } });

    const md = readFileSync(r.files.reportMarkdown, "utf8");
    expect(md).toContain("Verdict: **parity**");
    expect(md).toContain("| Asia/Ho_Chi_Minh | vi-VN | 2 | 27 | 29 |");
  });

  it("fails a mutant on divergence, lists every Divergence, shrinks and writes no patch", async () => {
    const project = { units: [addUnit("mutant", { target: { kind: "mutant" } })] };
    const r = await runEngine(options(project, "mutant", { shrink: { maxCases: 1 } }));
    if (r.status !== "verdict") throw new Error(r.message);
    expect(r).toMatchObject({ verdict: "failed", failingCheck: "divergence", exitCode: 1 });
    expect(r.files.patch).toBeUndefined();
    expect(existsSync(join(root, "runs", "run-1", "output", "patches"))).toBe(false);
    const shrunk = r.report.divergences.filter((d) => d.shrunkFrom !== undefined);
    expect(shrunk).toHaveLength(1);
    expect(r.report.divergenceCount).toBe(r.report.divergences.length);
    // The shrunk Case was recorded: the report digest is the rewritten file's.
    const trace = parseTrace(readFileSync(r.tracePath!));
    expect(trace.ok && trace.meta.digest).toBe(r.report.traceDigest);
    expect(r.report.counts.generated).toBe(54 + 2);
    expect(verdicts()[0].detail).toMatchObject({ verdict: "failed", failingCheck: "divergence", divergences: r.report.divergenceCount });
  });

  it("counts unrepresentable Fuzzer Cases as Divergences", async () => {
    const int32: TypeMapRow[] = fixtureTypeMap().map((row) =>
      row.canonical === "int" ? { ...row, target: "int32", targetIntRange: { min: "-2147483648", max: "2147483647" } } : row,
    );
    const project = { units: [addUnit("add")] };
    const r = await runEngine(options(project, "add", { pair: { pair: "fixsrc->fixtgt", typeMap: int32, errorMap: fixtureErrorMap() } }));
    if (r.status !== "verdict") throw new Error(r.message);
    expect(r).toMatchObject({ verdict: "failed", failingCheck: "divergence" });
    const u = r.report.divergences.filter((d) => d.kind === "unrepresentable");
    // 5 int64-only Edge_Set values per parameter, 2 parameters, 2 zones.
    expect(u).toHaveLength(20);
    expect(u[0].detail?.unrepresentable?.targetType).toBe("int32");
  });

  it("refuses a Unit with a scanner signal: no Trace_File, no patch, zero tokens", async () => {
    const project = { units: [addUnit("add")] };
    const opts = options(project, "add", { scanner: () => [{ kind: "clock", file: "src/math.fx", line: 12 }] });
    const r = await runEngine(opts);
    if (r.status !== "verdict") throw new Error(r.message);
    expect(r).toMatchObject({ verdict: "refused", exitCode: 1 });
    expect(r.report.nondeterminism).toEqual([{ kind: "clock", file: "src/math.fx", line: 12, side: "source" }]);
    expect(r.report.traceDigest).toBe("");
    expect(r.files.patch).toBeUndefined();
    const out = join(root, "runs", "run-1", "output");
    expect(existsSync(join(out, "traces"))).toBe(false);
    expect(readdirSync(join(root, "source"))).toEqual([]);
    const cost = JSON.parse(readFileSync(r.files.costLedger, "utf8"));
    expect(cost.units[0]).toMatchObject({ llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000" });
    const refusals = AuditLog.readAll(audit.filePath).filter((e) => e.type === "refusal" && e.engine === "refuse");
    expect(refusals[0].detail).toMatchObject({ unit: "src/math.fx#add", kind: "clock", file: "src/math.fx", line: 12 });
    expect(verdicts()[0].detail).toMatchObject({ verdict: "refused" });
  });

  it("refuses a Unit whose source gives two different Observations", async () => {
    const project = { units: [addUnit("alternating_source", { source: { kind: "alternating" } })] };
    const r = await runEngine(options(project, "alternating_source"));
    if (r.status !== "verdict") throw new Error(r.message);
    expect(r.verdict).toBe("refused");
    expect(r.report.nondeterminism[0]).toMatchObject({ kind: "nondeterministic observation", file: "src/math.fx", line: 0, side: "source" });
  });

  it("fails on build with the exit code and tail, and on a Stub_Gate marker with file and line", async () => {
    const project = { units: [addUnit("add")] };
    const broken = createFixtureTarget(project, { build: { exitCode: 2, output: "line 1\nerror: x\n" } });
    const b = await runEngine(options(project, "add", { target: broken }));
    if (b.status !== "verdict") throw new Error(b.message);
    expect(b).toMatchObject({ verdict: "failed", failingCheck: "build" });
    expect(b.report).toMatchObject({ buildExitCode: 2, buildTail: "line 1\nerror: x", counts: { replayed: 0 } });

    writeFileSync(join(root, "port", "math.fx"), "fn add(a, b) = a + b\n// TODO: overflow\n");
    const s = await runEngine(options(project, "add"));
    if (s.status !== "verdict") throw new Error(s.message);
    expect(s).toMatchObject({ verdict: "failed", failingCheck: "stub" });
    expect(s.report.stubHits).toEqual([{ marker: "TODO", file: "math.fx", line: 2 }]);
  });

  it("gives trace tampered for a changed Trace_File and replays no Case", async () => {
    const project = { units: [addUnit("add")] };
    const first = await runEngine(options(project, "add"));
    if (first.status !== "verdict") throw new Error(first.message);
    const text = readFileSync(first.tracePath!, "utf8");
    writeFileSync(first.tracePath!, text.replace('{"t":"int","v":"3"}', '{"t":"int","v":"4"}'));
    const r = await runEngine(options(project, "add", { tracePath: first.tracePath }));
    if (r.status !== "verdict") throw new Error(r.message);
    expect(r).toMatchObject({ verdict: "trace tampered", exitCode: 1 });
    expect(r.report.tampered?.expectedDigest).toBe(first.report.traceDigest);
    expect(r.report.counts.replayed).toBe(0);
    expect(r.files.patch).toBeUndefined();
  });

  it("returns the Guard rule id when a write is not approved", async () => {
    const project = { units: [addUnit("add")] };
    const r = await runEngine(options(project, "add", { sandbox: sandbox(false) }));
    expect(r).toMatchObject({ status: "error", exitCode: 1 });
    if (r.status !== "error") return;
    expect(r.ruleId).toMatch(/^G-/);
    expect(existsSync(join(root, "runs", "run-1", "output", "traces"))).toBe(false);
  });
});
