/**
 * LLM client — one interface, providers behind it.
 *
 * The analyst only ever calls `complete(system, user)` and reads `calls`.
 * Text completions only; this agent never uses function/tool calling.
 *
 * LebrelClient is the SUBMISSION provider (Lebrel DeepSeek, OpenAI-
 * compatible). The key comes from env LEBREL_API_KEY at runtime — never
 * hardcoded, never committed. No key → the constructor throws a clear
 * error instead of a mock answer.
 *
 * 08/12/2026: Lebrel credits are EXHAUSTED, so the demo runs on Nexus
 * Fireworks instead — the same generic OpenAI-compatible client, pointed
 * at api.fireworks.ai/inference/v1 with model "auto" (Nexus Auto router;
 * it answered as deepseek-v4p1-flash-1017-ultrafast on the smoke test).
 * Use the --fireworks-llm CLI flag; the client class is unchanged, only
 * the endpoint/key/model differ. Lebrel stays the named submission
 * provider if its credits return; until then every live-LLM run is
 * labelled fireworks/nexus-auto, never "Lebrel".
 *
 * StepFun Step Plan (api.stepfun.ai/step_plan/v1, --stepfun-llm) runs on
 * the same client: OpenAI-compatible chat completions, Bearer auth. Used
 * for the pinned-model A/B (08/12/2026), because the Fireworks Nexus plan
 * only allows router, Claude and GPT ids and "auto" returned a different
 * model per arm. This is the paid Step Plan subscription, not the
 * research-only AI4S grant, which stays unused. StepFun streams reasoning
 * in `delta.reasoning` (default reasoning_format "general"); the
 * DeepSeek-style `delta.reasoning_content` is counted too.
 *
 * MockLLMClient returns canned responses for unit tests. Tests must pass
 * with the mock where the real call would go.
 *
 * Every LebrelError message (provider error bodies included) is passed
 * through redact() first, so a key echoed back by a provider never reaches
 * the audit log, the run report or the terminal (Requirement 15.9).
 */
import { currentKeyValues } from "../config.js";
import { redact } from "../redact.js";
import { NOT_REPORTED, tokenCount } from "../types.js";
import type { TokenCount } from "../types.js";

export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
  /** Model id this client sent in the request (Requirement 3.2). Absent
   *  for clients that send no request (the mock). */
  requestedModel?: string;
  /** Model name the provider returned in the response `model` field;
   *  absent when the provider did not send one. */
  providerModel?: string;
}

export interface LlmClient {
  calls: number;
  complete(system: string, user: string): Promise<LlmResponse>;
}

export const DEFAULT_LEBREL_BASE_URL = "https://attested.lebrel.ai/v1";
export const DEFAULT_LEBREL_MODEL = "lebrel/deepseek-v4.1-flash-uncensored";

export class LebrelError extends Error {
  /** `keyValues`: extra key values to redact (e.g. the client's own key)
   *  on top of the SIE, Fireworks and Lebrel keys from env / .env. */
  constructor(
    readonly status: number | undefined,
    message: string,
    keyValues: string[] = [],
  ) {
    super(redact(`Lebrel: ${message}`, [...keyValues, ...currentKeyValues()]));
    this.name = "LebrelError";
  }
}

/** The provider refused the requested model id (Requirement 3.3). The run
 *  stops: callers must not catch this into a "failed" row or a fixture. */
export class ModelRejectedError extends LebrelError {
  constructor(
    readonly modelId: string,
    status?: number,
    detail = "",
    keyValues: string[] = [],
  ) {
    super(status, `provider rejected model "${modelId}"${status !== undefined ? ` (HTTP ${status})` : ""}${detail ? `: ${detail}` : ""}`, keyValues);
    this.name = "ModelRejectedError";
  }
}

/** The provider returned empty content with finish reason "length": the
 *  whole output budget went to reasoning, no Go code came back
 *  (Requirement 3.4; seen live on deepseek-v4p1-flash-1017-ultrafast at
 *  32,768 tokens). The run is marked "failed" and the Verifier is skipped.
 *  Token counts are "not reported" when the provider omitted them. */
export class EmptyCompletionError extends LebrelError {
  readonly finishReason: string;
  readonly reasoningTokens: TokenCount;
  readonly completionTokens: TokenCount;
  readonly inputTokens: TokenCount;
  readonly requestedModel?: string;
  readonly providerModel?: string;

  constructor(info: {
    finishReason: string;
    reasoningTokens: TokenCount;
    completionTokens: TokenCount;
    inputTokens?: TokenCount;
    requestedModel?: string;
    providerModel?: string;
    detail?: string;
  }) {
    super(
      undefined,
      `empty completion: finish reason ${info.finishReason}, reasoning tokens ${info.reasoningTokens}, completion tokens ${info.completionTokens}${info.detail ? ` (${info.detail})` : ""}`,
    );
    this.name = "EmptyCompletionError";
    this.finishReason = info.finishReason;
    this.reasoningTokens = info.reasoningTokens;
    this.completionTokens = info.completionTokens;
    this.inputTokens = info.inputTokens ?? NOT_REPORTED;
    if (info.requestedModel !== undefined) this.requestedModel = info.requestedModel;
    if (info.providerModel !== undefined) this.providerModel = info.providerModel;
  }
}

/** Provider `usage` object as OpenAI-compatible APIs send it. */
interface ProviderUsage {
  prompt_tokens?: unknown;
  completion_tokens?: unknown;
  completion_tokens_details?: { reasoning_tokens?: unknown } | null;
}

/** Only finite non-negative numbers count; anything else is omitted, so
 *  the caller records "not reported" instead of 0. */
function usageFrom(u: ProviderUsage | null | undefined): LlmUsage & { reasoningTokens?: number } {
  const out: LlmUsage & { reasoningTokens?: number } = {};
  if (!u) return out;
  const n = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined);
  const input = n(u.prompt_tokens);
  const output = n(u.completion_tokens);
  const reasoning = n(u.completion_tokens_details?.reasoning_tokens);
  if (input !== undefined) out.inputTokens = input;
  if (output !== undefined) out.outputTokens = output;
  if (reasoning !== undefined) out.reasoningTokens = reasoning;
  return out;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Statuses that never mean "this model id is rejected", even when the
 *  body names the model: bad key, timeout, rate limit. */
const NOT_A_MODEL_REJECTION = new Set([401, 408, 429]);

/** True when a 4xx provider response rejects the model id: the body names
 *  the model, or says the model is not found / invalid / unknown /
 *  unsupported. */
export function isModelRejection(status: number, body: string, modelId: string): boolean {
  if (status < 400 || status > 499 || NOT_A_MODEL_REJECTION.has(status)) return false;
  if (/model[_\s-]*(not[_\s-]*found|does[_\s-]*not[_\s-]*exist|not[_\s-]*exist|is[_\s-]*not[_\s-]*(found|available|supported|valid)|invalid|unknown|not[_\s-]*supported|unsupported)/i.test(body)) {
    return true;
  }
  if (/(invalid|unknown|unsupported|nonexistent|non-existent)[_\s-]*model/i.test(body)) return true;
  const id = modelId.trim();
  if (id === "") return false;
  // Whole-token match, so model "auto" does not match "automatic".
  return new RegExp(`(^|[^A-Za-z0-9_./:-])${escapeRegExp(id)}($|[^A-Za-z0-9_./:-])`).test(body);
}

export class LebrelClient implements LlmClient {
  calls = 0;
  private readonly apiKey: string;
  private readonly baseUrl: string;
  private readonly model: string;
  private readonly maxTokens: number;
  private readonly fetchImpl: typeof fetch;
  /** SSE streaming. Required for long generations on the Nexus Fireworks
   *  router: the routed reasoning model can take >4 minutes on a big
   *  port, and a non-streaming request is killed by the connection
   *  before it returns (verified live 08/12 on `format` at 65536
   *  tokens). With streaming, deltas flow continuously and the call
   *  completes. */
  private readonly streaming: boolean;
  private readonly reasoningEffort?: string;
  /** Request timeout; default 600 s streaming, 300 s otherwise. */
  private readonly timeoutMs: number;

  constructor(opts: { apiKey: string; baseUrl?: string; model?: string; maxTokens?: number; fetchImpl?: typeof fetch; keyName?: string; streaming?: boolean; reasoningEffort?: string; timeoutMs?: number }) {
    if (!opts.apiKey || opts.apiKey.trim() === "") {
      throw new LebrelError(undefined, `missing ${opts.keyName ?? "LEBREL_API_KEY"} — set it in .env (see .env.example)`);
    }
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_LEBREL_BASE_URL).replace(/\/$/, "");
    this.model = opts.model ?? DEFAULT_LEBREL_MODEL;
    this.maxTokens = opts.maxTokens ?? 8192;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.streaming = opts.streaming ?? false;
    this.reasoningEffort = opts.reasoningEffort;
    this.timeoutMs = opts.timeoutMs ?? (this.streaming ? 600_000 : 300_000);
  }

  async complete(system: string, user: string): Promise<LlmResponse> {
    const body: Record<string, unknown> = {
      model: this.model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      temperature: 0,
      max_tokens: this.maxTokens,
    };
    if (this.reasoningEffort) body.reasoning_effort = this.reasoningEffort;
    if (this.streaming) {
      body.stream = true;
      body.stream_options = { include_usage: true };
    }
    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(this.timeoutMs),
    });
    if (!res.ok) {
      // Redact the whole body before truncating: cutting first could leave
      // the head of a key that the redactor then no longer recognises.
      const text = redact(await res.text().catch(() => ""), [this.apiKey, ...currentKeyValues()]);
      if (isModelRejection(res.status, text, this.model)) {
        throw new ModelRejectedError(this.model, res.status, text.slice(0, 300), [this.apiKey]);
      }
      throw new LebrelError(res.status, `HTTP ${res.status}: ${text.slice(0, 300)}`, [this.apiKey]);
    }
    if (this.streaming) return this.readStream(res);
    const json = (await res.json()) as {
      model?: string;
      choices?: { message?: { content?: string | null }; finish_reason?: string | null }[];
      usage?: ProviderUsage | null;
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    const usage = usageFrom(json.usage);
    const providerModel = nonEmptyModel(json.model);
    if (text.trim() === "") {
      this.throwEmpty(json.choices?.[0]?.finish_reason, usage, providerModel);
    }
    this.calls += 1;
    return {
      text,
      usage: stripReasoning(usage),
      requestedModel: this.model,
      providerModel,
    };
  }

  /** Empty content: finish reason "length" raises EmptyCompletionError with
   *  the token counts; any other finish reason is a plain LebrelError. */
  private throwEmpty(
    finishReason: string | null | undefined,
    usage: LlmUsage & { reasoningTokens?: number },
    providerModel: string | undefined,
    detail?: string,
  ): never {
    if (finishReason === "length") {
      throw new EmptyCompletionError({
        finishReason,
        reasoningTokens: tokenCount(usage.reasoningTokens),
        completionTokens: tokenCount(usage.outputTokens),
        inputTokens: tokenCount(usage.inputTokens),
        requestedModel: this.model,
        ...(providerModel !== undefined ? { providerModel } : {}),
        ...(detail !== undefined ? { detail } : {}),
      });
    }
    const fr = finishReason ? `, finish reason ${finishReason}` : "";
    throw new LebrelError(undefined, `empty completion${detail ? ` (${detail}${fr})` : fr}`);
  }

  /** Read an SSE chat-completion stream, accumulating content deltas.
   *  Reasoning deltas are counted (for the log) but never returned as
   *  content. Usage comes from the final chunk when the provider sends it. */
  private async readStream(res: Response): Promise<LlmResponse> {
    if (!res.body) throw new LebrelError(undefined, "streaming response has no body");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    let reasoningChars = 0;
    let usage: LlmUsage & { reasoningTokens?: number } = {};
    let finishReason: string | undefined;
    let providerModel: string | undefined;
    let buf = "";
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("data:")) continue;
        const payload = trimmed.slice(5).trim();
        if (payload === "[DONE]") continue;
        let chunk: {
          model?: string;
          choices?: { delta?: { content?: string | null; reasoning_content?: string | null; reasoning?: string | null }; finish_reason?: string | null }[];
          usage?: ProviderUsage | null;
        };
        try {
          chunk = JSON.parse(payload) as typeof chunk;
        } catch {
          continue;
        }
        providerModel ??= nonEmptyModel(chunk.model);
        const choice = chunk.choices?.[0];
        const delta = choice?.delta;
        if (delta?.content) text += delta.content;
        if (delta?.reasoning_content) reasoningChars += delta.reasoning_content.length;
        if (typeof delta?.reasoning === "string") reasoningChars += delta.reasoning.length;
        if (typeof choice?.finish_reason === "string" && choice.finish_reason !== "") finishReason = choice.finish_reason;
        if (chunk.usage) usage = usageFrom(chunk.usage);
      }
    }
    if (text.trim() === "") {
      this.throwEmpty(finishReason, usage, providerModel, `streamed ${reasoningChars} reasoning chars, no content`);
    }
    this.calls += 1;
    return { text, usage: stripReasoning(usage), requestedModel: this.model, providerModel };
  }
}

/** StepFun Step Plan output-token limit (`max_tokens`). The StepFun docs
 *  give step-5 a 1M-token context window, max output 1M on step-5-preview,
 *  and `max_tokens` default INF (model decides). 131072 leaves room for
 *  reasoning plus the Go port of `format` (the 65,536 limit on the
 *  Fireworks router went entirely to reasoning, finish "length") while the
 *  ~24K-token format prompt plus output stays far inside 1M. */
export const STEPFUN_OUTPUT_TOKEN_LIMIT = 131072;
/** Same reasoning effort the Fireworks path sends; step-5 accepts
 *  low|medium|high|xhigh|max. Both A/B arms share it. */
export const STEPFUN_REASONING_EFFORT = "low";
/** Streaming timeout: 20 minutes, for a long reasoning + code stream. */
export const STEPFUN_TIMEOUT_MS = 1_200_000;

/** The StepFun client: the generic OpenAI-compatible client pointed at the
 *  Step Plan base URL, streaming, with the limits above. `label` is the
 *  model label every run records: `stepfun/<model>`. */
export function createStepfunClient(opts: {
  apiKey: string;
  baseUrl: string;
  model: string;
  fetchImpl?: typeof fetch;
}): { llm: LebrelClient; label: string; outputTokenLimit: number } {
  const llm = new LebrelClient({
    apiKey: opts.apiKey,
    baseUrl: opts.baseUrl,
    model: opts.model,
    keyName: "STEPFUN_API_KEY",
    maxTokens: STEPFUN_OUTPUT_TOKEN_LIMIT,
    streaming: true,
    reasoningEffort: STEPFUN_REASONING_EFFORT,
    timeoutMs: STEPFUN_TIMEOUT_MS,
    ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
  });
  return { llm, label: `stepfun/${opts.model}`, outputTokenLimit: STEPFUN_OUTPUT_TOKEN_LIMIT };
}

function stripReasoning(u: LlmUsage & { reasoningTokens?: number }): LlmUsage {
  const out: LlmUsage = {};
  if (u.inputTokens !== undefined) out.inputTokens = u.inputTokens;
  if (u.outputTokens !== undefined) out.outputTokens = u.outputTokens;
  return out;
}

function nonEmptyModel(m: unknown): string | undefined {
  return typeof m === "string" && m.trim() !== "" ? m : undefined;
}

/** Deterministic stand-in for tests. `respond` receives (system, user)
 *  and returns the canned completion. Every call is recorded. */
export class MockLLMClient implements LlmClient {
  calls = 0;
  readonly seen: { system: string; user: string }[] = [];

  constructor(private readonly respond: (system: string, user: string) => LlmResponse) {}

  async complete(system: string, user: string): Promise<LlmResponse> {
    this.calls += 1;
    this.seen.push({ system, user });
    return this.respond(system, user);
  }
}
