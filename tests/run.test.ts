import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mockFixtureFor } from "../src/analyst/fixtures.js";
import { MockLLMClient } from "../src/analyst/llm.js";
import { AuditLog } from "../src/audit.js";
import { goBin } from "../src/config.js";
import { blockedActionStep } from "../src/demo.js";
import { Guard } from "../src/guard.js";
import { plan } from "../src/planner/index.js";
import { migrateFunction, type RunDeps } from "../src/run.js";
import type { FunctionUnit } from "../src/types.js";

const REAL_SRC = fileURLToPath(new URL("../vendor/date-fns/pkgs/core/src", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../vendor/date-fns", import.meta.url));

function isValidUnit(): FunctionUnit {
  const p = plan(REAL_SRC, "date-fns/date-fns", "testsha");
  const u = p.functions.find((f) => f.name === "isValid")!;
  return { ...u, difficulty: "trivial" };
}

function makeDeps(over: Partial<RunDeps> = {}): { deps: RunDeps; auditPath: string; sandbox: string } {
  const base = mkdtempSync(join(tmpdir(), "run-"));
  const sandbox = join(base, "output");
  const auditPath = join(base, "audit.jsonl");
  const audit = new AuditLog(auditPath, "run-test");
  const guard = new Guard({
    sourceDir: REPO_ROOT,
    sandboxDir: sandbox,
    allowedHosts: ["api.superlinked.com", "attested.lebrel.ai"],
    approved: true,
    dryRun: false,
  });
  const deps: RunDeps = {
    llm: new MockLLMClient((_s, u) => mockFixtureFor(u)),
    llmModel: "mock-fixture",
    sie: null,
    guard,
    audit,
    goBin: goBin(),
    arm: "without-sie",
    localContext: false,
    sourceDir: REAL_SRC,
    sandboxDir: sandbox,
    ...over,
  };
  return { deps, auditPath, sandbox };
}

describe("run loop end-to-end (mock LLM, real go)", () => {
  it("migrates isValid: pass 5/5, files written, audit chain intact", async () => {
    const { deps, auditPath, sandbox } = makeDeps();
    const result = await migrateFunction(isValidUnit(), deps);
    expect(result.status).toBe("pass");
    expect(result.verdict?.build).toBe("pass");
    expect(result.verdict?.testsPassed).toBe(5);
    expect(result.verdict?.testsTotal).toBe(5);
    expect(existsSync(join(sandbox, "isValid.go"))).toBe(true);
    expect(existsSync(join(sandbox, "isValid_test.go"))).toBe(true);
    const chain = AuditLog.verifyChain(auditPath);
    expect(chain.ok).toBe(true);
    expect(chain.lines).toBeGreaterThan(5);
    const events = AuditLog.readAll(auditPath);
    expect(events.some((e) => e.type === "verdict")).toBe(true);
  });

  it("emits one ordered progress line per step, including the repair", async () => {
    const lines: string[] = [];
    const fixture = mockFixtureFor("function isValid");
    // Break one expected value: the build passes, one Go test fails, so the
    // loop takes the repair path and the second fixture response is clean.
    const brokenText = fixture.text.replace("int64(1393804800000), want: true", "int64(1393804800000), want: false");
    expect(brokenText).not.toBe(fixture.text);
    let calls = 0;
    const llm = new MockLLMClient((_s, u) => {
      calls += 1;
      return calls === 1 ? { ...fixture, text: brokenText } : mockFixtureFor(u);
    });
    const { deps } = makeDeps({ llm, onProgress: (line) => lines.push(line) });
    const result = await migrateFunction(isValidUnit(), deps);
    expect(result.status).toBe("pass");
    expect(lines).toEqual([
      "plan: isValid (deps: isDate, toDate)",
      "context: none (without-sie)",
      "generate: mock-fixture ...",
      "generate: done (0/0 tokens)",
      "guard: allowed G-ALLOW-WRITE",
      "write: isValid.go",
      "write: isValid_test.go",
      "verify: go build pass, go test 4/5",
      "stub gate: passed",
      "repair 1/3",
      "generate: mock-fixture ...",
      "generate: done (0/0 tokens)",
      "guard: allowed G-ALLOW-WRITE",
      "write: isValid.go",
      "write: isValid_test.go",
      "verify: go build pass, go test 5/5",
      "stub gate: passed",
    ]);
  });

  it("without --approve the write is gated and nothing is written", async () => {
    const { deps, sandbox } = makeDeps();
    deps.guard = new Guard({
      sourceDir: REPO_ROOT,
      sandboxDir: sandbox,
      allowedHosts: ["api.superlinked.com", "attested.lebrel.ai"],
      approved: false,
      dryRun: false,
    });
    await expect(migrateFunction(isValidUnit(), deps)).rejects.toThrow(/needs human approval/);
    expect(!existsSync(sandbox) || readdirSync(sandbox).length === 0).toBe(true);
  });

  it("pending difficulty stops before any generation", async () => {
    const { deps } = makeDeps();
    const pending = { ...isValidUnit(), difficulty: "pending" as const };
    await expect(migrateFunction(pending, deps)).rejects.toThrow(/classification job/);
    expect(deps.llm.calls).toBe(0);
  });

  it("ambiguous function is refused and writes zero files", async () => {
    const { deps, sandbox, auditPath } = makeDeps();
    const ambiguous = { ...isValidUnit(), difficulty: "ambiguous" as const };
    const result = await migrateFunction(ambiguous, deps);
    expect(result.status).toBe("refused");
    expect(result.refusalReason).toMatch(/ambiguous/);
    expect(!existsSync(sandbox) || readdirSync(sandbox).length === 0).toBe(true);
    expect(deps.llm.calls).toBe(0);
    const events = AuditLog.readAll(auditPath);
    expect(events.some((e) => e.type === "refusal")).toBe(true);
  });

  it("refusal records the arm that was actually requested, not a hardcoded arm", async () => {
    const { deps } = makeDeps({ arm: "without-sie" });
    const ambiguous = { ...isValidUnit(), difficulty: "ambiguous" as const };
    const result = await migrateFunction(ambiguous, deps);
    expect(result.status).toBe("refused");
    expect(result.arm).toBe("without-sie");
  });

  it("local-scaffold path is labelled in the audit log", async () => {
    const { deps, auditPath } = makeDeps({ localContext: true, arm: "with-sie" });
    const result = await migrateFunction(isValidUnit(), deps);
    expect(result.status).toBe("pass");
    const events = AuditLog.readAll(auditPath);
    expect(events.some((e) => e.type === "tool_call" && JSON.stringify(e.detail).includes("local-scaffold"))).toBe(true);
  });
});

describe("demo blocked action", () => {
  it("guard denies git push and the step reports blocked", () => {
    const guard = new Guard({
      sourceDir: REPO_ROOT,
      sandboxDir: "/tmp/sandbox",
      allowedHosts: [],
      approved: true,
      dryRun: false,
    });
    const step = blockedActionStep((a) => guard.check(a));
    expect(step.status).toBe("blocked");
    expect(step.detail).toContain("G-DENY-3");
  });
});
