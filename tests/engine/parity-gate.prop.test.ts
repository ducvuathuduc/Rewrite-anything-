// Feature: polyglot-parity-toolkit, 12 - Parity_Gate verdict
/**
 * Property 12: Parity_Gate verdict (task 10.4).
 * **Validates: Requirements 10.1, 5.3, 5.5**
 *
 * For all combinations of build result, Stub_Gate result, replayed-Case count
 * and Divergence count, `decideVerdict` returns "parity" (exit code 0) iff the
 * build exits 0, the Stub_Gate is clean, at least 1 Case was replayed and the
 * Divergence count is 0. Otherwise it returns "failed" (exit code 1) naming the
 * first failing check in the order build -> stub -> no cases -> divergence.
 *
 * The trace is intact here (no `tampered`, no `traceError`); those inputs have
 * their own verdicts and are covered by parity-gate.core.test.ts. Target
 * Nondeterminism_Signals count with Divergences under the "divergence" check.
 *
 * Each dimension is drawn half passing, half failing so all five outcomes are
 * hit often. On failure fast-check reports the seed and shrink path; rerun with
 * `{ seed, path }` added to RUNS to reproduce.
 */
import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { decideVerdict, type GateInput } from "../../src/engine/parity-gate.js";
import type { FailingCheck, StubHit } from "../../src/engine/types.js";
import { text } from "../helpers/arbitraries.js";

const RUNS = { numRuns: 200 };

const buildExitCode: fc.Arbitrary<number | undefined> = fc.oneof(
  fc.constant(0),
  fc.constant(undefined),
  fc.integer({ min: -255, max: 255 }).filter((n) => n !== 0),
);

const stubHit: fc.Arbitrary<StubHit> = fc.record({
  marker: fc.constantFrom("TODO", "FIXME", "unimplemented", "NotImplementedError", "panic(\"todo\")"),
  file: text(),
  line: fc.integer({ min: 1, max: 10_000 }),
});

const stubHits = fc.oneof(fc.constant<StubHit[]>([]), fc.array(stubHit, { minLength: 1, maxLength: 4 }));
const count = (min: number) => fc.oneof(fc.constant(0), fc.integer({ min, max: 1_000 }));

const gateInput: fc.Arbitrary<GateInput> = fc.record({
  buildExitCode,
  stubHits,
  replayed: count(1),
  divergences: count(1),
  nondeterminism: fc.oneof({ weight: 3, arbitrary: fc.constant(0) }, { weight: 1, arbitrary: fc.integer({ min: 1, max: 50 }) }),
});

/** The spec's order, written independently of the implementation. */
function expectedCheck(i: GateInput): FailingCheck | undefined {
  if (i.buildExitCode !== 0) return "build";
  if (i.stubHits.length > 0) return "stub";
  if (i.replayed < 1) return "no cases";
  if (i.divergences > 0 || i.nondeterminism > 0) return "divergence";
  return undefined;
}

describe("Property 12: Parity_Gate verdict", () => {
  it('returns "parity" iff every check passes, else "failed" with the first failing check', () => {
    fc.assert(
      fc.property(gateInput, (input) => {
        const d = decideVerdict(input);
        const check = expectedCheck(input);
        if (check === undefined) {
          expect(d.verdict).toBe("parity");
          expect(d.failingCheck).toBeUndefined();
          expect(d.exitCode).toBe(0);
        } else {
          expect(d.verdict).toBe("failed");
          expect(d.failingCheck).toBe(check);
          expect(d.exitCode).toBe(1);
        }
        expect(d.reason.length).toBeGreaterThan(0);
      }),
      RUNS,
    );
  });

  it("a later check never masks an earlier failing one", () => {
    // Fix an earlier failure and vary everything after it: the named check stays put.
    fc.assert(
      fc.property(gateInput, gateInput, (a, b) => {
        const check = expectedCheck(a);
        fc.pre(check !== undefined && check !== "divergence");
        const mixed: GateInput =
          check === "build"
            ? { ...b, buildExitCode: a.buildExitCode }
            : check === "stub"
              ? { ...b, buildExitCode: 0, stubHits: a.stubHits }
              : { ...b, buildExitCode: 0, stubHits: [], replayed: 0 };
        expect(decideVerdict(mixed).failingCheck).toBe(check);
      }),
      RUNS,
    );
  });
});
