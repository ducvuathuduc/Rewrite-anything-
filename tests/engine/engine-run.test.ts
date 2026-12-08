/**
 * Engine run integration suite with the fixture Adapter_Pair (task 10.3):
 * a correct port gives "parity" with exactly one Patch_Artifact; a mutant
 * gives "failed" naming the diverging Case; a tampered Trace_File stops before
 * any Case; a failed build runs zero Cases; a Guard denial leaves every file
 * outside the sandbox output directory unchanged and returns the rule id; a
 * refusal records zero tokens. Requirements 5.3, 5.5, 5.6, 5.7, 5.11, 10.1,
 * 10.2, 10.4, 10.5, 10.6, 10.7, 10.9. (Core paths: engine-run.core.test.ts.)
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { appendCost, mockLlmEntry } from "../../src/cost.js";
import { int } from "../../src/engine/canonical.js";
import { type EngineRunOptions, type EngineRunResult, runEngine } from "../../src/engine/engine-run.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import type { PinnedEnv } from "../../src/engine/types.js";
import {
  type FixtureProject,
  FixtureLog,
  type FixtureTargetOptions,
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

const PORT_TEXT = "fn add(a, b) = a + b\n";
const RUN_ID = "run-10-3";

let root: string;
let audit: AuditLog;
let log: FixtureLog;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-engine-run-"));
  mkdirSync(join(root, "source", "src"), { recursive: true });
  writeFileSync(join(root, "source", "src", "math.fx"), "export add = (a, b) => a + b\n");
  mkdirSync(join(root, "harness"));
  mkdirSync(join(root, "port"));
  writeFileSync(join(root, "port", "math.fx"), PORT_TEXT);
  log = new FixtureLog();
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

interface SandboxOpts {
  approved?: boolean;
  dryRun?: boolean;
}

function openSandbox(o: SandboxOpts = {}): Sandbox {
  audit = new AuditLog(join(root, "runs", RUN_ID, "audit.jsonl"), RUN_ID, []);
  return Sandbox.open({
    runId: RUN_ID,
    runsDir: join(root, "runs"),
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved: o.approved ?? true,
    dryRun: o.dryRun ?? false,
    harnessDir: join(root, "harness"),
    audit,
  });
}

const outDir = () => join(root, "runs", RUN_ID, "output");

function options(project: FixtureProject, symbol: string, over: Partial<EngineRunOptions> & { targetOpts?: FixtureTargetOptions } = {}): EngineRunOptions {
  const { targetOpts, ...rest } = over;
  return {
    unit: { file: "src/math.fx", symbol },
    repoRoot: join(root, "source"),
    source: createFixtureSource(project, log),
    target: createFixtureTarget(project, targetOpts ?? {}, log),
    portDir: join(root, "port"),
    pair: { pair: "fixsrc->fixtgt", typeMap: fixtureTypeMap(), errorMap: fixtureErrorMap() },
    config: config(),
    sandbox: rest.sandbox ?? openSandbox(),
    commit: "0".repeat(40),
    toolchain: { name: "fixsrc", version: "1.0.0" },
    sieConfigured: false,
    keyValues: [],
    shrink: false,
    ...rest,
  };
}

function verdictOf(r: EngineRunResult): Extract<EngineRunResult, { status: "verdict" }> {
  if (r.status !== "verdict") throw new Error(`expected a verdict, got error: ${r.message}`);
  return r;
}

const events = () => AuditLog.readAll(audit.filePath);
const gateVerdicts = () => events().filter((e) => e.type === "verdict" && e.engine === "parity-gate");

/** Every file under `dir` with its sha256, for "unchanged" checks. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).replace(/\\/g, "/")] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** Files of the test root outside the run directory: source, port and harness. */
const outsideSandbox = () => ({ source: snapshot(join(root, "source")), port: snapshot(join(root, "port")), harness: snapshot(join(root, "harness")) });

const is12 = (args: readonly { t: string; v?: unknown }[]) =>
  args.length === 2 && args[0].t === "int" && args[0].v === "1" && args[1].t === "int" && args[1].v === "2";

// ---------------------------------------------------------------------------

describe("correct port -> parity with exactly one Patch_Artifact (Requirements 5.5, 10.1, 10.2, 10.5)", () => {
  it("writes one patch whose pull-request body carries the Parity_Report summary and the digest", async () => {
    const project = { units: [addUnit("add")] };
    const before = outsideSandbox();
    const r = verdictOf(await runEngine(options(project, "add")));

    expect(r).toMatchObject({ verdict: "parity", exitCode: 0 });
    expect(r.failingCheck).toBeUndefined();
    expect(r.report.divergenceCount).toBe(0);
    expect(r.report.counts.replayed).toBeGreaterThanOrEqual(1);
    // Every recorded Case was replayed once per zone it was recorded under.
    expect(r.report.counts.replayed).toBe(r.report.counts.real + r.report.counts.generated);
    expect(r.report.replayedByOrigin).toEqual({ real: r.report.counts.real, generated: r.report.counts.generated });

    // Exactly one Patch_Artifact: one directory under patches/ with the patch and the body.
    const patches = readdirSync(join(outDir(), "patches"));
    expect(patches).toHaveLength(1);
    expect(readdirSync(join(outDir(), "patches", patches[0])).sort()).toEqual(["changes.patch", "pr-body.md"]);
    expect(r.files.patch?.patchPath).toBe(join(outDir(), "patches", patches[0], "changes.patch"));

    const body = readFileSync(r.files.patch!.prBodyPath, "utf8");
    expect(body).toBe(r.files.patch!.prBody);
    expect(body).toContain("- Verdict: parity");
    expect(body).toContain(`- Cases recorded: ${r.report.counts.real} Real_Input, ${r.report.counts.generated} Generated_Input`);
    expect(body).toContain("- Fuzzer seed: 7");
    expect(body).toContain("- Divergences: 0");
    expect(body).toContain(r.report.traceDigest);
    expect(r.report.traceDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(readFileSync(r.files.patch!.patchPath, "utf8")).toContain(`+${PORT_TEXT.trimEnd()}`);

    // One gate verdict entry; the chain stays intact.
    const v = gateVerdicts();
    expect(v).toHaveLength(1);
    expect(v[0].detail).toMatchObject({
      unit: "src/math.fx#add",
      verdict: "parity",
      counts: { real: r.report.counts.real, generated: r.report.counts.generated, unrecordable: 0 },
      divergences: 0,
      traceDigest: r.report.traceDigest,
    });
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);

    // Nothing outside the sandbox output directory changed.
    expect(outsideSandbox()).toEqual(before);
  });

  it("writes the patch as a modification when the file existed before the port", async () => {
    const project = { units: [addUnit("add")] };
    const r = verdictOf(await runEngine(options(project, "add", { before: { "math.fx": "fn add(a, b) = a - b\n" } })));
    expect(r.verdict).toBe("parity");
    const patch = readFileSync(r.files.patch!.patchPath, "utf8");
    expect(patch).toContain("-fn add(a, b) = a - b");
    expect(patch).toContain("+fn add(a, b) = a + b");
  });
});

describe("mutant -> failed with the diverging Case named (Requirements 5.3, 10.1)", () => {
  it("lists every diverging Case with input, origin, zone, locale and fields, and compares every remaining Case", async () => {
    // The mutant (a - b) runs only on the Case (1, 2): every other Case agrees.
    const project = { units: [addUnit("add", { target: { kind: "mutant", when: (args) => is12(args) } })] };
    const r = verdictOf(await runEngine(options(project, "add")));

    expect(r).toMatchObject({ verdict: "failed", failingCheck: "divergence", exitCode: 1 });
    expect(r.files.patch).toBeUndefined();
    expect(existsSync(join(outDir(), "patches"))).toBe(false);

    const ds = r.report.divergences;
    expect(ds.length).toBeGreaterThanOrEqual(2);
    expect(r.report.divergenceCount).toBe(ds.length);
    for (const d of ds) {
      expect(is12(d.case as { t: string; v?: unknown }[])).toBe(true);
      expect(d.fields.length).toBeGreaterThan(0);
      expect(d.source).toMatchObject({ kind: "return", value: int(3) });
      expect(d.target).toMatchObject({ kind: "return", value: int(-1) });
    }
    // The Real_Input (1, 2) diverges under both zones.
    const real = ds.filter((d) => d.origin === "real");
    expect(real.map((d) => d.zone).sort()).toEqual(["Asia/Ho_Chi_Minh", "UTC"]);
    expect(real.every((d) => d.locale === "vi-VN")).toBe(true);

    // Replay did not stop at the first Divergence.
    expect(r.report.counts.replayed).toBe(r.report.counts.real + r.report.counts.generated);
    expect(r.report.reason).toBe(`${ds.length} Divergence${ds.length === 1 ? "" : "s"}`);

    // The markdown names the Case.
    const md = readFileSync(r.files.reportMarkdown, "utf8");
    expect(md).toContain("Verdict: **failed (check: divergence)**");
    // Values print in Trace_Codec text form.
    expect(md).toContain('- Input: `({"t":"int","v":"1"}, {"t":"int","v":"2"})`');
    expect(md).toContain("- Origin: Real_Input");
    expect(md).toContain("- Zone / locale: Asia/Ho_Chi_Minh / vi-VN");

    expect(gateVerdicts()[0].detail).toMatchObject({ verdict: "failed", failingCheck: "divergence", divergences: ds.length });
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);
  });

  it("fails a port whose missing Observation counts as a Divergence", async () => {
    const project = { units: [addUnit("add", { target: { kind: "missing", reason: "child exited", when: (args) => is12(args) } })] };
    const r = verdictOf(await runEngine(options(project, "add")));
    expect(r).toMatchObject({ verdict: "failed", failingCheck: "divergence" });
    expect(r.report.divergences.some((d) => d.target.kind === "missing" && d.target.reason === "child exited")).toBe(true);
  });
});

describe("tampered Trace_File (Requirement 5.7)", () => {
  it("stops before the build and before any Case, records both digests and writes no patch", async () => {
    const project = { units: [addUnit("add")] };
    const first = verdictOf(await runEngine(options(project, "add")));
    expect(first.verdict).toBe("parity");
    const text = readFileSync(first.tracePath!, "utf8");
    const changed = text.replace('{"t":"int","v":"3"}', '{"t":"int","v":"4"}');
    expect(changed).not.toBe(text);
    writeFileSync(first.tracePath!, changed);
    rmSync(join(outDir(), "patches"), { recursive: true, force: true });

    const fresh = new FixtureLog();
    log = fresh;
    const r = verdictOf(await runEngine(options(project, "add", { tracePath: first.tracePath })));
    expect(r).toMatchObject({ verdict: "trace tampered", exitCode: 1 });
    expect(r.failingCheck).toBeUndefined();
    expect(fresh.builds).toEqual([]);
    expect(fresh.count("target")).toBe(0);
    expect(fresh.count("source")).toBe(0);
    expect(r.report.counts.replayed).toBe(0);
    expect(r.report.tampered?.expectedDigest).toBe(first.report.traceDigest);
    expect(r.report.tampered?.computedDigest).toMatch(/^[0-9a-f]{64}$/);
    expect(r.report.tampered?.computedDigest).not.toBe(first.report.traceDigest);
    expect(r.files.patch).toBeUndefined();
    expect(existsSync(join(outDir(), "patches"))).toBe(false);

    // The Audit_Log records the expected and computed digests.
    const replayEntry = events().find((e) => e.type === "verdict" && (e.detail as { verdict?: string }).verdict === "trace tampered" && e.engine !== "parity-gate");
    expect(replayEntry?.detail).toMatchObject({ expectedDigest: r.report.tampered!.expectedDigest, computedDigest: r.report.tampered!.computedDigest });
    const gate = gateVerdicts().at(-1)!;
    expect(gate.detail).toMatchObject({ verdict: "trace tampered", tampered: r.report.tampered });
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);

    // The tampered file itself is left as it is.
    expect(readFileSync(first.tracePath!, "utf8")).toBe(changed);
  });
});

describe("build failure (Requirements 5.9, 5.12, 10.1)", () => {
  it("runs zero Cases on the target, reports the exit code and the last 50 lines, and writes no patch", async () => {
    const project = { units: [addUnit("add")] };
    const output = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\n") + "\n";
    const r = verdictOf(await runEngine(options(project, "add", { targetOpts: { build: { exitCode: 2, output } } })));

    expect(r).toMatchObject({ verdict: "failed", failingCheck: "build", exitCode: 1 });
    expect(r.report.buildExitCode).toBe(2);
    const tail = r.report.buildTail!.split("\n");
    expect(tail).toHaveLength(50);
    expect(tail[0]).toBe("line 11");
    expect(tail.at(-1)).toBe("line 60");
    expect(log.builds).toHaveLength(1);
    expect(log.count("target")).toBe(0);
    expect(r.report.counts.replayed).toBe(0);
    expect(r.files.patch).toBeUndefined();
    expect(readFileSync(r.files.reportMarkdown, "utf8")).toContain("Exit code 2. Last lines of output:");
    expect(gateVerdicts()[0].detail).toMatchObject({ verdict: "failed", failingCheck: "build" });
  });

  it("names build ahead of a Stub_Gate marker in the same port", async () => {
    writeFileSync(join(root, "port", "math.fx"), "fn add(a, b) = a + b // TODO\n");
    const project = { units: [addUnit("add")] };
    const r = verdictOf(await runEngine(options(project, "add", { targetOpts: { build: { exitCode: 1, output: "boom" } } })));
    expect(r.failingCheck).toBe("build");
    expect(r.report.stubHits).toEqual([{ marker: "TODO", file: "math.fx", line: 1 }]);
  });
});

describe("Stub_Gate inside the engine run (Requirement 10.6)", () => {
  it("fails a correct-behaving port at stub, naming the file and line, with zero Divergences", async () => {
    writeFileSync(join(root, "port", "math.fx"), PORT_TEXT);
    writeFileSync(join(root, "port", "helpers.ts"), "export const x = 1;\nexport function later(): never {\n  throw new Error(\"not implemented\");\n}\n");
    writeFileSync(join(root, "port", "extra.py"), "def helper(x):\n    pass\n");
    const project = { units: [addUnit("add")] };
    const r = verdictOf(await runEngine(options(project, "add")));
    expect(r).toMatchObject({ verdict: "failed", failingCheck: "stub", exitCode: 1 });
    expect(r.report.divergenceCount).toBe(0);
    expect(r.report.stubHits).toContainEqual({ marker: "pass-only body", file: "extra.py", line: 2 });
    expect(r.report.stubHits).toContainEqual({ marker: 'throw new Error("not implemented")', file: "helpers.ts", line: 3 });
    expect(r.files.patch).toBeUndefined();
  });
});

describe("Guard denial (Requirement 10.9)", () => {
  it("dry-run: the first write is denied, nothing is written and the rule id is returned", async () => {
    const project = { units: [addUnit("add")] };
    const before = outsideSandbox();
    const r = await runEngine(options(project, "add", { sandbox: openSandbox({ dryRun: true }) }));
    expect(r).toMatchObject({ status: "error", exitCode: 1, ruleId: "G-DENY-DRYRUN" });
    expect(r.message).toContain("write ");
    expect(outsideSandbox()).toEqual(before);
    expect(snapshot(outDir())).toEqual({});
    const denied = events().filter((e) => e.type === "guard_decision" && (e.detail as { outcome?: string }).outcome === "denied");
    expect(denied.length).toBeGreaterThanOrEqual(1);
    expect(denied[0].detail).toMatchObject({ kind: "write", ruleId: "G-DENY-DRYRUN" });
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);
  });

  it("secret file in the port: the read is denied with the secret-file rule id and its content is not returned", async () => {
    // Built at runtime so no key-like assignment lands in the source (Secret_Scan stays clean).
    const planted = ["planted", "secret", "value", "123"].join("-");
    writeFileSync(join(root, "port", ".env"), `SIE_API_KEY=${planted}\n`);
    const project = { units: [addUnit("add")] };
    const before = outsideSandbox();
    const r = await runEngine(options(project, "add", { portFiles: ["math.fx", ".env"] }));
    expect(r).toMatchObject({ status: "error", exitCode: 1, ruleId: "G-DENY-5" });
    expect(r.message).toContain("read ");
    expect(r.message).not.toContain(planted);
    expect(outsideSandbox()).toEqual(before);
    expect(existsSync(join(outDir(), "patches"))).toBe(false);
    expect(readFileSync(audit.filePath, "utf8")).not.toContain(planted);
  });

  it("no --approve: the write is gated, not performed, and G-GATE-7 is returned", async () => {
    const project = { units: [addUnit("add")] };
    const before = outsideSandbox();
    const r = await runEngine(options(project, "add", { sandbox: openSandbox({ approved: false }) }));
    expect(r).toMatchObject({ status: "error", exitCode: 1, ruleId: "G-GATE-7" });
    expect(outsideSandbox()).toEqual(before);
    expect(snapshot(outDir())).toEqual({});
    const gated = events().filter((e) => e.type === "guard_decision" && (e.detail as { outcome?: string }).outcome === "gated");
    expect(gated[0].detail).toMatchObject({ ruleId: "G-GATE-7" });
  });
});

describe("Refuse_Path (Requirements 10.4, 10.7)", () => {
  it("refuses before recording, records each signal, zero tokens for the Unit and no file outside the sandbox", async () => {
    const project = { units: [addUnit("add")] };
    const sandbox = openSandbox();
    // Another Unit of the same run already spent tokens; the refused Unit stays at zero.
    appendCost(sandbox.runDir, mockLlmEntry({ runId: RUN_ID, functionName: "src/other.fx#other", inputTokens: 120, outputTokens: 30 }));
    const before = outsideSandbox();
    const r = verdictOf(
      await runEngine(
        options(project, "add", {
          sandbox,
          scanner: () => [
            { kind: "clock", file: "src/math.fx", line: 12 },
            { kind: "random", file: "src/rand.fx", line: 3, detail: "Math.random" },
          ],
        }),
      ),
    );

    expect(r).toMatchObject({ verdict: "refused", exitCode: 1 });
    expect(r.report.nondeterminism).toEqual([
      { kind: "clock", file: "src/math.fx", line: 12, side: "source" },
      { kind: "random", file: "src/rand.fx", line: 3, side: "source", detail: "Math.random" },
    ]);
    expect(r.report.reason).toContain("clock at src/math.fx:12 (and 1 more)");

    // Before anything ran: no source Case, no build, no target Case.
    expect(log.count()).toBe(0);
    expect(log.builds).toEqual([]);

    // Cost_Ledger: the Unit row is all zeros, never empty.
    const cost = JSON.parse(readFileSync(r.files.costLedger, "utf8"));
    const row = cost.units.find((u: { unit: string }) => u.unit === "src/math.fx#add");
    expect(row).toEqual({
      unit: "src/math.fx#add",
      llm: [],
      llmInputTokens: 0,
      llmOutputTokens: 0,
      sieCalls: { encode: 0, rerank: 0, classify: 0, extract: 0, guard: 0 },
      costUsd: "0.000000",
      incomplete: false,
    });
    expect(cost).toMatchObject({ context: "no SIE", costLabel: "estimated" });

    // Audit_Log: one refusal per signal with kind, file and line; one gate verdict.
    const refusals = events().filter((e) => e.type === "refusal" && e.engine === "refuse");
    expect(refusals.map((e) => e.detail)).toEqual([
      expect.objectContaining({ unit: "src/math.fx#add", kind: "clock", file: "src/math.fx", line: 12 }),
      expect.objectContaining({ unit: "src/math.fx#add", kind: "random", file: "src/rand.fx", line: 3 }),
    ]);
    expect(gateVerdicts()).toHaveLength(1);
    expect(gateVerdicts()[0].detail).toMatchObject({ verdict: "refused", nondeterminism: 2 });
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);

    // Files: only the report pair and the Cost_Ledger in the sandbox, nothing outside it, no patch, no trace.
    expect(outsideSandbox()).toEqual(before);
    expect(r.files.patch).toBeUndefined();
    const written = Object.keys(snapshot(outDir())).sort();
    expect(written).toHaveLength(3);
    expect(written).toContain("cost-ledger.json");
    expect(written.filter((f) => f.startsWith("reports/"))).toHaveLength(2);
    const md = readFileSync(r.files.reportMarkdown, "utf8");
    expect(md).toContain("Verdict: **refused**");
    expect(md).toContain("- clock (source) at src/math.fx:12");
  });

  it("keeps per-Unit rows for a run with a parity Unit and a refused Unit, all zeros", async () => {
    const project = { units: [addUnit("add"), addUnit("sub")] };
    const sandbox = openSandbox();
    const a = verdictOf(await runEngine(options(project, "add", { sandbox })));
    expect(a.verdict).toBe("parity");
    const b = verdictOf(await runEngine(options(project, "sub", { sandbox, scanner: () => [{ kind: "zone", file: "src/math.fx", line: 4 }] })));
    expect(b.verdict).toBe("refused");

    const cost = JSON.parse(readFileSync(b.files.costLedger, "utf8"));
    expect(cost.units.map((u: { unit: string }) => u.unit)).toEqual(["src/math.fx#add", "src/math.fx#sub"]);
    for (const u of cost.units) expect(u).toMatchObject({ llm: [], llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000" });
    expect(cost.run).toMatchObject({ llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000", incomplete: false });
    expect(gateVerdicts().map((e) => (e.detail as { verdict: string }).verdict)).toEqual(["parity", "refused"]);
    // Only the parity Unit has a Patch_Artifact.
    expect(readdirSync(join(outDir(), "patches"))).toHaveLength(1);
    expect(b.files.patch).toBeUndefined();
  });
});
