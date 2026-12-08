import { describe, expect, it, vi } from "vitest";
import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// Any call into the fixtures module fails the test: the live demo path
// must never reach it (Requirement 3.9).
vi.mock("../src/analyst/fixtures.js", () => ({
  mockFixtureFor: vi.fn(() => {
    throw new Error("mock fixture called on the live path");
  }),
}));

import { mockFixtureFor } from "../src/analyst/fixtures.js";
import { EmptyCompletionError, LebrelError, ModelRejectedError } from "../src/analyst/llm.js";
import type { LlmClient, LlmResponse } from "../src/analyst/llm.js";
import { AuditLog } from "../src/audit.js";
import { goBin } from "../src/config.js";
import { llmLabelFor, runDemoCases } from "../src/demo.js";
import type { DemoCase } from "../src/demo.js";
import { Guard } from "../src/guard.js";
import { plan } from "../src/planner/index.js";
import { migrateFunction } from "../src/run.js";

const MINI_SRC = fileURLToPath(new URL("./fixtures/mini-src", import.meta.url));
const SRC_DIR = fileURLToPath(new URL("../src", import.meta.url));

/** Live-LLM stand-in that plays a fixed script of failures, one per call. */
class ScriptedFailingClient implements LlmClient {
  calls = 0;
  attempts = 0;
  constructor(private readonly script: (() => never)[]) {}
  async complete(): Promise<LlmResponse> {
    const step = this.script[this.attempts++];
    if (!step) throw new Error("script exhausted");
    return step();
  }
}

function setup(client: LlmClient) {
  const base = mkdtempSync(join(tmpdir(), "demo-live-"));
  const sandbox = join(base, "output");
  const auditPath = join(base, "audit.jsonl");
  const audit = new AuditLog(auditPath, "run-demo-live-test");
  const guard = new Guard({ sourceDir: MINI_SRC, sandboxDir: sandbox, allowedHosts: [], approved: true, dryRun: false });
  const units = plan(MINI_SRC, "test/mini", "testsha").functions;
  const label = llmLabelFor(false);
  const run = (cases: DemoCase[]) =>
    runDemoCases(cases, {
      label,
      audit,
      findUnit: (name) => units.find((u) => u.name === name),
      migrate: (unit, difficulty) =>
        migrateFunction(unit, {
          llm: client,
          llmModel: "fireworks/test-model",
          sie: null,
          guard,
          audit,
          goBin: goBin(),
          arm: "without-sie",
          localContext: false,
          difficultyOverride: difficulty,
          sourceDir: MINI_SRC,
          sandboxDir: sandbox,
        }),
    });
  return { run, auditPath, sandbox };
}

const CASES: DemoCase[] = [
  { name: "alpha", difficulty: "medium" },
  { name: "beta", difficulty: "medium" },
];

describe("demo live-LLM path (Requirements 3.8, 3.9)", () => {
  it("a failed live call reports the case failed with its reason, and the next case still runs", async () => {
    const client = new ScriptedFailingClient([
      () => {
        throw new EmptyCompletionError({ finishReason: "length", reasoningTokens: 65536, completionTokens: 65536 });
      },
      () => {
        throw new LebrelError(503, "HTTP 503: upstream unavailable");
      },
    ]);
    const { run, auditPath, sandbox } = setup(client);
    const outcomes = await run(CASES);

    expect(client.attempts).toBe(2);
    expect(outcomes.map((o) => [o.name, o.status, o.label])).toEqual([
      ["alpha", "failed", "live LLM"],
      ["beta", "failed", "live LLM"],
    ]);
    expect(outcomes[0].line).toBe(
      "- alpha (live LLM): failed: length (reasoning tokens 65536, completion tokens 65536; Verifier not run)",
    );
    expect(outcomes[1].line).toBe("- beta (live LLM): failed: Lebrel: HTTP 503: upstream unavailable");
    for (const o of outcomes) expect(o.line).not.toContain("undefined");

    const done = AuditLog.readAll(auditPath).filter((e) => e.type === "run_done");
    expect(done.map((e) => [e.detail.functionName, e.detail.status])).toEqual([
      ["alpha", "failed"],
      ["beta", "failed"],
    ]);
    expect(!existsSync(sandbox) || readdirSync(sandbox).filter((f) => f.endsWith(".go")).length === 0).toBe(true);
  });

  it("never calls the mock fixtures, and no live-path module imports them statically", async () => {
    const client = new ScriptedFailingClient([
      () => {
        throw new LebrelError(500, "HTTP 500: boom");
      },
      () => {
        throw new EmptyCompletionError({ finishReason: "length", reasoningTokens: "not reported", completionTokens: "not reported" });
      },
    ]);
    const { run } = setup(client);
    const outcomes = await run(CASES);

    expect(outcomes.map((o) => o.status)).toEqual(["failed", "failed"]);
    expect(vi.mocked(mockFixtureFor)).not.toHaveBeenCalled();
    const staticImport = /^\s*import\s[^;]*["']\.\/analyst\/fixtures\.js["']/m;
    expect(readFileSync(join(SRC_DIR, "demo.ts"), "utf-8")).not.toMatch(/fixtures\.js/);
    expect(readFileSync(join(SRC_DIR, "cli.ts"), "utf-8")).not.toMatch(staticImport);
    expect(llmLabelFor(true)).toBe("mock LLM");
  });

  it("a rejected model id still stops the demo", async () => {
    const client = new ScriptedFailingClient([
      () => {
        throw new ModelRejectedError("no-such-model", 404);
      },
    ]);
    const { run } = setup(client);
    await expect(run(CASES)).rejects.toBeInstanceOf(ModelRejectedError);
    expect(client.attempts).toBe(1);
  });
});
