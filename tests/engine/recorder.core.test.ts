/**
 * Recorder core paths (task 6.1). Requirements 3.1, 3.4, 3.6, 3.7, 3.9, 3.10, 6.4, 6.6.
 * The full example suite is task 6.2 (tests/engine/recorder.test.ts).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { int } from "../../src/engine/canonical.js";
import { type RecordOptions, record, staticCaseSource } from "../../src/engine/recorder.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import type { PinnedEnv } from "../../src/engine/types.js";
import { type FixtureProject, FixtureLog, addUnit, createFixtureSource, plantedProject } from "../helpers/fixture-adapters.js";

let root: string;
let runN = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-recorder-"));
  mkdirSync(join(root, "source"));
  mkdirSync(join(root, "harness"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function sandbox(approved = true): Sandbox {
  const runId = `run-${++runN}`;
  const runsDir = join(root, "runs");
  return Sandbox.open({
    runId,
    runsDir,
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved,
    dryRun: false,
    harnessDir: join(root, "harness"),
    audit: new AuditLog(join(runsDir, runId, "audit.jsonl"), runId, []),
  });
}

const ENV: PinnedEnv = {
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC"],
  locales: ["en-US"],
  seed: 1,
  vars: {},
  defaults: ["instant", "zones", "locales", "seed", "vars"],
};

function opts(project: FixtureProject, symbol: string, log: FixtureLog, over: Partial<RecordOptions> = {}): RecordOptions {
  return {
    repoRoot: join(root, "source"),
    unit: { file: "src/math.fx", symbol },
    adapter: createFixtureSource(project, log),
    env: ENV,
    seed: 1,
    commit: "0".repeat(40),
    toolchain: { name: "fixsrc", version: "1.0.0" },
    sandbox: sandbox(),
    keyValues: [],
    ...over,
  };
}

const refusals = (sb: Sandbox) => AuditLog.readAll(sb.audit.filePath).filter((e) => e.type === "refusal");

describe("record", () => {
  it("orders Real_Inputs (harvest, then fixture) before Generated_Inputs, dedupes, and runs each (Case, zone) twice", async () => {
    const project = plantedProject();
    const log = new FixtureLog();
    const env: PinnedEnv = { ...ENV, zones: ["UTC", "Asia/Ho_Chi_Minh"], defaults: ["instant", "locales", "seed", "vars"] };
    const o = opts(project, "correct", log, {
      env,
      fixture: { path: "cases.jsonl", text: '{"args":[{"t":"int","v":"1"},{"t":"int","v":"2"}]}\n{"args":[{"t":"int","v":"5"},{"t":"int","v":"5"}]}\n' },
      generated: staticCaseSource([{ origin: "generated", seed: 9, args: [int(3), int(4)] }]),
    });
    const r = await record(o);
    expect(r.status).toBe("recorded");
    if (r.status !== "recorded") return;
    expect(r.exitCode).toBe(0);
    expect(r.duplicateRealInputs).toBe(1);
    expect(r.entries.map((e) => [e.origin, e.args.map((a) => (a as { v: string }).v).join("+"), e.zone])).toEqual([
      ["real", "1+2", "UTC"],
      ["real", "1+2", "Asia/Ho_Chi_Minh"],
      ["real", "0+0", "UTC"],
      ["real", "0+0", "Asia/Ho_Chi_Minh"],
      ["real", "5+5", "UTC"],
      ["real", "5+5", "Asia/Ho_Chi_Minh"],
      ["generated", "3+4", "UTC"],
      ["generated", "3+4", "Asia/Ho_Chi_Minh"],
    ]);
    expect(log.count("source")).toBe(16);
    expect(r.counts).toEqual({ real: 6, generated: 2, unrecordable: 0 });
    expect(r.byCombo).toEqual([
      { zone: "UTC", locale: "en-US", real: 3, generated: 1 },
      { zone: "Asia/Ho_Chi_Minh", locale: "en-US", real: 3, generated: 1 },
    ]);

    // Written inside the sandbox output directory, parseable, digest matches.
    expect(relative(o.sandbox.dir, r.tracePath).startsWith("..")).toBe(false);
    const onDisk = readFileSync(r.tracePath, "utf8");
    expect(onDisk).toBe(r.text);
    const parsed = parseTrace(onDisk);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.meta.digest).toBe(r.digest);
      expect(parsed.meta.unit).toBe("src/math.fx#correct");
      expect(parsed.entries).toHaveLength(8);
    }
  });

  it("writes byte-identical Trace_Files for identical inputs", async () => {
    const a = await record(opts(plantedProject(), "correct", new FixtureLog()));
    const b = await record(opts(plantedProject(), "correct", new FixtureLog()));
    expect(a.status === "recorded" && b.status === "recorded").toBe(true);
    if (a.status === "recorded" && b.status === "recorded") {
      expect(b.text).toBe(a.text);
      expect(b.digest).toBe(a.digest);
    }
  });

  it("refuses on a Nondeterminism_Signal and writes no Trace_File", async () => {
    const o = opts(plantedProject(), "alternating_source", new FixtureLog());
    const r = await record(o);
    expect(r.status).toBe("nondeterminism");
    if (r.status !== "nondeterminism") return;
    expect(r.exitCode).toBe(1);
    expect(r.signal.fields).toEqual(["value"]);
    expect(r.signal.args).toEqual([int(1), int(2)]);
    expect(existsSync(join(o.sandbox.dir, "traces"))).toBe(false);
    expect(refusals(o.sandbox).map((e) => e.detail.reason)).toEqual(["nondeterminism"]);
  });

  it("lists unrecordable Cases with the adapter's reason and keeps the recorded ones", async () => {
    const project: FixtureProject = {
      units: [addUnit("partly", { source: { kind: "missing", reason: "cannot build input", when: (args) => args[0].t === "int" && args[0].v === "0" } })],
    };
    const r = await record(opts(project, "partly", new FixtureLog()));
    expect(r.status).toBe("recorded");
    if (r.status !== "recorded") return;
    expect(r.counts).toEqual({ real: 1, generated: 0, unrecordable: 1 });
    expect(r.unrecordable).toEqual([{ origin: "real", args: [int(0), int(0)], zone: "UTC", locale: "en-US", reason: "cannot build input" }]);
    expect(r.entries[1]).toMatchObject({ unrecordable: { reason: "cannot build input" } });
  });

  it("ends with 'no recordable cases' and no Trace_File when every Case is unrecordable or there are none", async () => {
    const allMissing = opts(plantedProject(), "missing_source", new FixtureLog());
    const r1 = await record(allMissing);
    expect(r1).toMatchObject({ status: "no recordable cases", exitCode: 1 });
    if (r1.status === "no recordable cases") expect(r1.unrecordable).toHaveLength(2);
    expect(existsSync(join(allMissing.sandbox.dir, "traces"))).toBe(false);
    expect(refusals(allMissing.sandbox).map((e) => e.detail.reason)).toEqual(["no recordable cases"]);

    const empty = opts({ units: [addUnit("empty", { realInputs: [], skippedRealInputs: 3 })] }, "empty", new FixtureLog());
    const r2 = await record(empty);
    expect(r2).toMatchObject({ status: "no recordable cases", exitCode: 1, skippedRealInputs: 3 });
    expect(existsSync(join(empty.sandbox.dir, "traces"))).toBe(false);
  });

  it("stops on a fixture error before any Case runs", async () => {
    const log = new FixtureLog();
    const o = opts(plantedProject(), "correct", log, { fixture: { path: "cases.jsonl", text: '{"args":[{"t":"int","v":"1"}]}\n' } });
    const r = await record(o);
    expect(r.status).toBe("fixture error");
    if (r.status !== "fixture error") return;
    expect(r.exitCode).toBe(1);
    expect(r.error).toMatchObject({ path: "cases.jsonl", line: 1, reason: "argument count mismatch" });
    expect(r.message.startsWith("cases.jsonl:1: ")).toBe(true);
    expect(log.count()).toBe(0);
    expect(existsSync(join(o.sandbox.dir, "traces"))).toBe(false);
  });

  it("writes through the Guard: an unapproved write is blocked and nothing is written", async () => {
    const o = opts(plantedProject(), "correct", new FixtureLog(), { sandbox: sandbox(false) });
    const r = await record(o);
    expect(r).toMatchObject({ status: "guard blocked", exitCode: 1, ruleId: "G-GATE-7" });
    expect(existsSync(join(o.sandbox.dir, "traces"))).toBe(false);
  });
});
