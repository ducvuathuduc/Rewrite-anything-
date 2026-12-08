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

export function buildGeneratePrompt(unit: FunctionUnit, context: SIEContext, source: string, tests: string): string {
  const contextBlock =
    context.contextSource === "sie"
      ? [
          "SIE context (ranked, most relevant first):",
          ...context.rankedChunks.map((c, i) => `[${i + 1}] (score ${c.score.toFixed(2)}, ${c.source})\n${c.text}`),
          "",
          `Extracted purpose: ${context.extracted.purpose}`,
          `Signature: ${context.extracted.signature}`,
          `Edge cases: ${context.extracted.edgeCases.length > 0 ? context.extracted.edgeCases.join("; ") : "(none listed)"}`,
          `Callers: ${context.callers.length > 0 ? context.callers.join(", ") : "(none in repo)"}`,
        ].join("\n")
      : context.contextSource === "none"
        ? "Context: none (without-SIE arm — TypeScript source and tests only, no retrieval, reranking, or extraction)."
        : [
            "Context source: LOCAL SCAFFOLD (not SIE — SIE unavailable for this run).",
            `Extracted purpose: ${context.extracted.purpose}`,
            `Signature: ${context.extracted.signature}`,
          ].join("\n");

  return [
    `Port the TypeScript function ${unit.name} to Go.`,
    "",
    contextBlock,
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

/** Extract the two ```go blocks from a completion. Throws when the shape
 *  is wrong — a malformed generation is an error, never a silent partial. */
export function parseGoArtifact(text: string): { code: string; tests: string } {
  const blocks = [...text.matchAll(/```go\s*\n([\s\S]*?)```/g)].map((m) => m[1].trim());
  if (blocks.length < 2) {
    throw new Error(`expected two \`\`\`go blocks in completion, got ${blocks.length}`);
  }
  return { code: blocks[0], tests: blocks[1] };
}
