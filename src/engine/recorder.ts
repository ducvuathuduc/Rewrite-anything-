// Recorder: records what the original Unit returns, throws and prints
// (task 6.1; Requirements 3.1, 3.2, 3.4, 3.6-3.10, 6.4, 6.6; design
// "Parity_Engine stages / Recorder").
//
// One `record` call handles one Unit:
//
// 1. Read the Unit_Signature, then parse the user fixture file when one is
//    given. A fixture error stops the run before any Case runs (Requirement 3.9).
// 2. Real_Inputs, in read order: the adapter's harvest of literal test calls,
//    then the fixture Cases. A Real_Input whose arguments equal (canonicalEquals)
//    an earlier one is dropped; the first read is kept (Requirement 3.4). The
//    harvest's count of skipped non-literal calls is reported.
// 3. Generated_Inputs, in the order the CaseSource yields them (the Fuzzer,
//    task 9.1, under the case budget of Requirement 7.6). They are not deduped.
// 4. Every Case runs once per (zone, locale) of the Pinned_Environment cross
//    product, zone-major (Requirement 6.4). Each run is done twice, in two
//    separate `runCase` calls (each adapter call starts a fresh child). Any
//    field that differs between the two is a Nondeterminism_Signal: the run
//    stops, writes no Trace_File and sends the Unit to the Refuse_Path
//    (Requirement 6.6). When both runs give no Observation the entry is
//    "unrecordable" with the adapter's reason (Requirement 3.7).
// 5. Zero recorded entries (no Cases, or every one unrecordable) ends the run
//    with "no recordable cases", a non-zero exit code and no Trace_File
//    (Requirement 3.10).
// 6. Otherwise the Trace_File is printed with the Trace_Codec (key values
//    redacted, Requirement 32.7) and written through the Sandbox, which the
//    Guard confines to the sandbox output directory (Requirement 3.8). The
//    Recorder itself writes nothing else; the source checkout is only read.
//
// Output is a function of its inputs only (Requirement 3.6): no time stamps,
// no run ids and no host paths go into the Trace_File.
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { CaseEnv, SourceAdapter } from "../adapters/types.js";
import { currentKeyValues } from "../config.js";
import { type Canonical, canonicalEquals } from "./canonical.js";
import { type FixtureFileError, fixtureEvidence, parseFixtureFile } from "./fixture-file.js";
import { combinations } from "./pinned-env.js";
import { unitId } from "./run-config.js";
import { GuardBlockedError, type Sandbox } from "./sandbox.js";
import { type Toolchain, type TraceCounts, TraceCodecError, countEntries, parseTrace, printTrace, traceDigest } from "./trace-codec.js";
import type { Case, CaseOrigin, MutatedArg, ObservationView, PinnedEnv, TraceEntry, UnitRef, UnitSignature } from "./types.js";

/** Audit_Log `engine` field of every Recorder event. */
export const RECORDER_ENGINE = "recorder";

/** Generated_Inputs for a Unit: the Fuzzer (task 9.1) or any other producer. */
export interface CaseSource {
  cases(signature: UnitSignature): Iterable<Case> | AsyncIterable<Case>;
}

/** A CaseSource that yields the given Cases (tests, or Cases generated elsewhere). */
export function staticCaseSource(cases: Iterable<Case> | AsyncIterable<Case>): CaseSource {
  return { cases: () => cases };
}

export interface RecordOptions {
  /** Source checkout root, passed to the adapter; never written. */
  repoRoot: string;
  unit: UnitRef;
  adapter: SourceAdapter;
  /** Validated Pinned_Environment (`resolveRunConfig`). */
  env: PinnedEnv;
  /** Fuzzer seed recorded in the Trace_File metadata. */
  seed: number;
  /** Source repository commit recorded in the Trace_File metadata. */
  commit: string;
  /** Source toolchain name and version (from the registry's version query). */
  toolchain: Toolchain;
  /** The run's sandbox; the only place the Trace_File is written. */
  sandbox: Sandbox;
  /** Generated_Inputs; none when absent. Non-"generated" origins are recorded as "generated". */
  generated?: CaseSource | Iterable<Case> | AsyncIterable<Case>;
  /** User fixture file; parsed before any Case runs. `path` is used in messages only. */
  fixture?: { path: string; text: string | Uint8Array };
  /** Trace_File path relative to the sandbox output directory. Default `traceFileName(unit)`. */
  tracePath?: string;
  /** Key values to redact; default `currentKeyValues()`. */
  keyValues?: readonly string[];
}

/** A Case the source could not observe (Requirement 3.7). */
export interface UnrecordableCase {
  origin: CaseOrigin;
  args: Canonical[];
  zone: string;
  locale: string;
  reason: string;
}

/** Recorded Case counts for one (zone, locale) combination (Requirement 6.4). */
export interface ComboCount {
  zone: string;
  locale: string;
  real: number;
  generated: number;
}

/** Two runs of one Case gave different Observations (Requirement 6.6). */
export interface NondeterminismSignal {
  kind: "nondeterministic observation";
  unit: string;
  origin: CaseOrigin;
  args: Canonical[];
  zone: string;
  locale: string;
  /** Observation fields that differ between the two runs. */
  fields: string[];
  first: ObservationView;
  second: ObservationView;
}

interface Summary {
  unit: string;
  /** Non-literal test calls skipped while harvesting (Requirement 3.4). */
  skippedRealInputs: number;
  /** Real_Inputs dropped as equal to an earlier one. */
  duplicateRealInputs: number;
}

export type RecordResult =
  | (Summary & {
      status: "recorded";
      exitCode: 0;
      /** Absolute path of the written Trace_File. */
      tracePath: string;
      text: string;
      digest: string;
      entries: TraceEntry[];
      counts: TraceCounts;
      byCombo: ComboCount[];
      unrecordable: UnrecordableCase[];
    })
  | (Summary & { status: "fixture error"; exitCode: 1; error: FixtureFileError & { path: string }; message: string })
  | (Summary & { status: "nondeterminism"; exitCode: 1; signal: NondeterminismSignal; message: string })
  | (Summary & { status: "no recordable cases"; exitCode: 1; unrecordable: UnrecordableCase[]; message: string })
  | (Summary & { status: "trace error"; exitCode: 1; message: string })
  | (Summary & { status: "guard blocked"; exitCode: 1; ruleId: string; message: string });

// ---------------------------------------------------------------------------
// Helpers

/** Default Trace_File name for a Unit: a readable, file-name-safe form plus a short hash of the Unit id. */
export function traceFileName(unit: UnitRef): string {
  const id = unitId(unit);
  const safe = id.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+/, "").slice(0, 120) || "unit";
  const hash = createHash("sha256").update(id, "utf8").digest("hex").slice(0, 12);
  return `traces/${safe}-${hash}.trace`;
}

function argsEqual(a: readonly Canonical[], b: readonly Canonical[]): boolean {
  return a.length === b.length && a.every((x, i) => canonicalEquals(x, b[i]));
}

/** Real_Inputs with later duplicates dropped; the first read is kept. */
export function dedupeRealInputs(cases: readonly Case[]): { cases: Case[]; dropped: number } {
  const kept: Case[] = [];
  let dropped = 0;
  for (const c of cases) {
    if (kept.some((k) => argsEqual(k.args, c.args))) dropped++;
    else kept.push(c);
  }
  return { cases: kept, dropped };
}

function mutatedEqual(a: readonly MutatedArg[], b: readonly MutatedArg[]): boolean {
  return a.length === b.length && a.every((m, i) => m.position === b[i].position && m.name === b[i].name && canonicalEquals(m.value, b[i].value));
}

/**
 * The Observation fields that differ between two runs of the same Case, in a
 * fixed order; empty when the runs agree. Comparison is exact: no Numeric_Policy,
 * no stdout normalisation. Two `missing` results agree whatever their reasons.
 */
export function observationDiff(a: ObservationView, b: ObservationView): string[] {
  if (a.kind !== b.kind) return ["outcome kind"];
  if (a.kind === "missing" || b.kind === "missing") return [];
  const fields: string[] = [];
  if (a.kind === "return" && b.kind === "return") {
    if (!canonicalEquals(a.value, b.value)) fields.push("value");
  } else if (a.kind === "throw" && b.kind === "throw") {
    if (a.error.kind !== b.error.kind) fields.push("error kind");
    if (a.error.mappedKind !== b.error.mappedKind) fields.push("mapped error kind");
    if (a.error.message !== b.error.message) fields.push("error message");
  }
  if (a.stdout !== b.stdout) fields.push("stdout");
  if (!mutatedEqual(a.mutated, b.mutated)) fields.push("mutated");
  return fields;
}

async function collect(src: Iterable<Case> | AsyncIterable<Case>): Promise<Case[]> {
  const out: Case[] = [];
  for await (const c of src) out.push(c);
  return out;
}

function isCaseSource(x: unknown): x is CaseSource {
  return typeof x === "object" && x !== null && typeof (x as CaseSource).cases === "function";
}

function caseText(args: readonly Canonical[]): string {
  const s = JSON.stringify(args);
  return s.length > 200 ? `${s.slice(0, 200)}...` : s;
}

/**
 * Runs one Case under one (zone, locale) twice (Requirement 6.6) and returns
 * its Trace entry, or the Nondeterminism_Signal when the two runs differ.
 */
async function observeTwice(
  adapter: SourceAdapter,
  repoRoot: string,
  signature: UnitSignature,
  cs: Case,
  env: CaseEnv,
  id: string,
): Promise<{ entry: TraceEntry } | { signal: NondeterminismSignal; message: string }> {
  const first = await adapter.runCase(repoRoot, signature, cs, env);
  const second = await adapter.runCase(repoRoot, signature, cs, env);
  const fields = observationDiff(first, second);
  if (fields.length > 0) {
    const signal: NondeterminismSignal = {
      kind: "nondeterministic observation",
      unit: id,
      origin: cs.origin,
      args: cs.args,
      zone: env.zone,
      locale: env.locale,
      fields,
      first,
      second,
    };
    const message =
      `Nondeterminism_Signal: ${id}: two runs of ${cs.origin} Case ${caseText(cs.args)} under ${env.zone} / ${env.locale} ` +
      `differ in ${fields.join(", ")}; no Trace_File written, Unit refused`;
    return { signal, message };
  }
  const head = { origin: cs.origin, ...(cs.seed !== undefined ? { seed: cs.seed } : {}), zone: env.zone, locale: env.locale, args: cs.args };
  return { entry: first.kind === "missing" ? { ...head, unrecordable: { reason: first.reason } } : { ...head, obs: first } };
}

// ---------------------------------------------------------------------------
// Recorder

/**
 * Records one Unit. Never writes outside the sandbox output directory; writes
 * the Trace_File only when every Case agreed with itself and at least one Case
 * was recorded. Adapter errors (a bug in an adapter, not a Case outcome) propagate.
 */
export async function record(opts: RecordOptions): Promise<RecordResult> {
  const id = unitId(opts.unit);
  const summary: Summary = { unit: id, skippedRealInputs: 0, duplicateRealInputs: 0 };
  const audit = (type: "refusal" | "verdict", detail: Record<string, unknown>): void => {
    opts.sandbox.audit.append(RECORDER_ENGINE, type, { unit: id, ...detail });
  };

  const evidence = opts.fixture === undefined ? undefined : fixtureEvidence(opts.fixture.text);
  const signature = await opts.adapter.readSignature(opts.repoRoot, opts.unit, evidence);

  // 1. Fixture file first: an error stops the run before any Case runs.
  let fixtureCases: Case[] = [];
  if (opts.fixture !== undefined) {
    const parsed = parseFixtureFile(opts.fixture.text, signature);
    if (!parsed.ok) {
      const message = `${opts.fixture.path}:${parsed.error.line}: ${parsed.error.message}`;
      audit("refusal", { reason: "fixture error", path: opts.fixture.path, line: parsed.error.line, error: parsed.error.reason });
      return { ...summary, status: "fixture error", exitCode: 1, error: { ...parsed.error, path: opts.fixture.path }, message };
    }
    fixtureCases = parsed.cases;
  }

  // 2. Real_Inputs in read order, deduped.
  const harvest = await opts.adapter.harvestRealInputs(opts.repoRoot, signature);
  summary.skippedRealInputs = harvest.skipped;
  const realRead: Case[] = [...harvest.cases, ...fixtureCases].map((c) => ({ ...c, origin: "real" }));
  const real = dedupeRealInputs(realRead);
  summary.duplicateRealInputs = real.dropped;

  // 3. Generated_Inputs in the order produced.
  const src = opts.generated === undefined ? [] : isCaseSource(opts.generated) ? opts.generated.cases(signature) : opts.generated;
  const generated: Case[] = (await collect(src)).map((c) => ({ ...c, origin: "generated" }));

  // 4. Every Case x (zone, locale), each run twice.
  const combos: CaseEnv[] = combinations(opts.env);
  const entries: TraceEntry[] = [];
  const unrecordable: UnrecordableCase[] = [];
  const byCombo: ComboCount[] = combos.map((c) => ({ zone: c.zone, locale: c.locale, real: 0, generated: 0 }));

  for (const cs of [...real.cases, ...generated]) {
    for (let ci = 0; ci < combos.length; ci++) {
      const env = combos[ci];
      const run = await observeTwice(opts.adapter, opts.repoRoot, signature, cs, env, id);
      if ("signal" in run) {
        audit("refusal", { reason: "nondeterminism", origin: cs.origin, args: cs.args, zone: env.zone, locale: env.locale, fields: run.signal.fields });
        return { ...summary, status: "nondeterminism", exitCode: 1, signal: run.signal, message: run.message };
      }
      entries.push(run.entry);
      if ("unrecordable" in run.entry) {
        unrecordable.push({ origin: cs.origin, args: cs.args, zone: env.zone, locale: env.locale, reason: run.entry.unrecordable.reason });
      } else {
        byCombo[ci][cs.origin]++;
      }
    }
  }

  // 5. Zero recorded Cases: refuse, no Trace_File.
  const recorded = entries.length - unrecordable.length;
  if (recorded === 0) {
    const why = entries.length === 0 ? "no Real_Inputs and no Generated_Inputs" : `all ${entries.length} Case run(s) unrecordable`;
    const message = `${id}: no recordable cases (${why}); no Trace_File written`;
    audit("refusal", { reason: "no recordable cases", cases: entries.length, unrecordable: unrecordable.length });
    return { ...summary, status: "no recordable cases", exitCode: 1, unrecordable, message };
  }

  // 6. Print and write through the Sandbox.
  let text: string;
  try {
    text = printTrace(
      { commit: opts.commit, unit: id, env: opts.env, seed: opts.seed, toolchain: opts.toolchain },
      entries,
      { keyValues: opts.keyValues ?? currentKeyValues() },
    );
  } catch (e) {
    if (!(e instanceof TraceCodecError)) throw e;
    const message = `${id}: Trace_File not written: ${e.message}`;
    audit("refusal", { reason: "trace error", error: e.reason, limit: e.limit });
    return { ...summary, status: "trace error", exitCode: 1, message };
  }
  const lf = text.indexOf("\n");
  const entryLines = text.slice(lf + 1).split("\n").slice(0, -1);
  const digest = traceDigest(entryLines);

  let tracePath: string;
  try {
    tracePath = opts.sandbox.writeFile(opts.tracePath ?? traceFileName(opts.unit), text, RECORDER_ENGINE);
  } catch (e) {
    if (!(e instanceof GuardBlockedError)) throw e;
    return { ...summary, status: "guard blocked", exitCode: 1, ruleId: e.ruleId, message: `${id}: Trace_File not written: ${e.message}` };
  }
  const counts: TraceCounts = { real: 0, generated: 0, unrecordable: unrecordable.length };
  for (const e of entries) if ("obs" in e) counts[e.origin]++;
  audit("verdict", { stage: "record", status: "recorded", digest, counts, skippedRealInputs: summary.skippedRealInputs });
  return { ...summary, status: "recorded", exitCode: 0, tracePath, text, digest, entries, counts, byCombo, unrecordable };
}

// ---------------------------------------------------------------------------
// Appending Generated_Inputs to an existing Trace_File (Requirement 7.7)

export interface AppendOptions {
  /** Source checkout root, passed to the adapter; never written. */
  repoRoot: string;
  adapter: SourceAdapter;
  signature: UnitSignature;
  /** The run's sandbox; the Trace_File is read from and written back through it. */
  sandbox: Sandbox;
  /** Trace_File path, relative to the sandbox output directory or absolute. */
  tracePath: string;
  /** Cases to record, as Generated_Inputs; a Case without a seed gets the Trace_File's seed. */
  cases: readonly Case[];
  /** Key values to redact; default `currentKeyValues()`. */
  keyValues?: readonly string[];
}

export type AppendResult =
  | {
      status: "recorded";
      exitCode: 0;
      unit: string;
      /** Absolute path of the rewritten Trace_File. */
      tracePath: string;
      text: string;
      /** Digest before and after the append. */
      previousDigest: string;
      digest: string;
      /** The new entries, one per Case per (zone, locale), in order. */
      appended: TraceEntry[];
      entries: TraceEntry[];
      counts: TraceCounts;
    }
  | { status: "trace error"; exitCode: 1; unit: string; message: string }
  | { status: "nondeterminism"; exitCode: 1; unit: string; signal: NondeterminismSignal; message: string }
  | { status: "guard blocked"; exitCode: 1; unit: string; ruleId: string; message: string };

/**
 * Records more Generated_Inputs (the Fuzzer's shrunk Cases) into a Unit's
 * existing Trace_File: parses and verifies it, runs each Case under every
 * (zone, locale) of the recorded Pinned_Environment twice, appends the entries
 * after the existing ones, recomputes counts and digest, and rewrites the file
 * through the Sandbox. On a Nondeterminism_Signal, a Trace_File that fails to
 * parse, or a Guard block, the file is left unchanged.
 */
export async function appendCases(opts: AppendOptions): Promise<AppendResult> {
  const id = unitId(opts.signature.unit);
  const audit = (type: "refusal" | "verdict", detail: Record<string, unknown>): void => {
    opts.sandbox.audit.append(RECORDER_ENGINE, type, { unit: id, ...detail });
  };
  const abs = opts.sandbox.resolvePath(opts.tracePath);
  let raw: Buffer;
  try {
    raw = readFileSync(abs);
  } catch (e) {
    const message = `${id}: Trace_File not readable: ${(e as Error).message}`;
    audit("refusal", { reason: "trace error", stage: "append" });
    return { status: "trace error", exitCode: 1, unit: id, message };
  }
  const parsed = parseTrace(raw);
  if (!parsed.ok) {
    audit("refusal", { reason: "trace error", stage: "append", error: parsed.error.reason, line: parsed.error.line });
    return { status: "trace error", exitCode: 1, unit: id, message: `${id}: Trace_File not appended: ${parsed.error.message}` };
  }
  const { meta } = parsed;
  if (meta.unit !== id) {
    const message = `${id}: Trace_File belongs to Unit ${meta.unit}; not appended`;
    audit("refusal", { reason: "trace error", stage: "append", traceUnit: meta.unit });
    return { status: "trace error", exitCode: 1, unit: id, message };
  }

  const appended: TraceEntry[] = [];
  for (const c of opts.cases) {
    const cs: Case = { origin: "generated", seed: c.seed ?? meta.seed, args: c.args };
    for (const env of combinations(meta.env)) {
      const run = await observeTwice(opts.adapter, opts.repoRoot, opts.signature, cs, env, id);
      if ("signal" in run) {
        audit("refusal", { reason: "nondeterminism", stage: "append", origin: cs.origin, args: cs.args, zone: env.zone, locale: env.locale, fields: run.signal.fields });
        return { status: "nondeterminism", exitCode: 1, unit: id, signal: run.signal, message: run.message };
      }
      appended.push(run.entry);
    }
  }

  const entries = [...parsed.entries, ...appended];
  let text: string;
  try {
    text = printTrace(
      { commit: meta.commit, unit: meta.unit, env: meta.env, seed: meta.seed, toolchain: meta.toolchain },
      entries,
      { keyValues: opts.keyValues ?? currentKeyValues() },
    );
  } catch (e) {
    if (!(e instanceof TraceCodecError)) throw e;
    audit("refusal", { reason: "trace error", stage: "append", error: e.reason, limit: e.limit });
    return { status: "trace error", exitCode: 1, unit: id, message: `${id}: Trace_File not appended: ${e.message}` };
  }
  const lf = text.indexOf("\n");
  const digest = traceDigest(text.slice(lf + 1).split("\n").slice(0, -1));
  let tracePath: string;
  try {
    tracePath = opts.sandbox.writeFile(abs, text, RECORDER_ENGINE);
  } catch (e) {
    if (!(e instanceof GuardBlockedError)) throw e;
    return { status: "guard blocked", exitCode: 1, unit: id, ruleId: e.ruleId, message: `${id}: Trace_File not appended: ${e.message}` };
  }
  const counts = countEntries(entries);
  audit("verdict", { stage: "append", status: "recorded", previousDigest: meta.digest, digest, appended: appended.length, counts });
  return { status: "recorded", exitCode: 0, unit: id, tracePath, text, previousDigest: meta.digest, digest, appended, entries, counts };
}
