/**
 * Parity_Gate example suite (task 10.3): the four checks, the first failing
 * one named in the order build -> stub -> no cases -> divergence, "trace
 * tampered" ahead of every check, exit code 0 only at "parity", and a verdict
 * that depends on measured facts only. Requirements 5.3, 5.5, 5.6, 5.7, 5.11,
 * 10.1, 10.6. (Core paths: parity-gate.core.test.ts; Property 12: task 10.4.)
 */
import { describe, expect, it } from "vitest";
import { type GateInput, decideVerdict, stubCheck } from "../../src/engine/parity-gate.js";
import type { StubHit } from "../../src/engine/types.js";

const clean: GateInput = { buildExitCode: 0, stubHits: [], replayed: 12, divergences: 0, nondeterminism: 0 };
const todo: StubHit = { marker: "TODO", file: "port/add.go", line: 7 };
const pass: StubHit = { marker: "pass-only body", file: "port/add_days.py", line: 2 };
const tampered = { expectedDigest: "a".repeat(64), computedDigest: "b".repeat(64) };

describe("Parity_Gate: parity (Requirements 5.5, 10.1)", () => {
  it("gives parity with exit code 0 and states the replayed count", () => {
    const d = decideVerdict(clean);
    expect(d).toEqual({ verdict: "parity", reason: "12 Case runs replayed with zero Divergences", exitCode: 0 });
  });

  it("gives parity for exactly one replayed Case, in the singular", () => {
    expect(decideVerdict({ ...clean, replayed: 1 })).toEqual({ verdict: "parity", reason: "1 Case run replayed with zero Divergences", exitCode: 0 });
  });
});

describe("Parity_Gate: each failing check on its own (Requirement 10.1)", () => {
  const cases: { name: string; input: GateInput; check: string; reason: string }[] = [
    { name: "build exit code 1", input: { ...clean, buildExitCode: 1 }, check: "build", reason: "the target build exited with code 1" },
    { name: "build exit code 137", input: { ...clean, buildExitCode: 137 }, check: "build", reason: "the target build exited with code 137" },
    { name: "build not run", input: { ...clean, buildExitCode: undefined }, check: "build", reason: "the target build did not run" },
    { name: "one stub hit", input: { ...clean, stubHits: [todo] }, check: "stub", reason: 'placeholder marker "TODO" at port/add.go:7' },
    {
      name: "two stub hits",
      input: { ...clean, stubHits: [pass, todo] },
      check: "stub",
      reason: 'placeholder marker "pass-only body" at port/add_days.py:2 (and 1 more)',
    },
    { name: "zero Cases replayed", input: { ...clean, replayed: 0 }, check: "no cases", reason: "zero Cases were replayed" },
    {
      name: "no recordable cases",
      input: { ...clean, replayed: 0, traceError: "no recordable cases" },
      check: "no cases",
      reason: "no Case can be replayed: no recordable cases",
    },
    { name: "one Divergence", input: { ...clean, divergences: 1 }, check: "divergence", reason: "1 Divergence" },
    { name: "many Divergences", input: { ...clean, divergences: 250 }, check: "divergence", reason: "250 Divergences" },
    {
      name: "target nondeterminism only",
      input: { ...clean, nondeterminism: 2 },
      check: "divergence",
      reason: "2 target Nondeterminism_Signals",
    },
    {
      name: "Divergences and target nondeterminism",
      input: { ...clean, divergences: 3, nondeterminism: 1 },
      check: "divergence",
      reason: "3 Divergences and 1 target Nondeterminism_Signal",
    },
  ];
  for (const c of cases) {
    it(`${c.name} -> failed (${c.check})`, () => {
      expect(decideVerdict(c.input)).toEqual({ verdict: "failed", failingCheck: c.check, reason: c.reason, exitCode: 1 });
    });
  }
});

describe("Parity_Gate: order of checks (Requirement 10.1, 5.11)", () => {
  it("names build before stub, no cases and divergence", () => {
    const d = decideVerdict({ buildExitCode: 2, stubHits: [todo], replayed: 0, divergences: 9, nondeterminism: 9 });
    expect(d.failingCheck).toBe("build");
  });

  it("names stub before no cases and divergence, whatever the Divergence count (Requirement 10.6)", () => {
    for (const divergences of [0, 1, 1000]) {
      expect(decideVerdict({ ...clean, stubHits: [pass], divergences }).failingCheck).toBe("stub");
      expect(decideVerdict({ ...clean, stubHits: [pass], replayed: 0, divergences }).failingCheck).toBe("stub");
    }
  });

  it("names no cases before divergence and never gives parity with zero Cases (Requirement 5.11)", () => {
    const d = decideVerdict({ ...clean, replayed: 0, divergences: 0 });
    expect(d).toMatchObject({ verdict: "failed", failingCheck: "no cases", exitCode: 1 });
    expect(decideVerdict({ ...clean, replayed: 0, divergences: 4 }).failingCheck).toBe("no cases");
    // An unusable trace with build passed and replayed > 0 is still "no cases".
    expect(decideVerdict({ ...clean, traceError: "unit mismatch" }).failingCheck).toBe("no cases");
  });

  it("puts a failed build ahead of an unusable trace, and an unusable trace without a build at no cases", () => {
    expect(decideVerdict({ ...clean, buildExitCode: 1, traceError: "bad line 3" }).failingCheck).toBe("build");
    expect(decideVerdict({ ...clean, buildExitCode: undefined, traceError: "bad line 3" })).toMatchObject({
      failingCheck: "no cases",
      reason: "no Case can be replayed: bad line 3",
    });
  });
});

describe("Parity_Gate: trace tampered (Requirement 5.7)", () => {
  it("gives trace tampered ahead of every other check and names both digests", () => {
    const worst: GateInput = { tampered, buildExitCode: 1, stubHits: [todo], replayed: 0, divergences: 5, nondeterminism: 5 };
    const d = decideVerdict(worst);
    expect(d.verdict).toBe("trace tampered");
    expect(d.exitCode).toBe(1);
    expect(d.failingCheck).toBeUndefined();
    expect(d.reason).toContain(tampered.expectedDigest);
    expect(d.reason).toContain(tampered.computedDigest);
  });

  it("gives trace tampered even when every other check would pass", () => {
    expect(decideVerdict({ ...clean, tampered }).verdict).toBe("trace tampered");
  });
});

describe("Parity_Gate: exit code and inputs (Requirement 5.6)", () => {
  it("exits 0 only at parity across every verdict", () => {
    const inputs: GateInput[] = [
      clean,
      { ...clean, tampered },
      { ...clean, buildExitCode: 1 },
      { ...clean, buildExitCode: undefined },
      { ...clean, stubHits: [todo] },
      { ...clean, replayed: 0 },
      { ...clean, divergences: 1 },
      { ...clean, nondeterminism: 1 },
      { ...clean, traceError: "x" },
    ];
    for (const input of inputs) {
      const d = decideVerdict(input);
      expect(d.exitCode).toBe(d.verdict === "parity" ? 0 : 1);
    }
    expect(inputs.map((i) => decideVerdict(i).verdict).filter((v) => v === "parity")).toHaveLength(1);
  });

  it("ignores any field that is not a measured fact, such as an LLM claim", () => {
    const withClaims = { ...clean, divergences: 2, llmVerdict: "parity", llmSummary: "all tests pass" } as GateInput;
    expect(decideVerdict(withClaims)).toEqual(decideVerdict({ ...clean, divergences: 2 }));
    const claimsFail = { ...clean, llmVerdict: "failed" } as GateInput;
    expect(decideVerdict(claimsFail)).toEqual(decideVerdict(clean));
  });

  it("is pure: the same facts give the same decision and the input is not changed", () => {
    const input: GateInput = { buildExitCode: 0, stubHits: [todo], replayed: 3, divergences: 1, nondeterminism: 0 };
    const copy = structuredClone(input);
    const a = decideVerdict(input);
    const b = decideVerdict(input);
    expect(a).toEqual(b);
    expect(input).toEqual(copy);
  });
});

describe("Parity_Gate with stubCheck over ported files (Requirement 10.6)", () => {
  it("fails a port at stub with the file and 1-based line from the scan", () => {
    const hits = stubCheck([
      { file: "port/add.ts", text: "export function add(a: number, b: number): number {\n  return a + b;\n}\n" },
      { file: "port/sub.ts", text: 'export function sub(a: number, b: number): number {\n  throw new Error("not implemented");\n}\n' },
    ]);
    const d = decideVerdict({ ...clean, stubHits: hits });
    expect(d).toMatchObject({ verdict: "failed", failingCheck: "stub", exitCode: 1 });
    expect(d.reason).toContain("port/sub.ts:2");
  });

  it("lets a clean port through to parity", () => {
    const hits = stubCheck([{ file: "port/add.go", text: "package add\n\nfunc Add(a, b int64) int64 {\n\treturn a + b\n}\n" }]);
    expect(hits).toEqual([]);
    expect(decideVerdict({ ...clean, stubHits: hits }).verdict).toBe("parity");
  });
});
