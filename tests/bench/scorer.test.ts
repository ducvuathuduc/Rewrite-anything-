/**
 * Benchmark scorer (task 23.4; Requirements 20.3, 21.1).
 *
 * On the javascript->typescript fixture (tests/fixtures/pairs/js-ts): a trace
 * recorded with `record` is sealed into a temporary vault under a key built
 * at runtime, then each run is scored by replaying it through the
 * Parity_Engine with the pair's Target_Adapter. Ports: the correct port, the
 * mutant port (10% discount changed to 20%), a port that does not build, and
 * no port. Offline, no LLM key, no Codex process (the process list is
 * injected as empty).
 */
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JS_TS_PAIR, createDefaultRegistry } from "../../src/adapters/index.js";
import { type BenchPaths, benchPaths, fileDigest } from "../../src/bench/held-out.js";
import { VaultError, scoringDir, sealTrace } from "../../src/bench/held-out-vault.js";
import { SCORER_VERSION, type ScoreInput, type ToolkitGateReport, scoreRun, scorerDifferOptions } from "../../src/bench/scorer.js";
import { replay } from "../../src/engine/replayer.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import type { Divergence } from "../../src/engine/types.js";
import { run } from "../../src/toolkit-cli.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const FIXTURE = fileURLToPath(new URL("../fixtures/pairs/js-ts/", import.meta.url));
const TASK = "fixture-task";
const UNIT = { file: "src/pricing.js", symbol: "lineTotal" };

const BROKEN_PORT = `export function lineTotal(unit: number, qty: number): number {
  return "not a number";
}
`;

let root: string;
let paths: BenchPaths;
let key: Buffer;
let digest: string;
let traceText: string;

const vault = () => ({ paths, key, listProcesses: () => [] });

function input(over: Partial<ScoreInput>): ScoreInput {
  return {
    runId: "run-1",
    taskId: TASK,
    arm: "baseline",
    pair: JS_TS_PAIR,
    unit: UNIT,
    repoRoot: join(root, "source"),
    portDir: join(root, "port-correct"),
    runStatus: "completed",
    claimedDone: true,
    testResults: { passed: 3, total: 3 },
    testsTotal: 3,
    heldOutDigest: digest,
    ...over,
  };
}

/** Divergences the engine reports for the mutant port over the trace, as the Toolkit_Arm's gate would. */
async function mutantDivergences(): Promise<Divergence[]> {
  const registry = createDefaultRegistry();
  try {
    const pair = registry.get(JS_TS_PAIR);
    const signature = await pair.source().readSignature(join(root, "source"), UNIT);
    const rr = await replay({
      trace: traceText,
      signature,
      adapter: pair.target(),
      portDir: join(root, "port-mutant"),
      differ: scorerDifferOptions(pair),
      audit: { append: (engine, type, detail) => ({ ts: "", runId: "t", engine, type, detail, hash: "" }) },
    });
    if (rr.status !== "replayed") throw new Error(rr.status);
    return rr.divergences;
  } finally {
    registry.disposeAll();
  }
}

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "twinport-scorer-"));
  for (const d of ["source", "port-correct", "port-mutant"]) cpSync(join(FIXTURE, d), join(root, d), { recursive: true });
  mkdirSync(join(root, "port-broken"));
  writeFileSync(join(root, "port-broken", "pricing.ts"), BROKEN_PORT);
  mkdirSync(join(root, "port-empty"));
  mkdirSync(join(root, "runs"));
  paths = benchPaths(join(root, "bench-home"));
  key = randomBytes(32);

  let out = "";
  let err = "";
  const code = await run(
    ["record", "--pair", JS_TS_PAIR, "--unit", "src/pricing.js#lineTotal", "--repo", "source", "--budget", "6", "--approve"],
    { out: (t) => (out += t), err: (t) => (err += t) },
    undefined,
    () => "0.0.0",
    { context: { cwd: root, runsDir: join(root, "runs"), newRunId: () => "scorer-record", registry: () => createDefaultRegistry() } },
  );
  if (code !== 0) throw new Error(`record failed: ${err}`);
  const plain = /^trace: (.+)$/m.exec(out)![1];
  const bytes = readFileSync(plain);
  traceText = bytes.toString("utf8");
  digest = fileDigest(bytes);
  sealTrace(paths, TASK, bytes, key);
  rmSync(plain);
}, 120_000);

afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

describe("scoreRun (javascript->typescript, temp vault)", () => {
  requireToolchain(() => {
    for (const tc of createDefaultRegistry().get(JS_TS_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it("scores the correct port at parity with zero Divergences and leaves no plaintext behind", async () => {
    const r = await scoreRun(input({}), { vault: vault() });
    expect(r).toMatchObject({
      scorerVersion: SCORER_VERSION,
      taskId: TASK,
      unit: "src/pricing.js#lineTotal",
      port: "present",
      build: "passed",
      heldOutDivergences: 0,
      atParity: true,
      tests: { passed: 3, total: 3, source: "run" },
      divergencesCaught: "not applicable",
      escapedDivergences: 0,
    });
    expect(r.casesReplayed).toBeGreaterThan(0);
    expect(readdirSync(scoringDir(paths))).toEqual([]);
  }, 120_000);

  it("scores the mutant port not at parity; its Divergences escape only when the agent claimed done", async () => {
    const claimed = await scoreRun(input({ portDir: join(root, "port-mutant"), testResults: { passed: 1, total: 3 } }), { vault: vault() });
    expect(claimed.atParity).toBe(false);
    expect(claimed.build).toBe("passed");
    expect(claimed.heldOutDivergences).toBeGreaterThan(0);
    expect(claimed.escapedDivergences).toBe(claimed.heldOutDivergences);
    expect(claimed.tests).toEqual({ passed: 1, total: 3, source: "run" });
    const unclaimed = await scoreRun(input({ portDir: join(root, "port-mutant"), claimedDone: false }), { vault: vault() });
    expect(unclaimed.escapedDivergences).toBe(0);
    expect(unclaimed.heldOutDivergences).toBe(claimed.heldOutDivergences);
  }, 120_000);

  it("scores a port that does not build as not at parity, with 0 tests passed of the task total", async () => {
    const r = await scoreRun(input({ portDir: join(root, "port-broken") }), { vault: vault() });
    expect(r).toMatchObject({ build: "failed", atParity: false, casesReplayed: 0, escapedDivergences: 0, tests: { passed: 0, total: 3, source: "not run" } });
    expect(r.buildExitCode).not.toBe(0);
  }, 120_000);

  it("scores a missing port and a failed run as not at parity without opening the vault", async () => {
    const refusing = { paths, key, listProcesses: () => [{ pid: 999_999, name: "codex.exe", commandLine: "codex exec" }] };
    for (const over of [{ portDir: undefined }, { portDir: join(root, "port-empty") }, { runStatus: "failed" as const, portDir: join(root, "port-correct") }]) {
      const r = await scoreRun(input({ ...over, arm: "toolkit" }), { vault: refusing });
      expect(r).toMatchObject({ build: "not run", atParity: false, divergencesCaught: 0, escapedDivergences: 0, tests: { passed: 0, total: 3, source: "not run" } });
    }
  });

  it("counts Divergences_Caught in the Toolkit_Arm: gate Divergences absent from the final port", async () => {
    const divergences = await mutantDivergences();
    expect(divergences.length).toBeGreaterThan(0);
    const parsed = parseTrace(traceText);
    if (!parsed.ok) throw new Error("trace");
    const reports: ToolkitGateReport[] = [
      { env: parsed.meta.env, divergences },
      { env: parsed.meta.env, divergences: divergences.slice(0, 1) },
    ];
    const distinct = new Set(divergences.map((d) => JSON.stringify([d.case, d.zone, d.locale]))).size;
    const fixed = await scoreRun(input({ arm: "toolkit", toolkitGateReports: reports }), { vault: vault() });
    expect(fixed.divergencesCaught).toBe(distinct);
    expect(fixed.atParity).toBe(true);
    const unfixed = await scoreRun(input({ arm: "toolkit", portDir: join(root, "port-mutant"), toolkitGateReports: reports }), { vault: vault() });
    expect(unfixed.divergencesCaught).toBe(0);
    const baseline = await scoreRun(input({ arm: "baseline", toolkitGateReports: reports }), { vault: vault() });
    expect(baseline.divergencesCaught).toBe("not applicable");
    expect(new Set([fixed.scorerVersion, unfixed.scorerVersion, baseline.scorerVersion])).toEqual(new Set([SCORER_VERSION]));
  }, 180_000);

  it("refuses to score while a Codex process is alive and when the manifest digest differs", async () => {
    await expect(scoreRun(input({}), { vault: { paths, key, listProcesses: () => [{ pid: 999_999, name: "codex", commandLine: "" }] } })).rejects.toThrow(VaultError);
    await expect(scoreRun(input({ heldOutDigest: "0".repeat(64) }), { vault: vault() })).rejects.toThrow(/manifest states/);
    expect(existsSync(scoringDir(paths)) ? readdirSync(scoringDir(paths)) : []).toEqual([]);
  });
});
