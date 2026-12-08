import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { generate } from "../src/analyst/index.js";
import { mockFixtureFor } from "../src/analyst/fixtures.js";
import { LebrelClient, LebrelError, MockLLMClient } from "../src/analyst/llm.js";
import { buildGeneratePrompt, parseGoArtifact } from "../src/analyst/prompts.js";
import type { FunctionUnit, SIEContext } from "../src/types.js";

const REAL_SRC = fileURLToPath(new URL("../vendor/date-fns/pkgs/core/src", import.meta.url));

function unit(): FunctionUnit {
  return {
    name: "isValid",
    sourcePath: "pkgs/core/src/isValid",
    sourceLines: 37,
    testLines: 24,
    internalDeps: ["isDate", "toDate"],
    externalDeps: [],
    callers: [],
    difficulty: "trivial",
  };
}

function sieContext(): SIEContext {
  return {
    callers: ["addDays"],
    migratedTypes: [],
    rankedChunks: [{ text: "isDate checks Date instances", score: 0.91, source: "pkgs/core/src/isDate/index.ts" }],
    extracted: { purpose: "check date validity", signature: "isValid(date: unknown): boolean", edgeCases: ["NaN dates", "null"] },
    contextSource: "sie",
  };
}

describe("analyst prompts", () => {
  it("generate prompt includes SIE context, TS source, and TS tests", () => {
    const p = buildGeneratePrompt(unit(), sieContext(), "export function isValid() {}", "it('works', () => {})");
    expect(p).toContain("SIE context");
    expect(p).toContain("isDate checks Date instances");
    expect(p).toContain("export function isValid()");
    expect(p).toContain("it('works'");
    expect(p).toContain("Callers: addDays");
  });

  it("without-SIE arm prompt states no retrieval happened", () => {
    const ctx: SIEContext = { ...sieContext(), rankedChunks: [], contextSource: "none" };
    const p = buildGeneratePrompt(unit(), ctx, "src", "tests");
    expect(p).toContain("without-SIE arm");
    expect(p).not.toContain("SIE context (ranked");
  });

  it("parseGoArtifact extracts exactly two go blocks", () => {
    const text = "intro\n```go\npackage a\n```\n```go\npackage a_test\n```\n";
    const { code, tests } = parseGoArtifact(text);
    expect(code).toBe("package a");
    expect(tests).toBe("package a_test");
  });

  it("parseGoArtifact throws on a malformed completion", () => {
    expect(() => parseGoArtifact("only one block\n```go\npackage a\n```")).toThrow(/two .*go blocks/);
  });
});

describe("LLM clients", () => {
  it("LebrelClient throws without a key", () => {
    expect(() => new LebrelClient({ apiKey: "" })).toThrowError(LebrelError);
  });

  it("MockLLMClient records calls", async () => {
    const mock = new MockLLMClient(() => ({ text: "hi", usage: {} }));
    await mock.complete("sys", "user");
    expect(mock.calls).toBe(1);
    expect(mock.seen[0].user).toBe("user");
  });

  it("generate() returns the isValid fixture through the mock", async () => {
    const mock = new MockLLMClient((_s, u) => mockFixtureFor(u));
    const artifact = await generate({ unit: unit(), context: sieContext(), sourceDir: REAL_SRC }, mock, "mock-fixture");
    expect(artifact.code).toContain("func IsValid");
    expect(artifact.tests).toContain("TestIsValid");
    expect(artifact.model).toBe("mock-fixture");
    expect(mock.calls).toBe(1);
  });

  it("generate() returns the format fixture through the mock", async () => {
    const mock = new MockLLMClient((_s, u) => mockFixtureFor(u));
    const formatUnit: FunctionUnit = { ...unit(), name: "format", sourceLines: 452, testLines: 1022 };
    const artifact = await generate({ unit: formatUnit, context: sieContext(), sourceDir: REAL_SRC }, mock, "mock-fixture");
    expect(artifact.code).toContain("func Format");
    expect(artifact.tests).toContain("TestFormat");
    expect(artifact.model).toBe("mock-fixture");
    expect(mock.calls).toBe(1);
  });

  it("generate() throws for a function with no mock fixture", async () => {
    const mock = new MockLLMClient((_s, u) => mockFixtureFor(u));
    const parseUnit: FunctionUnit = { ...unit(), name: "parse", sourceLines: 536, testLines: 2554 };
    await expect(generate({ unit: parseUnit, context: sieContext(), sourceDir: REAL_SRC }, mock, "mock-fixture")).rejects.toThrow(
      /no mock fixture/,
    );
  });
});
