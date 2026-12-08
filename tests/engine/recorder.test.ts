/**
 * Recorder example tests (task 6.2). Requirements 3.1, 3.3, 3.4, 3.7, 3.8, 3.9, 3.10, 6.6.
 *
 * The core paths are in recorder.core.test.ts (task 6.1) and the fixture file
 * parser in fixture-file.test.ts; this file covers what those do not: ordering
 * across harvest, fixture and generated Cases under several (zone, locale)
 * combinations, refusal part-way through a run, unrecordable listings in the
 * written Trace_File, fixture errors through `record`, and a Unit run by the
 * real Node runner (harness/node/runner.mjs) over a temp source checkout with
 * real files: promise outcomes and an unchanged checkout.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { CaseEnv, CaseResult, SourceAdapter } from "../../src/adapters/types.js";
import { AuditLog } from "../../src/audit.js";
import { type Canonical, int, str } from "../../src/engine/canonical.js";
import { runCaseInChild } from "../../src/engine/child-runner.js";
import { RECORDER_ENGINE, type RecordOptions, type RecordResult, record } from "../../src/engine/recorder.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import type { Case, PinnedEnv, TraceEntry, UnitRef, UnitSignature } from "../../src/engine/types.js";
import { ALTERNATE_VALUE, type FixtureProject, FixtureLog, addUnit, createFixtureSource } from "../helpers/fixture-adapters.js";

const REPO = join(__dirname, "..", "..");
const NODE_RUNNER = join(REPO, "harness", "node", "runner.mjs");

let root: string;
let runN = 0;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-recorder-ex-"));
  mkdirSync(join(root, "source"));
  mkdirSync(join(root, "harness"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function sandbox(): Sandbox {
  const runId = `run-${++runN}`;
  const runsDir = join(root, "runs");
  return Sandbox.open({
    runId,
    runsDir,
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved: true,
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

function opts(adapter: SourceAdapter, unit: UnitRef, over: Partial<RecordOptions> = {}): RecordOptions {
  return {
    repoRoot: join(root, "source"),
    unit,
    adapter,
    env: ENV,
    seed: 1,
    commit: "a".repeat(40),
    toolchain: { name: "fixsrc", version: "1.0.0" },
    sandbox: sandbox(),
    keyValues: [],
    ...over,
  };
}

function fixtureOpts(project: FixtureProject, symbol: string, log: FixtureLog, over: Partial<RecordOptions> = {}): RecordOptions {
  return opts(createFixtureSource(project, log), { file: "src/math.fx", symbol }, over);
}

const caseLine = (...vs: number[]): string => JSON.stringify({ args: vs.map((v) => ({ t: "int", v: String(v) })) });
const ints = (e: { args: Canonical[] }): string => e.args.map((a) => (a as { v: string }).v).join("+");
const auditOf = (sb: Sandbox) => AuditLog.readAll(sb.audit.filePath).filter((e) => e.engine === RECORDER_ENGINE);
const noTraces = (sb: Sandbox): boolean => !existsSync(join(sb.dir, "traces"));

async function* asyncCases(cases: Case[]): AsyncIterable<Case> {
  for (const c of cases) {
    await Promise.resolve();
    yield c;
  }
}

function recorded(r: RecordResult): Extract<RecordResult, { status: "recorded" }> {
  if (r.status !== "recorded") throw new Error(`expected recorded, got ${r.status}: ${"message" in r ? r.message : ""}`);
  return r;
}

// ---------------------------------------------------------------------------

describe("record: ordering and dedupe (Requirements 3.1, 3.4)", () => {
  it("writes harvest Cases, then fixture Cases, then Generated_Inputs, each under every (zone, locale) zone-major", async () => {
    const project: FixtureProject = {
      units: [addUnit("add", { realInputs: [[int(1), int(2)], [int(1), int(2)], [int(9), int(9)]], skippedRealInputs: 4 })],
    };
    const log = new FixtureLog();
    const env: PinnedEnv = { ...ENV, zones: ["UTC", "Asia/Ho_Chi_Minh"], locales: ["en-US", "vi-VN"], defaults: ["instant", "seed", "vars"] };
    const o = fixtureOpts(project, "add", log, {
      env,
      // Line 2 repeats a harvested Case; line 3 is new; the second "1+2" in the harvest is dropped too.
      fixture: { path: "fixtures/add.jsonl", text: `${caseLine(4, 4)}\n${caseLine(9, 9)}\n${caseLine(1, 2)}\n` },
      // Generated_Inputs keep their order and are never deduped, even against Real_Inputs or each other.
      generated: asyncCases([
        { origin: "generated", seed: 30, args: [int(3), int(0)] },
        { origin: "generated", seed: 31, args: [int(1), int(2)] },
        { origin: "real", seed: 32, args: [int(3), int(0)] },
      ]),
    });
    const r = recorded(await record(o));

    expect(r.skippedRealInputs).toBe(4);
    expect(r.duplicateRealInputs).toBe(3);
    const perCase = ["1+2", "9+9", "4+4", "3+0", "1+2", "3+0"];
    const origins = ["real", "real", "real", "generated", "generated", "generated"];
    const combos = [
      ["UTC", "en-US"],
      ["UTC", "vi-VN"],
      ["Asia/Ho_Chi_Minh", "en-US"],
      ["Asia/Ho_Chi_Minh", "vi-VN"],
    ];
    const expected = perCase.flatMap((c, i) => combos.map(([z, l]) => [origins[i], c, z, l]));
    expect(r.entries.map((e) => [e.origin, ints(e), e.zone, e.locale])).toEqual(expected);
    expect(r.entries.filter((e) => e.origin === "generated").map((e) => e.seed)).toEqual([30, 30, 30, 30, 31, 31, 31, 31, 32, 32, 32, 32]);
    for (const e of r.entries) expect(e).toMatchObject({ obs: { kind: "return" } });
    // Each (Case, zone, locale) ran exactly twice.
    expect(log.count("source")).toBe(expected.length * 2);
    expect(r.counts).toEqual({ real: 12, generated: 12, unrecordable: 0 });

    // The file on disk holds the same entries in the same order.
    const parsed = parseTrace(readFileSync(r.tracePath));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.entries.map((e) => [e.origin, ints(e), e.zone, e.locale])).toEqual(expected);
    expect(parsed.meta.counts).toEqual(r.counts);
    expect(parsed.meta.digest).toBe(r.digest);
  });

  it("keeps the first of two equal Real_Inputs, so its seed is the one recorded", async () => {
    const project: FixtureProject = { units: [addUnit("add", { realInputs: [] })] };
    const o = fixtureOpts(project, "add", new FixtureLog(), {
      fixture: {
        path: "f.jsonl",
        text: [
          JSON.stringify({ seed: 5, args: [{ t: "int", v: "2" }, { t: "int", v: "2" }] }),
          JSON.stringify({ seed: 6, args: [{ t: "int", v: "2" }, { t: "int", v: "2" }] }),
          caseLine(2, 3),
        ].join("\n"),
      },
    });
    const r = recorded(await record(o));
    expect(r.duplicateRealInputs).toBe(1);
    expect(r.entries.map((e) => [ints(e), e.seed])).toEqual([
      ["2+2", 5],
      ["2+3", undefined],
    ]);
  });
});

describe("record: Nondeterminism_Signal (Requirement 6.6)", () => {
  it("stops at the first Case whose two runs differ, names the Case and fields, and writes no Trace_File", async () => {
    // Alternates only on the generated Case 5+5; it has no mutant, so the odd run returns a string and prints nothing.
    const unit = addUnit("flaky", {
      mutant: undefined,
      stdout: (args) => `sum of ${ints({ args })}\n`,
      source: { kind: "alternating", when: (args) => ints({ args }) === "5+5" },
    });
    const log = new FixtureLog();
    const o = fixtureOpts({ units: [unit] }, "flaky", log, {
      generated: [
        { origin: "generated", seed: 2, args: [int(3), int(4)] },
        { origin: "generated", seed: 3, args: [int(5), int(5)] },
        { origin: "generated", seed: 4, args: [int(6), int(7)] },
      ],
    });
    const r = await record(o);
    expect(r.status).toBe("nondeterminism");
    if (r.status !== "nondeterminism") return;
    expect(r.exitCode).not.toBe(0);
    expect(r.signal).toMatchObject({
      kind: "nondeterministic observation",
      unit: "src/math.fx#flaky",
      origin: "generated",
      args: [int(5), int(5)],
      zone: "UTC",
      locale: "en-US",
      fields: ["value", "stdout"],
      first: { kind: "return", value: int(10), stdout: "sum of 5+5\n" },
      second: { kind: "return", value: ALTERNATE_VALUE, stdout: "" },
    });
    expect(r.message).toMatch(/^Nondeterminism_Signal: src\/math\.fx#flaky: .*differ in value, stdout; no Trace_File written, Unit refused$/);
    // Two real Cases and one generated Case ran twice before the refusal; the last Case never ran.
    expect(log.count("source")).toBe(8);
    expect(log.calls.some((c) => ints(c) === "6+7")).toBe(false);
    expect(noTraces(o.sandbox)).toBe(true);
    const events = auditOf(o.sandbox);
    expect(events.map((e) => [e.type, e.detail.reason])).toEqual([["refusal", "nondeterminism"]]);
    expect(events[0].detail).toMatchObject({ unit: "src/math.fx#flaky", fields: ["value", "stdout"], zone: "UTC" });
  });

  it("names the (zone, locale) combination under which the two runs differ", async () => {
    const unit = addUnit("zoned", { source: { kind: "alternating" } });
    // The fixture alternates per (Case, zone, locale), so the first combination already differs.
    const env: PinnedEnv = { ...ENV, zones: ["Europe/Berlin", "UTC"], defaults: ["instant", "locales", "seed", "vars"] };
    const o = fixtureOpts({ units: [unit] }, "zoned", new FixtureLog(), { env });
    const r = await record(o);
    expect(r.status).toBe("nondeterminism");
    if (r.status === "nondeterminism") expect([r.signal.zone, r.signal.args, r.signal.fields]).toEqual(["Europe/Berlin", [int(1), int(2)], ["value"]]);
    expect(noTraces(o.sandbox)).toBe(true);
  });
});

describe("record: unrecordable Cases (Requirement 3.7)", () => {
  it("lists every unrecordable Case with its reason and combination, and writes them to the Trace_File uncounted", async () => {
    const unit = addUnit("partial", {
      realInputs: [[int(0), int(1)], [int(2), int(2)]],
      source: { kind: "missing", reason: "input cannot be built in the source type", when: (args) => (args[0] as { v: string }).v === "0" },
    });
    const env: PinnedEnv = { ...ENV, zones: ["UTC", "Asia/Tokyo"], defaults: ["instant", "locales", "seed", "vars"] };
    const o = fixtureOpts({ units: [unit] }, "partial", new FixtureLog(), {
      env,
      generated: [{ origin: "generated", seed: 8, args: [int(0), int(9)] }],
    });
    const r = recorded(await record(o));
    const reason = "input cannot be built in the source type";
    expect(r.unrecordable).toEqual([
      { origin: "real", args: [int(0), int(1)], zone: "UTC", locale: "en-US", reason },
      { origin: "real", args: [int(0), int(1)], zone: "Asia/Tokyo", locale: "en-US", reason },
      { origin: "generated", args: [int(0), int(9)], zone: "UTC", locale: "en-US", reason },
      { origin: "generated", args: [int(0), int(9)], zone: "Asia/Tokyo", locale: "en-US", reason },
    ]);
    expect(r.counts).toEqual({ real: 2, generated: 0, unrecordable: 4 });
    expect(r.byCombo).toEqual([
      { zone: "UTC", locale: "en-US", real: 1, generated: 0 },
      { zone: "Asia/Tokyo", locale: "en-US", real: 1, generated: 0 },
    ]);
    const parsed = parseTrace(readFileSync(r.tracePath));
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.meta.counts).toEqual({ real: 2, generated: 0, unrecordable: 4 });
    const marks = parsed.entries.map((e: TraceEntry) => ("unrecordable" in e ? e.unrecordable.reason : "obs"));
    expect(marks).toEqual([reason, reason, "obs", "obs", reason, reason]);
  });
});

describe("record: zero recorded Cases (Requirement 3.10)", () => {
  it("exits non-zero with no Trace_File when the harvest, an all-blank fixture and the generator give no Case", async () => {
    const log = new FixtureLog();
    const o = fixtureOpts({ units: [addUnit("none", { realInputs: [] })] }, "none", log, {
      fixture: { path: "empty.jsonl", text: "\n  \r\n\n" },
      generated: { cases: () => asyncCases([]) },
    });
    const r = await record(o);
    expect(r).toMatchObject({ status: "no recordable cases", unrecordable: [] });
    expect(r.exitCode).not.toBe(0);
    if (r.status === "no recordable cases") expect(r.message).toBe("src/math.fx#none: no recordable cases (no Real_Inputs and no Generated_Inputs); no Trace_File written");
    expect(log.count()).toBe(0);
    expect(noTraces(o.sandbox)).toBe(true);
    expect(auditOf(o.sandbox).map((e) => [e.type, e.detail.reason, e.detail.cases])).toEqual([["refusal", "no recordable cases", 0]]);
  });

  it("exits non-zero with no Trace_File when every Real_Input and Generated_Input is unrecordable", async () => {
    const unit = addUnit("never", { source: { kind: "missing", reason: "child exited without reporting an outcome" } });
    const o = fixtureOpts({ units: [unit] }, "never", new FixtureLog(), { generated: [{ origin: "generated", seed: 1, args: [int(7), int(7)] }] });
    const r = await record(o);
    expect(r.status).toBe("no recordable cases");
    if (r.status !== "no recordable cases") return;
    expect(r.exitCode).not.toBe(0);
    expect(r.unrecordable.map((u) => [u.origin, u.reason])).toEqual([
      ["real", "child exited without reporting an outcome"],
      ["real", "child exited without reporting an outcome"],
      ["generated", "child exited without reporting an outcome"],
    ]);
    expect(r.message).toContain("all 3 Case run(s) unrecordable");
    expect(noTraces(o.sandbox)).toBe(true);
  });
});

describe("record: fixture file errors (Requirement 3.9)", () => {
  const cases: [string, string | Uint8Array, number, string][] = [
    ["unparseable line after valid ones (CRLF)", `${caseLine(1, 1)}\r\n\r\n${caseLine(2, 2)}\r\n{"args":[\r\n`, 4, "unparseable Case"],
    ["type mismatch on line 2", `${caseLine(1, 1)}\n{"args":[{"t":"int","v":"1"},{"t":"str","v":"x"}]}\n`, 2, "type mismatch"],
    ["too many arguments on line 3", `${caseLine(1, 1)}\n\n${caseLine(1, 2, 3)}\n`, 3, "argument count mismatch"],
    ["invalid UTF-8 on line 2", Buffer.concat([Buffer.from(`${caseLine(1, 1)}\n`), Buffer.from([0x7b, 0xc3, 0x28, 0x7d, 0x0a])]), 2, "invalid UTF-8"],
  ];
  it.each(cases)("%s: stops before any Case, prints path, line and reason, writes no Trace_File", async (_name, text, line, reason) => {
    const log = new FixtureLog();
    const o = fixtureOpts({ units: [addUnit("add")] }, "add", log, {
      fixture: { path: "cases/add.jsonl", text },
      generated: [{ origin: "generated", seed: 1, args: [int(1), int(1)] }],
    });
    const r = await record(o);
    expect(r.status).toBe("fixture error");
    if (r.status !== "fixture error") return;
    expect(r.exitCode).not.toBe(0);
    expect(r.error).toMatchObject({ path: "cases/add.jsonl", line, reason });
    expect(r.message.startsWith(`cases/add.jsonl:${line}: line ${line}: ${reason}`)).toBe(true);
    expect(log.count()).toBe(0);
    expect(noTraces(o.sandbox)).toBe(true);
    expect(auditOf(o.sandbox).map((e) => [e.type, e.detail.reason, e.detail.line, e.detail.error])).toEqual([["refusal", "fixture error", line, reason]]);
  });
});

// ---------------------------------------------------------------------------
// The real Node runner over a temp source checkout with real files.

const UNITS_MJS = `// fixture Units for recorder.test.ts
export async function later(n) {
  await new Promise((r) => setTimeout(r, 20));
  console.log("after await");
  return n * 2;
}
export async function rejectLater(msg) {
  await new Promise((r) => setTimeout(r, 20));
  throw new TypeError(msg);
}
export function never() {
  return new Promise(() => {});
}
export function add(a, b) {
  return a + b;
}
`;

const INT = { t: "int" } as const;
const STR = { t: "str" } as const;
const SIGNATURES: Record<string, Omit<UnitSignature, "unit">> = {
  later: { params: [{ name: "n", type: INT }], returns: INT },
  rejectLater: { params: [{ name: "msg", type: STR }], returns: INT },
  never: { params: [], returns: INT },
  add: { params: [{ name: "a", type: INT }, { name: "b", type: INT }], returns: INT },
};

/** A Source_Adapter that runs each Case in a fresh child of the real Node runner. */
function nodeSource(realInputs: Record<string, Canonical[][]>, timeoutMs: number): SourceAdapter & { runs: number } {
  const adapter = {
    runs: 0,
    async discoverUnits(): Promise<UnitRef[]> {
      return Object.keys(SIGNATURES).map((symbol) => ({ file: "src/units.mjs", symbol }));
    },
    async readSignature(repoRoot: string, unit: UnitRef): Promise<UnitSignature> {
      // Reads the source file, as a real adapter would; never writes.
      if (!readFileSync(join(repoRoot, unit.file), "utf8").includes(`function ${unit.symbol}(`)) throw new Error(`no ${unit.symbol}`);
      return { unit, ...SIGNATURES[unit.symbol] };
    },
    async harvestRealInputs(_repoRoot: string, signature: UnitSignature) {
      return { cases: (realInputs[signature.unit.symbol] ?? []).map((args): Case => ({ origin: "real", args })), skipped: 0 };
    },
    async runCase(repoRoot: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
      adapter.runs++;
      return runCaseInChild({ command: process.execPath, args: [NODE_RUNNER, repoRoot], cwd: repoRoot }, signature, cs, env, {
        toolchainVars: ["SYSTEMROOT", "PATH"],
        timeoutMs,
      });
    },
  };
  return adapter;
}

function writeSourceCheckout(dir: string): void {
  mkdirSync(join(dir, "src"), { recursive: true });
  mkdirSync(join(dir, "tests", "data"), { recursive: true });
  writeFileSync(join(dir, "src", "units.mjs"), UNITS_MJS);
  writeFileSync(join(dir, "tests", "units.test.mjs"), 'import { add, later } from "../src/units.mjs";\nadd(1, 2);\nawait later(21);\n');
  writeFileSync(join(dir, "tests", "data", "blob.bin"), Buffer.from([0, 1, 2, 0xff, 0xfe, 10, 13]));
  writeFileSync(join(dir, "package.json"), '{"name":"fixture-src","type":"module"}\n');
  writeFileSync(join(dir, "README.md"), "# fixture source\r\n");
}

/** Every file under `dir` (relative path, forward slashes) with its SHA-256. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const e of readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!e.isFile()) continue;
    const abs = join(e.parentPath, e.name);
    out[relative(dir, abs).split("\\").join("/")] = createHash("sha256").update(readFileSync(abs)).digest("hex");
  }
  return out;
}

describe("record with the real Node runner", () => {
  it("records fulfilled promises as returns, rejected as throws, unsettled as throw/timeout (Requirement 3.3)", async () => {
    writeSourceCheckout(join(root, "source"));
    const timeoutMs = 1_500;
    const adapter = nodeSource({ later: [[int(21)]], rejectLater: [[str("nope")]], never: [[]] }, timeoutMs);
    const unit = (symbol: string): UnitRef => ({ file: "src/units.mjs", symbol });

    const fulfilled = recorded(await record(opts(adapter, unit("later"), { toolchain: { name: "node", version: process.versions.node } })));
    expect(fulfilled.entries).toEqual([
      { origin: "real", zone: "UTC", locale: "en-US", args: [int(21)], obs: { kind: "return", value: int(42), stdout: "after await\n", mutated: [] } },
    ]);

    const rejected = recorded(await record(opts(adapter, unit("rejectLater"))));
    expect(rejected.entries).toHaveLength(1);
    expect(rejected.entries[0]).toMatchObject({ obs: { kind: "throw", error: { kind: "TypeError", message: "nope" }, stdout: "" } });

    const unsettled = recorded(await record(opts(adapter, unit("never"))));
    expect(unsettled.entries).toHaveLength(1);
    expect(unsettled.entries[0]).toMatchObject({ obs: { kind: "throw", error: { kind: "timeout" } } });
    expect(unsettled.counts).toEqual({ real: 1, generated: 0, unrecordable: 0 });

    // Each Case ran in two separate children (Requirement 6.6).
    expect(adapter.runs).toBe(6);
  }, 60_000);

  it("leaves the source checkout's file list and SHA-256 of every file unchanged and writes the Trace_File only in the sandbox (Requirement 3.8)", async () => {
    const src = join(root, "source");
    writeSourceCheckout(src);
    const before = snapshot(src);
    expect(Object.keys(before).sort()).toEqual(["README.md", "package.json", "src/units.mjs", "tests/data/blob.bin", "tests/units.test.mjs"]);

    const adapter = nodeSource({ add: [[int(1), int(2)]], later: [[int(21)]] }, 10_000);
    const o = opts(adapter, { file: "src/units.mjs", symbol: "add" }, { generated: [{ origin: "generated", seed: 3, args: [int(-4), int(4)] }] });
    const r = recorded(await record(o));
    const o2 = opts(adapter, { file: "src/units.mjs", symbol: "later" }, { sandbox: o.sandbox, tracePath: "traces/later.trace" });
    const r2 = recorded(await record(o2));

    expect(r.entries.map((e) => ("obs" in e && e.obs.kind === "return" ? e.obs.value : null))).toEqual([int(3), int(0)]);
    expect(snapshot(src)).toEqual(before);
    for (const p of [r.tracePath, r2.tracePath]) {
      expect(relative(o.sandbox.dir, p).startsWith("..")).toBe(false);
      expect(relative(src, p).startsWith("..")).toBe(true);
    }
  }, 60_000);
});
