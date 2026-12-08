import { describe, expect, it } from "vitest";
import { tmpdir } from "node:os";
import {
  EmptyCompletionError,
  LebrelError,
  STEPFUN_OUTPUT_TOKEN_LIMIT,
  createStepfunClient,
} from "../src/analyst/llm.js";
import {
  KEY_ENV_NAMES,
  STEPFUN_BUILTIN_DEFAULT_MODEL,
  STEPFUN_DEFAULT_BASE_URL,
  allowedHosts,
  resolveModel,
} from "../src/config.js";
import type { EnvConfig } from "../src/config.js";
import { Guard } from "../src/guard.js";

// StepFun Step Plan provider (task 6.5). No network: every call goes to a
// fake fetch that records the request.

const FAKE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
const GO_REPLY = "```go\npackage datefns\n\nfunc Alpha() int { return 1 }\n```\n```go\npackage datefns\n```\n";

interface Seen {
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
}

function recordingFetch(respond: () => Response): { fetchImpl: typeof fetch; seen: Seen[] } {
  const seen: Seen[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    seen.push({
      url: String(url),
      headers: Object.fromEntries(new Headers(init?.headers).entries()),
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    return respond();
  }) as typeof fetch;
  return { fetchImpl, seen };
}

function sse(chunks: unknown[]): Response {
  return new Response(chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`).join("") + "data: [DONE]\n\n", { status: 200 });
}

function stepfun(fetchImpl: typeof fetch, model = "step-5") {
  return createStepfunClient({ apiKey: FAKE, baseUrl: STEPFUN_DEFAULT_BASE_URL, model, fetchImpl });
}

describe("StepFun client", () => {
  it("posts to the Step Plan chat completions URL with Bearer auth, the pinned model and the token limit", async () => {
    const { fetchImpl, seen } = recordingFetch(() =>
      sse([
        { model: "step-5", choices: [{ delta: { reasoning: "thinking about the port" }, finish_reason: "" }] },
        { model: "step-5", choices: [{ delta: { content: GO_REPLY }, finish_reason: "stop" }], usage: { prompt_tokens: 120, completion_tokens: 340, total_tokens: 460 } },
      ]),
    );
    const { llm, label, outputTokenLimit } = stepfun(fetchImpl);
    const res = await llm.complete("system", "user");

    expect(seen).toHaveLength(1);
    expect(seen[0]!.url).toBe("https://api.stepfun.ai/step_plan/v1/chat/completions");
    expect(seen[0]!.headers.authorization).toBe(`Bearer ${FAKE}`);
    expect(seen[0]!.body).toMatchObject({ model: "step-5", max_tokens: STEPFUN_OUTPUT_TOKEN_LIMIT, stream: true, temperature: 0 });
    expect(label).toBe("stepfun/step-5");
    expect(outputTokenLimit).toBe(131072);
    expect(res.text).toBe(GO_REPLY);
    expect(res.requestedModel).toBe("step-5");
    expect(res.providerModel).toBe("step-5");
    expect(res.usage).toEqual({ inputTokens: 120, outputTokens: 340 });
  });

  it("sends the --model id as given and labels it stepfun/<model>", async () => {
    const { fetchImpl, seen } = recordingFetch(() => sse([{ model: "step-3.7-flash", choices: [{ delta: { content: GO_REPLY }, finish_reason: "stop" }] }]));
    const { llm, label } = stepfun(fetchImpl, "step-3.7-flash");
    await llm.complete("s", "u");
    expect(seen[0]!.body.model).toBe("step-3.7-flash");
    expect(label).toBe("stepfun/step-3.7-flash");
  });

  it("raises EmptyCompletionError with the token counts when only reasoning streams before finish reason length", async () => {
    const { fetchImpl } = recordingFetch(() =>
      sse([
        { model: "step-5", choices: [{ delta: { reasoning: "x".repeat(50) }, finish_reason: "" }] },
        {
          model: "step-5",
          choices: [{ delta: { content: "" }, finish_reason: "length" }],
          usage: { prompt_tokens: 900, completion_tokens: 131072, completion_tokens_details: { reasoning_tokens: 131072 } },
        },
      ]),
    );
    const err = await stepfun(fetchImpl).llm.complete("s", "u").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(EmptyCompletionError);
    const e = err as EmptyCompletionError;
    expect(e.finishReason).toBe("length");
    expect(e.inputTokens).toBe(900);
    expect(e.completionTokens).toBe(131072);
    expect(e.reasoningTokens).toBe(131072);
    expect(e.message).toContain("streamed 50 reasoning chars");
  });

  it("redacts the auth header and key value from a provider error body", async () => {
    const { fetchImpl } = recordingFetch(
      () => new Response(`{"error":"invalid key","echo":"Authorization: Bearer ${FAKE}","key":"${FAKE}"}`, { status: 401 }),
    );
    const err = await stepfun(fetchImpl).llm.complete("s", "u").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LebrelError);
    const msg = (err as Error).message;
    expect(msg).toContain("HTTP 401");
    expect(msg).toContain("[redacted]");
    expect(msg).not.toContain(FAKE);
  });

  it("names STEPFUN_API_KEY when the key is missing", () => {
    expect(() => createStepfunClient({ apiKey: "", baseUrl: STEPFUN_DEFAULT_BASE_URL, model: "step-5" })).toThrow(/STEPFUN_API_KEY/);
  });
});

describe("StepFun config", () => {
  it("resolves the model from --model, then STEPFUN_MODEL, then the step-5 default", () => {
    expect(resolveModel("stepfun", "step-3.7-flash", {})).toEqual({ model: "step-3.7-flash", source: "--model" });
    expect(resolveModel("stepfun", undefined, { STEPFUN_MODEL: "step-5-preview" })).toEqual({ model: "step-5-preview", source: "STEPFUN_MODEL" });
    expect(resolveModel("stepfun", undefined, { STEPFUN_MODEL: "  " })).toEqual({ model: STEPFUN_BUILTIN_DEFAULT_MODEL, source: "built-in default" });
    expect(STEPFUN_BUILTIN_DEFAULT_MODEL).toBe("step-5");
  });

  it("lists STEPFUN_API_KEY among the key names redact and secret-scan cover", () => {
    expect(KEY_ENV_NAMES).toContain("STEPFUN_API_KEY");
  });
});

describe("StepFun host on the Guard network allow-list (G-DENY-6)", () => {
  const env: EnvConfig = {
    lebrelApiKey: "",
    lebrelBaseUrl: "https://attested.lebrel.ai/v1",
    lebrelModel: "m",
    lebrelModelSource: "built-in default",
    sieApiKey: "",
    sieBaseUrl: "https://api.superlinked.com",
    fireworksApiKey: "",
    fireworksBaseUrl: "https://api.fireworks.ai/inference/v1",
    fireworksModel: "auto",
    fireworksModelSource: "router default",
    stepfunApiKey: "",
    stepfunBaseUrl: STEPFUN_DEFAULT_BASE_URL,
    stepfunModel: "step-5",
    stepfunModelSource: "built-in default",
  };
  const guard = new Guard({ sourceDir: tmpdir(), sandboxDir: tmpdir(), allowedHosts: allowedHosts(env), approved: true, dryRun: false });

  it("allows the Step Plan endpoint", () => {
    expect(allowedHosts(env)).toContain("api.stepfun.ai");
    expect(guard.check({ kind: "network", url: "https://api.stepfun.ai/step_plan/v1/chat/completions" })).toMatchObject({
      decision: "allowed",
      ruleId: "G-ALLOW-NET",
    });
  });

  it("still denies any other host", () => {
    expect(guard.check({ kind: "network", url: "https://api.stepfun.example/v1" })).toMatchObject({ decision: "denied", ruleId: "G-DENY-6" });
  });
});
