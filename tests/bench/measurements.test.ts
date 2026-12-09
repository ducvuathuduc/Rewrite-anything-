import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { collectToolkitGateReports, parseSourceTests, runPortedSourceTests } from "../../src/bench/measurements.js";
import { traceFileName } from "../../src/engine/recorder.js";
import { unitId } from "../../src/engine/run-config.js";
import { parseTrace, printTrace } from "../../src/engine/trace-codec.js";
import type { Divergence, UnitSignature } from "../../src/engine/types.js";
import { SessionLog } from "../../src/mcp/session-log.js";

const task = { id: "sample", commit: "1".repeat(40), file: "test/unit.ts", symbol: "fn", pair: "typescript->go" } as const;
const env = {
  instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: 8, vars: {},
  defaults: [],
};
const observation = { kind: "return", value: { t: "bool", v: true }, stdout: "", mutated: [] } as const;
const fixture = {
  version: 1,
  tasks: [{
    id: task.id, commit: task.commit, sourceFile: "test/unit.test.ts",
    tests: [
      { line: 3, assertions: [{ args: [{ t: "int", v: "1" }], expected: { t: "bool", v: true } }] },
      { line: 7, assertions: [
        { args: [{ t: "int", v: "2" }], expected: { t: "bool", v: true } },
        { args: [{ t: "int", v: "3" }], expected: { t: "bool", v: false } },
      ] },
    ],
  }],
};

describe("benchmark measurement inputs", () => {
  it("counts upstream tests, with every assertion required for a passing test", async () => {
    const spec = parseSourceTests(JSON.stringify(fixture), [task]).get(task.id)!;
    const runCase = vi.fn(async () => ({ ...observation, mutated: [] }));
    const build = vi.fn(async () => ({ exitCode: 0, output: "" }));
    const signature = { unit: task, params: [] } as unknown as UnitSignature;
    expect(spec.tests).toHaveLength(2);
    expect(await runPortedSourceTests(spec, "port", signature, { build, runCase })).toBe(1);
    expect(build).toHaveBeenCalledWith("port");
    expect(runCase).toHaveBeenCalledTimes(3);
  });

  it("rejects missing suites and fixtures pinned to a different source commit", () => {
    expect(() => parseSourceTests(JSON.stringify({ ...fixture, tasks: [] }), [task])).toThrow(/sample.*missing/);
    expect(() => parseSourceTests(JSON.stringify(fixture), [{ ...task, commit: "2".repeat(40) }])).toThrow(/sample.*commit/);
  });
});

describe("Toolkit gate report collection", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });

  function artifacts() {
    root = mkdtempSync(join(tmpdir(), "twinport-measurements-"));
    const runs = join(root, "gates");
    const audit = new SessionLog(runs, "test-session", []);
    const output = join(runs, "test-session-1", "output");
    const report = join(output, "reports", "unit.parity.json");
    const trace = join(output, traceFileName(task));
    const write = (path: string, text: string) => {
      mkdirSync(dirname(path), { recursive: true });
      writeFileSync(path, text);
    };
    const traceText = printTrace({
      unit: unitId(task), commit: task.commit, seed: env.seed, env, toolchain: { name: "fixture", version: "1" },
    }, [], { keyValues: [] });
    const parsed = parseTrace(traceText);
    if (!parsed.ok) throw new Error("invalid fixture trace");
    const divergence: Divergence = {
      case: [], origin: "real", zone: "UTC", locale: "en-US", kind: "value", fields: ["value"],
      source: { ...observation, mutated: [] }, target: { kind: "missing", reason: "synthetic fixture" },
    };
    write(trace, traceText);
    write(report, JSON.stringify({ unit: unitId(task), pair: task.pair, traceDigest: parsed.meta.digest, divergenceCount: 1, divergences: [divergence] }));
    audit.record({ tool: "gate", status: "ok", actions: [], reportPath: report, divergenceCount: 1 });
    return { runs, trace, audit, divergence, write, report };
  }

  it("collects the matching audited report and its recorded environment", () => {
    const f = artifacts();
    expect(collectToolkitGateReports(f.runs, task)).toEqual([
      { env: { instant: env.instant, seed: env.seed, vars: {} }, divergences: [f.divergence] },
    ]);
  });

  it("rejects unusable trace provenance", () => {
    const f = artifacts();
    f.write(f.trace, "invalid trace");
    expect(() => collectToolkitGateReports(f.runs, task)).toThrow(/matching Toolkit trace/);
  });

  it("rejects report paths outside the run collector even if audited", () => {
    const f = artifacts();
    const outside = join(root!, "outside.json");
    f.write(outside, "{}");
    f.audit.record({ tool: "gate", status: "ok", actions: [], reportPath: outside, divergenceCount: 1 });
    expect(() => collectToolkitGateReports(f.runs, task)).toThrow(/outside the controlled report directories/);
  });
});
