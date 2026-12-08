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
 * StepFun is NOT wired here. Its AI4S grant is research-only and private;
 * a public submission must not run on it.
 *
 * MockLLMClient returns canned responses for unit tests. Tests must pass
 * with the mock where the real call would go.
 */
export interface LlmUsage {
  inputTokens?: number;
  outputTokens?: number;
}

export interface LlmResponse {
  text: string;
  usage: LlmUsage;
}

export interface LlmClient {
  calls: number;
  complete(system: string, user: string): Promise<LlmResponse>;
}

export const DEFAULT_LEBREL_BASE_URL = "https://attested.lebrel.ai/v1";
export const DEFAULT_LEBREL_MODEL = "lebrel/deepseek-v4.1-flash-uncensored";

export class LebrelError extends Error {
  constructor(
    readonly status: number | undefined,
    message: string,
  ) {
    super(`Lebrel: ${message}`);
    this.name = "LebrelError";
  }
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

  constructor(opts: { apiKey: string; baseUrl?: string; model?: string; maxTokens?: number; fetchImpl?: typeof fetch; keyName?: string; streaming?: boolean; reasoningEffort?: string }) {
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
      signal: AbortSignal.timeout(this.streaming ? 600_000 : 300_000),
    });
    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new LebrelError(res.status, `HTTP ${res.status}: ${text.slice(0, 300)}`);
    }
    if (this.streaming) return this.readStream(res);
    const json = (await res.json()) as {
      choices?: { message?: { content?: string } }[];
      usage?: { prompt_tokens?: number; completion_tokens?: number };
    };
    const text = json.choices?.[0]?.message?.content ?? "";
    if (text.trim() === "") throw new LebrelError(undefined, "empty completion");
    this.calls += 1;
    return {
      text,
      usage: { inputTokens: json.usage?.prompt_tokens, outputTokens: json.usage?.completion_tokens },
    };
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
    let usage: LlmUsage = {};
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
          choices?: { delta?: { content?: string; reasoning_content?: string }; finish_reason?: string }[];
          usage?: { prompt_tokens?: number; completion_tokens?: number };
        };
        try {
          chunk = JSON.parse(payload) as typeof chunk;
        } catch {
          continue;
        }
        const delta = chunk.choices?.[0]?.delta;
        if (delta?.content) text += delta.content;
        if (delta?.reasoning_content) reasoningChars += delta.reasoning_content.length;
        if (chunk.usage) {
          usage = { inputTokens: chunk.usage.prompt_tokens, outputTokens: chunk.usage.completion_tokens };
        }
      }
    }
    if (text.trim() === "") {
      throw new LebrelError(undefined, `empty completion (streamed ${reasoningChars} reasoning chars, no content)`);
    }
    this.calls += 1;
    return { text, usage };
  }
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
