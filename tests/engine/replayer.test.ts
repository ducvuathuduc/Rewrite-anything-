/**
 * Replayer example suite (task 7.2). Requirements 5.1, 5.7, 5.9, 5.10, 6.7.
 * Core paths are in replayer.core.test.ts (task 7.1); these examples cover
 * multi-combo traces, several unrecordable Cases, a one-byte tamper on the
 * bytes, a short build log, per-Case nondeterminism and missing Observations,
 * and a clean port that includes a mapped throw.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { type Canonical, int, str } from "../../src/engine/canonical.js";
import type { DifferOptions } from "../../src/engine/differ.js";
import { REPLAYER_ENGINE, type ReplayOptions, replay } from "../../src/engine/replayer.js";
import { parseTrace, printTrace, traceDigest } from "../../src/engine/trace-codec.js";
import type { Observation, PinnedEnv, TraceEntry } from "../../src/engine/types.js";
import {
  type FixtureProject,
  type FixtureUnit,
  FixtureError,
  FixtureLog,
  addUnit,
  createFixtureTarget,
  fixtureErrorMap,
} from "../helpers/fixture-adapters.js";

let root: string;
let audit: AuditLog;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-replayer-ex-"));
  audit = new AuditLog(join(root, "audit.jsonl"), "run-7.2", []);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ENV: PinnedEnv = {
  instant: "2026-03-01T08:30:00.000Z",
  zones: ["UTC", "Asia/Ho_Chi_Minh"],
  locales: ["vi-VN", "en-US"],
  seed: 42,
  vars: { GREETING: "xin chào" },
  defaults: [],
};

const DIFFER: DifferOptions = { errorMap: fixtureErrorMap(), policy: {}, messageMatching: false };

const v = (c: Canonical | undefined): string => (c as { v: string }).v;
const ret = (value: Canonical, stdout = ""): Observation => ({ kind: "return", value, stdout, mutated: [] });

/** `label(a, b)` = "<a+b>|<zone>|<locale>": a correct port only matches when run under the entry's own combo. */
function labelUnit(symbol: string, extra: Partial<FixtureUnit> = {}): FixtureUnit {
  return addUnit(symbol, {
    signature: {
      params: [
        { name: "a", type: { t: "int" } },
        { name: "b", type: { t: "int" } },
      ],
      returns: { t: "str" },
    },
    impl: (args, env) => str(`${BigInt(v(args[0])) + BigInt(v(args[1]))}|${env.zone}|${env.locale}`),
    ...extra,
  });
}

/** `add(a, b)` that throws RangeError("negative") when a < 0 and prints "sum\r\n". */
function checkedAdd(symbol: string, extra: Partial<FixtureUnit> = {}): FixtureUnit {
  return addUnit(symbol, {
    impl: (args) => {
      const a = BigInt(v(args[0]));
      if (a < 0n) throw new FixtureError("RangeError", "negative");
      return int(a + BigInt(v(args[1])));
    },
    stdout: () => "sum\n",
    ...extra,
  });
}

const isArgs = (args: Canonical[], a: string, b: string): boolean => v(args[0]) === a && v(args[1]) === b;

const PROJECT: FixtureProject = {
  units: [
    labelUnit("label"),
    checkedAdd("checked"),
    addUnit("alt_one", { target: { kind: "alternating", when: (a) => isArgs(a, "5", "5") } }),
    addUnit("missing_one", { target: { kind: "missing", reason: "adapter: harness printed no Observation line", when: (a) => isArgs(a, "2", "2") } }),
  ],
};

function printed(symbol: string, es: TraceEntry[]): string {
  return printTrace(
    { commit: "a".repeat(40), unit: `src/math.fx#${symbol}`, env: ENV, seed: 42, toolchain: { name: "fixsrc", version: "1.0.0" } },
    es,
    { keyValues: [] },
  );
}

function opts(symbol: string, trace: string | Uint8Array, log: FixtureLog, build?: { exitCode: number; output: string }): ReplayOptions {
  const unit = PROJECT.units.find((u) => u.ref.symbol === symbol)!;
  return {
    trace,
    signature: { unit: { ...unit.ref }, params: unit.signature.params, returns: unit.signature.returns },
    adapter: createFixtureTarget(PROJECT, build === undefined ? {} : { build }, log),
    portDir: join(root, "port"),
    differ: DIFFER,
    audit,
  };
}

const verdicts = () => AuditLog.readAll(audit.filePath).filter((e) => e.type === "verdict" && e.engine === REPLAYER_ENGINE);

/** One recorded `label` entry per (zone, locale), in reverse combo order, plus two unrecordable entries. */
function labelEntries(): TraceEntry[] {
  const out: TraceEntry[] = [];
  let i = 0;
  for (const zone of [...ENV.zones].reverse()) {
    for (const locale of [...ENV.locales].reverse()) {
      i++;
      out.push({ origin: i % 2 === 0 ? "generated" : "real", ...(i % 2 === 0 ? { seed: 42 } : {}), zone, locale, args: [int(i), int(10)], obs: ret(str(`${i + 10}|${zone}|${locale}`)) });
    }
  }
  out.splice(1, 0, { origin: "real", zone: "Asia/Ho_Chi_Minh", locale: "en-US", args: [int(100), int(1)], unrecordable: { reason: "source: Case exceeded the 10 s limit" } });
  out.push({ origin: "generated", seed: 42, zone: "UTC", locale: "vi-VN", args: [int(200), int(2)], unrecordable: { reason: "source: harness stdout over 1048576 bytes" } });
  return out;
}

describe("replay: unrecordable Cases (Requirement 5.1)", () => {
  it("skips every unrecordable entry, never sends it to the target, and lists each with its reason in file order", async () => {
    const log = new FixtureLog();
    const r = await replay(opts("label", printed("label", labelEntries()), log));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.notReplayed).toEqual([
      { origin: "real", args: [int(100), int(1)], zone: "Asia/Ho_Chi_Minh", locale: "en-US", reason: "source: Case exceeded the 10 s limit" },
      { origin: "generated", args: [int(200), int(2)], zone: "UTC", locale: "vi-VN", reason: "source: harness stdout over 1048576 bytes" },
    ]);
    expect(r.counts).toEqual({ real: 2, generated: 2, unrecordable: 2, replayed: 4, notReplayed: 2 });
    expect(log.calls.some((c) => ["100", "200"].includes(v(c.args[0])))).toBe(false);
    expect(verdicts().at(-1)?.detail).toMatchObject({ verdict: "replayed clean", counts: r.counts });
  });

  it("fails the Unit when every entry is unrecordable: the build runs, no Case runs, all are listed", async () => {
    const log = new FixtureLog();
    const es = labelEntries().filter((e) => !("obs" in e));
    const r = await replay(opts("label", printed("label", es), log));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.exitCode).toBe(1);
    expect(r.notReplayed).toHaveLength(2);
    expect(r.comparisons).toEqual([]);
    expect(log.builds).toHaveLength(1);
    expect(log.calls).toEqual([]);
  });
});

describe("replay: each entry under its own zone and locale (multi-combo trace)", () => {
  it("runs every entry twice under that entry's combo with the trace's instant, seed and variables", async () => {
    const log = new FixtureLog();
    const r = await replay(opts("label", printed("label", labelEntries()), log));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.divergences).toEqual([]);
    expect(r.exitCode).toBe(0);
    // Entries are in reverse combo order; the calls follow the entries, not the env's combo order.
    expect(log.calls.map((c) => [v(c.args[0]), c.env.zone, c.env.locale])).toEqual([
      ["1", "Asia/Ho_Chi_Minh", "en-US"], ["1", "Asia/Ho_Chi_Minh", "en-US"],
      ["2", "Asia/Ho_Chi_Minh", "vi-VN"], ["2", "Asia/Ho_Chi_Minh", "vi-VN"],
      ["3", "UTC", "en-US"], ["3", "UTC", "en-US"],
      ["4", "UTC", "vi-VN"], ["4", "UTC", "vi-VN"],
    ]);
    for (const c of log.calls) {
      expect(c.env).toMatchObject({ instant: ENV.instant, seed: 42, vars: { GREETING: "xin chào" } });
    }
    // byCombo keeps the env's combo order (zones x locales).
    expect(r.byCombo).toEqual([
      { zone: "UTC", locale: "vi-VN", real: 0, generated: 1 },
      { zone: "UTC", locale: "en-US", real: 1, generated: 0 },
      { zone: "Asia/Ho_Chi_Minh", locale: "vi-VN", real: 0, generated: 1 },
      { zone: "Asia/Ho_Chi_Minh", locale: "en-US", real: 1, generated: 0 },
    ]);
  });

  it("diverges when an entry's recorded combo label disagrees with what the port gives under that combo", async () => {
    const es = labelEntries().map((e) => ("obs" in e && v(e.args[0]) === "3" ? { ...e, obs: ret(str("13|UTC|vi-VN")) } : e));
    const r = await replay(opts("label", printed("label", es), new FixtureLog()));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.divergences.map((d) => [d.kind, d.zone, d.locale, v(d.case[0])])).toEqual([["value", "UTC", "en-US", "3"]]);
    expect(r.exitCode).toBe(1);
  });
});

describe("replay: tampered Trace_File (Requirement 5.7)", () => {
  it("rejects a trace with one byte changed in an entry line: both digests in the Audit_Log, no build, zero adapter calls", async () => {
    const original = printed("label", labelEntries());
    const parsed = parseTrace(original);
    if (!parsed.ok) throw new Error(parsed.error.message);
    const bytes = new TextEncoder().encode(original);
    const lf = bytes.indexOf(0x0a);
    // First `"v":"1"` after the metadata line is the first entry's first argument.
    const needle = new TextEncoder().encode('"v":"1"');
    let at = -1;
    for (let i = lf + 1; i + needle.length <= bytes.length && at < 0; i++) {
      if (needle.every((b, j) => bytes[i + j] === b)) at = i + needle.length - 2;
    }
    expect(at).toBeGreaterThan(lf);
    const tampered = bytes.slice();
    tampered[at] = 0x37; // "1" -> "7"
    expect(tampered.filter((b, i) => b !== bytes[i])).toHaveLength(1);

    const lines = new TextDecoder().decode(tampered.subarray(lf + 1)).split("\n");
    if (lines.at(-1) === "") lines.pop();
    const computed = traceDigest(lines);

    const log = new FixtureLog();
    const r = await replay(opts("label", tampered, log));
    expect(r).toMatchObject({ status: "trace tampered", exitCode: 1, expectedDigest: parsed.meta.digest, computedDigest: computed });
    expect(computed).not.toBe(parsed.meta.digest);
    expect(log.builds).toEqual([]);
    expect(log.calls).toEqual([]);
    const vs = verdicts();
    expect(vs).toHaveLength(1);
    expect(vs[0].detail).toEqual({ unit: "src/math.fx#label", stage: "replay", verdict: "trace tampered", expectedDigest: parsed.meta.digest, computedDigest: computed });
  });
});

describe("replay: build failure (Requirement 5.9)", () => {
  it("reports the build exit code and the whole output when it is under 50 lines, and runs zero Cases", async () => {
    const log = new FixtureLog();
    const output = "compiling label\nerror[E0308]: mismatched types\n  --> src/label.rs:3:5";
    const r = await replay(opts("label", printed("label", labelEntries()), log, { exitCode: 101, output }));
    expect(r).toMatchObject({ status: "build failed", exitCode: 1, buildExitCode: 101, casesRun: 0, buildTail: output });
    if (r.status !== "build failed") return;
    expect(r.message).toContain("101");
    expect(log.builds).toEqual([join(root, "port")]);
    expect(log.calls).toEqual([]);
    expect(verdicts().at(-1)?.detail).toMatchObject({ verdict: "build failed", buildExitCode: 101 });
  });
});

describe("replay: Nondeterminism_Signal (Requirement 6.7)", () => {
  it("signals only the Case whose two target runs differ, with both Observations, and fails the port with zero Divergences", async () => {
    const es: TraceEntry[] = [
      { origin: "real", zone: "UTC", locale: "vi-VN", args: [int(1), int(2)], obs: ret(int(3)) },
      { origin: "generated", seed: 42, zone: "Asia/Ho_Chi_Minh", locale: "en-US", args: [int(5), int(5)], obs: ret(int(10)) },
    ];
    const log = new FixtureLog();
    const r = await replay(opts("alt_one", printed("alt_one", es), log));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(log.calls).toHaveLength(4);
    // The first run is the one compared, and it is correct, so the Differ finds nothing.
    expect(r.divergences).toEqual([]);
    expect(r.exitCode).toBe(1);
    expect(r.nondeterminism).toEqual([
      {
        kind: "nondeterministic observation",
        unit: "src/math.fx#alt_one",
        origin: "generated",
        args: [int(5), int(5)],
        zone: "Asia/Ho_Chi_Minh",
        locale: "en-US",
        fields: ["value"],
        first: ret(int(10)),
        second: ret(int(0)),
      },
    ]);
    expect(verdicts().at(-1)?.detail).toMatchObject({
      verdict: "replayed with failures",
      divergences: 0,
      nondeterminism: [{ origin: "generated", args: "[{\"t\":\"int\",\"v\":\"5\"},{\"t\":\"int\",\"v\":\"5\"}]", zone: "Asia/Ho_Chi_Minh", locale: "en-US", fields: ["value"] }],
    });
  });
});

describe("replay: missing target Observation (Requirement 5.10)", () => {
  it("carries the adapter's reason as the target Observation of that Case only", async () => {
    const es: TraceEntry[] = [
      { origin: "real", zone: "UTC", locale: "vi-VN", args: [int(1), int(1)], obs: ret(int(2)) },
      { origin: "real", zone: "UTC", locale: "en-US", args: [int(2), int(2)], obs: ret(int(4)) },
    ];
    const r = await replay(opts("missing_one", printed("missing_one", es), new FixtureLog()));
    if (r.status !== "replayed") throw new Error(r.status);
    const missing = { kind: "missing", reason: "adapter: harness printed no Observation line" };
    expect(r.comparisons.map((c) => c.target)).toEqual([ret(int(2)), missing]);
    expect(r.nondeterminism).toEqual([]);
    expect(r.divergences).toHaveLength(1);
    expect(r.divergences[0]).toMatchObject({ kind: "outcome", fields: ["outcome"], locale: "en-US", source: ret(int(4)), target: missing });
    expect(r.divergences[0].detail?.error).toMatchObject({ targetOutcome: "missing", sourceKind: "none" });
    expect(r.exitCode).toBe(1);
  });
});

describe("replay: correct port", () => {
  it("gives zero Divergences and exit code 0, including a throw mapped through the Error_Map and CRLF stdout", async () => {
    const es: TraceEntry[] = [];
    for (const zone of ENV.zones) {
      for (const locale of ENV.locales) {
        es.push({ origin: "real", zone, locale, args: [int(2), int(3)], obs: ret(int(5), "sum\r\n") });
        es.push({
          origin: "generated",
          seed: 42,
          zone,
          locale,
          args: [int(-1), int(0)],
          obs: { kind: "throw", error: { kind: "RangeError", message: "negative" }, stdout: "sum\r\n", mutated: [] },
        });
      }
    }
    const log = new FixtureLog();
    const r = await replay(opts("checked", printed("checked", es), log));
    if (r.status !== "replayed") throw new Error(r.status);
    expect(r.divergences).toEqual([]);
    expect(r.nondeterminism).toEqual([]);
    expect(r.notReplayed).toEqual([]);
    expect(r.exitCode).toBe(0);
    expect(r.counts).toEqual({ real: 4, generated: 4, unrecordable: 0, replayed: 8, notReplayed: 0 });
    // The target throws the mapped kind; the Differ accepts it.
    expect(r.comparisons.filter((c) => c.target.kind === "throw").map((c) => (c.target as { error: { kind: string } }).error.kind)).toEqual(Array(4).fill("ErrRange"));
    expect(log.count("target")).toBe(16);
    expect(verdicts().at(-1)?.detail).toMatchObject({ verdict: "replayed clean", divergences: 0, nondeterminism: [] });
  });
});
