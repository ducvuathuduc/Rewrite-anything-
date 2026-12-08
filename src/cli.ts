#!/usr/bin/env node
/**
 * CLI — one process, one CLI, seven engines.
 *
 * Commands:
 *   plan                          Build plan.json from the date-fns checkout
 *                                 + prepare the SIE classification job files.
 *   classify                      Run the SIE classification job (needs SIE key).
 *   composite                     Composite difficulty signal (no key needed).
 *   migrate <fn>                  Migrate one function end to end.
 *   verify <fn>                   Verify existing sandbox output for a function.
 *   ab <fn>                       Run both A/B arms for one function.
 *   patch <fn> [--run <run-id>]   Review-ready patch + review sheet for a run.
 *   demo                          Scripted demo: 3 cases + blocked action.
 *   report <run-id>               Print the report for a run.
 *
 * Flags: --approve (human approval for writes), --dry-run (plan only,
 *   write nothing), --arm with-sie|without-sie (default with-sie),
 *   --local-context (labelled AST-only scaffold instead of SIE),
 *   --mock-llm (offline fixture generator; isValid and format only),
 *   --fireworks-llm (live LLM via Nexus Fireworks, model "auto" —
 *   the demo LLM since Lebrel credits ran out 08/12/2026),
 *   --plan <path> (plan.json to use; default ./plan.json).
 *
 * No key on the machine, no live call: migrate without LEBREL_API_KEY
 * fails with a clear error. Migrate with SIE arm without SIE_API_KEY
 * fails with a clear error. Nothing is faked.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { mockFixtureFor } from "./analyst/fixtures.js";
import { LebrelClient, MockLLMClient } from "./analyst/llm.js";
import { AuditLog } from "./audit.js";
import { abTable, runAB } from "./ab.js";
import { PROJECT_ROOT, REPO_ROOT, RUNS_DIR, SIE_JOBS_DIR, SOURCE_DIR, allowedHosts, goBin, readEnv } from "./config.js";
import { blockedActionStep } from "./demo.js";
import { Guard } from "./guard.js";
import { plan as buildPlan } from "./planner/index.js";
import { migrateFunction, newRunId } from "./run.js";
import type { RunDeps } from "./run.js";
import { HttpSIEClient, SIECache, SIEError } from "./sie/client.js";
import { buildClassifyJob, countByLabel, pickRefuseCandidate, runClassifyJob } from "./sie/classify-job.js";
import { clusterCorpus, loadCorpus } from "./sie/cluster.js";
import { buildCompositeRows, countComposite, rankRefuseCandidates } from "./sie/composite.js";
import { buildPatch, buildReviewSheet, loadRunForPatch } from "./patch.js";
import type { PatchInput } from "./patch.js";
import { serveMcpStdio } from "./mcp/server.js";
import type { Arm, Difficulty, FunctionUnit, MigrationPlan, RunResult } from "./types.js";
import { verify } from "./verifier/index.js";

function usage(): string {
  return [
    "migration-agent — Verifiable Migration Agent (Infer-a-Thon Track 2)",
    "",
    "  plan | classify | composite | migrate <fn> | verify <fn> | ab <fn> | patch <fn> | demo | report <run-id>",
    "  flags: --approve --dry-run --arm with-sie|without-sie --local-context --mock-llm --fireworks-llm --plan <path>",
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

function die(message: string): never {
  console.error(`error: ${message}`);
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
  writeFileSync(join(dir, "report.md"), lines.join("\n") + "\n");
}

function buildLlm(flags: Record<string, string | boolean>, env: ReturnType<typeof readEnv>) {
  if (flags["mock-llm"]) {
    return { llm: new MockLLMClient((_s, u) => mockFixtureFor(u)), model: "mock-fixture" };
  }
  if (flags["fireworks-llm"]) {
    // Nexus Fireworks — the demo LLM since Lebrel credits ran out (08/12).
    // Same OpenAI-compatible client, model "auto" (Nexus Auto router).
    if (!env.fireworksApiKey) {
      die("FIREWORKS_API_KEY is not set — no Fireworks key on this machine. Set it in .env (see .env.example) or use --mock-llm for the offline fixture path.");
    }
    return {
      // maxTokens 65536 + streaming: the Nexus-routed model
      // (deepseek-v4p1-flash) is a reasoning model — with the 8192 default
      // it spends the whole budget on reasoning tokens and emits zero
      // content (verified live 08/12: finish "length", content 0 chars,
      // reasoning 8192). 32768 fits isValid but not format (56,673-char
      // prompt burns all 32,768 on reasoning); 65536 needs streaming or
      // the connection is killed before the response returns.
      llm: new LebrelClient({ apiKey: env.fireworksApiKey, baseUrl: env.fireworksBaseUrl, model: env.fireworksModel, keyName: "FIREWORKS_API_KEY", maxTokens: 65536, streaming: true, reasoningEffort: "low" }),
      model: "fireworks/nexus-auto",
    };
  }
  if (!env.lebrelApiKey) {
    die("LEBREL_API_KEY is not set — no LLM key on this machine. Set it in .env (see .env.example) or use --mock-llm for the offline fixture path.");
  }
  return {
    llm: new LebrelClient({ apiKey: env.lebrelApiKey, baseUrl: env.lebrelBaseUrl, model: env.lebrelModel }),
    model: env.lebrelModel,
  };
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
  console.log(refuse ? `refuse candidate (Case 3): ${refuse.functionName} — ${refuse.result.reason}` : "no ambiguous function found — Case 3 has no candidate yet");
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

/** SIE clustering (6th capability): k-means over the cached SIE embeddings
 *  (bge-m3 dense, 1024 dims) — deterministic farthest-point init, no RNG.
 *  Writes sie-jobs/cluster-2026-12-08.json. No API call is made; the
 *  vectors come from the retrieve corpus cache. */
async function cmdCluster(k: number): Promise<void> {
  const docs = loadCorpus(join(PROJECT_ROOT, "sie-cache"));
  const clusters = clusterCorpus(docs, k);
  const outFile = join(SIE_JOBS_DIR, "cluster-2026-12-08.json");
  const payload = {
    generated: new Date().toISOString(),
    method: "k-means (cosine, deterministic farthest-point init) over SIE bge-m3 dense embeddings from sie-cache/ — the vectors are SIE's, the grouping algorithm is local (see src/sie/cluster.ts)",
    k,
    functions: docs.length,
    clusters,
  };
  writeFileSync(outFile, JSON.stringify(payload, null, 2));
  console.log(`clustered ${docs.length} functions into ${k} clusters (SIE embeddings, local k-means)`);
  for (const c of clusters) {
    console.log(`  cluster ${c.id}: ${c.members.length} functions, rep ${c.representative}, cohesion ${c.cohesion.toFixed(3)} — ${c.members.slice(0, 6).join(", ")}${c.members.length > 6 ? ", …" : ""}`);
  }
  console.log(`results: ${outFile}`);
}

/** Review-ready patch artifact for a completed migrate run. Defaults to
 *  the latest run for the function; --run pins one. Writes
 *  patches/<fn>-<runId>.patch + .md. The patch is a mechanical rendering
 *  of the run's output files — nothing is hand-edited. */
async function cmdPatch(name: string, runIdOpt?: string): Promise<void> {
  let runId = runIdOpt;
  if (!runId) {
    const dirs = readdirSync(RUNS_DIR)
      .filter((d) => d.startsWith("run-"))
      .sort((a, b) => statSync(join(RUNS_DIR, b)).mtimeMs - statSync(join(RUNS_DIR, a)).mtimeMs);
    for (const d of dirs) {
      try {
        const r = JSON.parse(readFileSync(join(RUNS_DIR, d, "results.json"), "utf-8"));
        if (r.functionName === name) {
          runId = d;
          break;
        }
      } catch {
        // not a migrate run (e.g. an ab sub-run) — skip
      }
    }
    if (!runId) die(`no completed migrate run found for ${name}`);
  }
  const { code, tests, results } = loadRunForPatch(RUNS_DIR, runId);
  const auditPath = join(RUNS_DIR, runId, "audit.jsonl");
  const chain = AuditLog.verifyChain(auditPath);
  let sieCalls = 0;
  let llmCalls = 0;
  let difficulty = "(unknown)";
  for (const line of readFileSync(auditPath, "utf-8").split("\n").filter(Boolean)) {
    const e = JSON.parse(line) as { type?: string; detail?: Record<string, unknown> };
    if (e.type === "sie_call") sieCalls += 1;
    if (e.type === "llm_call") llmCalls += 1;
    if (e.type === "run_start" && typeof e.detail?.difficulty === "string") {
      difficulty = e.detail.difficulty + (typeof e.detail?.difficultySource === "string" ? ` (${e.detail.difficultySource})` : "");
    }
  }
  const input: PatchInput = {
    functionName: name,
    runId,
    code,
    tests,
    arm: results.arm,
    model: results.goArtifact?.model ?? "(unknown)",
    difficulty,
    verdict: results.verdict,
    auditChainOk: chain.ok,
    auditLines: chain.lines,
    sieCalls,
    llmCalls,
    llmInputTokens: results.goArtifact?.inputTokens ?? 0,
    llmOutputTokens: results.goArtifact?.outputTokens ?? 0,
  };
  const patchDir = join(PROJECT_ROOT, "patches");
  mkdirSync(patchDir, { recursive: true });
  writeFileSync(join(patchDir, `${name}-${runId}.patch`), buildPatch(input));
  writeFileSync(join(patchDir, `${name}-${runId}.md`), buildReviewSheet(input));
  console.log(`patch: patches/${name}-${runId}.patch`);
  console.log(`review sheet: patches/${name}-${runId}.md`);
  console.log(`verdict: build ${results.verdict.build}, tests ${results.verdict.testsPassed}/${results.verdict.testsTotal}, audit chain ${chain.ok ? "intact" : "BROKEN"}`);
}

interface MigrateOpts {
  arm: Arm;
  approved: boolean;
  dryRun: boolean;
  localContext: boolean;
  mockLlm: boolean;
  fireworksLlm: boolean;
  planPath: string;
  difficulty?: Difficulty;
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

  const { llm, model } = buildLlm({ "mock-llm": opts.mockLlm, "fireworks-llm": opts.fireworksLlm }, env);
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

  const result = await migrateFunction(unit, {
    llm,
    llmModel: model,
    sie,
    guard,
    audit,
    goBin: goBin(),
    arm: opts.arm,
    localContext: opts.localContext,
    difficultyOverride: opts.difficulty,
    sourceDir: SOURCE_DIR,
    sandboxDir: outputDir,
  });

  writeFileSync(join(dir, "results.json"), JSON.stringify(result, null, 2));
  const chain = AuditLog.verifyChain(join(dir, "audit.jsonl"));
  writeReport(dir, [
    `# Migration report — ${name}`,
    "",
    `- Run: ${runId}`,
    `- Function: ${name} (difficulty: ${opts.difficulty ?? unit.difficulty}${opts.difficulty ? " — operator override, not SIE classification" : ""})`,
    `- Arm: ${opts.arm}, context: ${opts.localContext ? "local-scaffold" : opts.arm === "with-sie" ? "sie" : "none"}`,
    `- Model: ${model}`,
    `- Status: ${result.status}`,
    result.verdict
      ? `- Build: ${result.verdict.build}, tests: ${result.verdict.testsPassed}/${result.verdict.testsTotal}, repairs: ${result.verdict.repairsUsed}, time: ${result.verdict.durationMs}ms`
      : "",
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
  }
  if (result.refusalReason) console.log(`  ${result.refusalReason}`);
  console.log(`  report: ${join(dir, "report.md")}`);
  return result;
}

async function main(): Promise<void> {
  const [cmd, ...rest] = process.argv.slice(2);
  const flags = parseFlags(rest);
  const positional = rest.filter((a) => !a.startsWith("--") && a !== flags["plan"] && a !== flags["arm"]);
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
      case "cluster": {
        // Default k=12: at k=8 one cluster holds 155/248 functions; at k=12
        // the largest is 89 and the parse family (format/isMatch/lightFormat/
        // parse) separates into its own cluster.
        const k = Number(flags["k"] ?? 12);
        if (!Number.isInteger(k) || k < 2 || k > 32) die("--k must be an integer 2..32");
        await cmdCluster(k);
        break;
      }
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
          planPath,
          difficulty: diff as MigrateOpts["difficulty"],
        });
        break;
      }
      case "verify": {
        const name = positional[0];
        if (!name) die("usage: verify <function>");
        const sandbox = typeof flags["sandbox"] === "string" ? flags["sandbox"] : join(process.cwd(), "output");
        const verdict = await verify(sandbox, name, { goBin: goBin() });
        console.log(`verify ${name}: build ${verdict.build}, tests ${verdict.testsPassed}/${verdict.testsTotal}`);
        if (verdict.failingCases.length > 0) console.log(`  failing: ${verdict.failingCases.join("; ")}`);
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
        const { llm, model } = buildLlm(flags, env);
        const { withSie, withoutSie } = await runAB(unit, (arm) => {
          const { runId, outputDir } = makeRunDir();
          const audit = new AuditLog(join(RUNS_DIR, runId, "audit.jsonl"), runId);
          return {
            llm,
            llmModel: model,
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
          };
        });
        console.log(abTable([withSie, withoutSie]));
        break;
      }
      case "patch": {
        const name = positional[0];
        if (!name) die("usage: patch <function> [--run <run-id>]");
        await cmdPatch(name, typeof flags["run"] === "string" ? flags["run"] : undefined);
        break;
      }
      case "demo": {
        const env = readEnv();
        const planData = loadPlan(planPath);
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
        // Spec-plan demo cases (section 3.3). Difficulties are operator
        // overrides recorded as such. The SIE classification job HAS run
        // (full 248 functions, 08/12: 247 medium, 1 ambiguous on a
        // near-tie) — it does not separate difficulties, so Case 3 stays
        // operator-selected, backed by the composite signal (parse ranks
        // #1: clock + lenient-parse + locale). See docs/sie-api-notes.md.
        // The demo runs the with-SIE arm by default (live SIE); pass
        // --arm without-sie for the offline arm.
        const demoArm: Arm = flags["arm"] === "without-sie" ? "without-sie" : "with-sie";
        const demoCases: { name: string; difficulty: "trivial" | "hard" }[] = [
          { name: "isValid", difficulty: "trivial" },
          { name: "format", difficulty: "hard" },
        ];
        for (const { name, difficulty } of demoCases) {
          const unit = planData.functions.find((f) => f.name === name);
          if (!unit) {
            steps.push(`- ${name}: skipped (not in plan)`);
            continue;
          }
          try {
            const { llm, model } = buildLlm(flags, env);
            const result = await migrateFunction(unit, {
              llm,
              llmModel: model,
              sie: demoArm === "with-sie" ? buildSie(env) : null,
              guard,
              audit,
              goBin: goBin(),
              arm: demoArm,
              localContext: flags["local-context"] === true,
              difficultyOverride: difficulty,
              sourceDir: SOURCE_DIR,
              sandboxDir: join(dir, "output"),
            });
            steps.push(`- ${name}: ${result.status} (build ${result.verdict?.build}, tests ${result.verdict?.testsPassed}/${result.verdict?.testsTotal})`);
          } catch (e) {
            steps.push(`- ${name}: skipped — ${(e as Error).message}`);
            audit.append("cli", "run_done", { functionName: name, status: "skipped", reason: (e as Error).message });
          }
        }
        // Case 3: parse, operator-selected. The classifier's only
        // ambiguous pick (endOfToday, 0.48 vs 0.41) is a near-tie, not a
        // separation, so it is NOT the refuse candidate — it is recorded
        // here as the inconclusive result. Parse ranks #1 on the
        // composite signal (clock + lenient-parse + locale). What this
        // step proves is the refusal mechanics (zero files written,
        // reason logged in the audit chain).
        const parseUnit = planData.functions.find((f) => f.name === "parse");
        if (!parseUnit) {
          steps.push("- Case 3: parse not in plan");
        } else {
          try {
            const { llm, model } = buildLlm(flags, env);
            const result = await migrateFunction(parseUnit, {
              llm,
              llmModel: model,
              sie: null,
              guard,
              audit,
              goBin: goBin(),
              arm: "without-sie",
              localContext: flags["local-context"] === true,
              difficultyOverride: "ambiguous",
              sourceDir: SOURCE_DIR,
              sandboxDir: join(dir, "output"),
            });
            steps.push(`- Case 3 (parse, operator-selected — classifier inconclusive 247/248 medium, composite ranks parse #1): ${result.status} — ${result.refusalReason ?? ""} (zero files written by this step)`);
          } catch (e) {
            steps.push(`- Case 3: skipped — ${(e as Error).message}`);
            audit.append("cli", "run_done", { functionName: "parse", status: "skipped", reason: (e as Error).message });
          }
        }
        const blocked = blockedActionStep((a) => guard.check(a));
        audit.append("guard", "guard_decision", { action: "git push", decision: blocked.status === "blocked" ? "denied" : "allowed", ruleId: "G-DENY-3" });
        steps.push(`- ${blocked.name}: ${blocked.status} — ${blocked.detail}`);
        writeReport(dir, steps);
        console.log(steps.join("\n"));
        break;
      }
      case "mcp": {
        // MCP server over stdio. Writes (migrate_function) need --approve,
        // exactly like the CLI migrate command; read tools are always open.
        const approved = flags["approve"] === true;
        const arm = flags["arm"] === "without-sie" ? "without-sie" : "with-sie";
        const diff = typeof flags["difficulty"] === "string" ? flags["difficulty"] : undefined;
        await serveMcpStdio({
          projectRoot: PROJECT_ROOT,
          runsDir: RUNS_DIR,
          approved,
          migrate: async (name, opts) => {
            const result = await runMigrate(name, {
              arm: opts.arm === "without-sie" ? "without-sie" : "with-sie",
              approved,
              dryRun: false,
              localContext: false,
              mockLlm: flags["mock-llm"] === true,
              fireworksLlm: flags["fireworks-llm"] === true,
              planPath,
              difficulty: (opts.difficulty ?? diff) as MigrateOpts["difficulty"],
            });
            return {
              runId: result.runId,
              status: result.status,
              verdict: result.verdict
                ? { build: result.verdict.build, testsPassed: result.verdict.testsPassed, testsTotal: result.verdict.testsTotal, testsSkipped: result.verdict.testsSkipped, repairsUsed: result.verdict.repairsUsed }
                : undefined,
            };
          },
        });
        break;
      }
      case "report": {
        const runId = positional[0];
        if (!runId) die("usage: report <run-id>");
        const p = join(RUNS_DIR, runId, "report.md");
        if (!existsSync(p)) die(`no report for run ${runId}`);
        console.log(readFileSync(p, "utf-8"));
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
