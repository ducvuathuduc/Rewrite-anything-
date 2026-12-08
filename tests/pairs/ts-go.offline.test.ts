/**
 * Offline parity test for the TypeScript -> Go pair (task 13.3; Requirements
 * 11.4, 11.7). The full engine run (record -> replay -> diff -> fuzz -> gate)
 * with the default registry's `typescript->go` Adapter_Pair over a fixture
 * Unit: the correct Go port gives "parity"; a port with one changed constant
 * gives "failed" naming the diverging Cases. No network, no key. A missing Go
 * toolchain fails every test with its name (never a skip).
 */
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDefaultRegistry, TS_GO_PAIR } from "../../src/adapters/index.js";
import { AuditLog } from "../../src/audit.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import { float } from "../../src/engine/canonical.js";
import { encodeCanonical } from "../../src/engine/trace-codec.js";
import { type EngineRunResult, runEngine } from "../../src/engine/engine-run.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import type { PinnedEnv } from "../../src/engine/types.js";
import { findGo, requireToolchain } from "../helpers/toolchains.js";

const fixtures = join(__dirname, "..", "fixtures", "pairs", "ts-go");
const sourceDir = join(fixtures, "source");
const correctPort = join(fixtures, "correct");
const mutantPort = join(fixtures, "mutant");
const UNIT = { file: "src/temperature.ts", symbol: "toFahrenheit" };

const ENV: PinnedEnv = {
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC", "Asia/Ho_Chi_Minh"],
  locales: ["vi-VN"],
  seed: 1,
  vars: {},
  defaults: ["instant", "seed", "vars"],
};
const CONFIG: RunConfig = { pinned: ENV, caseBudget: 20, fuzzSeed: 13, floatTolerance: {}, messageMatching: [] };

const registry = createDefaultRegistry();
let runsDir: string;
const savedKeys: Record<string, string | undefined> = {};

/** Every file under `dir` with its sha256, to prove the fixtures are left unchanged. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of readdirSync(d).sort()) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p).replace(/\\/g, "/")] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

async function run(portDir: string, runId: string): Promise<{ result: Extract<EngineRunResult, { status: "verdict" }>; audit: AuditLog }> {
  const pair = registry.get(TS_GO_PAIR);
  const audit = new AuditLog(join(runsDir, runId, "audit.jsonl"), runId, []);
  const sandbox = Sandbox.open({ runId, runsDir, sourceDir, allowedHosts: [], approved: true, dryRun: false, audit });
  const r = await runEngine({
    unit: UNIT,
    repoRoot: sourceDir,
    source: pair.source(),
    target: pair.target(),
    portDir,
    pair,
    config: CONFIG,
    sandbox,
    commit: "0".repeat(40),
    toolchain: { name: "node", version: process.versions.node },
    scanner: pair.scanner,
    sieConfigured: false,
    keyValues: [],
    // Shrink at most two diverging Generated_Inputs so the mutant run stays short.
    shrink: { maxCases: 2 },
  });
  if (r.status !== "verdict") throw new Error(`expected a verdict, got error: ${r.message}`);
  return { result: r, audit };
}

describe("TypeScript -> Go offline parity (task 13.3; Requirements 11.4, 11.7)", () => {
  requireToolchain(() => {
    findGo();
  });

  beforeAll(() => {
    runsDir = mkdtempSync(join(tmpdir(), "twinport-ts-go-"));
    // No key reaches the run: provider keys are blanked for the duration of the suite.
    for (const k of KEY_ENV_NAMES) {
      savedKeys[k] = process.env[k];
      process.env[k] = "";
    }
  });

  afterAll(() => {
    registry.disposeAll();
    for (const k of KEY_ENV_NAMES) {
      if (savedKeys[k] === undefined) delete process.env[k];
      else process.env[k] = savedKeys[k];
    }
    rmSync(runsDir, { recursive: true, force: true });
  });

  it("gives \"parity\" for the correct Go port, with zero LLM and SIE calls", async () => {
    const before = { source: snapshot(sourceDir), port: snapshot(correctPort) };
    const { result } = await run(correctPort, "ts-go-correct");

    expect(result.verdict, result.message).toBe("parity");
    expect(result.exitCode).toBe(0);
    expect(result.report.pair).toBe(TS_GO_PAIR);
    expect(result.report.divergenceCount).toBe(0);
    // Counts are per Case and pinned zone/locale combination: 3 harvested calls x 2 zones x 1 locale.
    expect(result.report.counts.real).toBe(3 * ENV.zones.length * ENV.locales.length);
    expect(result.report.counts.generated).toBeGreaterThan(0);
    expect(result.report.counts.replayed).toBeGreaterThan(result.report.counts.real);
    expect(result.files.patch).toBeDefined();

    const ledger = JSON.parse(readFileSync(result.files.costLedger, "utf8"));
    expect(ledger.context).toBe("no SIE");
    expect(ledger.run.llmInputTokens).toBe(0);
    expect(ledger.run.llmOutputTokens).toBe(0);
    expect(Object.values(ledger.run.sieCalls).every((n) => n === 0)).toBe(true);

    expect({ source: snapshot(sourceDir), port: snapshot(correctPort) }).toEqual(before);
  }, 300_000);

  it("gives \"failed\" for the port with one changed constant, naming the diverging Cases", async () => {
    const before = snapshot(mutantPort);
    const { result, audit } = await run(mutantPort, "ts-go-mutant");

    expect(result.verdict, result.message).toBe("failed");
    expect(result.failingCheck).toBe("divergence");
    expect(result.exitCode).toBe(1);
    expect(result.files.patch).toBeUndefined();
    expect(result.report.divergenceCount).toBeGreaterThanOrEqual(1);

    // The real input 100 °C: source 212, mutant 211.
    const hundred = result.report.divergences.find(
      (d) => d.origin === "real" && d.case.length === 1 && encodeCanonical(d.case[0]!) === encodeCanonical(float(100)),
    );
    expect(hundred, JSON.stringify(result.report.divergences.map((d) => d.case))).toBeDefined();
    expect(hundred!.source).toMatchObject({ kind: "return", value: float(212) });
    expect(hundred!.target).toMatchObject({ kind: "return", value: float(211) });

    // The Parity_Report markdown and the Audit_Log verdict name the failure.
    expect(readFileSync(result.files.reportMarkdown, "utf8")).toMatch(/failed/);
    const verdicts = AuditLog.readAll(audit.filePath).filter((e) => e.type === "verdict" && e.engine === "parity-gate");
    expect(verdicts).toHaveLength(1);
    expect(verdicts[0]!.detail).toMatchObject({ verdict: "failed", divergences: result.report.divergenceCount });

    expect(snapshot(mutantPort)).toEqual(before);
  }, 300_000);
});
