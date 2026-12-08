import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { HttpSIEClient, RecordedSIEClient, SIECache, SIEError, SIE_MODELS } from "../src/sie/client.js";
import { buildClassifyJob, countByLabel, pickRefuseCandidate, runClassifyJob } from "../src/sie/classify-job.js";
import { plan } from "../src/planner/index.js";

const MINI_SRC = fileURLToPath(new URL("./fixtures/mini-src", import.meta.url));

describe("SIE client", () => {
  it("HttpSIEClient refuses to construct without a key", () => {
    expect(() => new HttpSIEClient({ baseUrl: "https://api.superlinked.com", apiKey: "" })).toThrowError(SIEError);
    try {
      new HttpSIEClient({ baseUrl: "https://api.superlinked.com", apiKey: "" });
    } catch (e) {
      expect((e as SIEError).code).toBe("not-configured");
    }
  });

  it("HttpSIEClient surfaces HTTP errors as typed SIEError (stubbed fetch — no network)", async () => {
    const stubFetch = (async () =>
      new Response(JSON.stringify({ detail: { code: "UNAUTHORIZED", message: "bad key" } }), { status: 401 })) as unknown as typeof fetch;
    const c = new HttpSIEClient({ baseUrl: "https://api.superlinked.com", apiKey: "sk-test", fetchImpl: stubFetch });
    await expect(c.classify({ functionName: "alpha", source: "", testSummary: "", sourceLines: 1, internalDeps: [] })).rejects.toMatchObject({
      code: "http",
    });
  });

  it("SIE_MODELS lists the five live models (corrected Dec 8 — gliclass-large-v3.0 and gliner_medium-v2.5 404 on the API)", () => {
    expect(SIE_MODELS.retrieve).toBe("BAAI/bge-m3");
    expect(SIE_MODELS.rerank).toBe("Qwen/Qwen3-Reranker-4B");
    expect(SIE_MODELS.classify).toBe("knowledgator/gliclass-instruct-large-v1.0");
    expect(SIE_MODELS.extract).toBe("fastino/gliner2-large-v1");
    expect(SIE_MODELS.guard).toBe("Qwen/Qwen3Guard-Gen-4B");
  });

  it("RecordedSIEClient plays back recorded responses", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sie-rec-"));
    writeFileSync(
      join(dir, "classify--alpha.json"),
      JSON.stringify({ label: "trivial", reason: "pure logic", confidence: 0.9 }),
    );
    const c = new RecordedSIEClient(dir);
    const r = await c.classify({ functionName: "alpha", source: "", testSummary: "", sourceLines: 1, internalDeps: [] });
    expect(r.label).toBe("trivial");
    await expect(
      c.classify({ functionName: "missing", source: "", testSummary: "", sourceLines: 1, internalDeps: [] }),
    ).rejects.toMatchObject({ code: "malformed" });
  });

  it("SIECache stores and returns by input hash", () => {
    const dir = mkdtempSync(join(tmpdir(), "sie-cache-"));
    const cache = new SIECache(dir);
    const input = { functionName: "alpha", topK: 8 };
    expect(cache.get("retrieve", "alpha", input)).toBeNull();
    cache.set("retrieve", "alpha", input, { chunks: [] });
    expect(cache.get("retrieve", "alpha", input)).toEqual({ chunks: [] });
    expect(cache.get("retrieve", "alpha", { functionName: "alpha", topK: 4 })).toBeNull();
  });
});

describe("classification job", () => {
  it("builds one prompt per function, with labels and source", () => {
    const p = plan(MINI_SRC, "test/mini", "testsha");
    const items = buildClassifyJob(p, MINI_SRC);
    expect(items.map((i) => i.functionName)).toEqual(["alpha", "beta", "gamma"]);
    const alpha = items[0];
    expect(alpha.prompt).toContain("trivial");
    expect(alpha.prompt).toContain("ambiguous");
    expect(alpha.prompt).toContain("Function: alpha");
    expect(alpha.prompt).toContain("return n * 2");
    expect(alpha.request.sourceLines).toBeGreaterThan(0);
  });

  it("runClassifyJob validates results against the schema and writes JSONL", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sie-run-"));
    writeFileSync(join(dir, "classify--alpha.json"), JSON.stringify({ label: "trivial", reason: "pure", confidence: 0.95 }));
    writeFileSync(join(dir, "classify--beta.json"), JSON.stringify({ label: "medium", reason: "one dep", confidence: 0.8 }));
    writeFileSync(join(dir, "classify--gamma.json"), JSON.stringify({ label: "ambiguous", reason: "unclear", confidence: 0.7 }));
    const p = plan(MINI_SRC, "test/mini", "testsha");
    const items = buildClassifyJob(p, MINI_SRC);
    const out = join(dir, "results.jsonl");
    const results = await runClassifyJob(items, new RecordedSIEClient(dir), out);
    expect(countByLabel(results)).toEqual({ trivial: 1, medium: 1, hard: 0, ambiguous: 1 });
    expect(pickRefuseCandidate(results)?.functionName).toBe("gamma");
  });

  it("pickRefuseCandidate returns null when nothing is ambiguous", () => {
    expect(pickRefuseCandidate([{ functionName: "a", result: { label: "trivial", reason: "x", confidence: 1 } }])).toBeNull();
  });

  it("runClassifyJob rejects a malformed label", async () => {
    const dir = mkdtempSync(join(tmpdir(), "sie-bad-"));
    writeFileSync(join(dir, "classify--alpha.json"), JSON.stringify({ label: "easy", reason: "x", confidence: 0.5 }));
    writeFileSync(join(dir, "classify--beta.json"), JSON.stringify({ label: "medium", reason: "x", confidence: 0.5 }));
    writeFileSync(join(dir, "classify--gamma.json"), JSON.stringify({ label: "hard", reason: "x", confidence: 0.5 }));
    const p = plan(MINI_SRC, "test/mini", "testsha");
    const items = buildClassifyJob(p, MINI_SRC);
    await expect(runClassifyJob(items, new RecordedSIEClient(dir), join(dir, "out.jsonl"))).rejects.toThrow();
  });
});
