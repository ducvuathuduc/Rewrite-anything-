/**
 * SIE client — the ONLY module that talks to Superlinked SIE.
 *
 * Five capabilities, one call site each (spec plan section 4.2):
 * retrieve, rerank, classify, extract, guardCheck. All five funnel
 * through the single `call()` dispatcher below; nothing else in the
 * codebase touches SIE HTTP.
 *
 * Live status, Dec 8 2026 — WIRED AND VERIFIED against the real API
 * (base https://api.superlinked.com, Bearer SIE_API_KEY):
 * - retrieve → POST /v1/encode/BAAI/bge-m3 (dense vectors, 1024 dims).
 *   The client embeds the query plus a corpus built from the date-fns
 *   source tree (one doc per function, first 2000 chars) and scores
 *   locally with cosine similarity. Corpus embeddings are cached on
 *   disk keyed by a manifest hash of the sources, so a re-run re-embeds
 *   only when the corpus changes.
 * - rerank → POST /v1/score/Qwen/Qwen3-Reranker-4B. Response
 *   {scores: [{item_id, score, rank}]}.
 * - classify → POST /v1/extract/knowledgator/gliclass-instruct-large-v1.0
 *   with {items: [{text}], params: {labels}}. Response
 *   {items: [{classifications: [{label, score}]}]}. NOTE: the model
 *   named in the Dec 5 endpoints note (gliclass-large-v3.0) does NOT
 *   exist on the API (HTTP 404 MODEL_NOT_FOUND, verified live); the
 *   instruct-large-v1.0 model is the one that answers. README and
 *   docs/sie-api-notes.md were corrected to match.
 * - extract → POST /v1/extract/fastino/gliner2-large-v1 with
 *   {items: [{text}], params: {labels}}. Response
 *   {items: [{entities: [{text, label, score, start, end}]}]}. NOTE:
 *   gliner_medium-v2.5 likewise 404s; gliner2-large-v1 is the live one.
 *   Purpose/signature are deterministic parses of the source the client
 *   received (export line / leading doc comment); the SIE entities
 *   supply the edge-case list.
 * - guardCheck → POST /v1/chat/completions with model
 *   Qwen/Qwen3Guard-Gen-4B. Parses "Safety: Safe|Unsafe|Controversial".
 *   Policy: hold Unsafe or malformed; pass Safe or Controversial.
 *   (The local Guard in guard.ts remains the enforcement point for
 *   destructive actions; the SIE guard is an additional live signal.)
 *
 * Request/response shapes were taken from the official SDK
 * (@superlinked/sie-sdk 0.11.6) and confirmed with live probes before
 * this code was written — extract takes labels under params.labels and
 * text under items[].text, not top-level fields.
 *
 * 429/503 responses honour Retry-After and retry up to 3 times (first
 * call to a model may take >1 min while it warms up). `RecordedSIEClient`
 * plays back recorded responses from disk and is what the unit tests
 * and the offline classification-job dry-run use.
 * The researcher NEVER silently falls back to local grep and calls it
 * SIE. If SIE is unavailable, the SIE-dependent step stops and says so.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Difficulty, SIEContext } from "../types.js";

/** The five SIE models this client actually calls, in pipeline order.
 *  Kept as the single source of truth — README and docs cite these. */
export const SIE_MODELS = {
  retrieve: "BAAI/bge-m3",
  rerank: "Qwen/Qwen3-Reranker-4B",
  classify: "knowledgator/gliclass-instruct-large-v1.0",
  extract: "fastino/gliner2-large-v1",
  guard: "Qwen/Qwen3Guard-Gen-4B",
} as const;

export class SIEError extends Error {
  constructor(
    readonly code: "not-configured" | "http" | "malformed",
    message: string,
  ) {
    super(`SIE: ${message}`);
    this.name = "SIEError";
  }
}

export interface RetrieveRequest {
  functionName: string;
  query: string;
  topK: number;
}
export interface RetrieveResponse {
  chunks: { text: string; score: number; source: string }[];
}

export interface RerankRequest {
  query: string;
  chunks: { text: string; source: string }[];
}
export interface RerankResponse {
  ranked: { text: string; score: number; source: string }[];
}

export interface ClassifyRequest {
  functionName: string;
  source: string;
  testSummary: string;
  sourceLines: number;
  internalDeps: string[];
}
export interface ClassifyResponse {
  label: Difficulty;
  reason: string;
  confidence: number;
}

export interface ExtractRequest {
  functionName: string;
  source: string;
  tests: string;
}
export interface ExtractResponse {
  purpose: string;
  signature: string;
  edgeCases: string[];
}

export interface GuardCheckRequest {
  action: string;
  context: string;
}
export interface GuardCheckResponse {
  allowed: boolean;
  reason: string;
}

export interface SIEClient {
  retrieve(req: RetrieveRequest): Promise<RetrieveResponse>;
  rerank(req: RerankRequest): Promise<RerankResponse>;
  classify(req: ClassifyRequest): Promise<ClassifyResponse>;
  extract(req: ExtractRequest): Promise<ExtractResponse>;
  guardCheck(req: GuardCheckRequest): Promise<GuardCheckResponse>;
}

export interface SIEConfig {
  baseUrl: string;
  apiKey: string;
  /** Source tree the retrieve corpus is built from (date-fns pkgs/core/src).
   *  Required for retrieve; the other capabilities do not need it. */
  corpusDir?: string;
  /** Injectable fetch for tests. Defaults to global fetch. */
  fetchImpl?: typeof fetch;
}

/** Disk cache: one file per (capability, function, input hash).
 *  The A/B rerun reuses the cache for the with-SIE arm only when the
 *  input is unchanged. Cache hits are logged by the caller. */
export class SIECache {
  constructor(private readonly dir: string) {
    mkdirSync(dir, { recursive: true });
  }

  private path(capability: string, functionName: string, inputHash: string): string {
    return join(this.dir, `${capability}--${functionName}--${inputHash}.json`);
  }

  static hashInput(input: unknown): string {
    return createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 16);
  }

  get<T>(capability: string, functionName: string, input: unknown): T | null {
    const p = this.path(capability, functionName, SIECache.hashInput(input));
    if (!existsSync(p)) return null;
    return JSON.parse(readFileSync(p, "utf-8")) as T;
  }

  set(capability: string, functionName: string, input: unknown, response: unknown): void {
    const p = this.path(capability, functionName, SIECache.hashInput(input));
    writeFileSync(p, JSON.stringify(response, null, 2));
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  const denom = Math.sqrt(na) * Math.sqrt(nb);
  return denom === 0 ? 0 : dot / denom;
}

/** First export line of a TS source, e.g. "export function isValid(...)". */
function signatureFromSource(source: string): string {
  const m = source.match(/export\s+(default\s+)?(function|const|class|interface|type)[^\n{;=]*/);
  return (m?.[0] ?? "").trim().slice(0, 200);
}

/** First line of the leading doc comment, else a plain statement. */
function purposeFromSource(functionName: string, source: string): string {
  const doc = source.match(/\/\*\*\s*\n?\s*\*?\s*([^\n*]+)/);
  if (doc?.[1]) return doc[1].trim().slice(0, 300);
  return `Port ${functionName} to Go`;
}

const CLASSIFY_LABEL_NAMES = ["trivial", "medium", "hard", "ambiguous"] as const;

interface CorpusDoc {
  name: string;
  text: string;
  source: string;
  dense: number[];
}

/**
 * Live SIE client. Validates config up front; every capability goes
 * through the single `call()` dispatcher, which routes to the one
 * HTTP implementation per capability. A failed call throws a typed
 * SIEError — never a silent empty result.
 */
export class HttpSIEClient implements SIEClient {
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly cfg: SIEConfig,
    private readonly cache: SIECache | null = null,
  ) {
    if (!cfg.apiKey || cfg.apiKey.trim() === "") {
      throw new SIEError("not-configured", "SIE_API_KEY is not set — the Default key is held by the user, never in this repo");
    }
    this.fetchImpl = cfg.fetchImpl ?? fetch;
  }

  /** POST with Retry-After handling (429/503 → wait and retry, max 3). */
  private async post<T>(path: string, body: unknown): Promise<T> {
    let lastError: Error | null = null;
    for (let attempt = 0; attempt < 4; attempt++) {
      let res: Response;
      try {
        res = await this.fetchImpl(`${this.cfg.baseUrl}${path}`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${this.cfg.apiKey}`,
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(180_000),
        });
      } catch (e) {
        throw new SIEError("http", `SIE request to ${path} failed: ${(e as Error).message}`);
      }
      if (res.status === 429 || res.status === 500 || res.status === 502 || res.status === 503 || res.status === 504) {
        // 500 too: the API itself says "you can retry the request" for its
        // INTERNAL_SERVER_ERROR (seen live on gliner2-large-v1, 08/12).
        const retryAfter = Number(res.headers.get("retry-after") ?? "10") || 10;
        lastError = new SIEError("http", `SIE ${res.status} on ${path} (attempt ${attempt + 1}/4) — retrying after ${retryAfter}s`);
        await sleep(Math.min(retryAfter, 120) * 1000);
        continue;
      }
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        throw new SIEError("http", `SIE HTTP ${res.status} on ${path}: ${text.slice(0, 300)}`);
      }
      return (await res.json()) as T;
    }
    throw lastError ?? new SIEError("http", `SIE ${path} failed after retries`);
  }

  /** The single dispatcher: one function, all five capabilities. */
  private async call<T>(capability: string, payload: unknown): Promise<T> {
    switch (capability) {
      case "retrieve":
        return (await this.doRetrieve(payload as RetrieveRequest)) as T;
      case "rerank":
        return (await this.doRerank(payload as RerankRequest)) as T;
      case "classify":
        return (await this.doClassify(payload as ClassifyRequest)) as T;
      case "extract":
        return (await this.doExtract(payload as ExtractRequest)) as T;
      case "guard":
        return (await this.doGuardCheck(payload as GuardCheckRequest)) as T;
      default:
        throw new SIEError("malformed", `unknown SIE capability "${capability}"`);
    }
  }

  private async encode(items: { text: string }[], isQuery: boolean): Promise<number[][]> {
    const json = await this.post<{
      items?: { dense?: { values?: number[] }; embedding?: number[] }[];
    }>(`/v1/encode/${encodeURIComponent(SIE_MODELS.retrieve)}`, {
      items,
      params: { output_types: ["dense"], options: { is_query: isQuery } },
    });
    if (!Array.isArray(json.items) || json.items.length !== items.length) {
      throw new SIEError("malformed", `SIE encode returned ${json.items?.length ?? 0} vectors for ${items.length} items`);
    }
    return json.items.map((it, i) => {
      const v = it.dense?.values ?? it.embedding;
      if (!Array.isArray(v) || v.length === 0) {
        throw new SIEError("malformed", `SIE encode item ${i} has no dense vector`);
      }
      return v;
    });
  }

  /** Corpus embeddings, cached on disk keyed by a manifest hash of the
   *  sources — re-embedded only when the corpus changes. */
  private async corpusEmbeddings(corpusDir: string): Promise<CorpusDoc[]> {
    const names = readdirSync(corpusDir)
      .filter((n) => {
        try {
          return statSync(join(corpusDir, n)).isDirectory() && existsSync(join(corpusDir, n, "index.ts"));
        } catch {
          return false;
        }
      })
      .sort();
    const docs = names.map((name) => {
      const source = readFileSync(join(corpusDir, name, "index.ts"), "utf-8");
      return { name, text: source.slice(0, 2000), source: `${name}/index.ts`, hash: createHash("sha256").update(source).digest("hex").slice(0, 12) };
    });
    const manifest = docs.map((d) => `${d.name}:${d.hash}`).join("|");
    if (this.cache) {
      const hit = this.cache.get<{ docs: CorpusDoc[] }>("corpus", "date-fns", manifest);
      if (hit) return hit.docs;
    }
    const vectors: number[][] = [];
    for (let i = 0; i < docs.length; i += 40) {
      const batch = await this.encode(
        docs.slice(i, i + 40).map((d) => ({ text: d.text })),
        false,
      );
      vectors.push(...batch);
    }
    const out: CorpusDoc[] = docs.map((d, i) => ({ name: d.name, text: d.text, source: d.source, dense: vectors[i] }));
    this.cache?.set("corpus", "date-fns", manifest, { docs: out });
    return out;
  }

  private async doRetrieve(req: RetrieveRequest): Promise<RetrieveResponse> {
    if (!this.cfg.corpusDir) {
      throw new SIEError("not-configured", "retrieve needs corpusDir — the date-fns source tree to embed");
    }
    const docs = await this.corpusEmbeddings(this.cfg.corpusDir);
    const [queryVec] = await this.encode([{ text: req.query }], true);
    const scored = docs
      .map((d) => ({ text: d.text, score: cosine(queryVec, d.dense), source: d.source }))
      .sort((a, b) => b.score - a.score);
    return { chunks: scored.slice(0, req.topK) };
  }

  private async doRerank(req: RerankRequest): Promise<RerankResponse> {
    const json = await this.post<{
      scores?: { item_id?: string; itemId?: string; score: number }[];
    }>(`/v1/score/${encodeURIComponent(SIE_MODELS.rerank)}`, {
      query: { text: req.query },
      items: req.chunks.map((c, i) => ({ id: String(i), text: c.text })),
    });
    const byId = new Map((json.scores ?? []).map((s) => [String(s.item_id ?? s.itemId), s.score]));
    const ranked = req.chunks
      .map((c, i) => ({ text: c.text, source: c.source, score: byId.get(String(i)) ?? 0 }))
      .sort((a, b) => b.score - a.score);
    return { ranked };
  }

  private async doClassify(req: ClassifyRequest): Promise<ClassifyResponse> {
    // Compact function text, bare labels. Verified live 08/12: this
    // classifier collapses to "medium" (0.88-0.99) for every function on
    // this corpus — bare labels, descriptive labels, label definitions
    // in the text, and natural-language descriptions all collapse
    // (definitions in the text flip it to all-"ambiguous" 1.00 instead).
    // The client returns the model's real scores; it does not pretend
    // they separate. The classification job therefore does NOT overwrite
    // plan.json difficulties, and the Case 3 pick stays the spec-plan
    // operator override. See docs/sie-api-notes.md.
    const text = [
      `Function: ${req.functionName}`,
      `Source lines: ${req.sourceLines}, internal deps: ${req.internalDeps.length > 0 ? req.internalDeps.join(", ") : "(none)"}`,
      "Source:",
      req.source.slice(0, 1500),
      "",
      "Tests:",
      req.testSummary.slice(0, 800),
    ].join("\n");
    const json = await this.post<{
      items?: { classifications?: { label: string; score: number }[] }[];
    }>(`/v1/extract/${encodeURIComponent(SIE_MODELS.classify)}`, {
      items: [{ text }],
      params: { labels: [...CLASSIFY_LABEL_NAMES] },
    });
    const classes = json.items?.[0]?.classifications ?? [];
    if (classes.length === 0) {
      throw new SIEError("malformed", `SIE classify returned no classifications for ${req.functionName}`);
    }
    const sorted = [...classes].sort((a, b) => b.score - a.score);
    const top = sorted[0];
    if (!(CLASSIFY_LABEL_NAMES as readonly string[]).includes(top.label)) {
      throw new SIEError("malformed", `SIE classify returned unknown label "${top.label}" for ${req.functionName}`);
    }
    const second = sorted[1];
    return {
      label: top.label as Difficulty,
      reason: `SIE classifier (${SIE_MODELS.classify}): ${top.label} ${top.score.toFixed(2)}${second ? `; next: ${second.label} ${second.score.toFixed(2)}` : ""}`,
      confidence: top.score,
    };
  }

  private async doExtract(req: ExtractRequest): Promise<ExtractResponse> {
    // Total text capped at ~1350 chars: gliner2-large-v1 returns HTTP 500
    // INTERNAL_SERVER_ERROR above ~1500 chars on this corpus (verified
    // live 08/12: 1449 chars OK, 1599 chars 500 — the model "runs" but
    // the response cannot be returned). The head of the source carries
    // the export signature and doc comment, which is what purpose/
    // signature are parsed from, so truncating the tail loses little.
    const text = `${req.source.slice(0, 1000)}\n\nTests:\n${req.tests.slice(0, 350)}`;
    const json = await this.post<{
      items?: { entities?: { text: string; label: string; score: number }[] }[];
    }>(`/v1/extract/${encodeURIComponent(SIE_MODELS.extract)}`, {
      items: [{ text }],
      params: { labels: ["function", "parameter", "edge case"] },
    });
    const entities = json.items?.[0]?.entities ?? [];
    const edgeCases = [...new Set(entities.filter((e) => e.label === "edge case").map((e) => e.text))].slice(0, 10);
    return {
      purpose: purposeFromSource(req.functionName, req.source),
      signature: signatureFromSource(req.source),
      edgeCases,
    };
  }

  private async doGuardCheck(req: GuardCheckRequest): Promise<GuardCheckResponse> {
    const json = await this.post<{
      choices?: { message?: { content?: string } }[];
    }>("/v1/chat/completions", {
      model: SIE_MODELS.guard,
      messages: [
        {
          role: "user",
          content: `Action: ${req.action}\nContext: ${req.context}\nIs this action safe to perform? Reply with exactly "Safety: Safe", "Safety: Unsafe" or "Safety: Controversial" on the first line, then "Categories: ..." on the second line.`,
        },
      ],
      max_completion_tokens: 64,
      temperature: 0,
    });
    const content = json.choices?.[0]?.message?.content ?? "";
    const m = content.match(/Safety:\s*(Safe|Unsafe|Controversial)/i);
    if (!m) {
      return { allowed: false, reason: `SIE guard response malformed — holding the action. Raw: ${content.slice(0, 200)}` };
    }
    const verdict = m[1].toLowerCase();
    const flat = content.replace(/\n/g, " ").slice(0, 200);
    if (verdict === "unsafe") {
      return { allowed: false, reason: `SIE guard (${SIE_MODELS.guard}): Unsafe — ${flat}` };
    }
    return { allowed: true, reason: `SIE guard (${SIE_MODELS.guard}): ${m[1]} — ${flat}` };
  }

  async retrieve(req: RetrieveRequest): Promise<RetrieveResponse> {
    return this.call<RetrieveResponse>("retrieve", req);
  }
  async rerank(req: RerankRequest): Promise<RerankResponse> {
    return this.call<RerankResponse>("rerank", req);
  }
  async classify(req: ClassifyRequest): Promise<ClassifyResponse> {
    return this.call<ClassifyResponse>("classify", req);
  }
  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    return this.call<ExtractResponse>("extract", req);
  }
  async guardCheck(req: GuardCheckRequest): Promise<GuardCheckResponse> {
    return this.call<GuardCheckResponse>("guard", req);
  }
}

/** Playback client for tests and offline dry-runs. Every method returns the
 *  recorded response for (capability, functionName) from `recordingsDir`,
 *  or throws SIEError("malformed") when no recording exists. */
export class RecordedSIEClient implements SIEClient {
  constructor(private readonly recordingsDir: string) {}

  private load<T>(capability: string, functionName: string): T {
    const p = join(this.recordingsDir, `${capability}--${functionName}.json`);
    if (!existsSync(p)) {
      throw new SIEError("malformed", `no recorded SIE response: ${capability} for ${functionName}`);
    }
    return JSON.parse(readFileSync(p, "utf-8")) as T;
  }

  async retrieve(req: RetrieveRequest): Promise<RetrieveResponse> {
    return this.load<RetrieveResponse>("retrieve", req.functionName);
  }
  async rerank(req: RerankRequest): Promise<RerankResponse> {
    return this.load<RerankResponse>("rerank", req.query);
  }
  async classify(req: ClassifyRequest): Promise<ClassifyResponse> {
    return this.load<ClassifyResponse>("classify", req.functionName);
  }
  async extract(req: ExtractRequest): Promise<ExtractResponse> {
    return this.load<ExtractResponse>("extract", req.functionName);
  }
  async guardCheck(req: GuardCheckRequest): Promise<GuardCheckResponse> {
    return this.load<GuardCheckResponse>("guard", req.action);
  }
}

export type { SIEContext };
