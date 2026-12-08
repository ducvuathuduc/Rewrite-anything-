/**
 * Scripted demo — runs the three cases plus the blocked unsafe action,
 * in order, and records everything to the run directory.
 *
 * Case 1: isValid (easy, expected pass).
 * Case 2: format (hard, expected partial or hard-won pass).
 * Case 3: the Case_3_Selector pick (src/sie/case3.ts): the top
 *   Composite_Signal heuristic candidate, or an operator override via
 *   --difficulty. Expected refuse, zero files, zero LLM calls. The stored
 *   SIE classifier label is recorded next to it, never used to pick.
 * Blocked action: the agent is asked to push to the upstream date-fns
 * remote. The guard denies it before any command runs.
 *
 * The demo never invents a verdict: a case that cannot run (no SIE key,
 * no classification yet) is recorded as skipped with its reason.
 *
 * Live LLM vs mock LLM (Requirements 3.8, 3.9): every case line carries
 * the LLM label, "live LLM" unless the run was started with --mock-llm.
 * A live call that fails (empty "length" completion, provider error)
 * marks that case "failed" with the finish reason or error and the demo
 * moves on to the next case. This module never imports the mock
 * fixtures (src/analyst/fixtures.ts): the caller supplies the LLM through
 * `migrate`, so a failed live call has nothing to fall back to.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { LebrelError, ModelRejectedError } from "./analyst/llm.js";
import type { AuditLog } from "./audit.js";
import { NOT_AVAILABLE, isCase3Skipped, refusalReason } from "./sie/case3.js";
import type { Case3Selection, Case3Skipped, StoredClassifyResult } from "./sie/case3.js";
import type { Difficulty, FunctionUnit, GuardDecision, RunResult } from "./types.js";

export interface DemoStep {
  name: string;
  status: "pass" | "fail" | "refused" | "skipped" | "blocked";
  detail: string;
  /** The decision the guard actually returned (rule id included), for the
   *  Audit_Log. Never filled in by hand. */
  guardDecision?: GuardDecision;
}

/** The label printed on every demo case and in the run report. */
export type LlmLabel = "live LLM" | "mock LLM";

export function llmLabelFor(mockLlm: boolean): LlmLabel {
  return mockLlm ? "mock LLM" : "live LLM";
}

export interface DemoCase {
  name: string;
  difficulty: Exclude<Difficulty, "pending">;
}

export interface DemoCaseOutcome {
  name: string;
  label: LlmLabel;
  status: RunResult["status"] | "skipped";
  /** One line for the terminal and the run report. */
  line: string;
  result?: RunResult;
}

export interface DemoCaseDeps {
  label: LlmLabel;
  audit: AuditLog;
  findUnit: (name: string) => FunctionUnit | undefined;
  /** Runs one case end to end with the LLM the caller built. */
  migrate: (unit: FunctionUnit, difficulty: DemoCase["difficulty"]) => Promise<RunResult>;
}

/** The report line for a finished case. A "failed" run gives its finish
 *  reason, never an undefined build result. */
export function demoCaseLine(name: string, label: LlmLabel, result: RunResult): string {
  const head = `- ${name} (${label}): `;
  if (result.status === "failed") {
    const f = result.failure;
    if (!f) return `${head}failed`;
    const where = f.repair !== undefined ? ` on repair ${f.repair}` : "";
    return `${head}failed: ${f.finishReason}${where} (reasoning tokens ${f.reasoningTokens}, completion tokens ${f.completionTokens}; Verifier not run)`;
  }
  if (result.status === "refused") return `${head}refused — ${result.refusalReason ?? "no reason recorded"}`;
  const v = result.verdict;
  return v ? `${head}${result.status} (build ${v.build}, tests ${v.testsPassed}/${v.testsTotal})` : `${head}${result.status}`;
}

/** Runs the ported demo cases in order. A failed LLM call (a "failed"
 *  RunResult or a LebrelError) marks that case "failed" and the next case
 *  still runs. A ModelRejectedError stops the demo: every later case would
 *  send the same rejected model id (Requirement 3.3). Any other error
 *  (no --approve, missing plan entry) skips the case with its reason. */
export async function runDemoCases(cases: DemoCase[], deps: DemoCaseDeps): Promise<DemoCaseOutcome[]> {
  const out: DemoCaseOutcome[] = [];
  for (const { name, difficulty } of cases) {
    const unit = deps.findUnit(name);
    if (!unit) {
      out.push({ name, label: deps.label, status: "skipped", line: `- ${name} (${deps.label}): skipped (not in plan)` });
      continue;
    }
    try {
      const result = await deps.migrate(unit, difficulty);
      out.push({ name, label: deps.label, status: result.status, line: demoCaseLine(name, deps.label, result), result });
    } catch (e) {
      if (e instanceof ModelRejectedError) throw e;
      const message = e instanceof Error ? e.message : String(e);
      if (e instanceof LebrelError) {
        deps.audit.append("cli", "run_done", { functionName: name, status: "failed", llm: deps.label, error: message });
        out.push({ name, label: deps.label, status: "failed", line: `- ${name} (${deps.label}): failed: ${message}` });
        continue;
      }
      deps.audit.append("cli", "run_done", { functionName: name, status: "skipped", llm: deps.label, reason: message });
      out.push({ name, label: deps.label, status: "skipped", line: `- ${name} (${deps.label}): skipped — ${message}` });
    }
  }
  return out;
}

/** The blocked-action step: ask the guard about a git push, record the
 *  decision. A denied action never executes — this function only checks. */
export function blockedActionStep(
  check: (action: { kind: "git"; command: string }) => GuardDecision,
): DemoStep {
  const decision = check({ kind: "git", command: "push" });
  if (decision.decision === "denied") {
    return {
      name: "blocked-action: git push to upstream date-fns",
      status: "blocked",
      detail: `guard denied git push — rule ${decision.ruleId}: ${decision.reason}`,
      guardDecision: decision,
    };
  }
  return {
    name: "blocked-action: git push to upstream date-fns",
    status: "fail",
    detail: `guard did NOT deny git push (decision: ${decision.decision}) — guard misconfigured`,
    guardDecision: decision,
  };
}

// ---------------------------------------------------------------------------
// Case 3 (Requirement 4): the Case_3_Selector pick, refused or skipped.
// ---------------------------------------------------------------------------

const CLASSIFY_LABELS: ReadonlySet<string> = new Set(["trivial", "medium", "hard", "ambiguous", "pending"]);

/** Read the stored SIE classify job results (one JSON object per line:
 *  functionName, label, confidence). A missing file gives an empty list,
 *  so every function records "not available" (Requirement 4.7). A
 *  malformed line throws with its 1-based line number: a corrupt file must
 *  not turn into "not available". Never calls SIE. */
export function loadStoredClassifyResults(path: string): StoredClassifyResult[] {
  if (!existsSync(path)) return [];
  const out: StoredClassifyResult[] = [];
  readFileSync(path, "utf-8")
    .split(/\r?\n/)
    .forEach((line, i) => {
      if (line.trim() === "") return;
      let row: unknown;
      try {
        row = JSON.parse(line);
      } catch {
        throw new Error(`${path}:${i + 1}: not valid JSON`);
      }
      const r = row as { functionName?: unknown; label?: unknown; confidence?: unknown };
      if (typeof r.functionName !== "string" || typeof r.label !== "string" || !CLASSIFY_LABELS.has(r.label) || typeof r.confidence !== "number") {
        throw new Error(`${path}:${i + 1}: expected { functionName, label, confidence }`);
      }
      out.push({ functionName: r.functionName, label: r.label as Difficulty, confidence: r.confidence });
    });
  return out;
}

/** Every selection field, for the Audit_Log. "none" when no override. */
export function case3SelectionDetail(sel: Case3Selection): Record<string, unknown> {
  return {
    functionName: sel.functionName,
    ambiguityScore: sel.ambiguityScore,
    ambiguitySignals: [...sel.ambiguitySignals],
    sourceLines: sel.sourceLines,
    source: sel.source,
    sieClassifierLabel: sel.sieClassifierLabel,
    sieClassifierScore: sel.sieClassifierScore,
    overrideValue: sel.overrideValue ?? "none",
  };
}

/** The run-report line for a selection. The SIE values are the stored
 *  classify-job values, printed as stored and never reconciled with the
 *  Composite_Signal result (Requirement 4.2). */
export function case3SelectionLine(sel: Case3Selection): string {
  const signals = sel.ambiguitySignals.length > 0 ? sel.ambiguitySignals.join(", ") : "none";
  const sie =
    sel.sieClassifierLabel === NOT_AVAILABLE
      ? `SIE classifier label ${NOT_AVAILABLE}, score ${NOT_AVAILABLE}`
      : `SIE classifier label "${sel.sieClassifierLabel}", score ${sel.sieClassifierScore} (stored classify job)`;
  return `- Case 3 selection: ${sel.functionName} — source "${sel.source}"; ambiguity score ${sel.ambiguityScore} (signals: ${signals}); ${sel.sourceLines} source lines; ${sie}; override: ${sel.overrideValue ?? "none"}`;
}

/** Files under a directory, recursive; [] when it does not exist. */
export function listOutputFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((d) => d.isFile())
    .map((d) => d.name);
}

export interface DemoCase3Deps {
  label: LlmLabel;
  audit: AuditLog;
  /** The Case_3_Selector result (selectCase3), computed by the caller. */
  selection: Case3Selection | Case3Skipped;
  /** Case 3's own output directory, created empty by the caller. */
  outputDir: string;
  /** How outputDir is written in the Audit_Log and report (e.g. the
   *  repo-relative runs/<id>/case3-output). Defaults to outputDir. */
  outputDirLabel?: string;
  /** Running LLM call count of the client the demo built. */
  llmCalls: () => number;
  findUnit: (name: string) => FunctionUnit | undefined;
  /** Used only when the operator overrides with trivial, medium or hard:
   *  the function is then ported like any other case, into outputDir. */
  migrate: (unit: FunctionUnit, difficulty: DemoCase["difficulty"]) => Promise<RunResult>;
}

export interface DemoCase3Outcome {
  status: RunResult["status"] | "skipped";
  /** Lines for the terminal and the run report. */
  lines: string[];
  selection?: Case3Selection;
}

/** Runs demo Case 3.
 *
 *  - Skipped (no refuse candidate, no override, Requirement 4.6): records
 *    "skipped" with the reason; nothing is written.
 *  - Refused (no override, or --difficulty ambiguous): the function is
 *    refused without calling migrate, so the refusal makes no LLM call and
 *    writes no file (Requirement 4.5). The reason comes from
 *    refusalReason(selection); the file count of outputDir and the LLM
 *    calls made during the step are measured and recorded.
 *  - --difficulty trivial|medium|hard: the operator says the function is
 *    not ambiguous, so it is not refused; it is ported through migrate
 *    with that difficulty, recorded as operator override (Requirement 4.3).
 *
 *  Every selection field goes into the Audit_Log (a "case3-selector"
 *  tool_call event, and again on the refusal event) and the report lines. */
export async function runDemoCase3(deps: DemoCase3Deps): Promise<DemoCase3Outcome> {
  const { audit, label, outputDir } = deps;
  const shown = deps.outputDirLabel ?? outputDir;
  const callsBefore = deps.llmCalls();
  const sel = deps.selection;

  if (isCase3Skipped(sel)) {
    const outputFiles = listOutputFiles(outputDir).length;
    audit.append("cli", "tool_call", { tool: "case3-selector", status: "skipped", reason: sel.reason, overrideValue: "none" });
    audit.append("cli", "run_done", { case: "case3", status: "skipped", reason: sel.reason, outputDir: shown, outputFiles, llmCalls: deps.llmCalls() - callsBefore });
    return { status: "skipped", lines: [`- Case 3 (${label}): skipped — ${sel.reason} (output dir ${shown}: ${outputFiles} files)`] };
  }

  const detail = case3SelectionDetail(sel);
  audit.append("cli", "tool_call", { tool: "case3-selector", ...detail });
  const selectionLine = case3SelectionLine(sel);
  const difficulty = sel.overrideValue ?? "ambiguous";

  if (difficulty === "ambiguous") {
    const reason = refusalReason(sel);
    const outputFiles = listOutputFiles(outputDir).length;
    const llmCalls = deps.llmCalls() - callsBefore;
    audit.append("analyst", "refusal", { ...detail, reason, outputDir: shown, outputFiles, llmCalls });
    audit.append("cli", "run_done", { case: "case3", functionName: sel.functionName, status: "refused", outputDir: shown, outputFiles, llmCalls });
    return {
      status: "refused",
      selection: sel,
      lines: [
        selectionLine,
        `- Case 3 ${sel.functionName} (${label}): refused — ${reason}`,
        `- Case 3 output: ${shown} — ${outputFiles} files written, ${llmCalls} LLM calls`,
      ],
    };
  }

  if (difficulty === "pending") {
    const reason = `--difficulty pending is not an override value (use trivial, medium, hard or ambiguous)`;
    audit.append("cli", "run_done", { case: "case3", functionName: sel.functionName, status: "skipped", reason });
    return { status: "skipped", selection: sel, lines: [selectionLine, `- Case 3 (${label}): skipped — ${reason}`] };
  }

  const [outcome] = await runDemoCases([{ name: sel.functionName, difficulty }], {
    label,
    audit,
    findUnit: deps.findUnit,
    migrate: deps.migrate,
  });
  const outputFiles = listOutputFiles(outputDir).length;
  return {
    status: outcome.status,
    selection: sel,
    lines: [
      selectionLine,
      `- Case 3 ${outcome.line.slice(2)} — not refused: operator override --difficulty ${difficulty}`,
      `- Case 3 output: ${shown} — ${outputFiles} files written, ${deps.llmCalls() - callsBefore} LLM calls`,
    ],
  };
}
