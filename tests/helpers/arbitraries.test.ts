// Sanity test for the shared arbitraries (task 5.2): every sample is accepted
// by the Trace_Codec printer and parser, PinnedEnv samples pass
// resolvePinnedEnv, and the special values the property tests rely on occur.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { canonicalEquals, type Canonical } from "../../src/engine/canonical.js";
import { createSecretTest, resolvePinnedEnv } from "../../src/engine/pinned-env.js";
import { decodeCanonical, encodeCanonical, parseTrace, printTrace, TRACE_LIMITS, type TraceHeader } from "../../src/engine/trace-codec.js";
import type { CanonicalType, Observation, TraceEntry } from "../../src/engine/types.js";
import {
  ARB_LOCALES,
  ARB_ZONES,
  canonical,
  canonicalType,
  deepValue,
  depthOf,
  differentObservationPair,
  equalObservationPair,
  observation,
  pinnedEnv,
  pinnedSection,
  traceEntry,
  traceHeader,
  unitSignature,
} from "./arbitraries.js";

const N = 200;
const SEED = 52;
const NO_KEYS = { keyValues: [] as string[] };
const HEADER: TraceHeader = {
  commit: "0".repeat(40),
  unit: "src/a.ts#f",
  env: { instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: 1, vars: {}, defaults: [] },
  seed: 1,
  toolchain: { name: "node", version: "20.0.0" },
};

function entryLine(obs: Observation): string {
  const e: TraceEntry = { origin: "generated", zone: "UTC", locale: "en-US", args: [], obs };
  return printTrace(HEADER, [e], NO_KEYS).split("\n")[1];
}

function sample<T>(arb: fc.Arbitrary<T>, n = N): T[] {
  return fc.sample(arb, { numRuns: n, seed: SEED });
}

function flatten(c: Canonical): Canonical[] {
  if (c.t === "list" || c.t === "set") return [c, ...c.v.flatMap(flatten)];
  if (c.t === "map") return [c, ...c.v.flatMap(([k, v]) => [...flatten(k), ...flatten(v)])];
  return [c];
}

function isType(t: CanonicalType): boolean {
  switch (t.t) {
    case "list":
    case "set":
      return isType(t.of);
    case "map":
      return isType(t.key) && isType(t.value);
    case "union":
      return t.of.length >= 2 && t.of.every(isType);
    default:
      return ["null", "undefined", "bool", "int", "float", "decimal", "str", "bytes", "datetime"].includes(t.t);
  }
}

describe("shared arbitraries", () => {
  it("Canonical samples encode, decode to an equal value and stay within the depth limit", () => {
    for (const c of sample(canonical(), 500)) {
      expect(depthOf(c)).toBeLessThanOrEqual(TRACE_LIMITS.depth);
      expect(canonicalEquals(decodeCanonical(encodeCanonical(c)), c)).toBe(true);
    }
  });

  it("Canonical samples cover every type and the special values", () => {
    const all = sample(canonical(), 2000).flatMap(flatten);
    const tags = new Set(all.map((c) => c.t));
    expect([...tags].sort()).toEqual(["bool", "bytes", "datetime", "decimal", "float", "int", "list", "map", "null", "set", "str", "undefined"]);
    const floats = new Set(all.filter((c) => c.t === "float").map((c) => c.v as string));
    for (const v of ["nan", "inf", "-inf", "-0"]) expect(floats.has(v)).toBe(true);
    const ints = all.filter((c) => c.t === "int").map((c) => BigInt(c.v as string));
    expect(ints.some((n) => n > 2n ** 53n)).toBe(true);
    expect(ints.some((n) => n < -(2n ** 53n))).toBe(true);
    const strs = all.filter((c) => c.t === "str").map((c) => c.v as string);
    expect(strs.some((s) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s))).toBe(true);
    expect(strs.some((s) => /[\u0300-\u036f]/.test(s))).toBe(true);
    expect(all.some((c) => c.t === "decimal" && /\.\d*0$/.test(c.v))).toBe(true);
    expect(all.some((c) => c.t === "datetime" && c.v.zone === undefined)).toBe(true);
    expect(all.some((c) => c.t === "datetime" && c.v.zone !== undefined)).toBe(true);
  });

  it("deepValue reaches the depth limit and the codec accepts it", () => {
    const deep = sample(deepValue(TRACE_LIMITS.depth, TRACE_LIMITS.depth), 20);
    for (const c of deep) {
      expect(depthOf(c)).toBe(TRACE_LIMITS.depth);
      expect(() => encodeCanonical(c)).not.toThrow();
    }
  });

  it("Observation and TraceEntry samples print and parse as a Trace_File", () => {
    const obs = sample(observation()).map((o): TraceEntry => ({ origin: "real", zone: "UTC", locale: "en-US", args: [], obs: o }));
    const entries = sample(traceEntry());
    expect(entries.some((e) => "unrecordable" in e)).toBe(true);
    const all = [...obs, ...entries];
    const parsed = parseTrace(printTrace(HEADER, all, NO_KEYS));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.entries).toHaveLength(all.length);
  });

  it("equal Observation pairs print the same line; different pairs print different lines", () => {
    for (const [a, b] of sample(equalObservationPair)) expect(entryLine(b)).toBe(entryLine(a));
    const different = sample(differentObservationPair);
    for (const { a, b } of different) expect(entryLine(b)).not.toBe(entryLine(a));
    expect(new Set(different.map((d) => d.changed)).size).toBe(6);
  });

  it("UnitSignature samples are well formed with distinct parameter names", () => {
    for (const s of sample(unitSignature)) {
      expect(s.unit.file).toMatch(/^src\/.+\.(ts|py|go|rs)$/);
      expect(new Set(s.params.map((p) => p.name)).size).toBe(s.params.length);
      expect(s.params.every((p) => isType(p.type))).toBe(true);
      expect(isType(s.returns)).toBe(true);
    }
    expect(sample(canonicalType).every(isType)).toBe(true);
  });

  it("PinnedEnv samples pass resolvePinnedEnv and print in a Trace_File header", () => {
    const opts = { support: [{ adapter: "source adapter", zones: ARB_ZONES, locales: ARB_LOCALES }], secret: createSecretTest([]) };
    for (const env of sample(pinnedEnv)) {
      const r = resolvePinnedEnv(pinnedSection(env), opts);
      expect(r.ok ? r.env : r.issues).toEqual(env);
    }
    for (const header of sample(traceHeader, 50)) {
      const parsed = parseTrace(printTrace(header, [], NO_KEYS));
      expect(parsed.ok).toBe(true);
    }
  });
});
