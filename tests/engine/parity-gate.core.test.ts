/**
 * Parity_Gate decision core paths (task 10.1): "parity" only with build 0,
 * no Stub_Gate marker, at least one replayed Case and zero Divergences; the
 * first failing check in the order build -> stub -> no cases -> divergence;
 * "trace tampered" ahead of every check. Requirements 5.3, 5.5, 5.6, 5.11,
 * 5.12, 10.1, 10.6. (Task 10.3 adds the example suite, 10.4 Property 12.)
 */
import { describe, expect, it } from "vitest";
import { type GateInput, decideVerdict, stubCheck } from "../../src/engine/parity-gate.js";

const clean: GateInput = { buildExitCode: 0, stubHits: [], replayed: 5, divergences: 0, nondeterminism: 0 };
const hit = { marker: "TODO", file: "port/a.go", line: 3 };

describe("decideVerdict", () => {
  it("gives parity only when every check holds, with exit code 0", () => {
    expect(decideVerdict(clean)).toMatchObject({ verdict: "parity", exitCode: 0 });
    expect(decideVerdict(clean).failingCheck).toBeUndefined();
  });

  it("names the first failing check in the order build, stub, no cases, divergence", () => {
    const all: GateInput = { buildExitCode: 2, stubHits: [hit], replayed: 0, divergences: 3, nondeterminism: 1 };
    expect(decideVerdict(all)).toMatchObject({ verdict: "failed", failingCheck: "build", exitCode: 1 });
    expect(decideVerdict({ ...all, buildExitCode: 0 })).toMatchObject({ failingCheck: "stub" });
    expect(decideVerdict({ ...all, buildExitCode: 0, stubHits: [] })).toMatchObject({ failingCheck: "no cases" });
    expect(decideVerdict({ ...all, buildExitCode: 0, stubHits: [], replayed: 1 })).toMatchObject({ failingCheck: "divergence" });
    expect(decideVerdict({ ...clean, buildExitCode: undefined })).toMatchObject({ failingCheck: "build" });
  });

  it("counts target nondeterminism and names the stub file and line", () => {
    expect(decideVerdict({ ...clean, nondeterminism: 1 })).toMatchObject({ verdict: "failed", failingCheck: "divergence" });
    expect(decideVerdict({ ...clean, stubHits: [hit] }).reason).toContain("port/a.go:3");
  });

  it("puts trace tampered ahead of every check and maps an unusable trace to no cases", () => {
    const tampered = { expectedDigest: "a".repeat(64), computedDigest: "b".repeat(64) };
    expect(decideVerdict({ ...clean, buildExitCode: 1, tampered })).toMatchObject({ verdict: "trace tampered", exitCode: 1 });
    expect(decideVerdict({ ...clean, buildExitCode: undefined, traceError: "bad line 2" })).toMatchObject({ failingCheck: "no cases" });
    expect(decideVerdict({ ...clean, traceError: "no recordable cases" })).toMatchObject({ failingCheck: "no cases" });
    expect(decideVerdict({ ...clean, buildExitCode: 1, traceError: "x" })).toMatchObject({ failingCheck: "build" });
  });
});

describe("stubCheck", () => {
  it("finds markers in any file with the 1-based line", () => {
    expect(stubCheck([{ file: "a.py", text: "x = 1\n# TODO later\n" }])).toEqual([{ marker: "TODO", file: "a.py", line: 2 }]);
    expect(stubCheck([{ file: "a.ts", text: "export const f = (a: number) => a + 1;\n" }])).toEqual([]);
  });
});
