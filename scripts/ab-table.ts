/**
 * ab-table: builds the committed AB_Table from the evidence copies of the
 * A/B runs (Requirement 2.1, 2.2, 2.8).
 *
 * Inputs, all under the evidence directory (default docs/evidence/):
 *   - ab-runs.json: a JSON array of { functionName, arm, runId }, one per run.
 *   - <runId>/results.json: written by src/ab.ts runArm as
 *     { ...result, settings, sieCalls, abRow }.
 *   - <runId>/audit.jsonl: the run's hash-chained Audit_Log.
 *   - evidence-index.json: the Evidence_Index (seeded by evidence-add).
 *
 * Outputs:
 *   - ab-table.md: abTable(orderAbRows(assignSampleSizes(rows))) under a short
 *     heading. Every numeric cell carries its <!--@ab-...--> anchor.
 *   - ab-table.json: { source, rows } with the printed rows in printed order
 *     (N assigned). Only the N cells of rows with N > 1 cite it, because no
 *     single run file holds a count over several runs.
 *   - evidence-index.json: one entry per anchor in ab-table.md, added or
 *     replaced by id (never duplicated). Entries with an "ab-" id that the
 *     table no longer prints are removed, so the index has no orphans.
 *     Other entries and their order are kept.
 *
 * Field paths (resolveField syntax, file "<runId>/results.json"):
 *   tests-passed abRow.testsPassed, tests-total abRow.testsTotal,
 *   input-tokens abRow.inputTokens, output-tokens abRow.outputTokens
 *   (for a failed row whose abRow tokens are null: failure.inputTokens and
 *   failure.completionTokens, the provider-reported counts; src/ab.ts
 *   abRowFromResults),
 *   time-ms abRow.timeMs, repairs abRow.repairs,
 *   temperature abRow.temperature, token-limit abRow.outputTokenLimit,
 *   sie-calls abRow.sieCredit (the without-SIE arm's "0"),
 *   sie-<capability> sieCalls.<capability> ("sieCalls.guard check" for guard check),
 *   n abRow.n when N is 1, else file "ab-table.json" field "rows[<i>].n".
 *   sie-credit has no numeric field in results.json; a row printing it fails.
 *
 * Live-SIE check (Requirement 2.1). A with-SIE run passes only when its
 * audit.jsonl chain is intact and it holds at least one event with
 *   type "sie_call", engine "researcher", and a non-empty array
 *   detail.capabilities
 * that carries no cache or mock marker (detail.cached, detail.cacheHit or
 * detail.mock true; detail.source naming cache, mock, recorded, fixture or
 * scaffold; detail.contextSource other than "sie"). src/run.ts writes that
 * event only after assembleContext returned SIE context; the scaffold path
 * writes a tool_call with detail.tool "local-scaffold-context" instead, and
 * the no-context path detail.tool "no-context". Either of those in a with-SIE
 * run fails, as does results.json settings.contextBlock or abRow.contextSource
 * other than "sie". A without-SIE run fails when its audit holds any sie_call
 * event or its sieCalls count is above 0.
 * Known limit: the HttpSIEClient corpus-embedding cache (sie-cache/) is not
 * recorded in the audit. Query encode, rerank and extract are always live
 * calls, so a sie_call event still means live SIE traffic.
 *
 * Nothing is written when any check fails. Exit 0 on success, 1 otherwise.
 *
 * Options:
 *   --root <dir>          repository root (default: process.cwd())
 *   --evidence-dir <dir>  evidence directory (default: <root>/docs/evidence)
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ABRow, abRowFromResults, abTable, assignSampleSizes, orderAbRows } from "../src/ab.js";
import { type AuditEvent, AuditLog } from "../src/audit.js";
import { type EvidenceEntry, extractAnchors, numbersEqual, resolveField } from "./lib/numbers.js";

export interface AbRunRef {
  functionName: string;
  arm: "with-sie" | "without-sie";
  runId: string;
}

export interface AbTableOptions {
  root: string;
  evidenceDir: string;
}

export interface AbTableResult {
  ok: boolean;
  problems: string[];
  info: string[];
  rows: number;
  entries: { added: number; replaced: number; removed: number };
}

/** Model id the CLI uses for the offline fixture generator (src/cli.ts buildLlm). */
const MOCK_MODEL = "mock-fixture";
const RUN_ID = /^[A-Za-z0-9._-]+$/;
const CAPABILITIES = ["retrieve", "rerank", "classify", "extract", "guard check"] as const;
const MARKER_SOURCE = /cache|mock|recorded|fixture|scaffold/i;

/** Anchor field -> results.json field path. "n" and "sie-credit" are handled apart. */
const RESULTS_FIELDS: Record<string, string> = {
  "tests-passed": "abRow.testsPassed",
  "tests-total": "abRow.testsTotal",
  "input-tokens": "abRow.inputTokens",
  "output-tokens": "abRow.outputTokens",
  "time-ms": "abRow.timeMs",
  repairs: "abRow.repairs",
  temperature: "abRow.temperature",
  "token-limit": "abRow.outputTokenLimit",
  "sie-calls": "abRow.sieCredit",
  ...Object.fromEntries(CAPABILITIES.map((c) => [`sie-${c.replace(" ", "-")}`, `sieCalls.${c}`])),
};
const ANCHOR_FIELDS = [...Object.keys(RESULTS_FIELDS), "n", "sie-credit"];

/** Same id rule as src/ab.ts anchorId (kept in step by the anchor lookup below). */
function idPart(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, "_");
}

function anchorId(r: Pick<ABRow, "functionName" | "arm" | "runId">, field: string): string {
  return `ab-${idPart(r.functionName)}-${r.arm}-${idPart(r.runId)}-${field}`;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v);
}

function readJson(path: string): { ok: true; value: unknown } | { ok: false } {
  try {
    const text = readFileSync(path, "utf-8");
    return { ok: true, value: JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) };
  } catch {
    return { ok: false };
  }
}

/** Why the with-SIE run's audit shows no live SIE call, or null when it shows one. */
export function withSieAuditProblem(events: AuditEvent[]): string | null {
  for (const e of events) {
    if (e.type !== "tool_call" || !isObject(e.detail)) continue;
    if (e.detail.tool === "local-scaffold-context") return "context came from the local scaffold (tool_call detail.tool \"local-scaffold-context\")";
    if (e.detail.tool === "no-context") return "the run took the no-context path (tool_call detail.tool \"no-context\")";
  }
  const sieCalls = events.filter((e) => e.type === "sie_call");
  const live = sieCalls.filter((e) => {
    if (e.engine !== "researcher" || !isObject(e.detail)) return false;
    const d = e.detail;
    if (!Array.isArray(d.capabilities) || d.capabilities.length === 0) return false;
    if (d.cached === true || d.cacheHit === true || d.mock === true) return false;
    if (typeof d.source === "string" && MARKER_SOURCE.test(d.source)) return false;
    if (d.contextSource !== undefined && d.contextSource !== "sie") return false;
    return true;
  });
  if (live.length > 0) return null;
  if (sieCalls.length > 0) return `its ${sieCalls.length} sie_call event(s) are marked cache or mock, or name no capability`;
  return events.some((e) => e.type === "refusal")
    ? "no sie_call event (the run was refused before context assembly)"
    : "no sie_call event";
}

function parseRuns(raw: unknown, problems: string[]): AbRunRef[] {
  if (!Array.isArray(raw)) {
    problems.push('FAIL ab-runs: ab-runs.json must be a JSON array of {"functionName", "arm", "runId"}.');
    return [];
  }
  if (raw.length === 0) {
    problems.push("FAIL ab-runs: ab-runs.json lists no runs.");
    return [];
  }
  const out: AbRunRef[] = [];
  const seen = new Set<string>();
  raw.forEach((r, i) => {
    const bad: string[] = [];
    if (!isObject(r)) bad.push("<entry is not an object>");
    else {
      if (typeof r.functionName !== "string" || r.functionName === "") bad.push("functionName");
      if (r.arm !== "with-sie" && r.arm !== "without-sie") bad.push("arm");
      if (typeof r.runId !== "string" || !RUN_ID.test(r.runId) || r.runId === "." || r.runId === "..") bad.push("runId");
    }
    if (bad.length > 0) {
      problems.push(`FAIL ab-runs: entry ${i} missing or invalid: ${bad.join(", ")}.`);
      return;
    }
    const ref = r as unknown as AbRunRef;
    if (seen.has(ref.runId)) {
      problems.push(`FAIL ab-runs: run ${ref.runId} is listed more than once.`);
      return;
    }
    seen.add(ref.runId);
    out.push({ functionName: ref.functionName, arm: ref.arm, runId: ref.runId });
  });
  return out;
}

interface LoadedRun {
  ref: AbRunRef;
  /** abRowFromResults: the stored abRow, with a failed row's tokens taken
   *  from `failure` when the stored row has none. */
  row: ABRow;
  /** results.json field each printed token value came from. */
  tokenFields: { inputTokens: string; outputTokens: string };
  results: Record<string, unknown>;
  events: AuditEvent[];
}

function loadRun(evidenceDir: string, ref: AbRunRef, problems: string[]): LoadedRun | null {
  const dir = join(evidenceDir, ref.runId);
  const resultsPath = join(dir, "results.json");
  const auditPath = join(dir, "audit.jsonl");
  const missing = [resultsPath, auditPath].filter((p) => !existsSync(p)).map((p) => relative(evidenceDir, p).split("\\").join("/"));
  if (missing.length > 0) {
    problems.push(`FAIL run ${ref.runId}: missing ${missing.join(", ")}. Copy the run with npm run evidence-add -- ${ref.runId}.`);
    return null;
  }
  const json = readJson(resultsPath);
  if (!json.ok || !isObject(json.value)) {
    problems.push(`FAIL run ${ref.runId}: results.json is not a JSON object.`);
    return null;
  }
  const results = json.value;
  const row = results.abRow;
  if (!isObject(row) || !isObject(results.settings) || !isObject(results.sieCalls)) {
    problems.push(`FAIL run ${ref.runId}: results.json has no abRow, settings or sieCalls (not an A/B run written by src/ab.ts).`);
    return null;
  }
  if (row.functionName !== ref.functionName || row.arm !== ref.arm || row.runId !== ref.runId) {
    problems.push(
      `FAIL run ${ref.runId}: ab-runs.json says ${ref.functionName}/${ref.arm}/${ref.runId}, ` +
        `results.json abRow says ${String(row.functionName)}/${String(row.arm)}/${String(row.runId)}.`,
    );
    return null;
  }

  let events: AuditEvent[];
  try {
    const chain = AuditLog.verifyChain(auditPath);
    if (!chain.ok) {
      problems.push(`FAIL run ${ref.runId}: audit.jsonl chain broken at line ${chain.brokenLine}.`);
      return null;
    }
    events = AuditLog.readAll(auditPath);
  } catch {
    problems.push(`FAIL run ${ref.runId}: audit.jsonl is not valid JSONL.`);
    return null;
  }

  const calls = results.sieCalls as Record<string, unknown>;
  const totalCalls = CAPABILITIES.reduce((s, c) => s + (typeof calls[c] === "number" ? (calls[c] as number) : 0), 0);
  if (ref.arm === "with-sie") {
    const why =
      withSieAuditProblem(events) ??
      (results.settings.contextBlock !== "sie"
        ? `results.json settings.contextBlock is ${JSON.stringify(results.settings.contextBlock)}, not "sie"`
        : row.contextSource !== "sie"
          ? `results.json abRow.contextSource is ${JSON.stringify(row.contextSource)}, not "sie"`
          : null);
    if (why !== null) {
      problems.push(`FAIL run ${ref.runId}: with-SIE run shows no live SIE call: ${why}.`);
      return null;
    }
  } else {
    const n = events.filter((e) => e.type === "sie_call").length;
    if (n > 0 || totalCalls > 0) {
      problems.push(`FAIL run ${ref.runId}: without-SIE run made SIE calls (${n} sie_call event(s), sieCalls total ${totalCalls}).`);
      return null;
    }
  }
  return { ref, ...abRowFromResults(results as { abRow: ABRow; failure?: unknown; settings?: unknown }), results, events };
}

function isMock(run: LoadedRun): boolean {
  if ((run.results.settings as Record<string, unknown>).model === MOCK_MODEL || run.row.model === MOCK_MODEL) return true;
  return run.events.some(
    (e) => e.type === "llm_call" && isObject(e.detail) && (e.detail.model === MOCK_MODEL || e.detail.requestedModel === MOCK_MODEL),
  );
}

function rel(root: string, p: string): string {
  const r = relative(root, p);
  return r !== "" && !r.startsWith("..") && !/^[a-zA-Z]:/.test(r) ? r.split("\\").join("/") : p;
}

export function runAbTable(opts: AbTableOptions): AbTableResult {
  const problems: string[] = [];
  const info: string[] = [];
  const root = resolve(opts.root);
  const evidenceDir = resolve(opts.evidenceDir);
  const runsPath = join(evidenceDir, "ab-runs.json");
  const indexPath = join(evidenceDir, "evidence-index.json");
  const fail = (): AbTableResult => ({ ok: false, problems, info, rows: 0, entries: { added: 0, replaced: 0, removed: 0 } });

  if (!existsSync(runsPath)) {
    problems.push(
      `FAIL ab-runs: ${rel(root, runsPath)} does not exist. List the A/B runs there as ` +
        `[{"functionName": "isValid", "arm": "with-sie", "runId": "<run id>"}, ...] (task 5.4).`,
    );
  }
  if (!existsSync(indexPath)) {
    problems.push(
      `FAIL index: ${rel(root, indexPath)} does not exist. Task 3.5 seeds it with {"entries": []} (npm run evidence-add).`,
    );
  }
  if (problems.length > 0) return fail();

  const runsJson = readJson(runsPath);
  if (!runsJson.ok) {
    problems.push(`FAIL ab-runs: ${rel(root, runsPath)} is not valid JSON.`);
    return fail();
  }
  const indexJson = readJson(indexPath);
  if (!indexJson.ok || !isObject(indexJson.value) || !Array.isArray(indexJson.value.entries)) {
    problems.push(`FAIL index: ${rel(root, indexPath)} is not valid JSON with an "entries" array.`);
    return fail();
  }
  const refs = parseRuns(runsJson.value, problems);
  if (problems.length > 0) return fail();

  const runs: LoadedRun[] = [];
  for (const ref of refs) {
    const r = loadRun(evidenceDir, ref, problems);
    if (r) runs.push(r);
  }
  if (problems.length > 0) return fail();

  // Build and render the table.
  const byRunId = new Map(runs.map((r) => [r.ref.runId, r]));
  const rows = orderAbRows(assignSampleSizes(runs.map((r) => r.row)));
  const md = [
    "# A/B table",
    "",
    "Generated by `npm run ab-table` from `docs/evidence/ab-runs.json` and the run directories next to it. Do not edit by hand.",
    "",
    abTable(rows),
    "",
  ].join("\n");
  const tableJson = { source: "ab-runs.json", rows };

  // Map every anchor id the rows can print to its row and field.
  const expected = new Map<string, { i: number; field: string }>();
  rows.forEach((r, i) => {
    for (const field of ANCHOR_FIELDS) {
      const id = anchorId(r, field);
      const prev = expected.get(id);
      if (prev && prev.i !== i) problems.push(`FAIL anchor: rows ${prev.i} and ${i} share anchor id ${id} (run ids collide after escaping).`);
      expected.set(id, { i, field });
    }
  });
  if (problems.length > 0) return fail();

  const generated: EvidenceEntry[] = [];
  const genIds = new Set<string>();
  for (const a of extractAnchors(md)) {
    if (!a.id.startsWith("ab-")) continue;
    if (genIds.has(a.id)) continue;
    const hit = expected.get(a.id);
    if (!hit) {
      problems.push(`FAIL anchor: ab-table.md line ${a.line} prints @${a.id}, which matches no row field this script knows.`);
      continue;
    }
    const row = rows[hit.i]!;
    const run = byRunId.get(row.runId)!;
    const base = { id: a.id, number: a.value, runId: row.runId, llmLabel: isMock(run) ? ("mock LLM" as const) : ("live LLM" as const) };
    let entry: EvidenceEntry;
    if (hit.field === "n") {
      entry =
        row.n === 1
          ? { ...base, file: `${row.runId}/results.json`, field: "abRow.n" }
          : { ...base, file: "ab-table.json", field: `rows[${hit.i}].n` };
    } else if (hit.field === "sie-credit") {
      problems.push(
        `FAIL anchor: run ${row.runId} prints SIE credit ${a.value}, but results.json has no numeric credit field to cite.`,
      );
      continue;
    } else {
      const field =
        hit.field === "input-tokens"
          ? run.tokenFields.inputTokens
          : hit.field === "output-tokens"
            ? run.tokenFields.outputTokens
            : RESULTS_FIELDS[hit.field]!;
      entry = { ...base, file: `${row.runId}/results.json`, field };
    }
    // Self-check against the run file before anything is written.
    if (entry.file !== "ab-table.json") {
      const r = resolveField(evidenceDir, entry.file, entry.field);
      if (!r.ok || !numbersEqual(entry.number, r.value)) {
        problems.push(
          `FAIL anchor: run ${row.runId} @${a.id} prints ${JSON.stringify(a.value)} but ${entry.file} ${entry.field} is ` +
            `${r.ok ? JSON.stringify(r.value) : `<${r.reason}>`}.`,
        );
        continue;
      }
    }
    genIds.add(a.id);
    generated.push(entry);
  }
  if (problems.length > 0) return fail();

  // Merge into the index: replace by id in place, drop stale ab- entries, append new ones.
  const genById = new Map(generated.map((e) => [e.id, e]));
  const placed = new Set<string>();
  let replaced = 0;
  let removed = 0;
  const merged: unknown[] = [];
  for (const e of indexJson.value.entries as unknown[]) {
    const id = isObject(e) && typeof e.id === "string" ? e.id : undefined;
    if (id !== undefined && genById.has(id)) {
      if (placed.has(id)) {
        removed++;
        continue;
      }
      merged.push(genById.get(id));
      placed.add(id);
      replaced++;
    } else if (id !== undefined && id.startsWith("ab-")) {
      removed++;
      info.push(`removed stale entry ${id}`);
    } else {
      merged.push(e);
    }
  }
  let added = 0;
  for (const e of generated) {
    if (!placed.has(e.id)) {
      merged.push(e);
      added++;
    }
  }

  writeFileSync(join(evidenceDir, "ab-table.json"), JSON.stringify(tableJson, null, 2) + "\n");
  writeFileSync(join(evidenceDir, "ab-table.md"), md);
  writeFileSync(indexPath, JSON.stringify({ ...indexJson.value, entries: merged }, null, 2) + "\n");
  info.push(`wrote ${rel(root, join(evidenceDir, "ab-table.md"))} (${rows.length} rows)`);
  info.push(`wrote ${rel(root, join(evidenceDir, "ab-table.json"))}`);
  info.push(`updated ${rel(root, indexPath)}: ${added} added, ${replaced} replaced, ${removed} removed`);
  return { ok: true, problems, info, rows: rows.length, entries: { added, replaced, removed } };
}

export function parseArgs(argv: string[], cwd: string = process.cwd()): AbTableOptions {
  let root: string | undefined;
  let evidenceDir: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${t} needs a value`);
      i++;
      return v;
    };
    if (t === "--root") root = next();
    else if (t === "--evidence-dir") evidenceDir = next();
    else throw new Error(`unknown argument: ${t}`);
  }
  const r = resolve(cwd, root ?? ".");
  return { root: r, evidenceDir: resolve(r, evidenceDir ?? join("docs", "evidence")) };
}

export function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
): number {
  let opts: AbTableOptions;
  try {
    opts = parseArgs(argv);
  } catch (e) {
    err(`ab-table: ${(e as Error).message}`);
    err("usage: ab-table [--root <dir>] [--evidence-dir <dir>]");
    return 1;
  }
  const r = runAbTable(opts);
  for (const line of r.info) out(line);
  if (!r.ok) {
    for (const p of r.problems) err(p);
    err(`ab-table: FAILED with ${r.problems.length} problem(s); nothing written.`);
    return 1;
  }
  out(`ab-table: OK. ${r.rows} rows.`);
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
