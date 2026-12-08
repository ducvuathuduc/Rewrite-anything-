/**
 * Case_3_Selector (Requirement 4): picks the function the demo refuses in
 * Case 3, honestly and deterministically.
 *
 * The pick comes from the Composite_Signal heuristic in ./composite.ts,
 * never from the SIE classifier: the stored 248-function classify job
 * returned 247 "medium" and 1 "ambiguous", so it cannot separate refuse
 * candidates. The stored classifier label and score are attached next to
 * the heuristic result for the record and are never reconciled with it.
 *
 * Pure: reads the plan, the source files (via buildCompositeRows) and the
 * already-stored classify results passed in. No network, no SIE call, no
 * randomness, no clock.
 */
import type { Difficulty, MigrationPlan } from "../types.js";
import { buildCompositeRows, type AmbiguitySignal, type CompositeRow } from "./composite.js";

export const CASE3_SOURCE_COMPOSITE = "Composite_Signal heuristic" as const;
export const CASE3_SOURCE_OVERRIDE = "operator override" as const;
export const NOT_AVAILABLE = "not available" as const;

export interface Case3Selection {
  functionName: string;
  ambiguityScore: number; // 0..3
  ambiguitySignals: AmbiguitySignal[]; // subset of "clock" | "lenient-parse" | "locale"
  sourceLines: number;
  source: "Composite_Signal heuristic" | "operator override";
  overrideValue?: Difficulty; // present only for operator override
  sieClassifierLabel: Difficulty | "not available";
  sieClassifierScore: number | "not available";
}

export interface Case3Skipped {
  skipped: true;
  reason: string;
}

export interface StoredClassifyResult {
  functionName: string;
  label: Difficulty;
  confidence: number;
}

/** Keep rows with ambiguity score >= 1, ranked by score desc, then source
 *  lines desc, remaining ties in plan order (the rows' input order). */
export function rankCase3Candidates(rows: ReadonlyArray<CompositeRow>): CompositeRow[] {
  return rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => row.ambiguityScore >= 1)
    .sort(
      (a, b) =>
        b.row.ambiguityScore - a.row.ambiguityScore ||
        b.row.sourceLines - a.row.sourceLines ||
        a.index - b.index,
    )
    .map(({ row }) => row);
}

/** Select the Case 3 function from composite rows already built. Split out
 *  from selectCase3 so the ranking can be tested without source files. */
export function selectCase3FromRows(
  rows: ReadonlyArray<CompositeRow>,
  classifyResults: ReadonlyArray<StoredClassifyResult>,
  override?: Difficulty,
): Case3Selection | Case3Skipped {
  const ranked = rankCase3Candidates(rows);
  if (ranked.length === 0 && override === undefined) {
    return {
      skipped: true,
      reason:
        "no refuse candidate exists: no plan function has a Composite_Signal ambiguity score of 1 or more, and no --difficulty override was given",
    };
  }
  // With an override and no ranked candidate, fall back to the first plan
  // function (plan order) so the override still has a target.
  const pick = ranked[0] ?? rows[0];
  if (pick === undefined) {
    return { skipped: true, reason: "no refuse candidate exists: the plan has no functions" };
  }

  // First stored entry for the function wins; absent means "not available".
  // The stored values are copied as-is and never reconciled with the
  // composite result.
  const stored = classifyResults.find((r) => r.functionName === pick.functionName);

  const selection: Case3Selection = {
    functionName: pick.functionName,
    ambiguityScore: pick.ambiguityScore,
    ambiguitySignals: [...pick.ambiguitySignals],
    sourceLines: pick.sourceLines,
    source: override === undefined ? CASE3_SOURCE_COMPOSITE : CASE3_SOURCE_OVERRIDE,
    sieClassifierLabel: stored ? stored.label : NOT_AVAILABLE,
    sieClassifierScore: stored ? stored.confidence : NOT_AVAILABLE,
  };
  if (override !== undefined) selection.overrideValue = override;
  return selection;
}

/** Requirement 4.1, 4.2, 4.3, 4.6, 4.7, 4.8. */
export function selectCase3(
  plan: MigrationPlan,
  sourceDir: string,
  classifyResults: ReadonlyArray<StoredClassifyResult>,
  override?: Difficulty,
): Case3Selection | Case3Skipped {
  return selectCase3FromRows(buildCompositeRows(plan, sourceDir), classifyResults, override);
}

export function isCase3Skipped(result: Case3Selection | Case3Skipped): result is Case3Skipped {
  return "skipped" in result && result.skipped === true;
}

/** Refusal reason for the Audit_Log (Requirement 4.5). Names the Case 3
 *  source. Mentions the SIE classifier only when its stored label for the
 *  function is "ambiguous". */
export function refusalReason(selection: Case3Selection): string {
  const signals = selection.ambiguitySignals.length > 0 ? selection.ambiguitySignals.join(", ") : "none";
  const parts: string[] = [];
  if (selection.source === CASE3_SOURCE_OVERRIDE) {
    parts.push(
      `refused ${selection.functionName}: Case 3 source is "${CASE3_SOURCE_OVERRIDE}" (--difficulty ${selection.overrideValue ?? "unspecified"})`,
    );
  } else {
    parts.push(`refused ${selection.functionName}: Case 3 source is "${CASE3_SOURCE_COMPOSITE}"`);
  }
  parts.push(`Composite_Signal ambiguity score ${selection.ambiguityScore} (signals: ${signals}), ${selection.sourceLines} source lines`);
  if (selection.sieClassifierLabel === "ambiguous") {
    const score =
      typeof selection.sieClassifierScore === "number" ? selection.sieClassifierScore.toFixed(2) : NOT_AVAILABLE;
    parts.push(`the stored SIE classifier label is also "ambiguous" (score ${score})`);
  }
  return parts.join("; ");
}
