import { describe, expect, it } from "vitest";
import { LebrelClient } from "../src/analyst/llm.js";
import { redact, redactValue } from "../src/redact.js";

const FAKE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";

describe("redact", () => {
  it("replaces every occurrence of each key value", () => {
    expect(redact(`a ${FAKE} b ${FAKE}c`, [FAKE])).toBe("a [redacted] b [redacted]c");
  });

  it("replaces a longer key whole when it contains a shorter one", () => {
    expect(redact("xx-ABCDEF-yy", ["ABC", "ABCDEF"])).toBe("xx-[redacted]-yy");
  });

  it("ignores empty and whitespace-only key values", () => {
    expect(redact("plain text stays", ["", "  "])).toBe("plain text stays");
  });

  it("redacts header values in header and JSON form, any case", () => {
    expect(redact("Authorization: Bearer abc.def", [])).toBe("Authorization: [redacted]");
    expect(redact("x-api-key: k123\nnext line", [])).toBe("x-api-key: [redacted]\nnext line");
    expect(redact("API-Key=k123; path=/", [])).toBe("API-Key=[redacted]; path=/");
    expect(redact('{"authorization":"Bearer abc","model":"auto"}', [])).toBe('{"authorization":"[redacted]","model":"auto"}');
  });

  it("redacts a bare Bearer token", () => {
    expect(redact("sent Bearer eyJhbGciOi.x_y-z== then", [])).toBe("sent Bearer [redacted] then");
  });

  it("leaves text without keys or auth headers unchanged", () => {
    const text = "go test: 5/5 passed\nmissing authorization header\nHTTP 429: rate limited";
    expect(redact(text, [FAKE])).toBe(text);
  });

  it("redactValue walks nested values and keeps non-strings", () => {
    const out = redactValue({ a: [`k=${FAKE}`, 3, null], b: { ok: true, s: FAKE } }, [FAKE]);
    expect(out).toEqual({ a: ["k=[redacted]", 3, null], b: { ok: true, s: "[redacted]" } });
  });
});

describe("LebrelClient error bodies", () => {
  it("redacts a key echoed in a provider error body, even past the 300-char cut", async () => {
    const body = `${"x".repeat(290)} ${FAKE} authorization: Bearer ${FAKE}`;
    const fetchImpl = (async () => new Response(body, { status: 401 })) as typeof fetch;
    const client = new LebrelClient({ apiKey: FAKE, baseUrl: "https://example.invalid/v1", fetchImpl });
    const err = await client.complete("s", "u").catch((e: Error) => e);
    expect(err).toBeInstanceOf(Error);
    const message = (err as Error).message;
    expect(message).toContain("HTTP 401");
    expect(message).not.toContain("FAKE_SIE");
  });
});
