/**
 * A/B measurement harness: same function, same model, same prompt
 * template, same temperature, same output-token limit, same TS source and
 * TS tests. The SIE context block is the only difference between the arms
 * (Requirement 2.3). The without-SIE arm gets the TS source and TS tests
 * only.
 *
 * Record per arm (Requirement 2.2): model, compile result, tests
 * passed/total, input and output tokens, verify time (go build + go test of
 * the final attempt), repairs used, run id, N, SIE credit or SIE call
 * counts, template id, temperature and output-token limit. The harness
 * records the numbers. It does not decide which arm is better.
 *
 * Each arm's Run_Directory gets a `results.json` with the run result, the
 * shared `settings`, the SIE call counts and the `abRow`, so every value in
 * the AB_Table can be checked against the run that produced it.
 *
 * Table anchors (Requirement 1.2): every numeric cell is followed by
 * `<!--@id-->`, in the format `scripts/lib/numbers.ts` `extractAnchors`
 * reads. The id is `ab-<function>-<arm>-<runId>-<field>`, where `<field>`
 * is one of:
 *   tests-passed, tests-total, input-tokens, output-tokens, time-ms,
 *   repairs, n, temperature, token-limit,
 *   sie-credit (only when SIE reported credit),
 *   sie-retrieve, sie-rerank, sie-classify, sie-extract, sie-guard-check
 *   (per-capability call counts when credit is not reported),
 *   sie-calls (the without-SIE arm's 0 SIE calls).
 * Characters outside [A-Za-z0-9._-] in the function name or run id become
 * "_" inside the id.
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LebrelError, ModelRejectedError } from "./analyst/llm.js";
import type { LlmClient, LlmResponse } from "./analyst/llm.js";
import { GENERATE_SYSTEM, buildGeneratePrompt, buildRepairPrompt } from "./analyst/prompts.js";
import { currentKeyValues } from "./config.js";
import { redactValue } from "./redact.js";
import type { RunDeps } from "./run.js";
import { migrateFunction } from "./run.js";
import type { SIEClient } from "./sie/client.js";
import type { Arm, FunctionUnit, RunResult, SIEContext, TokenCount } from "./types.js";

// ---------------------------------------------------------------------------
// Row contract (design section 2.2)
// ---------------------------------------------------------------------------

export interface ABRow {
  functionName: string;
  arm: Arm;
  model: string;              // model name returned by the provider (Req 2.2)
  compile: "pass" | "fail" | "refused" | "failed"; // "failed" = provider error / no content (Req 2.4)
  finishReason?: string;      // present when compile === "failed"
  testsPassed: number | null; // null when the row is "failed" (Req 2.4 — not 0)
  testsTotal: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  timeMs: number | null;      // verify wall time: go build + go test
  repairs: number;
  runId: string;
  n: number;                  // sample size for this function+arm (Req 2.6)
  sieCredit: string;          // "$x.xxxxxx" or "credit not reported; N calls" or "0" for without-sie
  templateId: string;
  temperature: number;
  outputTokenLimit: number;
  contextSource: string;
  /** Model id label the harness requested for both arms (`results.json`
   *  `settings.model`, e.g. "stepfun/step-5", "fireworks/nexus-auto").
   *  Rows with different requested models are grouped apart. Absent on
   *  rows built without it. */
  requestedModel?: string;
}

/** Settings both arms must share (Requirement 2.3). Recorded in each arm's
 *  Run_Directory as `results.json` `settings`. `outputTokenLimit` 0 means
 *  the client has no limit (the mock LLM). */
export interface ABSettings {
  model: string;
  templateId: string;
  temperature: number;
  outputTokenLimit: number;
}

/** What `results.json` `settings` holds for one arm: the shared settings
 *  plus the one field allowed to differ. */
export interface ABArmSettings extends ABSettings {
  contextBlock: "sie" | "none";
}

export type SieCapability = "retrieve" | "rerank" | "classify" | "extract" | "guard check";
export type SieCallCounts = Record<SieCapability, number>;
const SIE_CAPABILITIES: readonly SieCapability[] = ["retrieve", "rerank", "classify", "extract", "guard check"];

/** Thrown when the two arms would differ (or did differ) in anything other
 *  than the SIE context block. */
export class ABArmMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ABArmMismatchError";
  }
}

// ---------------------------------------------------------------------------
// Template id and SIE credit text
// ---------------------------------------------------------------------------

/** Identifier of the prompt template: a hash of the generate and repair
 *  prompts rendered with placeholder inputs and the "none" context block.
 *  Changes whenever the template text changes; does not depend on the
 *  function, the source or the SIE context. */
export function promptTemplateId(): string {
  const unit: FunctionUnit = {
    name: "__FUNCTION__",
    sourcePath: "",
    sourceLines: 0,
    testLines: 0,
    internalDeps: [],
    externalDeps: [],
    callers: [],
    difficulty: "trivial",
  };
  const ctx: SIEContext = {
    callers: [],
    migratedTypes: [],
    rankedChunks: [],
    extracted: { purpose: "", signature: "", edgeCases: [] },
    contextSource: "none",
  };
  const text = [
    GENERATE_SYSTEM,
    buildGeneratePrompt(unit, ctx, "__SOURCE__", "__TESTS__"),
    buildRepairPrompt(unit, ctx, "__SOURCE__", "__TESTS__", "__CODE__", "__GO_TESTS__", "__FAILURE__"),
  ].join("\n\u0000\n");
  return `tpl-${createHash("sha256").update(text).digest("hex").slice(0, 12)}`;
}

export function emptySieCalls(): SieCallCounts {
  return { retrieve: 0, rerank: 0, classify: 0, extract: 0, "guard check": 0 };
}

/** The SIE cell text (Requirement 2.9). Without-SIE arm: "0". With-SIE arm:
 *  the credit SIE reported, else the call count per capability with the
 *  label "credit not reported". */
export function formatSieCredit(arm: Arm, calls: SieCallCounts, credit?: number): string {
  if (arm === "without-sie") return "0";
  if (credit !== undefined && Number.isFinite(credit)) return `$${credit.toFixed(6)}`;
  return `credit not reported; ${SIE_CAPABILITIES.map((c) => `${c} ${calls[c]}`).join(", ")}`;
}

// ---------------------------------------------------------------------------
// Harness
// ---------------------------------------------------------------------------

/** Per-arm deps. `runDir`, when set, receives `results.json`. */
export type ABArmDeps = RunDeps & { runDir?: string };

/** Records every prompt the arm sends and tags errors thrown by the
 *  provider call, so a provider failure is told apart from other errors. */
class RecordingLlm implements LlmClient {
  readonly prompts: { system: string; user: string }[] = [];
  readonly providerErrors = new WeakSet<object>();
  constructor(private readonly inner: LlmClient) {}
  get calls(): number {
    return this.inner.calls;
  }
  set calls(v: number) {
    this.inner.calls = v;
  }
  async complete(system: string, user: string): Promise<LlmResponse> {
    this.prompts.push({ system, user });
    try {
      return await this.inner.complete(system, user);
    } catch (e) {
      if (e !== null && typeof e === "object") this.providerErrors.add(e);
      throw e;
    }
  }
}

function countingSie(inner: SIEClient, calls: SieCallCounts): SIEClient {
  return {
    retrieve(r) {
      calls.retrieve += 1;
      return inner.retrieve(r);
    },
    rerank(r) {
      calls.rerank += 1;
      return inner.rerank(r);
    },
    classify(r) {
      calls.classify += 1;
      return inner.classify(r);
    },
    extract(r) {
      calls.extract += 1;
      return inner.extract(r);
    },
    guardCheck(r) {
      calls["guard check"] += 1;
      return inner.guardCheck(r);
    },
  };
}

const NO_GO_BLOCKS = /expected two `{3}go blocks/;

/** Finish reason (or error category) for a failed live call, or null when
 *  the error is not a provider failure. Never includes the raw message. */
function failureReason(e: unknown, llm: RecordingLlm): string | null {
  if (e === null || typeof e !== "object") return null;
  const tagged = llm.providerErrors.has(e) || e instanceof LebrelError;
  if (tagged) {
    const fr = (e as { finishReason?: unknown }).finishReason;
    if (typeof fr === "string" && fr !== "") return fr;
    const status = (e as { status?: unknown }).status;
    if (typeof status === "number") return `http-${status}`;
    const msg = e instanceof Error ? e.message : "";
    if (/empty completion/.test(msg)) return "empty-content";
    const name = e instanceof Error ? e.name : "";
    if (name === "TimeoutError" || name === "AbortError") return "timeout";
    return "provider-error";
  }
  if (e instanceof Error && NO_GO_BLOCKS.test(e.message)) return "no-go-content";
  return null;
}

/** Removes the context block from a generate prompt: the text between the
 *  first line and "TypeScript source:". */
function withoutContextBlock(user: string): string {
  const start = user.indexOf("\n\n");
  const end = user.indexOf("\n\nTypeScript source:\n");
  if (start < 0 || end < start) return user;
  return user.slice(0, start) + user.slice(end);
}

function armSettings(deps: ABArmDeps, shared: Omit<ABSettings, "model">): ABArmSettings {
  return {
    model: deps.llmModel,
    templateId: shared.templateId,
    temperature: shared.temperature,
    outputTokenLimit: shared.outputTokenLimit,
    contextBlock: deps.arm === "with-sie" ? "sie" : "none",
  };
}

function assertSharedSettings(a: ABArmDeps, b: ABArmDeps, sa: ABArmSettings, sb: ABArmSettings): void {
  const diffs: string[] = [];
  if (sa.model !== sb.model) diffs.push(`model ${sa.model} vs ${sb.model}`);
  if (sa.templateId !== sb.templateId) diffs.push("template id");
  if (sa.temperature !== sb.temperature) diffs.push("temperature");
  if (sa.outputTokenLimit !== sb.outputTokenLimit) diffs.push("output-token limit");
  if (a.sourceDir !== b.sourceDir) diffs.push("TypeScript source directory");
  if ((a.maxRepairs ?? 3) !== (b.maxRepairs ?? 3)) diffs.push("max repairs");
  if (a.difficultyOverride !== b.difficultyOverride) diffs.push("difficulty override");
  if (diffs.length > 0) {
    throw new ABArmMismatchError(`A/B arms differ in more than the SIE context block: ${diffs.join(", ")}`);
  }
  if (a.localContext || b.localContext) {
    throw new ABArmMismatchError("A/B arms must not use the local scaffold: the with-SIE arm needs SIE context, the without-SIE arm none");
  }
}

function rowFromResult(
  result: RunResult,
  settings: ABArmSettings,
  sieCredit: string,
): ABRow {
  const base = {
    functionName: result.functionName,
    arm: result.arm,
    runId: result.runId,
    n: 1,
    sieCredit,
    templateId: settings.templateId,
    temperature: settings.temperature,
    outputTokenLimit: settings.outputTokenLimit,
    contextSource: settings.contextBlock,
    requestedModel: settings.model,
  };
  const art = result.goArtifact;
  // Empty "length" completion (Requirement 3.4): no Go code, no verdict.
  // Tokens are the provider-reported counts of the failed call (Req 2.2),
  // null ("not reported") only when the provider omitted them.
  if (result.status === "failed") {
    const f = result.failure;
    return failedRow(base, f?.finishReason ?? "provider-error", f?.providerModel ?? NOT_REPORTED, {
      inputTokens: f?.inputTokens,
      outputTokens: f?.completionTokens,
    });
  }
  if (art && art.code.trim() === "") {
    return failedRow(base, "no-go-content", art.model, { inputTokens: art.inputTokens, outputTokens: art.outputTokens });
  }
  const v = result.verdict;
  // "not reported" token counts render as "not reported", never 0 (Req 3.5).
  const tok = (t: TokenCount | undefined): number | null => (typeof t === "number" ? t : null);
  return {
    ...base,
    model: art?.model ?? "not reported",
    compile: result.status === "refused" ? "refused" : (v?.build ?? "fail"),
    testsPassed: v ? v.testsPassed : null,
    testsTotal: v ? v.testsTotal : null,
    inputTokens: tok(art?.inputTokens),
    outputTokens: tok(art?.outputTokens),
    timeMs: v ? v.durationMs : null,
    repairs: v?.repairsUsed ?? 0,
  };
}

/** Token count as a table value: the number when the provider reported
 *  one, else null ("not reported"), never 0 (Req 3.5). */
function tokenOrNull(t: unknown): number | null {
  return typeof t === "number" && Number.isFinite(t) && t >= 0 ? t : null;
}

/** A row with no Go code: compile, test and verify-time cells empty
 *  (Req 2.4). Input and output tokens are the provider-reported counts
 *  when present (Req 2.2), else null. */
function failedRow(
  base: Omit<ABRow, "model" | "compile" | "testsPassed" | "testsTotal" | "inputTokens" | "outputTokens" | "timeMs" | "repairs">,
  finishReason: string,
  model = "not reported",
  tokens: { inputTokens?: unknown; outputTokens?: unknown } = {},
): ABRow {
  return {
    ...base,
    model,
    compile: "failed",
    finishReason,
    testsPassed: null,
    testsTotal: null,
    inputTokens: tokenOrNull(tokens.inputTokens),
    outputTokens: tokenOrNull(tokens.outputTokens),
    timeMs: null,
    repairs: 0,
  };
}

/** The AB_Table row for one arm's `results.json` (as runArm writes it:
 *  `{ ...result, settings, sieCalls, abRow }`). Returns the stored `abRow`,
 *  except that a failed row whose stored tokens are null takes the
 *  provider-reported counts from `failure` (`inputTokens`,
 *  `completionTokens`) when present: runs recorded before failed rows
 *  carried tokens still show what the provider reported (Req 2.2).
 *  `tokenFields` names the results.json field each token value came from,
 *  so the Evidence_Index cites the right field. `requestedModel` comes from
 *  `settings.model` when the stored row lacks it. */
export function abRowFromResults(results: { abRow: ABRow; failure?: unknown; settings?: unknown }): {
  row: ABRow;
  tokenFields: { inputTokens: string; outputTokens: string };
} {
  const row: ABRow = { ...results.abRow };
  const settings = results.settings;
  if (row.requestedModel === undefined && settings !== null && typeof settings === "object") {
    const m = (settings as { model?: unknown }).model;
    if (typeof m === "string" && m !== "") row.requestedModel = m;
  }
  const tokenFields = { inputTokens: "abRow.inputTokens", outputTokens: "abRow.outputTokens" };
  const f = results.failure;
  if (row.compile === "failed" && f !== null && typeof f === "object") {
    const fr = f as { inputTokens?: unknown; completionTokens?: unknown };
    if (row.inputTokens === null && tokenOrNull(fr.inputTokens) !== null) {
      row.inputTokens = tokenOrNull(fr.inputTokens);
      tokenFields.inputTokens = "failure.inputTokens";
    }
    if (row.outputTokens === null && tokenOrNull(fr.completionTokens) !== null) {
      row.outputTokens = tokenOrNull(fr.completionTokens);
      tokenFields.outputTokens = "failure.completionTokens";
    }
  }
  return { row, tokenFields };
}

async function runArm(
  unit: FunctionUnit,
  deps: ABArmDeps,
  settings: ABArmSettings,
): Promise<{ row: ABRow; llm: RecordingLlm }> {
  const llm = new RecordingLlm(deps.llm);
  const calls = emptySieCalls();
  const sie = deps.arm === "with-sie" && deps.sie ? countingSie(deps.sie, calls) : null;
  const runDeps: RunDeps = { ...deps, llm, sie };

  let record: Record<string, unknown>;
  let row: ABRow;
  try {
    const result = await migrateFunction(unit, runDeps);
    row = rowFromResult(result, settings, formatSieCredit(deps.arm, calls));
    record = { ...result };
  } catch (e) {
    // A rejected model id stops the A/B run (Requirement 3.3); it is a
    // configuration error, not a "failed" measurement row.
    if (e instanceof ModelRejectedError) throw e;
    const reason = failureReason(e, llm);
    if (reason === null) throw e;
    const runId = deps.audit.runId;
    row = failedRow(
      {
        functionName: unit.name,
        arm: deps.arm,
        runId,
        n: 1,
        sieCredit: formatSieCredit(deps.arm, calls),
        templateId: settings.templateId,
        temperature: settings.temperature,
        outputTokenLimit: settings.outputTokenLimit,
        contextSource: settings.contextBlock,
        requestedModel: settings.model,
      },
      reason,
      "not reported",
      {
        inputTokens: (e as { inputTokens?: unknown }).inputTokens,
        outputTokens: (e as { completionTokens?: unknown }).completionTokens,
      },
    );
    deps.audit.append("cli", "run_done", { functionName: unit.name, status: "failed", finishReason: reason });
    record = {
      runId,
      functionName: unit.name,
      arm: deps.arm,
      status: "failed",
      finishReason: reason,
      error: e instanceof Error ? e.message : String(e),
    };
  }

  if (deps.runDir) {
    const out = { ...record, settings, sieCalls: calls, abRow: row };
    writeFileSync(join(deps.runDir, "results.json"), JSON.stringify(redactValue(out, currentKeyValues()), null, 2));
  }
  return { row, llm };
}

/** Runs both arms for one function. `makeDeps` builds fresh deps per arm
 *  (separate sandbox + audit per arm, optional `runDir` for results.json);
 *  both are built before either arm runs, so a settings mismatch stops the
 *  run before any LLM or SIE call. The with-SIE arm requires a live SIE
 *  client; without it, it throws instead of faking SIE.
 *
 *  `shared` fills the template id, temperature and output-token limit; the
 *  model comes from each arm's `llmModel`. Defaults: the current template
 *  id, temperature 0 (both LLM clients send 0), token limit 0 (unknown). */
export async function runAB(
  unit: FunctionUnit,
  makeDeps: (arm: Arm) => ABArmDeps,
  shared: Partial<Omit<ABSettings, "model">> = {},
): Promise<{ withSie: ABRow; withoutSie: ABRow }> {
  const s: Omit<ABSettings, "model"> = {
    templateId: shared.templateId ?? promptTemplateId(),
    temperature: shared.temperature ?? 0,
    outputTokenLimit: shared.outputTokenLimit ?? 0,
  };
  const withDeps = makeDeps("with-sie");
  const withoutDeps = makeDeps("without-sie");
  if (withDeps.arm !== "with-sie" || withoutDeps.arm !== "without-sie") {
    throw new ABArmMismatchError("makeDeps must return deps whose arm matches the requested arm");
  }
  const withSettings = armSettings(withDeps, s);
  const withoutSettings = armSettings(withoutDeps, s);
  assertSharedSettings(withDeps, withoutDeps, withSettings, withoutSettings);

  const a = await runArm(unit, withDeps, withSettings);
  const b = await runArm(unit, withoutDeps, withoutSettings);

  // Both arms' first (generate) prompts must match once the context block
  // is removed: same system prompt, same template, same TS source and tests.
  const pa = a.llm.prompts[0];
  const pb = b.llm.prompts[0];
  if (pa && pb && (pa.system !== pb.system || withoutContextBlock(pa.user) !== withoutContextBlock(pb.user))) {
    throw new ABArmMismatchError(
      `A/B arms for ${unit.name} sent prompts that differ outside the SIE context block (runs ${a.row.runId}, ${b.row.runId})`,
    );
  }
  return { withSie: a.row, withoutSie: b.row };
}

/** Sets each row's N to the number of rows with the same function, arm and
 *  shared settings (requested model, template, temperature, output-token
 *  limit). Use when the table lists several runs of one arm and N should
 *  count them. */
export function assignSampleSizes(rows: ABRow[]): ABRow[] {
  const counts = new Map<string, number>();
  const key = (r: ABRow) => `${settingsKey(r)}\u0000${r.functionName}\u0000${r.arm}`;
  for (const r of rows) counts.set(key(r), (counts.get(key(r)) ?? 0) + 1);
  return rows.map((r) => ({ ...r, n: counts.get(key(r))! }));
}

// ---------------------------------------------------------------------------
// Table rendering
// ---------------------------------------------------------------------------

const COLUMNS = [
  "Function",
  "Arm",
  "Run id",
  "Model",
  "Compile",
  "Tests",
  "Input tokens",
  "Output tokens",
  "Verify time",
  "Repairs",
  "N",
  "SIE",
  "Template",
  "Temperature",
  "Token limit",
  "Context",
  "Pair",
] as const;
const HEAD = `| ${COLUMNS.join(" | ")} |`;
const SEP = `|${COLUMNS.map(() => "---").join("|")}|`;

export const MODEL_MISMATCH = "not comparable: model mismatch";
const NOT_REPORTED = "not reported";

function settingsKey(r: Pick<ABRow, "templateId" | "temperature" | "outputTokenLimit" | "requestedModel">): string {
  return `${r.requestedModel ?? ""}\u0000${r.templateId}\u0000${r.temperature}\u0000${r.outputTokenLimit}`;
}

function idPart(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, "_");
}

function anchorId(r: ABRow, field: string): string {
  return `ab-${idPart(r.functionName)}-${r.arm}-${idPart(r.runId)}-${field}`;
}

function num(r: ABRow, value: number, field: string, unit = ""): string {
  return `${value}${unit}<!--@${anchorId(r, field)}-->`;
}

function esc(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\\/g, "\\\\").replace(/\|/g, "\\|");
}

function sieCell(r: ABRow): string {
  const t = r.sieCredit;
  if (t === "0") return `${num(r, 0, "sie-calls")} SIE calls`;
  const credit = /^\$(\d+(?:\.\d+)?)$/.exec(t);
  if (credit) return `$${credit[1]}<!--@${anchorId(r, "sie-credit")}-->`;
  return esc(t).replace(
    /\b(retrieve|rerank|classify|extract|guard check) (\d+)/g,
    (_m, cap: string, n: string) => `${cap} ${n}<!--@${anchorId(r, `sie-${cap.replace(" ", "-")}`)}-->`,
  );
}

function pairLabels(rows: ABRow[]): Map<string, string> {
  const byFn = new Map<string, { arms: Set<Arm>; models: Set<string> }>();
  for (const r of rows) {
    const e = byFn.get(r.functionName) ?? { arms: new Set<Arm>(), models: new Set<string>() };
    e.arms.add(r.arm);
    if (r.model !== NOT_REPORTED) e.models.add(r.model);
    byFn.set(r.functionName, e);
  }
  const out = new Map<string, string>();
  for (const [fn, e] of byFn) {
    if (e.arms.size < 2) out.set(fn, "unpaired");
    else if (e.models.size > 1) out.set(fn, MODEL_MISMATCH);
    else out.set(fn, "comparable");
  }
  return out;
}

function renderRow(r: ABRow, pair: string): string {
  const failed = r.compile === "failed";
  const compile = failed
    ? r.finishReason !== undefined
      ? `failed: ${esc(r.finishReason)}`
      : "failed"
    : r.compile;
  const tests =
    failed || (r.testsPassed === null && r.testsTotal === null)
      ? ""
      : `${r.testsPassed === null ? "" : num(r, r.testsPassed, "tests-passed")}/${r.testsTotal === null ? "" : num(r, r.testsTotal, "tests-total")}`;
  const tokens = (v: number | null, field: string) => (v === null ? NOT_REPORTED : num(r, v, field));
  const time = failed || r.timeMs === null ? "" : num(r, r.timeMs, "time-ms", " ms");
  const cells = [
    esc(r.functionName),
    r.arm,
    esc(r.runId),
    esc(r.model),
    compile,
    tests,
    tokens(r.inputTokens, "input-tokens"),
    tokens(r.outputTokens, "output-tokens"),
    time,
    num(r, r.repairs, "repairs"),
    num(r, r.n, "n"),
    sieCell(r),
    esc(r.templateId),
    num(r, r.temperature, "temperature"),
    num(r, r.outputTokenLimit, "token-limit"),
    esc(r.contextSource),
    pair,
  ];
  return `| ${cells.join(" | ")} |`;
}

/** Rows in the order the table prints them: grouped by shared settings
 *  (requested model, template, temperature, output-token limit), groups in
 *  order of first appearance, input order kept inside each group. No row is
 *  dropped. */
export function orderAbRows(rows: ABRow[]): ABRow[] {
  const groups = new Map<string, ABRow[]>();
  for (const r of rows) {
    const k = settingsKey(r);
    const g = groups.get(k);
    if (g) g.push(r);
    else groups.set(k, [r]);
  }
  return [...groups.values()].flat();
}

/** Caption printed above the table. Contains none of the words
 *  "significant", "consistent", "consistently", "on average", "reliably",
 *  "proves" (Requirement 2.7). */
export function abCaption(rows: ABRow[]): string {
  const lines = ["N is the number of live runs each row summarises. Every run is listed with its own run id and token limit."];
  if (rows.some((r) => r.n < 5)) {
    lines.push(
      "Rows with N below 5 are single observations: a difference between the with-SIE and without-SIE arms of such a function is one observation, not an effect measured over repeated runs.",
    );
  }
  lines.push(
    "A row marked failed got a provider error or no Go code; the reason follows the word failed, and its compile, test and verify-time cells are left empty, not set to zero.",
    "Verify time is the wall time of go build plus go test for the final attempt.",
    `A function whose two arms report different model names is marked "${MODEL_MISMATCH}", and no difference is stated for it.`,
    "SIE shows the credit SIE reported for the with-SIE run, or its call count per capability with the label credit not reported; the without-SIE arm makes 0 SIE calls.",
    "Rows run under different shared settings (requested model, template, temperature, output-token limit) are in separate groups.",
  );
  return lines.join(" ");
}

/** Renders the AB_Table: a caption, then one table per settings group.
 *  `parseAbTable(abTable(rows))` returns `orderAbRows(rows)`. */
export function abTable(rows: ABRow[]): string {
  const ordered = orderAbRows(rows);
  const groups: ABRow[][] = [];
  for (const r of ordered) {
    const last = groups[groups.length - 1];
    if (last && settingsKey(last[0]!) === settingsKey(r)) last.push(r);
    else groups.push([r]);
  }
  const out: string[] = [abCaption(ordered)];
  groups.forEach((g, i) => {
    const pairs = pairLabels(g);
    const reqModel = g[0]!.requestedModel;
    out.push(
      "",
      `Settings group ${i + 1} of ${groups.length}: ${reqModel !== undefined ? `requested model \`${esc(reqModel)}\`; ` : ""}template \`${esc(g[0]!.templateId)}\`; temperature and token limit are in the row cells.`,
      "",
      HEAD,
      SEP,
      ...g.map((r) => renderRow(r, pairs.get(r.functionName)!)),
    );
  });
  return out.join("\n");
}

// ---------------------------------------------------------------------------
// Table parsing
// ---------------------------------------------------------------------------

/** Splits a markdown table row into unescaped cell texts. */
function splitRow(line: string): string[] {
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "\\" && i + 1 < body.length && (body[i + 1] === "|" || body[i + 1] === "\\")) {
      cur += body[i + 1];
      i++;
    } else if (c === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
  }
  cells.push(cur.trim());
  return cells;
}

/** Removes every `<!--@id-->` anchor from a cell. */
function stripAnchors(text: string): string {
  return text.replace(/<!--@[^\s>]+?\s*-->/g, "");
}

function parseNum(text: string, what: string): number {
  const t = stripAnchors(text).trim();
  const n = Number(t);
  if (t === "" || !Number.isFinite(n)) throw new Error(`parseAbTable: bad ${what} "${text}"`);
  return n;
}

function parseNullableNum(text: string, what: string): number | null {
  const t = stripAnchors(text).trim();
  if (t === "" || t === NOT_REPORTED) return null;
  return parseNum(t, what);
}

function parseCells(cells: string[]): ABRow {
  const [fn, arm, runId, model, compile, tests, inTok, outTok, time, repairs, n, sie, tpl, temp, limit, ctx] = cells as [
    string, string, string, string, string, string, string, string, string, string, string, string, string, string, string, string,
  ];
  if (arm !== "with-sie" && arm !== "without-sie") throw new Error(`parseAbTable: bad arm "${arm}"`);
  let compileVal: ABRow["compile"];
  let finishReason: string | undefined;
  const failed = /^failed(?::\s?([\s\S]*))?$/.exec(compile);
  if (failed) {
    compileVal = "failed";
    finishReason = failed[1];
  } else if (compile === "pass" || compile === "fail" || compile === "refused") {
    compileVal = compile;
  } else {
    throw new Error(`parseAbTable: bad compile "${compile}"`);
  }
  let testsPassed: number | null = null;
  let testsTotal: number | null = null;
  const t = stripAnchors(tests).trim();
  if (t !== "") {
    const slash = t.indexOf("/");
    if (slash < 0) throw new Error(`parseAbTable: bad tests "${tests}"`);
    testsPassed = parseNullableNum(t.slice(0, slash), "tests passed");
    testsTotal = parseNullableNum(t.slice(slash + 1), "tests total");
  }
  const sieText = stripAnchors(sie);
  const timeText = stripAnchors(time).trim().replace(/\s?ms$/, "");
  const row: ABRow = {
    functionName: fn,
    arm,
    model,
    compile: compileVal,
    testsPassed,
    testsTotal,
    inputTokens: parseNullableNum(inTok, "input tokens"),
    outputTokens: parseNullableNum(outTok, "output tokens"),
    timeMs: timeText === "" ? null : parseNum(timeText, "verify time"),
    repairs: parseNum(repairs, "repairs"),
    runId,
    n: parseNum(n, "N"),
    sieCredit: sieText === "0 SIE calls" ? "0" : sieText,
    templateId: tpl,
    temperature: parseNum(temp, "temperature"),
    outputTokenLimit: parseNum(limit, "token limit"),
    contextSource: ctx,
  };
  if (finishReason !== undefined) row.finishReason = finishReason;
  return row;
}

/** Reads every AB_Table row in `md` back into `ABRow[]`, in printed order.
 *  Only rows under the AB_Table header are read; other tables are skipped.
 *  The Pair column is derived on render and is not part of the row. */
export function parseAbTable(md: string): ABRow[] {
  const rows: ABRow[] = [];
  let inTable = false;
  let groupModel: string | undefined;
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    const heading = GROUP_HEADING.exec(line);
    if (heading) {
      groupModel = heading[1] !== undefined ? unescCell(heading[1]) : undefined;
      continue;
    }
    if (line === HEAD) {
      inTable = true;
      continue;
    }
    if (!inTable) continue;
    if (line === SEP) continue;
    if (!line.startsWith("|")) {
      inTable = false;
      continue;
    }
    const cells = splitRow(line);
    if (cells.length !== COLUMNS.length) throw new Error(`parseAbTable: expected ${COLUMNS.length} cells, got ${cells.length}: ${line}`);
    const row = parseCells(cells);
    if (groupModel !== undefined) row.requestedModel = groupModel;
    rows.push(row);
  }
  return rows;
}

/** AB_Table rows from disk; [] when the file does not exist. */
export function loadAbRows(file = "docs/evidence/ab-table.md"): ABRow[] {
  try {
    return parseAbTable(readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

/** "Settings group i of n: requested model `<m>`; template ..." */
const GROUP_HEADING = /^Settings group \d+ of \d+: (?:requested model `((?:[^`\\]|\\.)*)`; )?template /;

function unescCell(s: string): string {
  return s.replace(/\\([\\|])/g, "$1");
}
