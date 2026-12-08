/**
 * Composite difficulty signal — the fallback when the SIE classifier
 * cannot separate difficulties.
 *
 * Verified live 08/12/2026: the full 248-function classify job returned
 * 247 "medium" and 1 "ambiguous" (endOfToday, 0.48 vs next 0.41 — a
 * near-tie, i.e. noise, not separation). The classifier's labels are kept
 * in plan.json exactly as returned (honest record of what the model said);
 * this composite is a SEPARATE, explicitly-labelled heuristic, used only
 * for (a) migration ordering — which function to port next — and (b)
 * ranking refuse candidates for Case 3. It makes no claim to be a
 * classifier verdict.
 *
 * Difficulty comes from plan metrics only (deterministic, no LLM/SIE call):
 *   hard:    sourceLines >= 200 OR internalDeps >= 5 OR testLines >= 500
 *   medium:  internalDeps >= 1 OR sourceLines >= 50 OR testLines >= 100
 *   trivial: otherwise
 *
 * Ambiguity signals are read from the TS source text (heuristic — a human
 * judgment aid):
 *   "clock"         — behaviour depends on the current time: Date.now(),
 *                     or a no-argument new Date() (the call that reads "now").
 *   "lenient-parse" — free-form input parsing whose acceptance set cannot
 *                     be pinned down from the source: the function is
 *                     parse/parseISO/parseJSON/isMatch, or its source
 *                     mentions "lenient".
 *   "locale"        — output depends on locale data: the source references
 *                     a locale (options.locale, locale.*, or a locale import).
 * Ambiguity score = number of distinct signal classes (0–3). Candidates
 * rank by score, then sourceLines (bigger surface = more to get wrong).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { FunctionUnit, MigrationPlan } from "../types.js";

export type AmbiguitySignal = "clock" | "lenient-parse" | "locale";

export type CompositeDifficulty = "trivial" | "medium" | "hard" | "ambiguous";

export interface CompositeRow {
  functionName: string;
  difficulty: CompositeDifficulty;
  ambiguitySignals: AmbiguitySignal[];
  ambiguityScore: number;
  sourceLines: number;
  internalDeps: number;
  testLines: number;
}

export function compositeDifficulty(unit: FunctionUnit): CompositeDifficulty {
  if (unit.sourceLines >= 200 || unit.internalDeps.length >= 5 || unit.testLines >= 500) return "hard";
  if (unit.internalDeps.length >= 1 || unit.sourceLines >= 50 || unit.testLines >= 100) return "medium";
  return "trivial";
}

const LENIENT_PARSE_NAMES = new Set(["parse", "parseISO", "parseJSON", "isMatch"]);

/** Which ambiguity signals a function's source text shows. */
export function ambiguitySignals(name: string, source: string): AmbiguitySignal[] {
  const signals: AmbiguitySignal[] = [];
  if (/Date\.now\s*\(/.test(source) || /new Date\(\s*\)/.test(source)) signals.push("clock");
  if (LENIENT_PARSE_NAMES.has(name) || /lenient/i.test(source)) signals.push("lenient-parse");
  if (/options\?\.locale|options\.locale|\blocale\.[a-zA-Z]|from\s+["'][^"']*locale[^"']*["']/.test(source)) signals.push("locale");
  return signals;
}

/** Build one composite row per function in the plan. */
export function buildCompositeRows(plan: MigrationPlan, sourceDir: string): CompositeRow[] {
  return plan.functions.map((unit) => {
    let source = "";
    try {
      source = readFileSync(join(sourceDir, unit.name, "index.ts"), "utf-8");
    } catch {
      source = "";
    }
    const signals = ambiguitySignals(unit.name, source);
    return {
      functionName: unit.name,
      difficulty: compositeDifficulty(unit),
      ambiguitySignals: signals,
      ambiguityScore: signals.length,
      sourceLines: unit.sourceLines,
      internalDeps: unit.internalDeps.length,
      testLines: unit.testLines,
    };
  });
}

/** Refuse candidates, best first: most ambiguity signals, then largest
 *  source surface. Only functions with at least one signal rank. */
export function rankRefuseCandidates(rows: CompositeRow[]): CompositeRow[] {
  return rows
    .filter((r) => r.ambiguityScore > 0)
    .sort((a, b) => b.ambiguityScore - a.ambiguityScore || b.sourceLines - a.sourceLines);
}

export function countComposite(rows: CompositeRow[]): Record<CompositeDifficulty, number> {
  const counts: Record<CompositeDifficulty, number> = { trivial: 0, medium: 0, hard: 0, ambiguous: 0 };
  for (const r of rows) counts[r.difficulty] = (counts[r.difficulty] ?? 0) + 1;
  return counts;
}
