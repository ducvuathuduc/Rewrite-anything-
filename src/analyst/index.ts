/**
 * Analyst — takes the SIE context plus the TS source plus the TS tests,
 * calls the LLM once per function, and returns Go source plus Go tests.
 *
 * One function per LLM call. Repair loop lives in the runner (cli.ts):
 * on verifier failure it calls `generateRepair` with the failure text.
 * Max 3 repairs per function, enforced by the runner.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FunctionUnit, GoArtifact, SIEContext } from "../types.js";
import type { LlmClient } from "./llm.js";
import { GENERATE_SYSTEM, buildGeneratePrompt, buildRepairPrompt, parseGoArtifact } from "./prompts.js";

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
  const prompt = buildGeneratePrompt(input.unit, input.context, source, tests);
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
