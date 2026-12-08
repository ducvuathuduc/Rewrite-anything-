// Feature: polyglot-parity-toolkit, 2 - Trace file canonical form and idempotence
/**
 * Property 2: Trace file canonical form and idempotence (task 5.4).
 * **Validates: Requirements 4.6, 4.4**
 *
 * For all valid Trace_File texts, parse -> print -> parse yields the entries of
 * the first parse, and printing the second parse is byte-identical to the first
 * print. For all metadata and entries, printing does not depend on the order of
 * map entries, set members or Pinned_Environment variables in the input.
 *
 * On failure fast-check reports the seed and shrink path in the error message;
 * rerun with `{ seed, path }` added to RUNS to reproduce.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { countEntries, parseTrace, printTrace, traceDigest, TRACE_FORMAT_VERSION, type TraceHeader } from "../../src/engine/trace-codec.js";
import type { MutatedArg, PinnedEnv, TraceEntry } from "../../src/engine/types.js";
import { reorder, traceEntry, traceHeader } from "../helpers/arbitraries.js";

const RUNS = { numRuns: 1000 };
// Random text practically never matches a redaction pattern (see arbitraries.ts).
const OPTS = { keyValues: [] as string[] };

const entries = fc.array(traceEntry(), { maxLength: 5 });

function reorderMutated(m: readonly MutatedArg[]): MutatedArg[] {
  return m.map((a) => ({ ...a, value: reorder(a.value) }));
}

/** The same entry with every map's entries and set's members in reverse order. */
function reorderEntry(e: TraceEntry): TraceEntry {
  const args = e.args.map(reorder);
  if (!("obs" in e)) return { ...e, args };
  const obs = e.obs.kind === "return"
    ? { ...e.obs, value: reorder(e.obs.value), mutated: reorderMutated(e.obs.mutated) }
    : { ...e.obs, mutated: reorderMutated(e.obs.mutated) };
  return { ...e, args, obs };
}

/** The same Pinned_Environment with its variables and default marks in reverse order. */
function reorderEnv(env: PinnedEnv): PinnedEnv {
  return {
    ...env,
    vars: Object.fromEntries(Object.entries(env.vars).reverse()),
    defaults: [...env.defaults].reverse(),
  };
}

/** Reverse the key order of a plain JSON object (deeply), leaving tagged Canonical payloads alone. */
function reverseKeys(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(reverseKeys);
  if (typeof x !== "object" || x === null) return x;
  return Object.fromEntries(Object.entries(x as Record<string, unknown>).reverse().map(([k, v]) => [k, reverseKeys(v)]));
}

/**
 * A valid but non-canonical Trace_File: maps, sets and vars reordered, every
 * object's keys reversed, plain JSON.stringify (DEL, C1, U+2028/9 left raw),
 * with counts and digest computed over these exact lines.
 */
function nonCanonicalText(header: TraceHeader, list: readonly TraceEntry[]): string {
  const lines = list.map((e) => JSON.stringify(reverseKeys(reorderEntry(e))));
  const meta = {
    v: TRACE_FORMAT_VERSION,
    commit: header.commit,
    unit: header.unit,
    env: reorderEnv(header.env),
    seed: header.seed,
    toolchain: header.toolchain,
    counts: countEntries(list),
    digest: traceDigest(lines),
  };
  return `${JSON.stringify(reverseKeys(meta))}\n${lines.map((l) => `${l}\n`).join("")}`;
}

function parsed(text: string) {
  const r = parseTrace(text);
  if (!r.ok) throw new Error(`parse failed: ${r.error.message}`);
  return r;
}

/** parse -> print -> parse -> print over `text`; checks entries and bytes. */
function checkIdempotent(text: string): void {
  const p1 = parsed(text);
  const t1 = printTrace(p1.meta, p1.entries, OPTS);
  const p2 = parsed(t1);
  expect(p2.entries).toEqual(p1.entries);
  // Metadata matches too, except the digest, which covers the exact entry bytes
  // of the parsed text (non-canonical input lines hash differently).
  expect({ ...p2.meta, digest: "" }).toEqual({ ...p1.meta, digest: "" });
  const t2 = printTrace(p2.meta, p2.entries, OPTS);
  expect(t2).toBe(t1);
}

describe("Property 2: Trace file canonical form and idempotence", () => {
  it("printed Trace_File: parse -> print -> parse keeps entries; reprint is byte-identical", () => {
    fc.assert(
      fc.property(traceHeader, entries, (header, list) => {
        const text = printTrace(header, list, OPTS);
        checkIdempotent(text);
        // Printer output is already canonical: printing its parse gives it back.
        const p = parsed(text);
        expect(printTrace(p.meta, p.entries, OPTS)).toBe(text);
      }),
      RUNS,
    );
  });

  it("non-canonical Trace_File: parse -> print -> parse keeps entries; reprint is byte-identical", () => {
    fc.assert(
      fc.property(traceHeader, entries, (header, list) => {
        const text = nonCanonicalText(header, list);
        checkIdempotent(text);
        // Its canonical print equals the print of the original input.
        const p = parsed(text);
        expect(printTrace(p.meta, p.entries, OPTS)).toBe(printTrace(header, list, OPTS));
      }),
      RUNS,
    );
  });

  it("equal metadata and entries with maps, sets and vars reordered print to identical bytes", () => {
    fc.assert(
      fc.property(traceHeader, entries, (header, list) => {
        const a = printTrace(header, list, OPTS);
        const b = printTrace({ ...header, env: reorderEnv(header.env) }, list.map(reorderEntry), OPTS);
        expect(b).toBe(a);
      }),
      RUNS,
    );
  });
});
