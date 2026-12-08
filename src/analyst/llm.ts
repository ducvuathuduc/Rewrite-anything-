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

  constructor(opts: { apiKey: string; baseUrl?: string; model?: string; maxTokens?: number; fetchImpl?: typeof fetch }) {
    if (!opts.apiKey || opts.apiKey.trim() === "") {
      throw new LebrelError(undefined, "missing LEBREL_API_KEY — set it in .env (see .env.example)");
    }
    this.apiKey = opts.apiKey;
    this.baseUrl = (opts.baseUrl ?? DEFAULT_LEBREL_BASE_URL).replace(/\/$/, "");
    this.model = opts.model ?? DEFAULT_LEBREL_MODEL;
    this.maxTokens = opts.maxTokens ?? 8192;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async complete(system: string, user: string): Promise<LlmResponse> {
    const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${this.apiKey}`,
      },
      body: JSON.stringify({
        model: this.model,
        messages: [
          { role: "system", content: system },
          { role: "user", content: user },
        ],
        temperature: 0,
        max_tokens: this.maxTokens,
      }),
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new LebrelError(res.status, `HTTP ${res.status}: ${body.slice(0, 300)}`);
    }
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
