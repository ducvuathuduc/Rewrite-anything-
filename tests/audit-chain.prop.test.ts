// Feature: polyglot-parity-toolkit, 16 - Audit chain integrity
/**
 * Property 16: Audit chain integrity (task 10.5).
 * **Validates: Requirements 10.2, 33.7**
 *
 * For all sequences of audit events, appending them all and verifying the
 * chain reports it intact; and changing any byte of any line, or removing or
 * inserting any line before the last, makes verification report the chain
 * broken at the 1-based number of the first non-matching line.
 */
import { afterAll, describe, expect, it } from "vitest";
import fc from "fast-check";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, type AuditEventType } from "../src/audit.js";

const RUNS = { numRuns: 100 };

const TYPES: AuditEventType[] = [
  "tool_call",
  "guard_decision",
  "approval",
  "verdict",
  "sie_call",
  "llm_call",
  "refusal",
  "run_start",
  "run_done",
];

const dir = mkdtempSync(join(tmpdir(), "audit-chain-prop-"));
let seq = 0;
afterAll(() => rmSync(dir, { recursive: true, force: true }));

interface Ev {
  engine: string;
  type: AuditEventType;
  detail: Record<string, unknown>;
}

const event: fc.Arbitrary<Ev> = fc.record({
  engine: fc.constantFrom("cli", "planner", "guard", "verifier", "parity-gate", "recorder"),
  type: fc.constantFrom(...TYPES),
  detail: fc.dictionary(fc.string({ maxLength: 8 }), fc.jsonValue({ maxDepth: 2 }), { maxKeys: 4 }) as fc.Arbitrary<
    Record<string, unknown>
  >,
});

const events = (min: number) => fc.array(event, { minLength: min, maxLength: 8 });

/** Appends every event through AuditLog (no key redaction) and returns the file and its lines. */
function writeChain(evs: Ev[]): { path: string; lines: string[] } {
  const path = join(dir, `audit-${seq++}.jsonl`);
  const log = new AuditLog(path, `run-${seq}`, []);
  for (const e of evs) log.append(e.engine, e.type, e.detail);
  // AuditLog creates the file on first append; an empty run is an empty file.
  if (!existsSync(path)) writeFileSync(path, "");
  const lines = readFileSync(path, "utf-8").split("\n").filter((l) => l !== "");
  return { path, lines };
}

function verify(path: string, lines: string[]) {
  writeFileSync(path, lines.join("\n") + "\n");
  return AuditLog.verifyChain(path);
}

/** 1-based number of the first line that differs from the original file. */
function firstDiff(original: string[], changed: string[]): number {
  for (let i = 0; i < changed.length; i++) if (changed[i] !== original[i]) return i + 1;
  throw new Error("no differing line");
}

/** Printable ASCII, so a replacement never introduces a line break. */
const printable = fc.integer({ min: 0x20, max: 0x7e }).map((c) => String.fromCharCode(c));

describe("Property 16: audit chain integrity", () => {
  it("an appended chain verifies intact", () => {
    fc.assert(
      fc.property(events(0), (evs) => {
        const { path, lines } = writeChain(evs);
        expect(lines).toHaveLength(evs.length);
        expect(AuditLog.verifyChain(path)).toEqual({ ok: true, brokenLine: null, lines: evs.length });
      }),
      RUNS,
    );
  });

  it("changing one byte of any line breaks the chain at that line", () => {
    fc.assert(
      fc.property(events(1), fc.nat(), fc.nat(), printable, (evs, li, pi, ch) => {
        const { path, lines } = writeChain(evs);
        const i = li % lines.length;
        const p = pi % lines[i].length;
        fc.pre(lines[i][p] !== ch);
        const changed = [...lines];
        changed[i] = lines[i].slice(0, p) + ch + lines[i].slice(p + 1);
        const v = verify(path, changed);
        expect(v.ok).toBe(false);
        expect(v.brokenLine).toBe(i + 1);
      }),
      RUNS,
    );
  });

  it("removing any line before the last breaks the chain at the first non-matching line", () => {
    fc.assert(
      fc.property(events(2), fc.nat(), (evs, ki) => {
        const { path, lines } = writeChain(evs);
        const k = ki % (lines.length - 1);
        const changed = lines.filter((_, j) => j !== k);
        const v = verify(path, changed);
        expect(v.ok).toBe(false);
        expect(v.brokenLine).toBe(firstDiff(lines, changed));
        expect(v.brokenLine).toBe(k + 1);
      }),
      RUNS,
    );
  });

  it("inserting a line before the last breaks the chain at the first non-matching line", () => {
    const forged = fc.record({
      ev: event,
      hash: fc.stringMatching(/^[0-9a-f]{64}$/),
    });
    fc.assert(
      fc.property(events(1), fc.nat(), fc.oneof(fc.nat().map((n) => ({ copy: n })), forged), (evs, ki, ins) => {
        const { path, lines } = writeChain(evs);
        const k = ki % lines.length;
        const line =
          "copy" in ins
            ? lines[ins.copy % lines.length]
            : JSON.stringify({ ts: new Date(0).toISOString(), runId: "forged", ...ins.ev, hash: ins.hash });
        const changed = [...lines.slice(0, k), line, ...lines.slice(k)];
        const v = verify(path, changed);
        expect(v.ok).toBe(false);
        expect(v.brokenLine).toBe(firstDiff(lines, changed));
      }),
      RUNS,
    );
  });

  it("swapping two lines breaks the chain at the first non-matching line", () => {
    fc.assert(
      fc.property(events(2), fc.nat(), fc.nat(), (evs, ai, bi) => {
        const { path, lines } = writeChain(evs);
        const a = ai % lines.length;
        const b = bi % lines.length;
        fc.pre(a !== b);
        const changed = [...lines];
        [changed[a], changed[b]] = [changed[b], changed[a]];
        const v = verify(path, changed);
        expect(v.ok).toBe(false);
        expect(v.brokenLine).toBe(Math.min(a, b) + 1);
        expect(v.brokenLine).toBe(firstDiff(lines, changed));
      }),
      RUNS,
    );
  });
});
