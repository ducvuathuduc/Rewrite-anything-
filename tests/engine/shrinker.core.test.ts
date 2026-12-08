/**
 * Shrinker core paths (task 9.1): greedy shrinking toward smaller values on the
 * same compared field, the step and time limits, and recording the shrunk Case
 * into the Trace_File with the digest recomputed. Requirement 7.7.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { type Canonical, compareArgsSize, int, str } from "../../src/engine/canonical.js";
import { compareCase } from "../../src/engine/differ.js";
import { Fuzzer } from "../../src/engine/fuzzer.js";
import { record } from "../../src/engine/recorder.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { type DivergenceCheck, shrink, shrinkAndRecord } from "../../src/engine/shrinker.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import type { Divergence, PinnedEnv } from "../../src/engine/types.js";
import { addUnit, createFixtureSource, createFixtureTarget, fixtureErrorMap, fixtureTypeMap } from "../helpers/fixture-adapters.js";

const div = (args: Canonical[], fields: string[]): Divergence => ({
  case: args,
  origin: "generated",
  zone: "UTC",
  locale: "en-US",
  kind: "value",
  fields,
  source: { kind: "missing", reason: "test" },
  target: { kind: "missing", reason: "test" },
});

describe("shrink", () => {
  it("moves integers toward 0 and shortens strings while the field still diverges", async () => {
    const seen: Canonical[][] = [];
    const check: DivergenceCheck = async (args) => {
      seen.push(args);
      const a = BigInt((args[0] as { v: string }).v);
      const s = (args[1] as { v: string }).v;
      return a >= 10n && s.includes("x") ? div(args, ["value"]) : undefined;
    };
    const r = await shrink({ args: [int(1_000_000), str("abcxyz")], field: "value", check });
    expect(r.shrunk).toEqual([int(10), str("x")]);
    expect(r.stoppedBy).toBe("fixpoint");
    expect(r.steps).toBe(seen.length);
    expect(r.steps).toBeLessThanOrEqual(1000);
    expect(compareArgsSize(r.shrunk, r.original)).toBeLessThan(0);
  });

  it("rejects a step that diverges on a different field", async () => {
    const check: DivergenceCheck = async (args) => {
      const a = BigInt((args[0] as { v: string }).v);
      return div(args, a >= 50n ? ["value"] : ["stdout"]);
    };
    const r = await shrink({ args: [int(800)], field: "value", check });
    expect(r.shrunk).toEqual([int(50)]);
  });

  it("stops at the step limit and at the time limit", async () => {
    const always: DivergenceCheck = async (args) => div(args, ["value"]);
    const never: DivergenceCheck = async () => undefined;
    const s = await shrink({ args: [str("a".repeat(64))], field: "value", check: never, maxSteps: 3 });
    expect(s).toMatchObject({ stoppedBy: "step limit", steps: 3, accepted: 0 });
    expect(s.shrunk).toEqual(s.original);
    const big = await shrink({ args: [int(10n ** 30n)], field: "value", check: never, maxSteps: 5000 });
    expect(big.steps).toBeLessThanOrEqual(1000);
    let t = 0;
    const atLeast500: DivergenceCheck = async (args) => (BigInt((args[0] as { v: string }).v) >= 500n ? always(args) : undefined);
    const timed = await shrink({ args: [int(999)], field: "value", check: atLeast500, now: () => (t += 30_000) });
    expect(timed.stoppedBy).toBe("time limit");
    expect(timed.steps).toBe(1);
  });
});

describe("shrinkAndRecord", () => {
  let root: string;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "twinport-shrink-"));
    mkdirSync(join(root, "source"));
    mkdirSync(join(root, "harness"));
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  const ENV: PinnedEnv = {
    instant: "2026-01-15T12:00:00.000Z",
    zones: ["UTC"],
    locales: ["en-US"],
    seed: 1,
    vars: {},
    defaults: ["instant", "zones", "locales", "seed", "vars"],
  };

  it("records the shrunk Case through the Recorder and recomputes the digest", async () => {
    // The port computes a - b: it diverges whenever b != 0.
    const project = { units: [addUnit("mutant", { target: { kind: "mutant" }, realInputs: [] })] };
    const runId = "run-1";
    const sandbox = Sandbox.open({
      runId,
      runsDir: join(root, "runs"),
      sourceDir: join(root, "source"),
      allowedHosts: [],
      approved: true,
      dryRun: false,
      harnessDir: join(root, "harness"),
      audit: new AuditLog(join(root, "runs", runId, "audit.jsonl"), runId, []),
    });
    const source = createFixtureSource(project);
    const fuzzer = new Fuzzer({ seed: 1, caseBudget: 3, typeMap: fixtureTypeMap() });
    const rec = await record({
      repoRoot: join(root, "source"),
      unit: { file: "src/math.fx", symbol: "mutant" },
      adapter: source,
      env: ENV,
      seed: 1,
      commit: "0".repeat(40),
      toolchain: { name: "fixsrc", version: "1.0.0" },
      sandbox,
      generated: fuzzer,
      keyValues: [],
    });
    expect(rec.status).toBe("recorded");
    if (rec.status !== "recorded") return;

    const target = createFixtureTarget(project);
    await target.build("port");
    const signature = await source.readSignature("", { file: "src/math.fx", symbol: "mutant" });
    const differ = { errorMap: fixtureErrorMap(), policy: {}, messageMatching: false };
    const original = compareCase(
      {
        case: [int(1000), int(77)],
        origin: "generated",
        zone: "UTC",
        locale: "en-US",
        source: { kind: "return", value: int(1077), stdout: "", mutated: [] },
        target: { kind: "return", value: int(923), stdout: "", mutated: [] },
      },
      differ,
    )!;
    const report = await shrinkAndRecord({
      divergence: original,
      source,
      target,
      repoRoot: join(root, "source"),
      portDir: "port",
      signature,
      env: ENV,
      differ,
      typeMap: fixtureTypeMap(),
      seed: 1,
      sandbox,
      tracePath: rec.tracePath,
      keyValues: [],
    });
    expect(report.shrink.shrunk).toEqual([int(0), int(1)]);
    expect(report.shrunk).toMatchObject({ case: [int(0), int(1)], shrunkFrom: [int(1000), int(77)], fields: ["value"] });
    expect(report.record?.status).toBe("recorded");
    if (report.record?.status !== "recorded") return;
    expect(report.record.previousDigest).toBe(rec.digest);
    expect(report.record.digest).not.toBe(rec.digest);

    const parsed = parseTrace(readFileSync(rec.tracePath));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.meta.digest).toBe(report.record.digest);
    expect(parsed.entries).toHaveLength(rec.entries.length + 1);
    expect(parsed.entries.at(-1)).toMatchObject({ origin: "generated", seed: 1, args: [int(0), int(1)], obs: { kind: "return", value: int(1) } });
    expect(parsed.meta.counts.generated).toBe(rec.counts.generated + 1);
  });
});
