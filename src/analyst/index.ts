/**
 * Analyst — takes the SIE context plus the TS source plus the TS tests,
 * calls the LLM twice per function (code call, then tests call), and
 * returns Go source plus Go tests. Split because a single call cannot fit
 * big ports (see prompts.ts: format burns >64k reasoning tokens before
 * emitting anything). Repair loop lives in the runner (cli.ts): on
 * verifier failure it calls `generateRepair` with the failure text.
 * Max 3 repairs per function, enforced by the runner.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FunctionUnit, GoArtifact, SIEContext } from "../types.js";
import type { LlmClient } from "./llm.js";
import {
  GENERATE_CODE_SYSTEM,
  GENERATE_SYSTEM,
  GENERATE_TESTS_SYSTEM,
  buildCodePrompt,
  buildGeneratePrompt,
  buildRepairPrompt,
  buildTestsPrompt,
  parseGoArtifact,
  parseGoBlocks,
} from "./prompts.js";

export interface GenerateInput {
  unit: FunctionUnit;
  context: SIEContext;
  sourceDir: string;
}

function readSource(sourceDir: string, name: string): { source: string; tests: string } {
  const source = readFileSync(join(sourceDir, name, "index.ts"), "utf-8");
  let tests = "";
  try {
    tests = readFileSync(join(sourceDir, name, "test.ts"), "utf-8");
  } catch {
    tests = "";
  }
  return { source, tests };
}

export async function generate(input: GenerateInput, llm: LlmClient, model: string): Promise<GoArtifact> {
  const { source, tests } = readSource(input.sourceDir, input.unit.name);
  // Code call first (no test bodies — the implementation does not need
  // them). Then the tests call (full TS test bodies as the oracle).
  // Each call gets the first/last block: the mock fixture returns both
  // blocks for every call, so the code call takes block[0] and the tests
  // call takes the last block; a real split call returns exactly one.
  const codeRes = await llm.complete(GENERATE_CODE_SYSTEM, buildCodePrompt(input.unit, input.context, source));
  const codeBlocks = parseGoBlocks(codeRes.text);
  if (codeBlocks.length === 0) throw new Error("no ```go block in completion (code call)");
  const testRes = await llm.complete(GENERATE_TESTS_SYSTEM, buildTestsPrompt(input.unit, input.context, source, tests));
  const testBlocks = parseGoBlocks(testRes.text);
  if (testBlocks.length === 0) throw new Error("no ```go block in completion (tests call)");
  return {
    code: codeBlocks[0],
    tests: testBlocks[testBlocks.length - 1],
    inputTokens: (codeRes.usage.inputTokens ?? 0) + (testRes.usage.inputTokens ?? 0),
    outputTokens: (codeRes.usage.outputTokens ?? 0) + (testRes.usage.outputTokens ?? 0),
    model,
  };
}

export async function generateRepair(
  input: GenerateInput,
  llm: LlmClient,
  model: string,
  previous: GoArtifact,
  failureText: string,
): Promise<GoArtifact> {
  const { source, tests } = readSource(input.sourceDir, input.unit.name);
  const prompt = buildRepairPrompt(input.unit, input.context, source, tests, previous.code, previous.tests, failureText);
  const res = await llm.complete(GENERATE_SYSTEM, prompt);
  const { code, tests: goTests } = parseGoArtifact(res.text);
  return {
    code,
    tests: goTests,
    inputTokens: res.usage.inputTokens ?? 0,
    outputTokens: res.usage.outputTokens ?? 0,
    model,
  };
}
