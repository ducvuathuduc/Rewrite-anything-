import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { abRowFromResults, runAB } from "../src/ab.js";
import type { ABRow } from "../src/ab.js";
import { generate } from "../src/analyst/index.js";
import { EmptyCompletionError, LebrelClient, LebrelError, MockLLMClient } from "../src/analyst/llm.js";
import type { LlmClient, LlmResponse } from "../src/analyst/llm.js";
import { AuditLog } from "../src/audit.js";
import { Guard } from "../src/guard.js";
import { migrateFunction, verifierReportLines } from "../src/run.js";
import type { RunDeps } from "../src/run.js";
import { RecordedSIEClient } from "../src/sie/client.js";
import type { Arm, FunctionUnit, RunResult } from "../src/types.js";

// Task 6.2 — empty "length" completion, "not reported" tokens, unported
// cases. Requirements 3.4, 3.5, 3.6. No network: provider calls go to a fake
// fetch or a scripted client.

const MINI_SRC = fileURLToPath(new URL("./fixtures/mini-src", import.meta.url));
const FAKE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
const GO_REPLY = "```go\npackage datefns\n\nfunc Alpha() int { return 1 }\n```\n```go\npackage datefns\n```\n";
const MODEL = "deepseek-v4p1-flash-1017-ultrafast";

const unit: FunctionUnit = {
  name: "alpha",
  sourcePath: "alpha",
  sourceLines: 3,
  testLines: 3,
  internalDeps: [],
  externalDeps: [],
  callers: [],
  difficulty: "trivial",
};

/** The live failure: the whole 32,768-token budget spent on reasoning. */
const EMPTY_LENGTH = {
  model: MODEL,
  choices: [{ message: { content: "" }, finish_reason: "length" }],
  usage: { prompt_tokens: 5120, completion_tokens: 32768, completion_tokens_details: { reasoning_tokens: 32768 } },
};

function fakeFetch(body: unknown): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } })) as typeof fetch;
}

function sseFetch(chunks: unknown[]): typeof fetch {
  const sse = chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n";
  return (async () => new Response(sse, { status: 200 })) as typeof fetch;
}

function lebrel(fetchImpl: typeof fetch, streaming = false): LebrelClient {
  return new LebrelClient({ apiKey: FAKE, baseUrl: "https://example.invalid/v1", model: MODEL, fetchImpl, streaming });
}

/** Replies from a script, one entry per call; a function entry throws. */
class ScriptedClient implements LlmClient {
  calls = 0;
  constructor(private readonly script: (LlmResponse | (() => never))[]) {}
  async complete(): Promise<LlmResponse> {
    const step = this.script[Math.min(this.calls, this.script.length - 1)]!;
    this.calls += 1;
    if (typeof step === "function") step();
    return step as LlmResponse;
  }
}

function deps(llm: LlmClient, maxRepairs = 0): { deps: RunDeps; auditPath: string; sandbox: string } {
  const base = mkdtempSync(join(tmpdir(), "llm-empty-"));
  const sandbox = join(base, "output");
  const auditPath = join(base, "audit.jsonl");
  return {
    auditPath,
    sandbox,
    deps: {
      llm,
      llmModel: `fireworks/${MODEL}`,
      sie: null,
      guard: new Guard({ sourceDir: MINI_SRC, sandboxDir: sandbox, allowedHosts: [], approved: true, dryRun: false }),
      audit: new AuditLog(auditPath, "run-llm-empty", [FAKE]),
      // No Go toolchain needed: when the verifier runs it records a build failure.
      goBin: join(base, "no-go-binary"),
      arm: "without-sie",
      localContext: false,
      sourceDir: MINI_SRC,
      sandboxDir: sandbox,
      maxRepairs,
    },
  };
}

const goFiles = (sandbox: string) => (existsSync(sandbox) ? readdirSync(sandbox).filter((f) => f.endsWith(".go")) : []);

describe("empty completion with finish reason length (Req 3.4)", () => {
  it("raises EmptyCompletionError with finish reason, reasoning and completion tokens", async () => {
    const err = await lebrel(fakeFetch(EMPTY_LENGTH)).complete("s", "u").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EmptyCompletionError);
    expect(err).toBeInstanceOf(LebrelError);
    const e = err as EmptyCompletionError;
    expect(e.finishReason).toBe("length");
    expect(e.reasoningTokens).toBe(32768);
    expect(e.completionTokens).toBe(32768);
    expect(e.inputTokens).toBe(5120);
    expect(e.providerModel).toBe(MODEL);
  });

  it("records reasoning tokens as not reported when the stream omits completion_tokens_details", async () => {
    const fetchImpl = sseFetch([
      { model: MODEL, choices: [{ delta: { reasoning_content: "thinking..." } }] },
      { model: MODEL, choices: [{ delta: {}, finish_reason: "length" }] },
      { model: MODEL, choices: [], usage: { prompt_tokens: 10, completion_tokens: 32768 } },
    ]);
    const e = (await lebrel(fetchImpl, true).complete("s", "u").catch((x: unknown) => x)) as EmptyCompletionError;
    expect(e).toBeInstanceOf(EmptyCompletionError);
    expect(e.finishReason).toBe("length");
    expect(e.reasoningTokens).toBe("not reported");
    expect(e.completionTokens).toBe(32768);
  });

  it("empty content with another finish reason stays a plain provider error", async () => {
    const body = { choices: [{ message: { content: "" }, finish_reason: "stop" }] };
    const err = await lebrel(fakeFetch(body)).complete("s", "u").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LebrelError);
    expect(err).not.toBeInstanceOf(EmptyCompletionError);
  });

  it("marks the run failed, records the three values and never calls the Verifier", async () => {
    const { deps: d, auditPath, sandbox } = deps(lebrel(fakeFetch(EMPTY_LENGTH)));
    const result = await migrateFunction(unit, d);

    expect(result.status).toBe("failed");
    expect(result.verdict).toBeUndefined();
    expect(result.failure).toMatchObject({ finishReason: "length", reasoningTokens: 32768, completionTokens: 32768 });
    expect(goFiles(sandbox)).toEqual([]);

    const events = AuditLog.readAll(auditPath);
    const call = events.find((e) => e.type === "llm_call");
    expect(call?.detail).toMatchObject({
      status: "empty completion",
      finishReason: "length",
      reasoningTokens: 32768,
      completionTokens: 32768,
      requestedModel: MODEL,
      providerModel: MODEL,
    });
    const done = events.filter((e) => e.type === "run_done");
    expect(done.at(-1)?.detail).toMatchObject({ status: "failed", finishReason: "length", reasoningTokens: 32768, completionTokens: 32768, verifier: "not run" });
    // No Verifier call: no verdict event and no `go build` decision.
    expect(events.some((e) => e.type === "verdict")).toBe(false);
    expect(events.some((e) => e.type === "guard_decision" && String(e.detail.action).includes("go build"))).toBe(false);
    expect(JSON.stringify(events)).not.toContain(FAKE);
    expect(AuditLog.verifyChain(auditPath).ok).toBe(true);

    expect(verifierReportLines(result)).toEqual([
      "- Failed: empty completion, finish reason length, reasoning tokens 32768, completion tokens 32768",
      "- Verifier: not run",
    ]);
  });

  it("an empty length completion on a repair ends the run failed after the first verdict only", async () => {
    const llm = new ScriptedClient([
      { text: GO_REPLY, usage: { inputTokens: 1, outputTokens: 2 } },
      () => {
        throw new EmptyCompletionError({ finishReason: "length", reasoningTokens: "not reported", completionTokens: 4096 });
      },
    ]);
    const { deps: d, auditPath } = deps(llm, 3);
    const result = await migrateFunction(unit, d);
    expect(result.status).toBe("failed");
    expect(result.failure).toMatchObject({ finishReason: "length", reasoningTokens: "not reported", completionTokens: 4096, repair: 1 });
    expect(llm.calls).toBe(2);
    const events = AuditLog.readAll(auditPath);
    expect(events.filter((e) => e.type === "verdict")).toHaveLength(1);
  });

  it("the A/B harness maps it to a failed row with finish reason length", async () => {
    const llm = new MockLLMClient(() => {
      throw new EmptyCompletionError({ finishReason: "length", reasoningTokens: 32768, completionTokens: 32768, providerModel: MODEL });
    });
    const sieDir = mkdtempSync(join(tmpdir(), "sie-llm-empty-"));
    const chunk = { text: "alpha helper", score: 0.9, source: "alpha/index.ts" };
    writeFileSync(join(sieDir, "retrieve--alpha.json"), JSON.stringify({ chunks: [chunk] }));
    writeFileSync(join(sieDir, "rerank--alpha.json"), JSON.stringify({ ranked: [chunk] }));
    writeFileSync(join(sieDir, "extract--alpha.json"), JSON.stringify({ purpose: "p", signature: "alpha(): number", edgeCases: [] }));
    const sie = new RecordedSIEClient(sieDir);
    const make = (arm: Arm) => {
      const { deps: d } = deps(llm);
      return { ...d, arm, sie: arm === "with-sie" ? sie : null, guard: new Guard({ sourceDir: MINI_SRC, sandboxDir: d.sandboxDir, allowedHosts: ["api.superlinked.com"], approved: true, dryRun: false }) };
    };
    const { withSie, withoutSie } = await runAB(unit, make, { temperature: 0, outputTokenLimit: 32768 });
    for (const r of [withSie, withoutSie]) {
      expect(r.compile).toBe("failed");
      expect(r.finishReason).toBe("length");
      expect(r.model).toBe(MODEL);
      expect(r.testsPassed).toBeNull();
      expect(r.inputTokens).toBeNull();
      expect(r.timeMs).toBeNull();
    }
  });

  it("a failed row carries the provider-reported input and output tokens (Req 2.2)", async () => {
    const llm = new MockLLMClient(() => {
      throw new EmptyCompletionError({ finishReason: "length", reasoningTokens: 65536, completionTokens: 65536, inputTokens: 23689, providerModel: MODEL });
    });
    const sieDir = mkdtempSync(join(tmpdir(), "sie-llm-empty-"));
    const chunk = { text: "alpha helper", score: 0.9, source: "alpha/index.ts" };
    writeFileSync(join(sieDir, "retrieve--alpha.json"), JSON.stringify({ chunks: [chunk] }));
    writeFileSync(join(sieDir, "rerank--alpha.json"), JSON.stringify({ ranked: [chunk] }));
    writeFileSync(join(sieDir, "extract--alpha.json"), JSON.stringify({ purpose: "p", signature: "alpha(): number", edgeCases: [] }));
    const sie = new RecordedSIEClient(sieDir);
    const make = (arm: Arm) => {
      const { deps: d } = deps(llm);
      return { ...d, arm, sie: arm === "with-sie" ? sie : null, guard: new Guard({ sourceDir: MINI_SRC, sandboxDir: d.sandboxDir, allowedHosts: ["api.superlinked.com"], approved: true, dryRun: false }) };
    };
    const { withSie, withoutSie } = await runAB(unit, make, { temperature: 0, outputTokenLimit: 65536 });
    for (const r of [withSie, withoutSie]) {
      expect(r.compile).toBe("failed");
      expect(r.inputTokens).toBe(23689);
      expect(r.outputTokens).toBe(65536);
      expect(r.testsPassed).toBeNull();
      expect(r.timeMs).toBeNull();
      expect(r.requestedModel).toBe(`fireworks/${MODEL}`);
    }
  });

  it("abRowFromResults fills a stored failed row's null tokens from failure and names the cited field", () => {
    const stored: ABRow = {
      functionName: "format",
      arm: "with-sie",
      model: MODEL,
      compile: "failed",
      finishReason: "length",
      testsPassed: null,
      testsTotal: null,
      inputTokens: null,
      outputTokens: null,
      timeMs: null,
      repairs: 0,
      runId: "run-old",
      n: 1,
      sieCredit: "0",
      templateId: "tpl-x",
      temperature: 0,
      outputTokenLimit: 65536,
      contextSource: "sie",
    };
    const { row, tokenFields } = abRowFromResults({
      abRow: stored,
      failure: { inputTokens: 23689, completionTokens: 65536, reasoningTokens: 65536 },
      settings: { model: "fireworks/nexus-auto" },
    });
    expect(row).toMatchObject({ inputTokens: 23689, outputTokens: 65536, requestedModel: "fireworks/nexus-auto", testsPassed: null, timeMs: null });
    expect(tokenFields).toEqual({ inputTokens: "failure.inputTokens", outputTokens: "failure.completionTokens" });
    // "not reported" in failure stays null; the stored row is not mutated.
    const kept = abRowFromResults({ abRow: stored, failure: { inputTokens: "not reported", completionTokens: "not reported" } });
    expect(kept.row.inputTokens).toBeNull();
    expect(kept.tokenFields.inputTokens).toBe("abRow.inputTokens");
    expect(stored.inputTokens).toBeNull();
  });
});

describe("missing usage is 'not reported', never 0 (Req 3.5)", () => {
  it("generate() records not reported when the provider sends no usage", async () => {
    const art = await generate(
      { unit, context: { callers: [], migratedTypes: [], rankedChunks: [], extracted: { purpose: "", signature: "", edgeCases: [] }, contextSource: "none" }, sourceDir: MINI_SRC },
      new MockLLMClient(() => ({ text: GO_REPLY, usage: {} })),
      "m",
    );
    expect(art.inputTokens).toBe("not reported");
    expect(art.outputTokens).toBe("not reported");
  });

  it("a provider response without usage reaches the artifact as not reported", async () => {
    const res = await lebrel(fakeFetch({ model: MODEL, choices: [{ message: { content: GO_REPLY }, finish_reason: "stop" }] })).complete("s", "u");
    expect(res.usage.inputTokens).toBeUndefined();
    expect(res.usage.outputTokens).toBeUndefined();
  });

  it("every llm_call, repairs included, records not reported instead of 0", async () => {
    const llm = new ScriptedClient([{ text: GO_REPLY, usage: {} }]);
    const { deps: d, auditPath } = deps(llm, 2);
    const result = await migrateFunction(unit, d);
    const calls = AuditLog.readAll(auditPath).filter((e) => e.type === "llm_call");
    expect(calls).toHaveLength(3); // generate + 2 repairs (build fails without a Go toolchain)
    for (const c of calls) {
      expect(c.detail.inputTokens).toBe("not reported");
      expect(c.detail.outputTokens).toBe("not reported");
    }
    expect(calls.map((c) => c.detail.repair)).toEqual([undefined, 1, 2]);
    expect(result.goArtifact?.inputTokens).toBe("not reported");
  });
});

describe("run report lists unported TS cases (Req 3.6)", () => {
  it("states compile, Go passed of ported, TS total and every unported case by name", async () => {
    const { deps: d } = deps(new ScriptedClient([{ text: GO_REPLY, usage: { inputTokens: 1, outputTokens: 1 } }]));
    const result = await migrateFunction(unit, d);
    expect(result.caseCoverage).toEqual({ tsTotal: 1, unported: ["doubles"] });
    expect(verifierReportLines(result)).toEqual([
      "- Compile: fail",
      "- Go test cases: 0 passed of 0 ported",
      "- Stub gate: passed",
      "- TypeScript test cases of alpha: 1",
      "- Unported TypeScript cases (1):",
      "  - doubles",
    ]);
  });

  it("says none when every TS case has a Go counterpart", () => {
    const result: RunResult = {
      runId: "r",
      functionName: "alpha",
      arm: "without-sie",
      status: "pass",
      verdict: { functionName: "alpha", build: "pass", testsPassed: 1, testsTotal: 1, failingCases: [], durationMs: 1, arm: "without-sie", repairsUsed: 0, buildLog: "", testLog: "" },
      caseCoverage: { tsTotal: 1, unported: [] },
    };
    expect(verifierReportLines(result)).toEqual([
      "- Compile: pass",
      "- Go test cases: 1 passed of 1 ported",
      "- TypeScript test cases of alpha: 1",
      "- Unported TypeScript cases: none",
    ]);
  });
});
