/**
 * Replayer core paths (task 7.1). Requirements 5.1, 5.7, 5.9, 5.10, 6.4, 6.7.
 * The full example suite is task 7.2 (tests/engine/replayer.test.ts).
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { int } from "../../src/engine/canonical.js";
import type { DifferOptions } from "../../src/engine/differ.js";
import { type ReplayOptions, lastLines, replay } from "../../src/engine/replayer.js";
import { printTrace } from "../../src/engine/trace-codec.js";
import type { PinnedEnv, TraceEntry } from "../../src/engine/types.js";
import { FixtureLog, createFixtureTarget, fixtureErrorMap, plantedProject } from "../helpers/fixture-adapters.js";

let root: string;
let audit: AuditLog;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-replayer-"));
  audit = new AuditLog(join(root, "audit.jsonl"), "run-1", []);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ENV: PinnedEnv = {
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC", "Asia/Ho_Chi_Minh"],
  locales: ["vi-VN"],
  seed: 7,
  vars: {},
  defaults: ["instant", "vars"],
};

const DIFFER: DifferOptions = { errorMap: fixtureErrorMap(), policy: {}, messageMatching: false };

const ret = (n: number) => ({ kind: "return" as const, value: int(n), stdout: "", mutated: [] });

/** add(1,2)=3 and add(0,0)=0 under both zones, plus one unrecordable Case. */
function entries(): TraceEntry[] {
  const out: TraceEntry[] = [];
  for (const zone of ENV.zones) {
    out.push({ origin: "real", zone, locale: "vi-VN", args: [int(1), int(2)], obs: ret(3) });
    out.push({ origin: "generated", seed: 7, zone, locale: "vi-VN", args: [int(0), int(0)], obs: ret(0) });
  }
  out.push({ origin: "generated", seed: 7, zone: "UTC", locale: "vi-VN", args: [int(9), int(9)], unrecordable: { reason: "child exited without an outcome" } });
  return out;
}

function trace(symbol: string, es: TraceEntry[] = entries()): string {
  return printTrace(
    { commit: "0".repeat(40), unit: `src/math.fx#${symbol}`, env: ENV, seed: 7, toolchain: { name: "fixsrc", version: "1.0.0" } },
    es,
    { keyValues: [] },
  );
}

function opts(symbol: string, log: FixtureLog, over: Partial<ReplayOptions> & { build?: { exitCode: number; output: string } } = {}): ReplayOptions {
  const { build, ...rest } = over;
  return {
    trace: trace(symbol),
    signature: {
      unit: { file: "src/math.fx", symbol },
      params: [
        { name: "a", type: { t: "int" } },
        { name: "b", type: { t: "int" } },
      ],
      returns: { t: "int" },
    },
    adapter: createFixtureTarget(plantedProject(), build === undefined ? {} : { build }, log),
    portDir: join(root, "port"),
    differ: DIFFER,
    audit,
    ...rest,
  };
}

const verdicts = () => AuditLog.readAll(audit.filePath).filter((e) => e.type === "verdict");

describe("replay", () => {
  it("replays every recordable entry twice under its own zone and locale, and reports parity data for a correct port", async () => {
    const log = new FixtureLog();
    const r = await replay(opts("correct", log));
    expect(r.status).toBe("replayed");
    if (r.status !== "replayed") return;
    expect(r.exitCode).toBe(0);
    expect(r.divergences).toEqual([]);
    expect(r.counts).toEqual({ real: 2, generated: 2, unrecordable: 1, replayed: 4, notReplayed: 1 });
    expect(r.byCombo).toEqual([
      { zone: "UTC", locale: "vi-VN", real: 1, generated: 1 },
      { zone: "Asia/Ho_Chi_Minh", locale: "vi-VN", real: 1, generated: 1 },
    ]);
    expect(r.notReplayed).toEqual([{ origin: "generated", args: [int(9), int(9)], zone: "UTC", locale: "vi-VN", reason: "child exited without an outcome" }]);
    // 4 entries x 2 runs, in entry order, each under the entry's zone and the trace's instant and seed.
    expect(log.calls.map((c) => [c.args.map((a) => (a as { v: string }).v).join("+"), c.env.zone])).toEqual([
      ["1+2", "UTC"], ["1+2", "UTC"],
      ["0+0", "UTC"], ["0+0", "UTC"],
      ["1+2", "Asia/Ho_Chi_Minh"], ["1+2", "Asia/Ho_Chi_Minh"],
      ["0+0", "Asia/Ho_Chi_Minh"], ["0+0", "Asia/Ho_Chi_Minh"],
    ]);
    expect(log.calls.every((c) => c.env.locale === "vi-VN" && c.env.seed === 7 && c.env.instant === ENV.instant)).toBe(true);
    expect(log.calls.some((c) => c.args[0]?.t === "int" && c.args[0].v === "9")).toBe(false);
  });

  it("hands target Observations to the Differ: a one-operator mutant diverges on add(1,2)", async () => {
    const r = await replay(opts("mutant", new FixtureLog()));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.exitCode).toBe(1);
    // a - b differs from a + b only where b != 0.
    expect(r.divergences.map((d) => [d.kind, d.zone, d.fields])).toEqual([
      ["value", "UTC", ["value"]],
      ["value", "Asia/Ho_Chi_Minh", ["value"]],
    ]);
  });

  it("stops with 'trace tampered' before the build and any Case, recording both digests in the Audit_Log", async () => {
    const log = new FixtureLog();
    const text = trace("correct").replace('"v":"3"', '"v":"4"');
    const r = await replay(opts("correct", log, { trace: text }));
    expect(r.status).toBe("trace tampered");
    if (r.status !== "trace tampered") return;
    expect(r.expectedDigest).not.toBe(r.computedDigest);
    expect(log.builds).toEqual([]);
    expect(log.calls).toEqual([]);
    const v = verdicts();
    expect(v).toHaveLength(1);
    expect(v[0].detail).toMatchObject({ verdict: "trace tampered", expectedDigest: r.expectedDigest, computedDigest: r.computedDigest });
  });

  it("stops with 'build failed', the exit code and the last 50 lines, running zero Cases", async () => {
    const log = new FixtureLog();
    const output = Array.from({ length: 60 }, (_, i) => `line ${i + 1}`).join("\r\n") + "\r\n";
    const r = await replay(opts("correct", log, { build: { exitCode: 2, output } }));
    expect(r.status).toBe("build failed");
    if (r.status !== "build failed") return;
    expect(r.buildExitCode).toBe(2);
    expect(r.casesRun).toBe(0);
    expect(r.buildTail.split("\n")).toEqual(Array.from({ length: 50 }, (_, i) => `line ${i + 11}`));
    expect(log.calls).toEqual([]);
  });

  it("reports a Nondeterminism_Signal when the two target runs differ, and the port fails", async () => {
    const r = await replay(opts("alternating", new FixtureLog()));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.exitCode).toBe(1);
    // The mutant (a - b) equals a + b on add(0,0), so only the add(1,2) entries signal.
    expect(r.nondeterminism.map((s) => [s.zone, s.fields])).toEqual([
      ["UTC", ["value"]],
      ["Asia/Ho_Chi_Minh", ["value"]],
    ]);
  });

  it("carries a missing target Observation with the adapter's reason as an outcome Divergence", async () => {
    const r = await replay(opts("missing", new FixtureLog()));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.exitCode).toBe(1);
    expect(r.nondeterminism).toEqual([]);
    expect(r.divergences).toHaveLength(4);
    for (const d of r.divergences) {
      expect(d.kind).toBe("outcome");
      expect(d.target).toEqual({ kind: "missing", reason: "planted: no observation" });
    }
  });

  it("rejects a Trace_File recorded for another Unit without building", async () => {
    const log = new FixtureLog();
    const r = await replay(opts("correct", log, { trace: trace("mutant") }));
    expect(r.status).toBe("trace error");
    expect(log.builds).toEqual([]);
  });

  it("lastLines keeps the final n lines without a trailing empty line", () => {
    expect(lastLines("a\nb\nc\n", 2)).toBe("b\nc");
    expect(lastLines("", 50)).toBe("");
  });
});
