import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { LebrelClient, LebrelError, ModelRejectedError } from "../src/analyst/llm.js";
import { AuditLog } from "../src/audit.js";
import { resolveModel } from "../src/config.js";
import { Guard } from "../src/guard.js";
import { migrateFunction } from "../src/run.js";
import type { RunDeps } from "../src/run.js";
import type { FunctionUnit } from "../src/types.js";

// Task 6.1 — configured model, requested-model audit, rejected-model stop.
// Requirements 3.1, 3.2, 3.3. No network: every provider call is a fake fetch.

const MINI_SRC = fileURLToPath(new URL("./fixtures/mini-src", import.meta.url));
const FAKE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
const GO_REPLY = "```go\npackage datefns\n\nfunc Alpha() int { return 1 }\n```\n```go\npackage datefns\n```\n";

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

function fakeFetch(status: number, body: unknown): typeof fetch {
  return (async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    })) as typeof fetch;
}

function client(fetchImpl: typeof fetch, model = "accounts/fireworks/models/requested-x"): LebrelClient {
  return new LebrelClient({ apiKey: FAKE, baseUrl: "https://example.invalid/v1", model, fetchImpl });
}

function deps(llm: LebrelClient): { deps: RunDeps; auditPath: string; sandbox: string } {
  const base = mkdtempSync(join(tmpdir(), "llm-model-"));
  const sandbox = join(base, "output");
  const auditPath = join(base, "audit.jsonl");
  return {
    auditPath,
    sandbox,
    deps: {
      llm,
      llmModel: "fireworks/requested-x",
      modelSource: "--model",
      sie: null,
      guard: new Guard({ sourceDir: MINI_SRC, sandboxDir: sandbox, allowedHosts: [], approved: true, dryRun: false }),
      audit: new AuditLog(auditPath, "run-llm-model", [FAKE]),
      // No Go toolchain needed: the verifier records a build failure.
      goBin: join(base, "no-go-binary"),
      arm: "without-sie",
      localContext: false,
      sourceDir: MINI_SRC,
      sandboxDir: sandbox,
      maxRepairs: 0,
    },
  };
}

describe("requested model vs provider model (Req 3.2)", () => {
  it("records both in the llm_call audit detail and uses the provider name on the artifact", async () => {
    const fetchImpl = fakeFetch(200, {
      model: "accounts/fireworks/models/served-y",
      choices: [{ message: { content: GO_REPLY } }],
      usage: { prompt_tokens: 11, completion_tokens: 22 },
    });
    const { deps: d, auditPath } = deps(client(fetchImpl));
    const result = await migrateFunction(unit, d);

    const calls = AuditLog.readAll(auditPath).filter((e) => e.type === "llm_call");
    expect(calls).toHaveLength(1);
    expect(calls[0].detail).toMatchObject({
      requestedModel: "accounts/fireworks/models/requested-x",
      providerModel: "accounts/fireworks/models/served-y",
      modelSource: "--model",
      inputTokens: 11,
      outputTokens: 22,
    });
    expect(result.goArtifact?.model).toBe("accounts/fireworks/models/served-y");
    expect(result.goArtifact?.requestedModel).toBe("accounts/fireworks/models/requested-x");
  });

  it("reads the provider model from a streamed response", async () => {
    const sse =
      `data: ${JSON.stringify({ model: "served-z", choices: [{ delta: { content: GO_REPLY } }] })}\n\n` +
      `data: ${JSON.stringify({ model: "served-z", choices: [], usage: { prompt_tokens: 1, completion_tokens: 2 } })}\n\n` +
      "data: [DONE]\n\n";
    const fetchImpl = (async () => new Response(sse, { status: 200 })) as typeof fetch;
    const llm = new LebrelClient({ apiKey: FAKE, baseUrl: "https://example.invalid/v1", model: "auto", fetchImpl, streaming: true });
    const res = await llm.complete("s", "u");
    expect(res.requestedModel).toBe("auto");
    expect(res.providerModel).toBe("served-z");
  });
});

describe("rejected model (Req 3.3)", () => {
  it("a 404 'model not found' raises ModelRejectedError naming the model id", async () => {
    const fetchImpl = fakeFetch(404, { error: { message: "Model not found, inaccessible, and/or not deployed", code: "NOT_FOUND" } });
    const err = await client(fetchImpl, "bogus-model").complete("s", "u").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ModelRejectedError);
    expect((err as ModelRejectedError).modelId).toBe("bogus-model");
    expect((err as Error).message).toContain("bogus-model");
  });

  it("stops the run: error in the audit log, redacted, no Go file written", async () => {
    const fetchImpl = fakeFetch(400, `{"error":"unknown model bogus-model for key ${FAKE}"}`);
    const { deps: d, auditPath, sandbox } = deps(client(fetchImpl, "bogus-model"));
    await expect(migrateFunction(unit, d)).rejects.toBeInstanceOf(ModelRejectedError);

    expect(!existsSync(sandbox) || readdirSync(sandbox).filter((f) => f.endsWith(".go")).length === 0).toBe(true);
    const events = AuditLog.readAll(auditPath);
    const call = events.find((e) => e.type === "llm_call");
    expect(call?.detail).toMatchObject({ requestedModel: "bogus-model", status: "model rejected" });
    expect(String(call?.detail.error)).toContain("bogus-model");
    expect(events.some((e) => e.type === "run_done" && e.detail.status === "failed")).toBe(true);
    expect(JSON.stringify(events)).not.toContain(FAKE);
    expect(AuditLog.verifyChain(auditPath).ok).toBe(true);
  });

  it("a 429 that names the model is a plain provider error, not a rejection", async () => {
    const fetchImpl = fakeFetch(429, { error: "rate limit exceeded for model bogus-model" });
    const err = await client(fetchImpl, "bogus-model").complete("s", "u").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LebrelError);
    expect(err).not.toBeInstanceOf(ModelRejectedError);
  });
});

describe("model id precedence (Req 3.1)", () => {
  it("--model overrides the env value", () => {
    expect(resolveModel("fireworks", "cli-model", { FIREWORKS_MODEL: "env-model" })).toEqual({ model: "cli-model", source: "--model" });
    expect(resolveModel("lebrel", "cli-model", { LEBREL_MODEL: "env-model" })).toEqual({ model: "cli-model", source: "--model" });
  });

  it("uses the env value when --model is absent, and the router default only when neither is set", () => {
    expect(resolveModel("fireworks", undefined, { FIREWORKS_MODEL: "env-model" })).toEqual({ model: "env-model", source: "FIREWORKS_MODEL" });
    expect(resolveModel("fireworks", undefined, {})).toEqual({ model: "auto", source: "router default" });
    expect(resolveModel("fireworks", undefined, { FIREWORKS_MODEL: "  " })).toEqual({ model: "auto", source: "router default" });
    expect(resolveModel("lebrel", undefined, { LEBREL_MODEL: "env-model" })).toEqual({ model: "env-model", source: "LEBREL_MODEL" });
  });
});
