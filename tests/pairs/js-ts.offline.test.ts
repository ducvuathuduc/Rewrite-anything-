/**
 * Offline parity test for the JavaScript -> TypeScript Adapter_Pair (task 13.5;
 * Requirements 11.4, 11.7).
 *
 * Drives the full engine run (record -> replay -> diff -> fuzz -> gate) with
 * the real Node adapters from the default registry on the fixture Unit
 * tests/fixtures/pairs/js-ts/source/src/pricing.js (JSDoc-typed):
 * - the correct TypeScript port gets verdict "parity";
 * - the mutant port (discount constant 0.9 changed to 0.8) gets verdict
 *   "failed" with a Parity_Report naming at least one diverging Case.
 * No network (no allowed hosts) and no LLM or SIE key (key variables removed
 * for the test). A missing toolchain fails every test with its name.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JS_TS_PAIR, type DefaultRegistry, createDefaultRegistry } from "../../src/adapters/index.js";
import type { AdapterPair } from "../../src/adapters/types.js";
import { AuditLog } from "../../src/audit.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import { float } from "../../src/engine/canonical.js";
import { type EngineRunResult, runEngine } from "../../src/engine/engine-run.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const FIXTURE = fileURLToPath(new URL("../fixtures/pairs/js-ts/", import.meta.url));
const UNIT = { file: "src/pricing.js", symbol: "lineTotal" };

const CONFIG: RunConfig = {
  pinned: {
    instant: "2026-01-15T12:00:00.000Z",
    zones: ["UTC"],
    locales: ["en-US"],
    seed: 1,
    vars: {},
    defaults: ["instant", "seed", "vars"],
  },
  caseBudget: 12,
  fuzzSeed: 13,
  floatTolerance: {},
  messageMatching: [],
};

let root: string;
let registry: DefaultRegistry;
let pair: AdapterPair;
const savedKeys: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const k of KEY_ENV_NAMES) {
    savedKeys[k] = process.env[k];
    delete process.env[k];
  }
  root = mkdtempSync(join(tmpdir(), "twinport-js-ts-"));
  for (const d of ["source", "port-correct", "port-mutant"]) cpSync(join(FIXTURE, d), join(root, d), { recursive: true });
  mkdirSync(join(root, "runs"));
  registry = createDefaultRegistry();
  pair = registry.get(JS_TS_PAIR);
});

afterAll(() => {
  registry?.disposeAll();
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  for (const k of KEY_ENV_NAMES) {
    if (savedKeys[k] === undefined) delete process.env[k];
    else process.env[k] = savedKeys[k];
  }
});

async function run(port: "port-correct" | "port-mutant"): Promise<{ result: Extract<EngineRunResult, { status: "verdict" }>; audit: AuditLog }> {
  const runId = `js-ts-${port}`;
  const audit = new AuditLog(join(root, "runs", runId, "audit.jsonl"), runId, []);
  const sandbox = Sandbox.open({
    runId,
    runsDir: join(root, "runs"),
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved: true,
    dryRun: false,
    audit,
  });
  const result = await runEngine({
    unit: UNIT,
    repoRoot: join(root, "source"),
    source: pair.source(),
    target: pair.target(),
    portDir: join(root, port),
    pair,
    config: CONFIG,
    sandbox,
    commit: "0".repeat(40),
    toolchain: { name: "node", version: process.version },
    scanner: pair.scanner,
    sieConfigured: false,
    keyValues: [],
    shrink: { maxCases: 1, maxSteps: 20 },
  });
  if (result.status !== "verdict") throw new Error(`expected a verdict, got error: ${result.message}`);
  return { result, audit };
}

const isRealCase = (args: readonly unknown[]) =>
  JSON.stringify(args) === JSON.stringify([float(2.5), float(12)]);

describe("javascript->typescript offline parity (Requirements 11.4, 11.7)", () => {
  requireToolchain(() => {
    // Every toolchain the pair declares must answer its version query.
    for (const tc of registry.get(JS_TS_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it("correct port -> parity, with no network and no LLM or SIE use", async () => {
    const { result: r, audit } = await run("port-correct");
    expect(r).toMatchObject({ verdict: "parity", exitCode: 0 });
    expect(r.failingCheck).toBeUndefined();
    expect(r.report.pair).toBe(JS_TS_PAIR);
    expect(r.report.divergenceCount).toBe(0);
    // The three literal calls of the source tests were recorded as Real_Inputs, plus Fuzzer Cases.
    expect(r.report.counts.real).toBe(3);
    expect(r.report.counts.generated).toBeGreaterThan(0);
    expect(r.report.counts.replayed).toBe(r.report.counts.real + r.report.counts.generated);
    expect(r.files.patch).toBeDefined();

    // No LLM tokens and no SIE call; context is "no SIE".
    const cost = JSON.parse(readFileSync(r.files.costLedger, "utf8"));
    expect(cost).toMatchObject({ context: "no SIE", run: { llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000" } });
    // No network action was requested or allowed.
    const events = AuditLog.readAll(audit.filePath);
    expect(events.filter((e) => e.type === "guard_decision" && (e.detail as { kind?: string }).kind === "network")).toEqual([]);
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);
  });

  it("mutant port (one changed constant) -> failed, naming a diverging Case", async () => {
    const { result: r } = await run("port-mutant");
    expect(r).toMatchObject({ verdict: "failed", failingCheck: "divergence", exitCode: 1 });
    expect(r.files.patch).toBeUndefined();
    expect(r.report.divergenceCount).toBeGreaterThanOrEqual(1);
    for (const d of r.report.divergences) expect(d.fields.length).toBeGreaterThan(0);

    // The Real_Input (2.5, 12) is named: 27 from the source, 24 from the mutant.
    const real = r.report.divergences.find((d) => d.origin === "real" && isRealCase(d.case as unknown[]));
    expect(real).toBeDefined();
    expect(real!.source).toMatchObject({ kind: "return", value: float(27) });
    expect(real!.target).toMatchObject({ kind: "return", value: float(24) });

    const md = readFileSync(r.files.reportMarkdown, "utf8");
    expect(md).toContain("Verdict: **failed (check: divergence)**");
    expect(md).toContain(`- Input: \`(${JSON.stringify(float(2.5))}, ${JSON.stringify(float(12))})\``);
  });
});
