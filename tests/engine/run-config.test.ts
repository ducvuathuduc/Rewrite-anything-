// Focused tests for the run configuration (task 4.1; Requirements 7.6, 7.10, 8.7, 9.4).
// Task 4.5 extends this file.

import { describe, expect, it } from "vitest";
import { ConfigError, createSecretTest, formatIssue } from "../../src/engine/pinned-env.js";
import { loadRunConfig, matchesMessages, numericPolicy, resolveRunConfig, unitId } from "../../src/engine/run-config.js";

const A = unitId({ file: "src/a.ts", symbol: "f" });
const opts = {
  support: [{ adapter: "source adapter", zones: ["UTC"], locales: ["en-US"] }],
  secret: createSecretTest([]),
  units: [A, "src/b.ts#g"],
};

function messages(raw: unknown, extra: Partial<typeof opts> & { overrides?: { caseBudget?: unknown; fuzzSeed?: unknown } } = {}): string[] {
  const r = resolveRunConfig(raw, { ...opts, ...extra });
  return r.ok ? [] : r.issues.map(formatIssue);
}

describe("run configuration", () => {
  it("fills defaults: budget 200, Fuzzer seed from the pinned seed, exact numbers, no message matching", () => {
    const c = loadRunConfig(undefined, opts);
    expect(c.caseBudget).toBe(200);
    expect(c.fuzzSeed).toBe(1);
    expect(numericPolicy(c, A)).toEqual({ kind: "exact" });
    expect(matchesMessages(c, A)).toBe(false);
    expect(loadRunConfig({ pinned: { seed: 9 } }, opts).fuzzSeed).toBe(9);
  });

  it("accepts the budget bounds 0 and 100,000 and rejects values outside with the range", () => {
    expect(loadRunConfig({ caseBudget: 0 }, opts).caseBudget).toBe(0);
    expect(loadRunConfig({ caseBudget: 100_000 }, opts).caseBudget).toBe(100_000);
    expect(messages({ caseBudget: 100_001 })).toEqual(["caseBudget: must be an integer from 0 to 100,000; rejected value: 100001"]);
    expect(messages({ caseBudget: 1.5 })).toHaveLength(1);
    expect(messages({}, { overrides: { caseBudget: "ten" } })).toEqual(['--cases: must be an integer from 0 to 100,000; rejected value: "ten"']);
    expect(messages({}, { overrides: { fuzzSeed: 4_294_967_296 } })).toEqual(["--seed: must be an integer from 0 to 4294967295; rejected value: 4294967296"]);
  });

  it("keeps a valid tolerance with its trimmed reason and message matching", () => {
    const c = loadRunConfig({ floatTolerance: { [A]: { relative: 1e-12, reason: "  summation order  " } }, messageMatching: [A] }, opts);
    expect(numericPolicy(c, A)).toEqual({ kind: "relative", tolerance: "1e-12", reason: "summation order" });
    expect(matchesMessages(c, A)).toBe(true);
  });

  it("names the Unit and the failed rule for each bad tolerance (Requirement 8.7)", () => {
    const tol = (t: unknown, id = A): string[] => messages({ floatTolerance: { [id]: t } });
    expect(tol({ absolute: 1e-9 })).toEqual([`floatTolerance["${A}"]: Unit ${A}: reason is missing`]);
    expect(tol({ absolute: 1e-9, reason: "   " })[0]).toMatch(/reason is empty$/);
    expect(tol({ absolute: 1e-9, reason: "x".repeat(501) })[0]).toMatch(/reason is longer than 500 characters/);
    expect(tol({ absolute: 0, reason: "r" })[0]).toMatch(/absolute tolerance must be a finite number greater than 0; rejected value: 0$/);
    expect(tol({ relative: 1.5, reason: "r" })[0]).toMatch(/relative tolerance must not be greater than 1/);
    expect(tol({ absolute: 1e-9, relative: 1e-9, reason: "r" })[0]).toMatch(/both an absolute and a relative/);
    expect(tol({ absolute: 1e-9, reason: "r" }, "src/c.ts#h")[0]).toBe('floatTolerance["src/c.ts#h"]: Unit src/c.ts#h: matches no Unit in the run');
    expect(messages({ messageMatching: ["src/c.ts#h"] })).toEqual(["messageMatching[0]: Unit src/c.ts#h: matches no Unit in the run"]);
  });

  it("collects every issue and throws ConfigError with exit code 1", () => {
    let err: unknown;
    try {
      loadRunConfig({ caseBudget: -1, pinned: { seed: -1 }, extra: true }, opts);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    const ce = err as ConfigError;
    expect(ce.exitCode).toBe(1);
    expect(ce.issues.map((i) => i.field)).toEqual(["extra", "pinned.seed", "caseBudget"]);
  });

  // Task 4.5 additions (Requirements 6.1, 6.2, 6.4, 6.8).

  const pair = {
    support: [
      { adapter: "source adapter", zones: ["UTC", "Europe/Berlin", "Asia/Ho_Chi_Minh"], locales: ["en-US", "vi-VN", "de-DE"] },
      { adapter: "target adapter", zones: ["UTC", "Europe/Berlin"], locales: ["en-US", "vi-VN", "de-DE"] },
    ],
    secret: createSecretTest(["FAKEKEY_runconfig_0123456789abcdef"]),
    units: [A],
  };

  it("records every Pinned_Environment value used and marks defaults (Requirement 6.2)", () => {
    expect(loadRunConfig({}, opts).pinned).toEqual({
      instant: "2026-01-15T12:00:00.000Z",
      zones: ["UTC"],
      locales: ["en-US"],
      seed: 1,
      vars: {},
      defaults: ["instant", "zones", "locales", "seed", "vars"],
    });
    const c = loadRunConfig({ pinned: { instant: "2000-01-01T00:00:00.000Z", locales: ["vi-VN", "de-DE"], vars: { MODE: "x" } } }, pair);
    expect(c.pinned).toMatchObject({ instant: "2000-01-01T00:00:00.000Z", locales: ["vi-VN", "de-DE"], vars: { MODE: "x" }, defaults: ["zones", "seed"] });
  });

  it("passes a multi-zone, multi-locale Pinned_Environment through (Requirement 6.4)", () => {
    const c = loadRunConfig({ pinned: { zones: ["UTC", "Europe/Berlin"], locales: ["en-US", "vi-VN", "de-DE"] } }, pair);
    expect(c.pinned.zones).toEqual(["UTC", "Europe/Berlin"]);
    expect(c.pinned.locales).toHaveLength(3);
  });

  it("stops before any recording on a zone one adapter of the pair cannot apply (Requirement 6.8)", () => {
    expect(messages({ pinned: { zones: ["Asia/Ho_Chi_Minh"] } }, pair)).toEqual([
      'pinned.zones[0]: IANA time zone is not in the list the target adapter can apply; rejected value: "Asia/Ho_Chi_Minh"',
    ]);
    expect(() => loadRunConfig({ pinned: { zones: ["Asia/Ho_Chi_Minh"] } }, pair)).toThrow(ConfigError);
  });

  it("never prints a secret-flagged value in the ConfigError text (Requirement 6.8)", () => {
    const key = "FAKEKEY_runconfig_0123456789abcdef";
    const raw = { pinned: { vars: { CONFIG: key }, seed: key }, caseBudget: key, floatTolerance: { [A]: { absolute: 1e-9, reason: `uses ${key}` } } };
    let err: unknown;
    try {
      loadRunConfig(raw, pair);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(ConfigError);
    const ce = err as ConfigError;
    expect(ce.message).not.toContain(key);
    expect(ce.issues.map((i) => i.field)).toEqual(["pinned.seed", "pinned.vars.CONFIG", "caseBudget", `floatTolerance["${A}"]`]);
    expect(ce.issues.every((i) => i.hidden === true)).toBe(true);
  });

  it("rejects an invalid Fuzzer seed in the file and does not borrow it from an invalid pinned seed", () => {
    expect(messages({ fuzzSeed: -1 })).toEqual(["fuzzSeed: must be an integer from 0 to 4294967295; rejected value: -1"]);
    expect(messages({ pinned: { seed: -1 } }).map((m) => m.split(":")[0])).toEqual(["pinned.seed"]);
    expect(loadRunConfig({ pinned: { seed: 5 }, fuzzSeed: 0 }, opts).fuzzSeed).toBe(0);
    expect(loadRunConfig({ fuzzSeed: 3 }, { ...opts, overrides: { fuzzSeed: 4_294_967_295 } }).fuzzSeed).toBe(4_294_967_295);
  });

  it("rejects a run configuration that is not an object", () => {
    for (const raw of [[], "x", 1, null]) expect(messages(raw)[0]).toMatch(/^\(run configuration\): must be a JSON object/);
  });
});
