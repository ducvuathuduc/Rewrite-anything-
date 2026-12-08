/**
 * Offline parity test for the Python -> Go Adapter_Pair (task 13.4;
 * Requirements 11.4, 11.7).
 *
 * The full engine run (`runEngine`) with the default registry's `python->go`
 * pair records the fixture Unit `pricing/buckets.py#bucket` (Python floor
 * division `n // size`), replays the correct Go port for verdict "parity", then
 * replays the same Trace_File against a mutant that differs by one numeric
 * constant and so behaves as plain Go `/` (truncation toward zero), for verdict
 * "failed" naming a diverging Case with a negative operand.
 *
 * No network (the Go build runs with GOPROXY=off, nothing else leaves the
 * machine), no LLM or SIE key (the engine run makes no such call; zero tokens
 * in the Cost_Ledger). A missing Python 3 or Go fails every test here with the
 * toolchain's name; nothing is skipped.
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { type DefaultRegistry, PY_GO_PAIR, createDefaultRegistry } from "../../src/adapters/index.js";
import type { AdapterPair } from "../../src/adapters/types.js";
import { AuditLog } from "../../src/audit.js";
import { int } from "../../src/engine/canonical.js";
import { type EngineRunOptions, type EngineRunResult, runEngine } from "../../src/engine/engine-run.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import type { Divergence } from "../../src/engine/types.js";
import { findGo, findPython, requireToolchain } from "../helpers/toolchains.js";

const FIXTURES = join(__dirname, "..", "fixtures", "pairs", "py-go");
const SOURCE = join(FIXTURES, "source");
const PORT = join(FIXTURES, "port");
const MUTANT = join(FIXTURES, "mutant");
const UNIT = { file: "pricing/buckets.py", symbol: "bucket" };
const RUN_ID = "py-go-offline";
const TIMEOUT_MS = 600_000;

const config: RunConfig = {
  pinned: {
    instant: "2026-01-15T12:00:00.000Z",
    zones: ["UTC"],
    locales: ["en-US"],
    seed: 1,
    vars: {},
    defaults: ["instant", "zones", "locales", "seed", "vars"],
  },
  caseBudget: 40,
  fuzzSeed: 7,
  floatTolerance: {},
  messageMatching: [],
};

/** Code lines of a Go file: comment lines and blank lines dropped. */
const codeLines = (path: string): string[] =>
  readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l !== "" && !l.startsWith("//"));

function verdictOf(r: EngineRunResult): Extract<EngineRunResult, { status: "verdict" }> {
  if (r.status !== "verdict") throw new Error(`expected a verdict, got error: ${r.message}`);
  return r;
}

const intArg = (d: Divergence, i: number): bigint | undefined => {
  const a = (d.case as { t: string; v?: unknown }[])[i];
  return a?.t === "int" && typeof a.v === "string" ? BigInt(a.v) : undefined;
};

describe("python->go offline parity (Requirements 11.4, 11.7)", () => {
  const saved = { TWINPORT_PYTHON: process.env.TWINPORT_PYTHON, GO_BIN: process.env.GO_BIN };
  let registry: DefaultRegistry;
  let pair: AdapterPair;
  let pythonVersion = "";
  let root = "";
  let sandbox: Sandbox;
  let tracePath: string | undefined;

  requireToolchain(() => {
    // A missing toolchain throws MissingToolchainError naming it (Requirement 11.7).
    const python = findPython();
    const go = findGo();
    process.env.TWINPORT_PYTHON = python;
    process.env.GO_BIN = go;
    pythonVersion = spawnSync(python, ["--version"], { encoding: "utf8", windowsHide: true }).stdout.trim().replace(/^Python\s+/, "");
    registry = createDefaultRegistry();
    pair = registry.get(PY_GO_PAIR);
    root = mkdtempSync(join(tmpdir(), "twinport-py-go-"));
    sandbox = Sandbox.open({
      runId: RUN_ID,
      runsDir: join(root, "runs"),
      sourceDir: SOURCE,
      allowedHosts: [],
      approved: true,
      dryRun: false,
      audit: new AuditLog(join(root, "runs", RUN_ID, "audit.jsonl"), RUN_ID, []),
    });
  }, 120_000);

  afterAll(() => {
    registry?.disposeAll();
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    if (root !== "") rmSync(root, { recursive: true, force: true });
  });

  const options = (portDir: string, over: Partial<EngineRunOptions> = {}): EngineRunOptions => ({
    unit: UNIT,
    repoRoot: SOURCE,
    source: pair.source(),
    target: pair.target(),
    portDir,
    pair,
    config,
    sandbox,
    commit: "0".repeat(40),
    toolchain: { name: "python", version: pythonVersion },
    ...(pair.scanner === undefined ? {} : { scanner: pair.scanner }),
    sieConfigured: false,
    keyValues: [],
    shrink: { maxCases: 2, maxSteps: 40 },
    ...over,
  });

  it("the mutant differs from the correct port by one numeric constant", () => {
    const port = codeLines(join(PORT, "bucket.go"));
    const mutant = codeLines(join(MUTANT, "bucket.go"));
    expect(mutant).toHaveLength(port.length);
    const changed = port.map((l, i) => [l, mutant[i]] as const).filter(([a, b]) => a !== b);
    expect(changed).toEqual([["q -= 1", "q -= 0"]]);
    expect(readFileSync(join(MUTANT, "go.mod"), "utf8")).toBe(readFileSync(join(PORT, "go.mod"), "utf8"));
  });

  it(
    "records the Unit and replays the correct Go port: verdict parity",
    async () => {
      const r = verdictOf(await runEngine(options(PORT)));
      expect(r.verdict, r.message).toBe("parity");
      expect(r.exitCode).toBe(0);
      expect(r.report.pair).toBe("python->go");
      expect(r.report.divergenceCount).toBe(0);
      // The harvested Real_Inputs (7 calls in tests/test_buckets.py) and Generated_Inputs were all replayed.
      expect(r.report.counts.real).toBe(7);
      expect(r.report.counts.generated).toBeGreaterThan(40);
      expect(r.report.counts.replayed).toBe(r.report.counts.real + r.report.counts.generated);
      expect(r.files.patch).toBeDefined();
      expect(r.tracePath).toBeDefined();
      tracePath = r.tracePath;

      // No LLM or SIE call: the Cost_Ledger row is all zeros, context "no SIE".
      const cost = JSON.parse(readFileSync(r.files.costLedger, "utf8"));
      expect(cost.context).toBe("no SIE");
      expect(cost.run).toMatchObject({ llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000" });
      expect(AuditLog.verifyChain(sandbox.audit.filePath).ok).toBe(true);
    },
    TIMEOUT_MS,
  );

  it(
    "replays the same Trace_File against the truncating mutant: verdict failed naming a negative-operand Case",
    async () => {
      expect(tracePath, "the parity test must run first and produce a Trace_File").toBeDefined();
      const r = verdictOf(await runEngine(options(MUTANT, { tracePath })));
      expect(r.verdict, r.message).toBe("failed");
      expect(r.failingCheck).toBe("divergence");
      expect(r.exitCode).toBe(1);
      expect(r.files.patch).toBeUndefined();

      const ds = r.report.divergences;
      expect(ds.length).toBeGreaterThanOrEqual(1);
      expect(r.report.divergenceCount).toBe(ds.length);
      // Every Divergence is the truncation case: exactly one operand negative, inexact quotient, target = source + 1.
      for (const d of ds) {
        const n = intArg(d, 0)!;
        const size = intArg(d, 1)!;
        expect((n < 0n) !== (size < 0n), `Case (${n}, ${size})`).toBe(true);
        expect(n % size).not.toBe(0n);
        expect(d.source.kind).toBe("return");
        expect(d.target.kind).toBe("return");
      }

      // The Real_Input bucket(-7, 2): Python gives -4, the mutant gives -3.
      const real = ds.find((d) => d.origin === "real" && intArg(d, 0) === -7n && intArg(d, 1) === 2n);
      expect(real, "Divergence for the Real_Input (-7, 2)").toBeDefined();
      expect(real!.source).toMatchObject({ kind: "return", value: int(-4) });
      expect(real!.target).toMatchObject({ kind: "return", value: int(-3) });
      expect(real!.fields).toContain("value");
      expect(ds.some((d) => d.origin === "real" && intArg(d, 0) === 7n && intArg(d, 1) === -2n)).toBe(true);

      // The markdown Parity_Report names the diverging Case.
      const md = readFileSync(r.files.reportMarkdown, "utf8");
      expect(md).toContain("Verdict: **failed (check: divergence)**");
      expect(md).toContain('- Input: `({"t":"int","v":"-7"}, {"t":"int","v":"2"})`');
      expect(AuditLog.verifyChain(sandbox.audit.filePath).ok).toBe(true);
    },
    TIMEOUT_MS,
  );
});
