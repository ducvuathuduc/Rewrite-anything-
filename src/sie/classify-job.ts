/**
 * SIE classification job — labels every function in the plan as
 * trivial / medium / hard / ambiguous.
 *
 * This module PREPARES the job (function list + prompts + result schema)
 * and RUNS it when a live SIEClient exists. It never calls SIE itself.
 * With no SIE key on the machine, `runClassifyJob` throws the client's
 * typed SIEError and writes nothing — the job files under
 * sie-jobs/classify-253/ are the runnable artefact for when the key lands.
 *
 * Case 3 rule (spec plan): the refuse case comes from this classifier's
 * ambiguous tail, not from hand-picking. `pickRefuseCandidate` returns the
 * highest-confidence ambiguous function.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import type { ClassifyRequest, ClassifyResponse, SIEClient } from "./client.js";
import type { Difficulty, FunctionUnit, MigrationPlan } from "../types.js";

export const CLASSIFY_LABELS: Record<Exclude<Difficulty, "pending">, string> = {
  trivial:
    "Pure logic, no internal dependencies, small surface. A direct port with no judgement calls.",
  medium:
    "Some internal dependencies or moderate size. Port is mechanical once the dependencies are ported or stubbed.",
  hard:
    "Many internal dependencies, large surface, or tricky semantics (locale data, format tokens, calendar math). Port is doable but needs care and may partially pass.",
  ambiguous:
    "Behaviour cannot be pinned down from the source and tests alone (lenient parsing, locale-dependent rules, underspecified edge cases). A port would be a guess. The agent should refuse, not guess.",
};

export const ClassifyResultSchema = z.object({
  label: z.enum(["trivial", "medium", "hard", "ambiguous"]),
  reason: z.string().min(1),
  confidence: z.number().min(0).max(1),
});

export interface ClassifyJobItem {
  functionName: string;
  request: ClassifyRequest;
  /** The classification prompt: labels + input. The SIE classifier is a
   *  small zero-shot model, not a chat LLM — the "prompt" is the label set
   *  plus the function text. */
  prompt: string;
}

export function buildClassifyPrompt(unit: FunctionUnit, source: string, testSummary: string): string {
  const labels = Object.entries(CLASSIFY_LABELS)
    .map(([label, def]) => `- ${label}: ${def}`)
    .join("\n");
  return [
    "Classify the difficulty of porting this TypeScript function to Go.",
    "",
    "Labels:",
    labels,
    "",
    `Function: ${unit.name}`,
    `Source lines: ${unit.sourceLines}, test lines: ${unit.testLines}`,
    `Internal dependencies: ${unit.internalDeps.length > 0 ? unit.internalDeps.join(", ") : "(none)"}`,
    "",
    "Source:",
    source,
    "",
    "Test summary:",
    testSummary,
  ].join("\n");
}

export function summarizeTests(testText: string, maxChars = 2000): string {
  const lines = testText.split("\n").filter((l) => l.trim() !== "");
  const cases = lines.filter((l) => /\b(it|test|describe)\s*\(/.test(l)).slice(0, 20);
  const head = cases.length > 0 ? cases.join("\n") : lines.slice(0, 20).join("\n");
  return head.slice(0, maxChars);
}

export function buildClassifyJob(plan: MigrationPlan, sourceDir: string): ClassifyJobItem[] {
  return plan.functions.map((unit) => {
    const source = readFileSync(join(sourceDir, unit.name, "index.ts"), "utf-8");
    let testText = "";
    try {
      testText = readFileSync(join(sourceDir, unit.name, "test.ts"), "utf-8");
    } catch {
      testText = "(no test file)";
    }
    const request: ClassifyRequest = {
      functionName: unit.name,
      source,
      testSummary: summarizeTests(testText),
      sourceLines: unit.sourceLines,
      internalDeps: unit.internalDeps,
    };
    return { functionName: unit.name, request, prompt: buildClassifyPrompt(unit, source, request.testSummary) };
  });
}

/** Runs the job against a live SIE client. Writes one JSONL line per
 *  function to outFile and returns the parsed, schema-validated results.
 *  Throws the client's SIEError when SIE is unavailable — nothing partial
 *  is written as if it were a classification. */
export async function runClassifyJob(
  items: ClassifyJobItem[],
  client: SIEClient,
  outFile: string,
): Promise<{ functionName: string; result: ClassifyResponse }[]> {
  const results: { functionName: string; result: ClassifyResponse }[] = [];
  const lines: string[] = [];
  for (const item of items) {
    const raw = await client.classify(item.request);
    const result = ClassifyResultSchema.parse(raw);
    results.push({ functionName: item.functionName, result });
    lines.push(JSON.stringify({ functionName: item.functionName, ...result }));
  }
  writeFileSync(outFile, lines.join("\n") + "\n");
  return results;
}

/** The refuse candidate: highest-confidence ambiguous function. Returns
 *  null when nothing classified ambiguous — then Case 3 has no candidate
 *  and the demo must say so, not invent one. */
export function pickRefuseCandidate(
  results: { functionName: string; result: ClassifyResponse }[],
): { functionName: string; result: ClassifyResponse } | null {
  const ambiguous = results
    .filter((r) => r.result.label === "ambiguous")
    .sort((a, b) => b.result.confidence - a.result.confidence);
  return ambiguous[0] ?? null;
}

export function countByLabel(results: { result: ClassifyResponse }[]): Record<string, number> {
  const counts: Record<string, number> = { trivial: 0, medium: 0, hard: 0, ambiguous: 0 };
  for (const r of results) counts[r.result.label] = (counts[r.result.label] ?? 0) + 1;
  return counts;
}
