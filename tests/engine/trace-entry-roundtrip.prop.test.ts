// Feature: polyglot-parity-toolkit, 1 - Trace entry round trip
/**
 * Property 1: Trace entry round trip (task 5.3).
 * **Validates: Requirements 4.5**
 *
 * For any valid Trace entries, printing them with the Trace_Codec printer and
 * parsing the result gives the same number of entries, in the same order, each
 * equal to its original under the Requirement 4.5 rules: Canonical values
 * (arguments, return value, mutated state) compare with `canonicalEquals`;
 * every other field (origin, seed, zone, locale, stdout, error kind, mapped
 * kind, message, unrecordable reason, mutated position and name) compares
 * exactly, including whether an optional field is present.
 *
 * On failure fast-check's report prints the seed and path; rerun with
 * TRACE_RT_SEED=<seed> to replay it.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { canonicalEquals, type Canonical } from "../../src/engine/canonical.js";
import { parseTrace, printTrace } from "../../src/engine/trace-codec.js";
import type { MutatedArg, Observation, TraceEntry } from "../../src/engine/types.js";
import { traceEntry, traceHeader } from "../helpers/arbitraries.js";

const NUM_RUNS = 1000;
const seedEnv = process.env.TRACE_RT_SEED;
const RUNS: fc.Parameters<unknown> = {
  numRuns: NUM_RUNS,
  ...(seedEnv === undefined ? {} : { seed: Number(seedEnv) }),
};

const has = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function valuesEqual(a: readonly Canonical[], b: readonly Canonical[]): boolean {
  return a.length === b.length && a.every((x, i) => canonicalEquals(x, b[i]));
}

function mutatedEqual(a: readonly MutatedArg[], b: readonly MutatedArg[]): boolean {
  return (
    a.length === b.length &&
    a.every((m, i) => m.position === b[i].position && m.name === b[i].name && canonicalEquals(m.value, b[i].value))
  );
}

function observationEqual(a: Observation, b: Observation): boolean {
  if (a.kind !== b.kind || a.stdout !== b.stdout || !mutatedEqual(a.mutated, b.mutated)) return false;
  if (a.kind === "return") return b.kind === "return" && canonicalEquals(a.value, b.value);
  if (b.kind !== "throw") return false;
  return (
    a.error.kind === b.error.kind &&
    a.error.message === b.error.message &&
    has(a.error, "mappedKind") === has(b.error, "mappedKind") &&
    a.error.mappedKind === b.error.mappedKind
  );
}

/** Entry equality under Requirement 4.5. */
function entryEqual(a: TraceEntry, b: TraceEntry): boolean {
  if (a.origin !== b.origin || a.zone !== b.zone || a.locale !== b.locale) return false;
  if (has(a, "seed") !== has(b, "seed") || a.seed !== b.seed) return false;
  if (!valuesEqual(a.args, b.args)) return false;
  if ("obs" in a) return "obs" in b && observationEqual(a.obs, b.obs);
  return "unrecordable" in b && a.unrecordable.reason === b.unrecordable.reason;
}

describe("Property 1: Trace entry round trip", () => {
  it(`print then parse gives entries equal to the originals (${NUM_RUNS} runs)`, () => {
    fc.assert(
      fc.property(traceHeader, fc.array(traceEntry(), { minLength: 1, maxLength: 4 }), (header, entries) => {
        const text = printTrace(header, entries, { keyValues: [] });
        const parsed = parseTrace(text);
        if (!parsed.ok) throw new Error(`parse failed: ${parsed.error.message}`);
        expect(parsed.entries).toHaveLength(entries.length);
        entries.forEach((e, i) => {
          if (!entryEqual(e, parsed.entries[i])) {
            throw new Error(`entry ${i} differs after round trip:\n${text.split("\n")[i + 1]}`);
          }
        });
      }),
      RUNS,
    );
  });

  it("the same round trip holds for one entry per file, also from UTF-8 bytes", () => {
    fc.assert(
      fc.property(traceHeader, traceEntry(), (header, entry) => {
        const text = printTrace(header, [entry], { keyValues: [] });
        const parsed = parseTrace(Buffer.from(text, "utf8"));
        if (!parsed.ok) throw new Error(`parse failed: ${parsed.error.message}`);
        expect(parsed.entries).toHaveLength(1);
        expect(entryEqual(entry, parsed.entries[0])).toBe(true);
      }),
      RUNS,
    );
  });
});
