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
import type { LlmClient } from "./analyst/llm.js";
import { AuditLog } from "./audit.js";
import { Guard } from "./guard.js";
import { assembleContext, localScaffoldContext } from "./researcher.js";
import type { SIEClient } from "./sie/client.js";
import type { Arm, Difficulty, FunctionUnit, GoArtifact, RunResult, Verdict } from "./types.js";
import { verify } from "./verifier/index.js";

export function newRunId(): string {
  return `run-${Date.now().toString(36)}-${randomBytes(3).toString("hex")}`;
}

export interface RunDeps {
  llm: LlmClient;
  llmModel: string;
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
}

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
  const runId = audit.runId;
  audit.append("cli", "run_start", { functionName: unit.name, runId });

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
  } else if (deps.localContext) {
    context = localScaffoldContext(unit, deps.sourceDir);
    audit.append("researcher", "tool_call", {
      tool: "local-scaffold-context",
      functionName: unit.name,
      note: "SIE unavailable; AST-only scaffold, labelled local-scaffold",
    });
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
  }

  // 2. Generate.
  let artifact = await generate({ unit, context, sourceDir: deps.sourceDir }, deps.llm, deps.llmModel);
  audit.append("analyst", "llm_call", {
    functionName: unit.name,
    model: deps.llmModel,
    inputTokens: artifact.inputTokens,
    outputTokens: artifact.outputTokens,
  });

  // 3. Guarded write + verify, repair loop max 3.
  const arm = deps.arm;
  let verdict: Verdict | undefined;
  let repairsUsed = 0;
  const maxRepairs = deps.maxRepairs ?? 3;
  const tsTestText = readTestText(deps.sourceDir, unit.name);

  for (let attempt = 0; attempt <= maxRepairs; attempt++) {
    const writeCheck = guard.check({ kind: "write", path: join(deps.sandboxDir, `${unit.name}.go`) });
    audit.append("guard", "guard_decision", { action: `write ${unit.name}.go`, ...writeCheck });
    if (writeCheck.decision === "denied") throw new Error(`guard denied write: ${writeCheck.reason}`);
    if (writeCheck.decision === "needs-approval") {
      throw new Error(`write needs human approval: ${writeCheck.reason} — rerun with --approve`);
    }
    writeGoModule(deps.sandboxDir, unit.name, artifact);
    audit.append("analyst", "tool_call", { tool: "write", path: `${unit.name}.go + ${unit.name}_test.go`, attempt });

    const execCheck = guard.check({ kind: "exec", command: "go", args: ["build", "./..."] });
    audit.append("guard", "guard_decision", { action: "exec go build", ...execCheck });
    verdict = await verify(deps.sandboxDir, unit.name, {
      goBin: deps.goBin,
      arm,
      repairsUsed,
      tsTestText,
      goTestText: artifact.tests,
      goCodeText: artifact.code,
    });
    audit.append("verifier", "verdict", {
      functionName: unit.name,
      build: verdict.build,
      testsPassed: verdict.testsPassed,
      testsTotal: verdict.testsTotal,
      failingCases: verdict.failingCases,
      potemkinFindings: verdict.potemkinFindings,
      repairsUsed,
    });

    const passed =
      verdict.build === "pass" &&
      verdict.testsPassed === verdict.testsTotal &&
      verdict.testsTotal > 0 &&
      verdict.testsSkipped === verdict.skippedDocumented.length &&
      verdict.potemkinFindings.length === 0;
    if (passed) break;
    if (attempt === maxRepairs) break;
    repairsUsed = attempt + 1;
    const failureText = [
      `go build: ${verdict.build}`,
      verdict.buildLog.slice(-2000),
      `go test: ${verdict.testsPassed}/${verdict.testsTotal} passed`,
      verdict.testLog.slice(-2000),
      ...(verdict.testsSkipped > verdict.skippedDocumented.length
        ? [
            `Undocumented skipped cases (assert them, or skip with a reason naming the JavaScript-only feature that makes the case unportable, e.g. iframe/custom locale/TZDate): ${verdict.failingCases.filter((f) => f.startsWith("skipped: ")).join("; ")}`,
          ]
        : []),
      ...(verdict.potemkinFindings.length > 0 ? ["Potemkin/stub gate — fix the implementation, do not weaken the tests:", ...verdict.potemkinFindings] : []),
    ].join("\n");
    artifact = await generateRepair({ unit, context, sourceDir: deps.sourceDir }, deps.llm, deps.llmModel, artifact, failureText);
    audit.append("analyst", "llm_call", {
      functionName: unit.name,
      repair: repairsUsed,
      model: deps.llmModel,
      inputTokens: artifact.inputTokens,
      outputTokens: artifact.outputTokens,
    });
  }

  const status =
    verdict &&
    verdict.build === "pass" &&
    verdict.testsPassed === verdict.testsTotal &&
    verdict.testsTotal > 0 &&
    verdict.testsSkipped === verdict.skippedDocumented.length &&
    verdict.potemkinFindings.length === 0
      ? "pass"
      : "fail";
  audit.append("cli", "run_done", { functionName: unit.name, status, verdict });
  return { runId, functionName: unit.name, arm, status, verdict, goArtifact: artifact };
}

function readTestText(sourceDir: string, name: string): string {
  try {
    return readFileSync(join(sourceDir, name, "test.ts"), "utf-8");
  } catch {
    return "";
  }
}
