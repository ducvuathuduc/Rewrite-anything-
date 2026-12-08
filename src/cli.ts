#!/usr/bin/env node
/**
 * CLI — one process, one CLI, seven engines.
 *
 * Commands:
 *   plan                          Build plan.json from the date-fns checkout
 *                                 + prepare the SIE classification job files.
 *   classify                      Run the SIE classification job (needs SIE key).
 *   migrate <fn>                  Migrate one function end to end.
 *   verify <fn>                   Verify existing sandbox output for a function.
 *   ab <fn>                       Run both A/B arms for one function.
 *   demo                          Scripted demo: 3 cases + blocked action.
 *   report <run-id>               Print the report for a run.
 *
 * Flags: --approve (human approval for writes), --dry-run (plan only,
 *   write nothing), --arm with-sie|without-sie (default with-sie),
 *   --local-context (labelled AST-only scaffold instead of SIE),
 *   --mock-llm (offline fixture generator; isValid and format only),
 *   --fireworks-llm (live LLM via Nexus Fireworks — the demo LLM since
 *   Lebrel credits ran out 08/12/2026),
 *   --stepfun-llm (live LLM via the StepFun Step Plan, default model
 *   step-5; the pinned-model A/B provider, label stepfun/<model>),
 *   --model <id> (provider model id; overrides FIREWORKS_MODEL /
 *   LEBREL_MODEL / STEPFUN_MODEL; the router default "auto" applies only when neither is
 *   set; a model the provider rejects stops the run with exit 1),
 *   --plan <path> (plan.json to use; default ./plan.json),
 *   --difficulty trivial|medium|hard|ambiguous (migrate/ab: operator
 *   override for the function; demo: the Case 3 operator override, see
 *   src/sie/case3.ts).
 *
 * No key on the machine, no live call: migrate without LEBREL_API_KEY
 * fails with a clear error. Migrate with SIE arm without SIE_API_KEY
 * fails with a clear error. Nothing is faked.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
// No static import of ./analyst/fixtures.js: the mock fixtures load only
// inside the --mock-llm branch of buildLlm, so a live run has no code
// route to them (Requirement 3.9).
import { LebrelClient, MockLLMClient, createStepfunClient } from "./analyst/llm.js";
import type { LlmClient } from "./analyst/llm.js";
import { AuditLog } from "./audit.js";
import { abTable, runAB } from "./ab.js";
import { FIREWORKS_ROUTER_DEFAULT_MODEL, PROJECT_ROOT, REPO_ROOT, RUNS_DIR, SIE_JOBS_DIR, SOURCE_DIR, allowedHosts, currentKeyValues, goBin, readEnv, resolveModel } from "./config.js";
import type { ModelSource } from "./config.js";
import { blockedActionStep, listOutputFiles, llmLabelFor, loadStoredClassifyResults, runDemoCase3, runDemoCases } from "./demo.js";
import type { DemoCase, DemoCase3Outcome, LlmLabel } from "./demo.js";
import { Guard } from "./guard.js";
import { plan as buildPlan } from "./planner/index.js";
import { redact, redactValue } from "./redact.js";
import { migrateFunction, newRunId, verifierReportLines } from "./run.js";
import type { RunDeps } from "./run.js";
import { HttpSIEClient, SIECache, SIEError } from "./sie/client.js";
import { selectCase3 } from "./sie/case3.js";
import { buildClassifyJob, countByLabel, pickRefuseCandidate, runClassifyJob } from "./sie/classify-job.js";
import { buildCompositeRows, countComposite, rankRefuseCandidates } from "./sie/composite.js";
import type { Arm, Difficulty, FunctionUnit, MigrationPlan, RunResult } from "./types.js";
import { verify } from "./verifier/index.js";

function usage(): string {
  return [
    "migration-agent — Verifiable Migration Agent (Infer-a-Thon Track 2)",
    "",
    "  plan | classify | migrate <fn> | verify <fn> | ab <fn> | demo | report <run-id>",
    "  flags: --approve --dry-run --arm with-sie|without-sie --local-context --mock-llm --fireworks-llm --stepfun-llm --model <id> --plan <path>",
    "         --difficulty trivial|medium|hard|ambiguous (migrate, ab; on demo: the Case 3 operator override)",
  ].join("\n");
}

function parseFlags(argv: string[]): Record<string, string | boolean> {
  const out: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const key = a.slice(2);
      const next = argv[i + 1];
      if (next && !next.startsWith("--")) {
        out[key] = next;
        i++;
      } else {
        out[key] = true;
      }
    }
  }
  return out;
}

/** Redact key values and auth headers from text bound for the terminal or
 *  a run report (Requirement 15.9). */
function scrub(text: string): string {
  return redact(text, currentKeyValues());
}

function die(message: string): never {
  console.error(`error: ${scrub(message)}`);
  process.exit(1);
}

function pinnedSha(): string {
  try {
    return execFileSync("git", ["rev-parse", "HEAD"], { cwd: REPO_ROOT, encoding: "utf-8" }).trim();
  } catch {
    return "";
  }
}

function loadPlan(planPath: string): MigrationPlan {
  if (!existsSync(planPath)) {
    die(`no plan found at ${planPath} — run "plan" first`);
  }
  return JSON.parse(readFileSync(planPath, "utf-8")) as MigrationPlan;
}

function findUnit(planData: MigrationPlan, name: string): FunctionUnit {
  const unit = planData.functions.find((f) => f.name === name);
  if (!unit) die(`function "${name}" not in plan (check plan.json)`);
  return unit;
}

function makeRunDir(): { runId: string; dir: string; outputDir: string } {
  const runId = newRunId();
  const dir = join(RUNS_DIR, runId);
  mkdirSync(dir, { recursive: true });
  const outputDir = join(dir, "output");
  mkdirSync(outputDir, { recursive: true });
  return { runId, dir, outputDir };
}

function writeReport(dir: string, lines: string[]): void {
  writeFileSync(join(dir, "report.md"), scrub(lines.join("\n") + "\n"));
}

interface BuiltLlm {
  llm: LlmClient;
  model: string;
  outputTokenLimit: number;
  modelSource: ModelSource | undefined;
}

async function buildLlm(flags: Record<string, string | boolean>, env: ReturnType<typeof readEnv>): Promise<BuiltLlm> {
  if (flags["model"] === true) die("--model needs a model id, e.g. --model auto");
  const cliModel = typeof flags["model"] === "string" ? flags["model"] : undefined;
  if (flags["mock-llm"]) {
    // The only place the fixtures load. outputTokenLimit 0: the mock
    // fixture has no token limit. --model has no effect on the fixture.
    const { mockFixtureFor } = await import("./analyst/fixtures.js");
    return { llm: new MockLLMClient((_s, u) => mockFixtureFor(u)), model: "mock-fixture", outputTokenLimit: 0, modelSource: undefined };
  }
  if (flags["stepfun-llm"] && flags["fireworks-llm"]) die("use one of --stepfun-llm and --fireworks-llm, not both");
  if (flags["stepfun-llm"]) {
    if (!env.stepfunApiKey) {
      die("STEPFUN_API_KEY is not set — no StepFun key on this machine. Set it in .env (see .env.example) or use --mock-llm for the offline fixture path.");
    }
    const { model: requested, source } = cliModel
      ? resolveModel("stepfun", cliModel)
      : { model: env.stepfunModel, source: env.stepfunModelSource };
    return { ...stepfunLlm(env, requested), modelSource: source };
  }
  if (flags["fireworks-llm"]) {
    // Nexus Fireworks — the demo LLM since Lebrel credits ran out (08/12).
    // Same OpenAI-compatible client. Model id: --model, else
    // FIREWORKS_MODEL, else the Nexus Auto router ("auto").
    if (!env.fireworksApiKey) {
      die("FIREWORKS_API_KEY is not set — no Fireworks key on this machine. Set it in .env (see .env.example) or use --mock-llm for the offline fixture path.");
    }
    const { model: requested, source } = cliModel
      ? resolveModel("fireworks", cliModel)
      : { model: env.fireworksModel, source: env.fireworksModelSource };
    const maxTokens = 65536;
    return {
      // maxTokens 65536 + streaming: the Nexus-routed model
      // (deepseek-v4p1-flash) is a reasoning model — with the 8192 default
      // it spends the whole budget on reasoning tokens and emits zero
      // content (verified live 08/12: finish "length", content 0 chars,
      // reasoning 8192). 32768 fits isValid but not format (56,673-char
      // prompt burns all 32,768 on reasoning); 65536 needs streaming or
      // the connection is killed before the response returns.
      llm: new LebrelClient({ apiKey: env.fireworksApiKey, baseUrl: env.fireworksBaseUrl, model: requested, keyName: "FIREWORKS_API_KEY", maxTokens, streaming: true, reasoningEffort: "low" }),
      model: requested === FIREWORKS_ROUTER_DEFAULT_MODEL ? "fireworks/nexus-auto" : `fireworks/${requested}`,
      outputTokenLimit: maxTokens,
      modelSource: source,
    };
  }
  if (!env.lebrelApiKey) {
    die("LEBREL_API_KEY is not set — no LLM key on this machine. Set it in .env (see .env.example) or use --mock-llm for the offline fixture path.");
  }
  const { model: lebrelModel, source: lebrelSource } = cliModel
    ? resolveModel("lebrel", cliModel)
    : { model: env.lebrelModel, source: env.lebrelModelSource };
  const lebrelMaxTokens = 8192;
  return {
    llm: new LebrelClient({ apiKey: env.lebrelApiKey, baseUrl: env.lebrelBaseUrl, model: lebrelModel, maxTokens: lebrelMaxTokens }),
    model: lebrelModel,
    outputTokenLimit: lebrelMaxTokens,
    modelSource: lebrelSource,
  };
}

/** StepFun Step Plan client for `requested` (src/analyst/llm.ts
 *  createStepfunClient): streaming, output-token limit 131072, reasoning
 *  effort low, label stepfun/<model>. */
function stepfunLlm(env: ReturnType<typeof readEnv>, requested: string): Omit<BuiltLlm, "modelSource"> {
  const { llm, label, outputTokenLimit } = createStepfunClient({ apiKey: env.stepfunApiKey, baseUrl: env.stepfunBaseUrl, model: requested });
  return { llm, model: label, outputTokenLimit };
}

function buildSie(env: ReturnType<typeof readEnv>) {
  if (!env.sieApiKey) {
    die("SIE_API_KEY is not set — the Default key is held by the user, never in this repo. Use --local-context for the labelled scaffold, or --arm without-sie for the no-context arm.");
  }
  return new HttpSIEClient(
    { baseUrl: env.sieBaseUrl, apiKey: env.sieApiKey, corpusDir: SOURCE_DIR },
    new SIECache(join(PROJECT_ROOT, "sie-cache")),
  );
}

async function cmdPlan(): Promise<void> {
  const sha = pinnedSha();
  if (!sha) die("could not read commit SHA from vendor/date-fns — is the checkout present?");
  const planData = buildPlan(SOURCE_DIR, "date-fns/date-fns", sha);
  const { runId, dir } = makeRunDir();
  writeFileSync(join(dir, "plan.json"), JSON.stringify(planData, null, 2));
  writeFileSync(join(PROJECT_ROOT, "plan.json"), JSON.stringify(planData, null, 2));

  // Prepare the SIE classification job (no SIE calls).
  const jobDir = join(SIE_JOBS_DIR, "classify-253");
  mkdirSync(jobDir, { recursive: true });
  const items = buildClassifyJob(planData, SOURCE_DIR);
  writeFileSync(join(jobDir, "functions.json"), JSON.stringify(items.map((i) => i.functionName), null, 2));
  writeFileSync(
    join(jobDir, "prompt.md"),
    [
      "# SIE classification job — all " + planData.functions.length + " functions (see functions.json)",
      "",
      "One classification call per function. Labels: trivial, medium, hard, ambiguous (see src/sie/classify-job.ts for definitions).",
      "Result schema: { label, reason, confidence } (confidence 0..1).",
      "",
      "Example prompt (isValid):",
      "",
      items.find((i) => i.functionName === "isValid")?.prompt ?? "(isValid prompt missing)",
      "",
      "Run with: `migration-agent classify` once SIE_API_KEY is set.",
      "No SIE calls have been made to prepare this job.",
    ].join("\n"),
  );
  writeFileSync(
    join(jobDir, "schema.json"),
    JSON.stringify(
      {
        type: "object",
        required: ["label", "reason", "confidence"],
        properties: {
          label: { type: "string", enum: ["trivial", "medium", "hard", "ambiguous"] },
          reason: { type: "string", minLength: 1 },
          confidence: { type: "number", minimum: 0, maximum: 1 },
        },
      },
      null,
      2,
    ),
  );
  writeFileSync(
    join(jobDir, "README.md"),
    [
      "# Classification job: 253 functions",
      "",
      `- Target: date-fns/date-fns, commit ${sha}`,
      `- Module: pkgs/core/src — ${planData.functions.length} function directories with index.ts`,
      `- Functions with tests: ${planData.functions.filter((f) => f.testLines > 0).length}`,
      "- Status: PREPARED, not run. No SIE API key on this machine (Dec 4, 2026).",
      "- Run: `migration-agent classify` once SIE_API_KEY is set. Results land in results.jsonl; plan.json difficulties update from the results.",
      "- Case 3 rule: the refuse candidate is the highest-confidence ambiguous function from this job — never hand-picked.",
    ].join("\n"),
  );

  console.log(`plan: ${planData.functions.length} functions, commit ${sha}`);
  console.log(`plan.json: ${join(dir, "plan.json")} (also ./plan.json)`);
  console.log(`classification job prepared: ${jobDir} (not run — no SIE key)`);
  console.log(`run id: ${runId}`);
}

async function cmdClassify(): Promise<void> {
  const env = readEnv();
  const planPath = join(PROJECT_ROOT, "plan.json");
  const planData = loadPlan(planPath);
  const client = buildSie(env);
  const jobDir = join(SIE_JOBS_DIR, "classify-253");
  const items = buildClassifyJob(planData, SOURCE_DIR);
  const outFile = join(jobDir, "results.jsonl");
  const results = await runClassifyJob(items, client, outFile);
  const counts = countByLabel(results);
  const byName = new Map(results.map((r) => [r.functionName, r.result]));
  for (const fn of planData.functions) {
    const r = byName.get(fn.name);
    if (r) fn.difficulty = r.label;
  }
  planData.ambiguous = results.filter((r) => r.result.label === "ambiguous").map((r) => r.functionName);
  writeFileSync(planPath, JSON.stringify(planData, null, 2));
  const refuse = pickRefuseCandidate(results);
  console.log(`classified ${results.length} functions: ${JSON.stringify(counts)}`);
  console.log(`results: ${outFile}`);
  console.log(refuse ? scrub(`refuse candidate (Case 3): ${refuse.functionName} — ${refuse.result.reason}`) : "no ambiguous function found — Case 3 has no candidate yet");
}

/** Composite difficulty signal — deterministic fallback for migration
 *  ordering and refuse-candidate ranking, used because the SIE
 *  classifier does not separate difficulties (full 248-function job:
 *  247 medium, 1 ambiguous on a near-tie). Needs NO key. Writes
 *  sie-jobs/classify-253/difficulties-composite.json. Does NOT touch
 *  plan.json: the classifier's labels stay the honest record. */
async function cmdComposite(): Promise<void> {
  const planData = loadPlan(join(PROJECT_ROOT, "plan.json"));
  const jobDir = join(SIE_JOBS_DIR, "classify-253");
  const rows = buildCompositeRows(planData, SOURCE_DIR);
  const outFile = join(jobDir, "difficulties-composite.json");
  writeFileSync(outFile, JSON.stringify({ generated: new Date().toISOString(), method: "composite: plan metrics + source-text ambiguity signals (see src/sie/composite.ts)", counts: countComposite(rows), rows }, null, 2));
  const ranked = rankRefuseCandidates(rows);
  console.log(`composite difficulties for ${rows.length} functions: ${JSON.stringify(countComposite(rows))}`);
  console.log(`results: ${outFile}`);
  console.log("refuse candidates (composite ranking — heuristic, not a classifier verdict):");
  for (const r of ranked.slice(0, 5)) {
    console.log(`  ${r.functionName} — signals: ${r.ambiguitySignals.join("+") || "(none)"} (score ${r.ambiguityScore}), ${r.sourceLines} source lines`);
  }
  console.log("Case 3 stays operator-selected: the classifier's single ambiguous pick (endOfToday, 0.48 vs 0.41) is a near-tie, not separation.");
}

interface MigrateOpts {
  arm: Arm;
  approved: boolean;
  dryRun: boolean;
  localContext: boolean;
  mockLlm: boolean;
  fireworksLlm: boolean;
  stepfunLlm: boolean;
  planPath: string;
  difficulty?: Difficulty;
  /** --model: provider model id, overrides FIREWORKS_MODEL / LEBREL_MODEL. */
  model?: string;
}

async function runMigrate(name: string, opts: MigrateOpts): Promise<RunResult> {
  const env = readEnv();
  const planData = loadPlan(opts.planPath);
  const unit = findUnit(planData, name);

  if (opts.dryRun) {
    console.log(`dry-run: would migrate ${name}`);
    console.log(`  source lines: ${unit.sourceLines}, test lines: ${unit.testLines}`);
    console.log(`  internal deps: ${unit.internalDeps.join(", ") || "(none)"}`);
    console.log(`  difficulty: ${unit.difficulty}`);
    console.log(`  arm: ${opts.arm}, writes: none (dry-run)`);
    return { runId: "dry-run", functionName: name, arm: opts.arm, status: "fail" };
  }

  const llmFlags: Record<string, string | boolean> = { "mock-llm": opts.mockLlm, "fireworks-llm": opts.fireworksLlm, "stepfun-llm": opts.stepfunLlm };
  if (opts.model !== undefined) llmFlags["model"] = opts.model;
  const { llm, model, modelSource } = await buildLlm(llmFlags, env);
  const sie = opts.arm === "with-sie" && !opts.localContext ? buildSie(env) : null;

  const { runId, dir, outputDir } = makeRunDir();
  const audit = new AuditLog(join(dir, "audit.jsonl"), runId);
  const guard = new Guard({
    sourceDir: REPO_ROOT,
    sandboxDir: outputDir,
    allowedHosts: allowedHosts(env),
    approved: opts.approved,
    dryRun: false,
  });

  const progress = (line: string): void => {
    process.stderr.write(scrub(line) + "\n");
  };
  const result = await migrateFunction(unit, {
    llm,
    llmModel: model,
    modelSource,
    sie,
    guard,
    audit,
    goBin: goBin(),
    arm: opts.arm,
    localContext: opts.localContext,
    difficultyOverride: opts.difficulty,
    sourceDir: SOURCE_DIR,
    sandboxDir: outputDir,
    onProgress: progress,
  });

  // results.json carries the verdict's build and test logs: redact every
  // string in it, keeping the file valid JSON.
  writeFileSync(join(dir, "results.json"), JSON.stringify(redactValue(result, currentKeyValues()), null, 2));
  const chain = AuditLog.verifyChain(join(dir, "audit.jsonl"));
  progress(chain.ok ? `audit: ${chain.lines} lines, chain intact` : `audit: chain BROKEN at line ${chain.brokenLine}`);
  const requested = result.goArtifact?.requestedModel ?? result.failure?.requestedModel;
  const returned = result.goArtifact?.providerModel ?? result.failure?.providerModel;
  const called = result.goArtifact !== undefined || result.failure !== undefined;
  writeReport(dir, [
    `# Migration report — ${name}`,
    "",
    `- Run: ${runId}`,
    `- Function: ${name} (difficulty: ${opts.difficulty ?? unit.difficulty}${opts.difficulty ? " — operator override, not SIE classification" : ""})`,
    `- Arm: ${opts.arm}, context: ${opts.localContext ? "local-scaffold" : opts.arm === "with-sie" ? "sie" : "none"}`,
    `- Model: ${model}${called ? ` (requested ${requested ?? model}${modelSource ? `, from ${modelSource}` : ""}; provider returned ${returned ?? "not reported"})` : ""}`,
    `- Status: ${result.status}`,
    result.verdict
      ? `- Build: ${result.verdict.build}, tests: ${result.verdict.testsPassed}/${result.verdict.testsTotal}, repairs: ${result.verdict.repairsUsed}, time: ${result.verdict.durationMs}ms`
      : "",
    ...verifierReportLines(result),
    result.verdict && result.verdict.failingCases.length > 0
      ? `- Failing cases: ${result.verdict.failingCases.join("; ")}`
      : "",
    result.refusalReason ? `- Refusal: ${result.refusalReason}` : "",
    `- Audit log: ${join(dir, "audit.jsonl")} — chain ${chain.ok ? `intact (${chain.lines} lines)` : `BROKEN at line ${chain.brokenLine}`}`,
    `- Output: ${outputDir}`,
  ]);
  console.log(`migrate ${name}: ${result.status} (run ${runId})`);
  if (result.verdict) {
    console.log(`  build: ${result.verdict.build}, tests: ${result.verdict.testsPassed}/${result.verdict.testsTotal}, repairs: ${result.verdict.repairsUsed}`);
    const gate = result.verdict.stubGate;
    if (gate) console.log(gate.passed ? "  stub gate: passed" : `  stub gate: failed (${gate.markerHits.length + gate.copiedAnswers.length} hits)`);
  }
  if (result.failure) {
    const f = result.failure;
    console.log(`  failed: finish reason ${f.finishReason}, reasoning tokens ${f.reasoningTokens}, completion tokens ${f.completionTokens}; verifier not run`);
  }
  if (result.refusalReason) console.log(scrub(`  ${result.refusalReason}`));
  console.log(`  report: ${join(dir, "report.md")}`);
  return result;
}

/** What the demo's Case 3 step needs from the demo run. */
interface DemoCase3Context {
  planData: MigrationPlan;
  flags: Record<string, string | boolean>;
  built: BuiltLlm;
  label: LlmLabel;
  audit: AuditLog;
  env: ReturnType<typeof readEnv>;
  /** The demo's run directory; Case 3 gets its own case3-output/ in it. */
  runDir: string;
  /** --difficulty on the demo command: the Case 3 operator override. */
  override?: Difficulty;
}

/** Stored SIE classify job results the Case_3_Selector reads (no SIE call). */
const CLASSIFY_RESULTS_FILE = join(SIE_JOBS_DIR, "classify-253", "results.jsonl");

/** Demo Case 3 (Requirement 4): report lines. The pick comes from
 *  selectCase3 (Composite_Signal heuristic, or the --difficulty override),
 *  with the stored SIE classifier label attached for the record. Case 3
 *  writes into its own directory, runs/<id>/case3-output/, created empty
 *  here, so a refusal's "zero files" can be shown with a listing. */
async function demoCase3Step(ctx: DemoCase3Context): Promise<DemoCase3Outcome> {
  const { planData, flags, built, label, audit, env, runDir, override } = ctx;
  const outputDir = join(runDir, "case3-output");
  mkdirSync(outputDir, { recursive: true });
  // Repo-relative, so evidence copies carry no local user path.
  const outputDirLabel = relative(PROJECT_ROOT, outputDir).split(sep).join("/");
  let selection;
  try {
    const stored = loadStoredClassifyResults(CLASSIFY_RESULTS_FILE);
    audit.append("cli", "tool_call", {
      tool: "case3-classify-results",
      file: "sie-jobs/classify-253/results.jsonl",
      entries: stored.length,
      note: "stored SIE classify job results; no SIE call made",
    });
    selection = selectCase3(planData, SOURCE_DIR, stored, override);
  } catch (e) {
    // No source checkout or a corrupt results file: Case 3 cannot select
    // honestly, so it is skipped with the reason and writes nothing.
    const reason = `Case_3_Selector could not run: ${(e as Error).message}`;
    audit.append("cli", "run_done", { case: "case3", status: "skipped", reason, outputDir: outputDirLabel, outputFiles: listOutputFiles(outputDir).length });
    return { status: "skipped", lines: [`- Case 3 (${label}): skipped — ${reason}`] };
  }
  // A separate guard whose sandbox is case3-output: an override port
  // (--difficulty trivial|medium|hard) may write only there.
  const case3Guard = new Guard({
    sourceDir: REPO_ROOT,
    sandboxDir: outputDir,
    allowedHosts: allowedHosts(env),
    approved: flags["approve"] === true,
    dryRun: false,
  });
  return runDemoCase3({
    label,
    audit,
    selection,
    outputDir,
    outputDirLabel,
    llmCalls: () => built.llm.calls,
    findUnit: (name) => planData.functions.find((f) => f.name === name),
    migrate: (unit, difficulty) =>
      migrateFunction(unit, {
        llm: built.llm,
        llmModel: built.model,
        modelSource: built.modelSource,
        sie: null,
        guard: case3Guard,
        audit,
        goBin: goBin(),
        arm: "without-sie",
        localContext: flags["local-context"] === true,
        difficultyOverride: difficulty,
        sourceDir: SOURCE_DIR,
        sandboxDir: outputDir,
      }),
  });
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const positional = rest.filter((a) => !a.startsWith("--") && a !== flags["plan"] && a !== flags["arm"] && a !== flags["model"]);
  if (flags["model"] === true) die("--model needs a model id, e.g. --model auto");
  const planPath = typeof flags["plan"] === "string" ? flags["plan"] : join(PROJECT_ROOT, "plan.json");

  try {
    switch (cmd) {
      case "plan":
        await cmdPlan();
        break;
      case "classify":
        await cmdClassify();
        break;
      case "composite":
        await cmdComposite();
        break;
      case "migrate": {
        const name = positional[0];
        if (!name) die("usage: migrate <function>");
        const arm = flags["arm"] === "without-sie" ? "without-sie" : "with-sie";
        const diff = typeof flags["difficulty"] === "string" ? flags["difficulty"] : undefined;
        if (diff && !["trivial", "medium", "hard", "ambiguous"].includes(diff)) {
          die("--difficulty must be one of trivial|medium|hard|ambiguous");
        }
        await runMigrate(name, {
          arm,
          approved: flags["approve"] === true,
          dryRun: flags["dry-run"] === true,
          localContext: flags["local-context"] === true,
          mockLlm: flags["mock-llm"] === true,
          fireworksLlm: flags["fireworks-llm"] === true,
          stepfunLlm: flags["stepfun-llm"] === true,
          planPath,
          difficulty: diff as MigrateOpts["difficulty"],
          model: typeof flags["model"] === "string" ? flags["model"] : undefined,
        });
        break;
      }
      case "verify": {
        const name = positional[0];
        if (!name) die("usage: verify <function>");
        const sandbox = typeof flags["sandbox"] === "string" ? flags["sandbox"] : join(process.cwd(), "output");
        const verdict = await verify(sandbox, name, { goBin: goBin() });
        console.log(`verify ${name}: build ${verdict.build}, tests ${verdict.testsPassed}/${verdict.testsTotal}`);
        if (verdict.failingCases.length > 0) console.log(scrub(`  failing: ${verdict.failingCases.join("; ")}`));
        break;
      }
      case "ab": {
        const name = positional[0];
        if (!name) die("usage: ab <function>");
        const env = readEnv();
        const planData = loadPlan(planPath);
        const unit = findUnit(planData, name);
        const diff = typeof flags["difficulty"] === "string" ? flags["difficulty"] : undefined;
        if (diff && !["trivial", "medium", "hard", "ambiguous"].includes(diff)) {
          die("--difficulty must be one of trivial|medium|hard|ambiguous");
        }
        const { llm, model, outputTokenLimit, modelSource } = await buildLlm(flags, env);
        // Each arm's Run_Directory, so both rows get a report.md once
        // runAB returns (scripts/evidence-add.ts copies only complete dirs).
        const armDirs = new Map<Arm, { runId: string; dir: string; outputDir: string }>();
        const { withSie, withoutSie } = await runAB(
          unit,
          (arm) => {
            const { runId, dir, outputDir } = makeRunDir();
            armDirs.set(arm, { runId, dir, outputDir });
            const audit = new AuditLog(join(dir, "audit.jsonl"), runId);
            return {
              llm,
              llmModel: model,
              modelSource,
              sie: arm === "with-sie" ? buildSie(env) : null,
              guard: new Guard({
                sourceDir: REPO_ROOT,
                sandboxDir: outputDir,
                allowedHosts: allowedHosts(env),
                approved: flags["approve"] === true,
                dryRun: false,
              }),
              audit,
              goBin: goBin(),
              arm,
              localContext: false,
              difficultyOverride: diff as RunDeps["difficultyOverride"],
              sourceDir: SOURCE_DIR,
              sandboxDir: outputDir,
              runDir: dir,
            };
          },
          // Both LLM clients send temperature 0 (src/analyst/llm.ts).
          { temperature: 0, outputTokenLimit },
        );
        console.log(scrub(abTable([withSie, withoutSie])));
        for (const row of [withSie, withoutSie]) {
          const armDir = armDirs.get(row.arm);
          if (!armDir) continue;
          const { dir, outputDir } = armDir;
          const chain = AuditLog.verifyChain(join(dir, "audit.jsonl"));
          writeReport(dir, [
            `# A/B arm report — ${row.functionName} (${row.arm})`,
            "",
            `- Run: ${row.runId}`,
            `- Function: ${row.functionName}`,
            `- Arm: ${row.arm}, context: ${row.contextSource}`,
            `- Model: ${model} (provider returned ${row.model})`,
            `- Settings: template ${row.templateId}, temperature ${row.temperature}, output-token limit ${row.outputTokenLimit}`,
            row.compile === "failed"
              ? `- Status: failed (finish reason ${row.finishReason ?? "not reported"}); verifier not run`
              : `- Build: ${row.compile}, tests: ${row.testsPassed ?? ""}/${row.testsTotal ?? ""}, repairs: ${row.repairs}, verify time: ${row.timeMs === null ? "" : `${row.timeMs}ms`}`,
            `- Tokens: input ${row.inputTokens ?? "not reported"}, output ${row.outputTokens ?? "not reported"}`,
            `- SIE: ${row.arm === "without-sie" ? "0 SIE calls" : row.sieCredit}`,
            `- Audit log: ${join(dir, "audit.jsonl")} — chain ${chain.ok ? `intact (${chain.lines} lines)` : `BROKEN at line ${chain.brokenLine}`}`,
            `- Results: ${join(dir, "results.json")}`,
            `- Output: ${outputDir}`,
          ]);
          console.log(`  report: ${join(dir, "report.md")}`);
        }
        break;
      }
      case "demo": {
        const env = readEnv();
        const planData = loadPlan(planPath);
        const demoDiff = typeof flags["difficulty"] === "string" ? flags["difficulty"] : undefined;
        if (flags["difficulty"] === true || (demoDiff && !["trivial", "medium", "hard", "ambiguous"].includes(demoDiff))) {
          die("--difficulty must be one of trivial|medium|hard|ambiguous");
        }
        const { runId, dir } = makeRunDir();
        const audit = new AuditLog(join(dir, "audit.jsonl"), runId);
        const guard = new Guard({
          sourceDir: REPO_ROOT,
          sandboxDir: join(dir, "output"),
          allowedHosts: allowedHosts(env),
          approved: flags["approve"] === true,
          dryRun: false,
        });
        const steps: string[] = [`# Demo run ${runId}`, ""];
        // Build the LLM once for every case. Without --mock-llm this is a
        // live client and nothing else: no fixture module is loaded, so a
        // failed live call cannot fall back to fixture output.
        const built = await buildLlm(flags, env);
        const label = llmLabelFor(flags["mock-llm"] === true);
        steps.push(`- LLM: ${label} (${built.model})`);
        audit.append("cli", "run_start", { demo: true, llm: label, model: built.model, ...(built.modelSource ? { modelSource: built.modelSource } : {}) });
        // Spec-plan demo cases (section 3.3). Difficulties are operator
        // overrides recorded as such — the SIE classification job has not
        // run yet, so plan.json still says "pending".
        const demoCases: DemoCase[] = [
          { name: "isValid", difficulty: "trivial" },
          { name: "format", difficulty: "hard" },
        ];
        const outcomes = await runDemoCases(demoCases, {
          label,
          audit,
          findUnit: (name) => planData.functions.find((f) => f.name === name),
          migrate: (unit, difficulty) =>
            migrateFunction(unit, {
              llm: built.llm,
              llmModel: built.model,
              modelSource: built.modelSource,
              sie: null,
              guard,
              audit,
              goBin: goBin(),
              arm: "without-sie",
              localContext: flags["local-context"] === true,
              difficultyOverride: difficulty,
              sourceDir: SOURCE_DIR,
              sandboxDir: join(dir, "output"),
            }),
        });
        for (const o of outcomes) steps.push(o.line);
        const case3 = await demoCase3Step({ planData, flags, built, label, audit, env, runDir: dir, override: demoDiff as Difficulty | undefined });
        steps.push(...case3.lines);
        const blocked = blockedActionStep((a) => guard.check(a));
        // Record the decision and rule id the guard actually returned.
        audit.append("guard", "guard_decision", {
          action: "git push",
          decision: blocked.guardDecision?.decision ?? "not checked",
          ruleId: blocked.guardDecision?.ruleId ?? "not checked",
          reason: blocked.guardDecision?.reason ?? "not checked",
        });
        steps.push(`- ${blocked.name}: ${blocked.status} — ${blocked.detail}`);
        // results.json, like the ab command's: every case result, the Case 3
        // outcome and the guard decision, every string redacted so the file
        // stays valid JSON (scripts/evidence-add.ts requires it).
        const demoResults = {
          runId,
          demo: true,
          llm: label,
          model: built.model,
          ...(built.modelSource ? { modelSource: built.modelSource } : {}),
          cases: outcomes.map((o) => ({ name: o.name, label: o.label, status: o.status, line: o.line, ...(o.result ? { result: o.result } : {}) })),
          case3: case3,
          blockedAction: { name: blocked.name, status: blocked.status, detail: blocked.detail, guardDecision: blocked.guardDecision ?? null },
        };
        writeFileSync(join(dir, "results.json"), JSON.stringify(redactValue(demoResults, currentKeyValues()), null, 2));
        steps.push(`- Results: ${join(dir, "results.json")}`);
        writeReport(dir, steps);
        console.log(scrub(steps.join("\n")));
        break;
      }
      case "report": {
        const runId = positional[0];
        if (!runId) die("usage: report <run-id>");
        const p = join(RUNS_DIR, runId, "report.md");
        if (!existsSync(p)) die(`no report for run ${runId}`);
        console.log(scrub(readFileSync(p, "utf-8")));
        break;
      }
      default:
        console.log(usage());
        process.exit(cmd ? 1 : 0);
    }
  } catch (e) {
    if (e instanceof SIEError) die(e.message);
    if (e instanceof Error) die(e.message);
    die(String(e));
  }
}

void main();
