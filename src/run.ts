/**
 * Run loop — migrate one function end to end:
 * context → generate → guard write → verify → repair (max 3) → verdict.
 *
 * The loop never writes to the source checkout. Every tool call, guard
 * decision, LLM call, SIE call, and verdict lands in the audit log.
 * A refused function (difficulty "ambiguous") writes zero files.
 * A function with difficulty "pending" (classification not run) stops
 * with an error — the agent does not guess difficulty.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate, generateRepair } from "./analyst/index.js";
import { EmptyCompletionError, ModelRejectedError } from "./analyst/llm.js";
import type { LlmClient } from "./analyst/llm.js";
import { AuditLog } from "./audit.js";
import type { ModelSource } from "./config.js";
import { Guard } from "./guard.js";
import { assembleContext, localScaffoldContext } from "./researcher.js";
import type { SIEClient } from "./sie/client.js";
import { NOT_REPORTED, tokenCount } from "./types.js";
import type { Arm, CaseCoverage, Difficulty, FunctionUnit, GoArtifact, RunFailure, RunResult, Verdict } from "./types.js";
import { compareCaseLists, extractGoCaseNames, extractTsCaseNames, stubGateLines, verdictPassed, verify } from "./verifier/index.js";

export function newRunId(): string {
  return `run-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

export interface RunDeps {
  llm: LlmClient;
  /** Model label for reports and A/B settings (e.g. "fireworks/nexus-auto"). */
  llmModel: string;
  /** Where the requested model id came from: "--model", the env variable,
   *  or the default. Recorded in every `llm_call` event when set. */
  modelSource?: ModelSource;
  sie: SIEClient | null;
  guard: Guard;
  audit: AuditLog;
  goBin: string;
  /** Which A/B arm this run records. "with-sie" means SIE context was
   *  requested; "without-sie" means no SIE context at all. When
   *  localContext is true the context is the labelled scaffold and the
   *  result records contextSource "local-scaffold" — it is not a SIE arm. */
  arm: Arm;
  /** When true, use the AST-only local scaffold for context instead of SIE.
   *  Every output is labelled "local-scaffold". Never the default. */
  localContext: boolean;
  /** Operator-supplied difficulty for this run only (CLI --difficulty).
   *  Recorded in the audit log as operator-override, never as SIE
   *  classification. Used for the spec-plan demo cases before the SIE
   *  classification job runs; the job overwrites plan.json when it lands. */
  difficultyOverride?: Difficulty;
  sourceDir: string;
  sandboxDir: string;
  maxRepairs?: number;
  /** One plain progress line per step. The CLI prints each line to stderr
   *  after redaction; defaults to a no-op so tests stay quiet. */
  onProgress?: (line: string) => void;
}

/** SIE calls per context assembly: retrieve, rerank, extract. */
const SIE_CONTEXT_CALLS = 3;

function writeGoModule(sandboxDir: string, functionName: string, artifact: GoArtifact): void {
  mkdirSync(sandboxDir, { recursive: true });
  const goMod = join(sandboxDir, "go.mod");
  if (!existsSync(goMod)) {
    writeFileSync(goMod, "module datefns-port\n\ngo 1.23\n");
  }
  writeFileSync(join(sandboxDir, `${functionName}.go`), artifact.code);
  writeFileSync(join(sandboxDir, `${functionName}_test.go`), artifact.tests);
}

export async function migrateFunction(unit: FunctionUnit, deps: RunDeps): Promise<RunResult> {
  const { audit, guard } = deps;
  const progress: (line: string) => void = deps.onProgress ?? (() => {});
  const runId = audit.runId;
  audit.append("cli", "run_start", { functionName: unit.name, runId });
  progress(`plan: ${unit.name} (deps: ${unit.internalDeps.join(", ") || "none"})`);

  // Refuse path: ambiguous functions are not ported. Zero files written.
  const difficulty = deps.difficultyOverride ?? unit.difficulty;
  if (deps.difficultyOverride) {
    audit.append("cli", "run_start", {
      functionName: unit.name,
      difficulty,
      difficultySource: "operator-override (not SIE classification)",
    });
  }
  if (difficulty === "ambiguous") {
    const reason = `refused: ${unit.name} classified ambiguous — behaviour cannot be pinned down from source and tests alone`;
    audit.append("analyst", "refusal", { functionName: unit.name, reason });
    audit.append("cli", "run_done", { functionName: unit.name, status: "refused" });
    progress(`refused: ${unit.name} (ambiguous)`);
    return { runId, functionName: unit.name, arm: deps.arm, status: "refused", refusalReason: reason };
  }
  if (difficulty === "pending") {
    throw new Error(
      `${unit.name}: difficulty is "pending" — run the SIE classification job first (sie-jobs/classify-253), or pass --difficulty <label> to record an operator override for this run. The agent does not guess difficulty from line count.`,
    );
  }

  // 1. Context (SIE, none for the without-SIE arm, or labelled local
  // scaffold when explicitly requested).
  let context;
  if (deps.arm === "without-sie") {
    context = {
      callers: unit.callers,
      migratedTypes: [],
      rankedChunks: [],
      extracted: { purpose: "", signature: "", edgeCases: [] },
      contextSource: "none" as const,
    };
    audit.append("researcher", "tool_call", {
      tool: "no-context",
      functionName: unit.name,
      note: "without-SIE arm: TS source and tests only, no SIE calls",
    });
    progress("context: none (without-sie)");
  } else if (deps.localContext) {
    context = localScaffoldContext(unit, deps.sourceDir);
    audit.append("researcher", "tool_call", {
      tool: "local-scaffold-context",
      functionName: unit.name,
      note: "SIE unavailable; AST-only scaffold, labelled local-scaffold",
    });
    progress("context: local-scaffold (not SIE)");
  } else {
    if (!deps.sie) throw new Error("SIE client not configured — set SIE_API_KEY or pass --local-context for the labelled scaffold");
    const netCheck = guard.check({ kind: "network", url: "https://api.superlinked.com/" });
    audit.append("guard", "guard_decision", { action: "network api.superlinked.com", ...netCheck });
    if (netCheck.decision === "denied") throw new Error(`guard denied SIE network call: ${netCheck.reason}`);
    context = await assembleContext(unit, deps.sourceDir, deps.sie, []);
    audit.append("researcher", "sie_call", {
      functionName: unit.name,
      capabilities: ["retrieve", "rerank", "extract"],
      chunks: context.rankedChunks.length,
    });
    progress(`context: SIE retrieve/rerank/extract (${SIE_CONTEXT_CALLS} calls)`);
  }

  // 2. Generate. A rejected model id stops the run before any write
  // (Requirement 3.3): the error is recorded here and propagates. An empty
  // "length" completion ends the run as "failed" with no Verifier call
  // (Requirement 3.4).
  const first = await callLlm(deps, unit.name, undefined, () =>
    generate({ unit, context, sourceDir: deps.sourceDir }, deps.llm, deps.llmModel),
  );
  if (first instanceof EmptyCompletionError) return failedRun(unit.name, deps, first, undefined);
  let artifact = first;

  // 3. Guarded write + verify, repair loop max 3.
  const arm = deps.arm;
  let verdict: Verdict | undefined;
  let repairsUsed = 0;
  const maxRepairs = deps.maxRepairs ?? 3;
  const tsTestText = readTestText(deps.sourceDir, unit.name);
  const tsSourceText = readSourceText(deps.sourceDir, unit.name);

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const writeCheck = guard.check({ kind: "write", path: join(deps.sandboxDir, `${unit.name}.go`) });
    audit.append("guard", "guard_decision", { action: `write ${unit.name}.go`, ...writeCheck });
    progress(`guard: ${writeCheck.decision} ${writeCheck.ruleId}`);
    if (writeCheck.decision === "denied") throw new Error(`guard denied write: ${writeCheck.reason}`);
    if (writeCheck.decision === "needs-approval") {
      throw new Error(`write needs human approval: ${writeCheck.reason} — rerun with --approve`);
    }
    writeGoModule(deps.sandboxDir, unit.name, artifact);
    audit.append("analyst", "tool_call", { tool: "write", path: `${unit.name}.go + ${unit.name}_test.go`, attempt });
    progress(`write: ${unit.name}.go`);
    progress(`write: ${unit.name}_test.go`);

    const execCheck = guard.check({ kind: "exec", command: "go", args: ["build", "./..."] });
    audit.append("guard", "guard_decision", { action: "exec go build", ...execCheck });
    verdict = await verify(deps.sandboxDir, unit.name, {
      goBin: deps.goBin,
      arm,
      repairsUsed,
      tsTestText,
      goTestText: artifact.tests,
      stubGate: { goCode: artifact.code, goTest: artifact.tests, tsSource: tsSourceText, tsTest: tsTestText },
    });
    audit.append("verifier", "verdict", {
      functionName: unit.name,
      build: verdict.build,
      testsPassed: verdict.testsPassed,
      testsTotal: verdict.testsTotal,
      failingCases: verdict.failingCases,
      repairsUsed,
      ...(verdict.stubGate
        ? {
            stubGate: verdict.stubGate.passed
              ? "passed"
              : { status: "failed", markerHits: verdict.stubGate.markerHits, copiedAnswers: verdict.stubGate.copiedAnswers },
          }
        : {}),
    });
    progress(`verify: go build ${verdict.build}, go test ${verdict.testsPassed}/${verdict.testsTotal}`);
    if (verdict.stubGate) progress(verdict.stubGate.passed ? "stub gate: passed" : "stub gate: failed");

    const passed = verdictPassed(verdict);
    if (passed) break;
    if (attempt === maxRepairs) break;
    repairsUsed = attempt + 1;
    const failureText = [
      `go build: ${verdict.build}`,
      verdict.buildLog.slice(-2000),
      `go test: ${verdict.testsPassed}/${verdict.testsTotal} passed`,
      verdict.testLog.slice(-2000),
      ...(verdict.stubGate && !verdict.stubGate.passed ? stubGateLines(unit.name, verdict.stubGate) : []),
    ].join("\n");
    const previous = artifact;
    progress(`repair ${repairsUsed}/${maxRepairs}`);
    const next = await callLlm(deps, unit.name, repairsUsed, () =>
      generateRepair({ unit, context, sourceDir: deps.sourceDir }, deps.llm, deps.llmModel, previous, failureText),
    );
    if (next instanceof EmptyCompletionError) return failedRun(unit.name, deps, next, repairsUsed);
    artifact = next;
  }

  const status = verdict && verdictPassed(verdict) ? "pass" : "fail";
  const caseCoverage: CaseCoverage | undefined = verdict ? coverage(tsTestText, artifact.tests) : undefined;
  audit.append("cli", "run_done", { functionName: unit.name, status, verdict, ...(caseCoverage ? { caseCoverage } : {}) });
  return { runId, functionName: unit.name, arm, status, verdict, goArtifact: artifact, ...(caseCoverage ? { caseCoverage } : {}) };
}

/** TS cases of the function against the Go cases of the final port
 *  (Requirement 3.6), from the Verifier's own case-list comparison. */
export function coverage(tsTestText: string, goTestText: string): CaseCoverage {
  const tsCases = extractTsCaseNames(tsTestText);
  return { tsTotal: tsCases.length, unported: compareCaseLists(tsCases, extractGoCaseNames(goTestText)) };
}

/** Run-report lines for the Verifier outcome: compile result, Go cases
 *  passed of ported, the Stub_Gate line when the gate ran (Requirements
 *  6.5, 6.6), the TS case total and every unported TS case by name
 *  or "none" (Requirement 3.6). A "failed" run gets its finish reason and
 *  token counts and "Verifier: not run" instead (Requirement 3.4). */
export function verifierReportLines(result: RunResult): string[] {
  const f = result.failure;
  if (result.status === "failed" && f) {
    const where = f.repair !== undefined ? ` on repair ${f.repair}` : "";
    return [
      `- Failed${where}: empty completion, finish reason ${f.finishReason}, reasoning tokens ${f.reasoningTokens}, completion tokens ${f.completionTokens}`,
      `- Verifier: not run${where}`,
    ];
  }
  const v = result.verdict;
  if (!v) return [];
  const lines = [`- Compile: ${v.build}`, `- Go test cases: ${v.testsPassed} passed of ${v.testsTotal} ported`];
  if (v.stubGate) lines.push(...stubGateLines(result.functionName, v.stubGate));
  const c = result.caseCoverage;
  if (c) {
    lines.push(`- TypeScript test cases of ${result.functionName}: ${c.tsTotal}`);
    if (c.unported.length === 0) lines.push("- Unported TypeScript cases: none");
    else lines.push(`- Unported TypeScript cases (${c.unported.length}):`, ...c.unported.map((n) => `  - ${n}`));
  }
  return lines;
}

/** Ends the run as "failed" after an empty "length" completion: the finish
 *  reason and token counts go to the audit log, no Go file is written for
 *  this attempt and the Verifier is not called (Requirement 3.4). */
function failedRun(functionName: string, deps: RunDeps, e: EmptyCompletionError, repair: number | undefined): RunResult {
  const failure: RunFailure = {
    finishReason: e.finishReason,
    reasoningTokens: e.reasoningTokens,
    completionTokens: e.completionTokens,
    inputTokens: e.inputTokens,
    ...(e.requestedModel !== undefined ? { requestedModel: e.requestedModel } : {}),
    ...(e.providerModel !== undefined ? { providerModel: e.providerModel } : {}),
    ...(repair !== undefined ? { repair } : {}),
    error: e.message,
  };
  deps.audit.append("cli", "run_done", {
    functionName,
    status: "failed",
    finishReason: failure.finishReason,
    reasoningTokens: failure.reasoningTokens,
    completionTokens: failure.completionTokens,
    verifier: "not run",
    ...(repair !== undefined ? { repair } : {}),
  });
  return { runId: deps.audit.runId, functionName, arm: deps.arm, status: "failed", failure };
}

/** One LLM call plus its `llm_call` audit event. Every event records the
 *  model id requested (Requirement 3.2) apart from the name the provider
 *  returned, and the input and output tokens, "not reported" when the
 *  provider omitted them (Requirement 3.5). A ModelRejectedError is written
 *  to the audit log (redacted by AuditLog.append), then rethrown so the run
 *  stops with no Go file. An EmptyCompletionError is written with its
 *  finish reason and token counts and returned, so the caller can end the
 *  run as "failed". */
async function callLlm(
  deps: RunDeps,
  functionName: string,
  repair: number | undefined,
  call: () => Promise<GoArtifact>,
): Promise<GoArtifact | EmptyCompletionError> {
  const base: Record<string, unknown> = { functionName, ...(repair !== undefined ? { repair } : {}), model: deps.llmModel };
  if (deps.modelSource) base.modelSource = deps.modelSource;
  let artifact: GoArtifact;
  try {
    deps.onProgress?.(`generate: ${deps.llmModel} ...`);
    artifact = await call();
  } catch (e) {
    if (e instanceof ModelRejectedError) {
      deps.audit.append("analyst", "llm_call", {
        ...base,
        requestedModel: e.modelId,
        providerModel: NOT_REPORTED,
        inputTokens: NOT_REPORTED,
        outputTokens: NOT_REPORTED,
        status: "model rejected",
        error: e.message,
      });
      deps.audit.append("cli", "run_done", { functionName, status: "failed", reason: "model rejected", requestedModel: e.modelId, error: e.message });
    }
    if (e instanceof EmptyCompletionError) {
      deps.audit.append("analyst", "llm_call", {
        ...base,
        requestedModel: e.requestedModel ?? deps.llmModel,
        providerModel: e.providerModel ?? NOT_REPORTED,
        inputTokens: e.inputTokens,
        outputTokens: e.completionTokens,
        status: "empty completion",
        finishReason: e.finishReason,
        reasoningTokens: e.reasoningTokens,
        completionTokens: e.completionTokens,
        error: e.message,
      });
      deps.onProgress?.(`generate: empty completion (finish reason ${e.finishReason})`);
      return e;
    }
    throw e;
  }
  deps.audit.append("analyst", "llm_call", {
    ...base,
    requestedModel: artifact.requestedModel ?? deps.llmModel,
    providerModel: artifact.providerModel ?? NOT_REPORTED,
    inputTokens: tokenCount(artifact.inputTokens),
    outputTokens: tokenCount(artifact.outputTokens),
  });
  deps.onProgress?.(`generate: done (${tokenCount(artifact.inputTokens)}/${tokenCount(artifact.outputTokens)} tokens)`);
  return artifact;
}

function readTestText(sourceDir: string, name: string): string {
  try {
    return readFileSync(join(sourceDir, name, "test.ts"), "utf-8");
  } catch {
    return "";
  }
}

function readSourceText(sourceDir: string, name: string): string {
  try {
    return readFileSync(join(sourceDir, name, "index.ts"), "utf-8");
  } catch {
    return "";
  }
}
