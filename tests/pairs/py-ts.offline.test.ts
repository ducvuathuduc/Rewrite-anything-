/**
 * Offline parity test for the Python to TypeScript pair (task 13.6;
 * Requirements 11.4, 11.7, 11.8).
 *
 * The full engine run (`runEngine`) with the default registry's
 * `python->typescript` Adapter_Pair records `rounding.py#round_half_even`
 * (Python `round()`, half-even), replays the correct TypeScript port and gets
 * "parity", then gates a mutant on the same Trace_File. The mutant differs by
 * one numeric constant, which turns it into plain `Math.round` (ties go up),
 * and gets "failed" with the tie Cases (0.5, 2.5, ...) named as Divergences.
 *
 * No network and no key: the sandbox allows no host, every provider key
 * variable is unset for the test, and the run makes no LLM or SIE call. A
 * missing Python 3 or tsc fails every test with the toolchain's name
 * (`requireToolchain`); it is never skipped (Requirement 11.7).
 */
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PY_TS_PAIR, createDefaultRegistry, type DefaultRegistry } from "../../src/adapters/index.js";
import { tscScriptPath } from "../../src/adapters/lang/node.js";
import { AuditLog } from "../../src/audit.js";
import type { Canonical } from "../../src/engine/canonical.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import { type EngineRunOptions, type EngineRunResult, runEngine } from "../../src/engine/engine-run.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import type { PinnedEnv } from "../../src/engine/types.js";
import { MissingToolchainError, findPython, requireToolchain } from "../helpers/toolchains.js";

const FIXTURES = fileURLToPath(new URL("../fixtures/pairs/py-ts/", import.meta.url));
const SOURCE = join(FIXTURES, "source");
const CORRECT = join(FIXTURES, "correct");
const MUTANT = join(FIXTURES, "mutant");
const UNIT = { file: "rounding.py", symbol: "round_half_even" };
const RUN_ID = "py-ts-offline";

const ENV: PinnedEnv = {
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC"],
  locales: ["en-US"],
  seed: 1,
  vars: {},
  defaults: ["instant", "seed", "vars"],
};

const CONFIG: RunConfig = { pinned: ENV, caseBudget: 40, fuzzSeed: 11, floatTolerance: {}, messageMatching: [] };

let registry: DefaultRegistry;
let work: string;
let audit: AuditLog;
let sandbox: Sandbox;
let pythonVersion = "";
const savedEnv: Record<string, string | undefined> = {};

requireToolchain(() => {
  const python = findPython();
  if (tscScriptPath() === undefined) throw new MissingToolchainError("tsc (the typescript package; run npm ci)", ["node_modules/typescript/bin/tsc"]);
  // The pair reads TWINPORT_PYTHON when it is created.
  savedEnv.TWINPORT_PYTHON = process.env.TWINPORT_PYTHON;
  process.env.TWINPORT_PYTHON = python;
  for (const k of KEY_ENV_NAMES) {
    savedEnv[k] = process.env[k];
    delete process.env[k];
  }
  registry = createDefaultRegistry();
});

beforeAll(async () => {
  if (registry === undefined) return; // requireToolchain fails every test with the toolchain's name.
  work = mkdtempSync(join(tmpdir(), "twinport-py-ts-"));
  audit = new AuditLog(join(work, "runs", RUN_ID, "audit.jsonl"), RUN_ID, []);
  sandbox = Sandbox.open({ runId: RUN_ID, runsDir: join(work, "runs"), sourceDir: SOURCE, allowedHosts: [], approved: true, dryRun: false, audit });
  const versions = await registry.checkToolchains(PY_TS_PAIR, { audit });
  pythonVersion = versions.find((v) => v.toolchain === "python")?.version ?? "";
}, 60_000);

afterAll(() => {
  registry?.disposeAll();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (work !== undefined) rmSync(work, { recursive: true, force: true });
});

function options(portDir: string, over: Partial<EngineRunOptions> = {}): EngineRunOptions {
  const pair = registry.get(PY_TS_PAIR);
  return {
    unit: UNIT,
    repoRoot: SOURCE,
    source: pair.source(),
    target: pair.target(),
    portDir,
    pair,
    config: CONFIG,
    sandbox,
    commit: "0".repeat(40),
    toolchain: { name: "python", version: pythonVersion },
    scanner: pair.scanner,
    sieConfigured: false,
    keyValues: [],
    shrink: false,
    ...over,
  };
}

function verdictOf(r: EngineRunResult): Extract<EngineRunResult, { status: "verdict" }> {
  if (r.status !== "verdict") throw new Error(`expected a verdict, got error: ${r.message}`);
  return r;
}

const floatArg = (args: readonly Canonical[]): string | undefined =>
  args.length === 1 && args[0].t === "float" ? (args[0] as { v: string }).v : undefined;

let tracePath: string | undefined;

describe("python->typescript offline parity (Requirements 11.4, 11.7)", () => {
  it("records the Unit and gets parity for the half-even port", async () => {
    expect(registry.names()).toContain(PY_TS_PAIR);
    const r = verdictOf(await runEngine(options(CORRECT)));

    expect(r.message).toContain("parity");
    expect(r).toMatchObject({ verdict: "parity", exitCode: 0 });
    expect(r.report.divergenceCount).toBe(0);
    // The Real_Inputs of test_rounding.py and the Fuzzer Cases were all replayed.
    expect(r.report.counts.real).toBe(10);
    expect(r.report.counts.generated).toBeGreaterThan(0);
    expect(r.report.counts.replayed).toBe(r.report.counts.real + r.report.counts.generated);
    expect(r.report.context).toBe("no SIE");
    expect(r.files.patch).toBeDefined();
    expect(r.tracePath).toBeDefined();
    tracePath = r.tracePath;
  });

  it("gets failed for the Math.round mutant, naming the tie Cases", async () => {
    expect(tracePath, "the parity run did not write a Trace_File").toBeDefined();
    const r = verdictOf(await runEngine(options(MUTANT, { tracePath })));

    expect(r).toMatchObject({ verdict: "failed", failingCheck: "divergence", exitCode: 1 });
    expect(r.files.patch).toBeUndefined();
    const diverging = r.report.divergences.map((d) => floatArg(d.case as Canonical[]));
    // Ties whose half-up result is odd: 0.5 -> 1 (not 0), 2.5 -> 3 (not 2), -1.5 -> -1 (not -2).
    expect(diverging).toEqual(expect.arrayContaining(["0.5", "2.5", "-1.5"]));
    // Non-ties and even half-up results agree.
    for (const same of ["1.5", "-0.5", "-2.5", "2.4", "2.6", "-3.7", "1234.5678"]) expect(diverging).not.toContain(same);
    const tie = r.report.divergences.find((d) => floatArg(d.case as Canonical[]) === "2.5")!;
    expect(tie.origin).toBe("real");
    expect(tie.source).toMatchObject({ kind: "return", value: { t: "float", v: "2" } });
    expect(tie.target).toMatchObject({ kind: "return", value: { t: "float", v: "3" } });

    const md = readFileSync(r.files.reportMarkdown, "utf8");
    expect(md).toContain("Verdict: **failed (check: divergence)**");
    expect(md).toContain('{"t":"float","v":"2.5"}');
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);
  });
});
