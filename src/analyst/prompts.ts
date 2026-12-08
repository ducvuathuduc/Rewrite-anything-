/**
 * Prompt builders for the Analyst. The prompt includes the SIE-ranked
 * context, the TS source, and the TS test cases as the behaviour oracle.
 * It forbids changing behaviour to make tests pass. The generated Go test
 * file is a table test built from the TS test cases, not new tests
 * invented by the model.
 */
import type { FunctionUnit, SIEContext } from "../types.js";

export const GENERATE_SYSTEM = [
  "You port TypeScript date functions to Go. Output exactly two fenced ```go blocks and nothing else outside them.",
  "Block 1: the Go implementation. Package name must be `datefns`. Standard library only, no third-party imports.",
  "Block 2: the Go test file. A table test built from the TypeScript test cases given. Do not invent new test cases.",
  "Rules: preserve behaviour exactly — do not change behaviour to make tests pass. Go has no JavaScript Date; represent dates as time.Time and invalid dates as a zero time.Time plus a boolean validity result where the original returns a Date. Keep exported names in Go PascalCase matching the original function name.",
].join(" ");

/**
 * Split generation (code call, then tests call). A single call cannot fit
 * big ports: the Nexus-routed reasoning model burns >64k tokens of
 * reasoning on `format` before emitting anything (verified live 08/12/2026:
 * 32k cap → 0 content; 64k cap → 0 content, 244,765 reasoning chars;
 * prompt compaction to 29k chars did not help — the reasoning load is the
 * task, not the prompt size). Splitting lets each call reason about one
 * job only. Repairs stay single-call (they reason over existing code,
 * which is bounded).
 */
export const GENERATE_CODE_SYSTEM = [
  "You port TypeScript date functions to Go. Output exactly one fenced ```go block and nothing else outside it.",
  "The block is the Go implementation. Package name must be `datefns`. Standard library only, no third-party imports.",
  "Rules: preserve behaviour exactly — do not change behaviour to make tests pass. Go has no JavaScript Date; represent dates as time.Time and invalid dates as a zero time.Time plus a boolean validity result where the original returns a Date. Keep exported names in Go PascalCase matching the original function name.",
].join(" ");

export const GENERATE_TESTS_SYSTEM = [
  "You write Go tests for a ported TypeScript date function. Output exactly one fenced ```go block and nothing else outside it.",
  "The block is the Go test file. A table test built from the TypeScript test cases given. Do not invent new test cases. Every case below must appear as a table entry, or be listed as skipped with a reason.",
  "Skip a case ONLY when it relies on a JavaScript-only feature (cross-realm instanceof, browser iframe, custom locale objects, TZDate, Intl, Symbol/Proxy) — and say so in the skip reason, naming the feature (e.g. t.Skip(\"requires a browser iframe; not applicable in Go\")). A skip without such a reason fails verification.",
  "The implementation under test lives in package `datefns`; call the ported function by its Go PascalCase name matching the original function name (e.g. `Format`, `IsValid`). Write assertions from the TypeScript test cases, not from the implementation.",
].join(" ");

function contextBlock(context: SIEContext, includeChunks: boolean): string {
  if (context.contextSource === "sie") {
    const head = includeChunks
      ? [
          "SIE context (ranked, most relevant first):",
          ...context.rankedChunks.map((c, i) => `[${i + 1}] (score ${c.score.toFixed(2)}, ${c.source})\n${c.text}`),
          "",
        ]
      : ["SIE context (extracted only — ranked chunks omitted for this call):"];
    return [
      ...head,
      `Extracted purpose: ${context.extracted.purpose}`,
      `Signature: ${context.extracted.signature}`,
      `Edge cases: ${context.extracted.edgeCases.length > 0 ? context.extracted.edgeCases.join("; ") : "(none listed)"}`,
      `Callers: ${context.callers.length > 0 ? context.callers.join(", ") : "(none in repo)"}`,
    ].join("\n");
  }
  if (context.contextSource === "none") {
    return "Context: none (without-SIE arm — TypeScript source and tests only, no retrieval, reranking, or extraction).";
  }
  return [
    "Context source: LOCAL SCAFFOLD (not SIE — SIE unavailable for this run).",
    `Extracted purpose: ${context.extracted.purpose}`,
    `Signature: ${context.extracted.signature}`,
  ].join("\n");
}

/** Code call: SIE context + TS source. No test bodies — the implementation
 *  does not need them, and they are the bulk of the prompt. */
export function buildCodePrompt(unit: FunctionUnit, context: SIEContext, source: string): string {
  return [
    `Port the TypeScript function ${unit.name} to Go.`,
    "",
    contextBlock(context, true),
    "",
    "TypeScript source:",
    "```ts",
    source,
    "```",
  ].join("\n");
}

/** Tests call: TS source + full TS test bodies (the behaviour oracle —
 *  exact expected values live here, not in the case names) + SIE extract.
 *  The generated implementation is NOT included: the tests must call the
 *  ported function by its PascalCase name, and the verifier catches any
 *  mismatch at compile time (repair loop). */
export function buildTestsPrompt(unit: FunctionUnit, context: SIEContext, source: string, tests: string): string {
  return [
    `Write the Go test file for the ported TypeScript function ${unit.name}.`,
    "",
    contextBlock(context, false),
    "",
    "TypeScript source:",
    "```ts",
    source,
    "```",
    "",
    "TypeScript tests (behaviour oracle — every case below must appear as a table entry in the Go test file, or be listed as skipped with a reason):",
    "```ts",
    tests,
    "```",
  ].join("\n");
}

export function buildGeneratePrompt(unit: FunctionUnit, context: SIEContext, source: string, tests: string): string {
  return [
    `Port the TypeScript function ${unit.name} to Go.`,
    "",
    contextBlock(context, true),
    "",
    "TypeScript source:",
    "```ts",
    source,
    "```",
    "",
    "TypeScript tests (behaviour oracle — every case below must appear as a table entry in the Go test file, or be listed as skipped with a reason):",
    "```ts",
    tests,
    "```",
  ].join("\n");
}

export function buildRepairPrompt(
  unit: FunctionUnit,
  context: SIEContext,
  source: string,
  tests: string,
  previousCode: string,
  previousTests: string,
  failureText: string,
): string {
  return [
    buildGeneratePrompt(unit, context, source, tests),
    "",
    "Your previous attempt failed verification. Fix ONLY the failure below. Do not change behaviour, do not drop test cases.",
    "",
    "Previous Go implementation:",
    "```go",
    previousCode,
    "```",
    "",
    "Previous Go tests:",
    "```go",
    previousTests,
    "```",
    "",
    "Verifier failure:",
    failureText,
  ].join("\n");
}

/** Extract the ```go blocks from a completion. */
export function parseGoBlocks(text: string): string[] {
  return [...text.matchAll(/```go\s*\n([\s\S]*?)```/g)].map((m) => m[1].trim());
}

/** Extract the two ```go blocks from a completion. Throws when the shape
 *  is wrong — a malformed generation is an error, never a silent partial. */
export function parseGoArtifact(text: string): { code: string; tests: string } {
  const blocks = parseGoBlocks(text);
  if (blocks.length < 2) {
    throw new Error(`expected two \`\`\`go blocks in completion, got ${blocks.length}`);
  }
  return { code: blocks[0], tests: blocks[1] };
}
