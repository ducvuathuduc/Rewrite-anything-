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
import { tokenCount } from "../types.js";
import type { LlmClient, LlmResponse } from "./llm.js";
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
  return toArtifact(res, model);
}

/** `model` is the runner's label; the artifact records the provider-returned
 *  name when there is one, and keeps the requested id separately. A count
 *  the provider omitted is "not reported", never 0 (Requirement 3.5).
 *  ModelRejectedError and EmptyCompletionError from the client propagate
 *  unchanged. */
function toArtifact(res: LlmResponse, model: string): GoArtifact {
  const { code, tests: goTests } = parseGoArtifact(res.text);
  return {
    code,
    tests: goTests,
    inputTokens: tokenCount(res.usage.inputTokens),
    outputTokens: tokenCount(res.usage.outputTokens),
    model: res.providerModel ?? model,
    requestedModel: res.requestedModel ?? model,
    ...(res.providerModel !== undefined ? { providerModel: res.providerModel } : {}),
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
  return toArtifact(res, model);
}
