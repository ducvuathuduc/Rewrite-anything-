/**
 * SIE client — the ONLY module that talks to Superlinked SIE.
 *
 * Five capabilities, one call site each (spec plan section 4.2):
 * retrieve, rerank, classify, extract, guardCheck.
 *
 * Honest status, Dec 4 2026:
 * - No SIE API key exists on this machine. The user holds the Default key.
 * - The exact HTTP endpoint shapes are NOT confirmed from the SIE console
 *   (this build runs without browser access). `HttpSIEClient` therefore
 *   validates config and refuses to guess a request shape: `call()` throws
 *   a typed SIEError pointing at docs/sie-api-notes.md until the console
 *   check wires the real paths. One function, one file, one fix.
 * - `RecordedSIEClient` plays back recorded responses from disk and is
 *   what the unit tests and the offline classification-job dry-run use.
 * - The researcher NEVER silently falls back to local grep and calls it
 *   SIE. If SIE is unavailable, the SIE-dependent step stops and says so.
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Difficulty, SIEContext } from "../types.js";

export class SIEError extends Error {
  constructor(
    readonly code: "not-configured" | "endpoint-unconfirmed" | "http" | "malformed",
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

/**
 * Live SIE client. Validates config up front; the request shape itself is
 * a single marked TODO until the Dec 4/5 console check confirms it.
 * Calling any method without a key, or before the shape is wired, throws
 * a typed SIEError — never a silent empty result.
 */
export class HttpSIEClient implements SIEClient {
  constructor(
    private readonly cfg: SIEConfig,
    private readonly cache: SIECache | null = null,
  ) {
    if (!cfg.apiKey || cfg.apiKey.trim() === "") {
      throw new SIEError("not-configured", "SIE_API_KEY is not set — the Default key is held by the user, never in this repo");
    }
  }

  private async call<T>(capability: string, _payload: unknown): Promise<T> {
    // Endpoint shapes are confirmed from the SIE console, not guessed here.
    // See docs/sie-api-notes.md. Wiring this one function enables all five
    // capabilities; nothing else in the codebase touches SIE HTTP.
    void capability;
    throw new SIEError(
      "endpoint-unconfirmed",
      "SIE endpoint shape not confirmed from console — see docs/sie-api-notes.md",
    );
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
