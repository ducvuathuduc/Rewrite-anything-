// Replayer: runs the ported Unit over every recorded Case and hands the target
// Observations to the Differ (task 7.1; Requirements 5.1, 5.7, 5.9, 5.10, 6.4,
// 6.7; design "Parity_Engine stages / Replayer").
//
// One `replay` call handles one Unit, in this order:
//
// 1. Digest check. The digest in the metadata line is compared with the
//    SHA-256 of the entry lines before anything else runs, so a changed entry
//    is "trace tampered" whatever else it breaks (a changed origin would also
//    break the Case counts). Both digests go to the Audit_Log; no build runs
//    and no Case runs (Requirement 5.7).
// 2. Parse with the Trace_Codec. Any other malformation, or a Trace_File
//    recorded for a different Unit, is "trace error"; no build, no Case.
// 3. Build the port. A non-zero exit code is "build failed" with the exit
//    code and the last 50 lines of the build output; zero Cases run
//    (Requirement 5.9).
// 4. Each entry in file order. An "unrecordable" entry is not replayed and is
//    listed (Requirement 5.1). Every other entry runs under the Trace_File's
//    instant, seed and variables and under the entry's own zone and locale
//    (Requirement 6.4), twice, in two separate `runCase` calls; each adapter
//    call starts a fresh child with the 10 s limit (Requirement 2.7). Two
//    runs that differ in any field give a Nondeterminism_Signal naming the
//    Case and the fields; the port fails, and replay goes on so every Case is
//    still compared (Requirement 6.7). An adapter that returns no Observation
//    gives `{ kind: "missing", reason }`, carried as the target Observation
//    (Requirement 5.10); the Differ counts it as an "outcome" Divergence.
// 5. The Differ (`compareCases`) compares the first target run of every
//    replayed entry with the recorded source Observation. Every Divergence is
//    returned, no cap (Requirements 5.3, 5.4).
//
// The Replayer writes no file. Its verdict is data for the Parity_Gate (task
// 10.1): `exitCode` is 0 only when at least one entry was replayed, the Differ
// found zero Divergences and no Nondeterminism_Signal was raised.
// Adapter errors (a bug in an adapter, not a Case outcome) propagate, as in
// the Recorder.
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import type { CaseEnv, TargetAdapter } from "../adapters/types.js";
import type { AuditLog } from "../audit.js";
import type { Canonical } from "./canonical.js";
import { type CaseComparison, type DifferOptions, compareCases } from "./differ.js";
import { combinations } from "./pinned-env.js";
import { type NondeterminismSignal, observationDiff } from "./recorder.js";
import { unitId } from "./run-config.js";
import { type TraceError, type TraceMeta, parseTrace, traceDigest } from "./trace-codec.js";
import type { CaseOrigin, Divergence, Observation, ObservationView, TraceEntry, UnitSignature } from "./types.js";

/** Audit_Log `engine` field of every Replayer event. */
export const REPLAYER_ENGINE = "replayer";

/** Lines of build output kept on a failed build (Requirement 5.9). */
export const BUILD_TAIL_LINES = 50;

export interface ReplayOptions {
  /** Trace_File contents as read from disk (bytes) or already decoded. */
  trace: string | Uint8Array;
  /** Signature of the Unit; must name the Unit the Trace_File was recorded for. */
  signature: UnitSignature;
  adapter: TargetAdapter;
  /** Directory of the ported Unit, passed to `build` and `runCase`. */
  portDir: string;
  /** Differ options for the Unit (`differOptions(pair, config, unit)`). */
  differ: DifferOptions;
  /** The run's Audit_Log (`sandbox.audit`). */
  audit: Pick<AuditLog, "append">;
}

/** A recorded entry that was not replayed because the source could not observe it. */
export interface NotReplayedCase {
  origin: CaseOrigin;
  args: Canonical[];
  zone: string;
  locale: string;
  /** The Recorder's reason. */
  reason: string;
}

/** Replayed entry counts for one (zone, locale) combination (Requirement 6.4). */
export interface ReplayComboCount {
  zone: string;
  locale: string;
  real: number;
  generated: number;
}

export interface ReplayCounts {
  /** Replayed entries by origin. */
  real: number;
  generated: number;
  /** Entries recorded as unrecordable. */
  unrecordable: number;
  replayed: number;
  /** Equal to `unrecordable`: every unrecordable entry, and only those, is skipped. */
  notReplayed: number;
}

export type ReplayResult =
  | {
      status: "trace tampered";
      exitCode: 1;
      unit: string;
      expectedDigest: string;
      computedDigest: string;
      message: string;
    }
  | { status: "trace error"; exitCode: 1; unit: string; error?: TraceError; message: string }
  | {
      status: "build failed";
      exitCode: 1;
      unit: string;
      traceDigest: string;
      buildExitCode: number;
      /** Last 50 lines of the build output. */
      buildTail: string;
      /** Always 0 (Requirement 5.9). */
      casesRun: 0;
      message: string;
    }
  | {
      status: "replayed";
      /** 0 only with at least one replayed entry, zero Divergences and no Nondeterminism_Signal. */
      exitCode: 0 | 1;
      unit: string;
      meta: TraceMeta;
      traceDigest: string;
      buildExitCode: 0;
      /** One per replayed entry, in file order; `target` is the first of the two runs. */
      comparisons: CaseComparison[];
      /** Every Divergence, in entry order, no cap. */
      divergences: Divergence[];
      /** One per replayed entry whose two target runs differ. */
      nondeterminism: NondeterminismSignal[];
      notReplayed: NotReplayedCase[];
      counts: ReplayCounts;
      byCombo: ReplayComboCount[];
    };

// ---------------------------------------------------------------------------
// Helpers

/** The last `n` lines of `output`; "\r\n" counts as one line end and a final line end adds no empty line. */
export function lastLines(output: string, n: number = BUILD_TAIL_LINES): string {
  const lines = output.split(/\r?\n/);
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.slice(-n).join("\n");
}

function decodeText(input: string | Uint8Array): string | undefined {
  if (typeof input === "string") return input;
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(input);
  } catch {
    return undefined;
  }
}

/**
 * The metadata digest and the digest computed over the entry lines, computed
 * the way the Trace_Codec does. Undefined when the file is too broken for a
 * digest comparison (not UTF-8, no metadata line, no digest string); the
 * parser then names the fault.
 */
export function digestPair(input: string | Uint8Array): { expected: string; computed: string } | undefined {
  const text = decodeText(input);
  if (text === undefined) return undefined;
  const lf = text.indexOf("\n");
  if (lf === -1) return undefined;
  let meta: unknown;
  try {
    meta = JSON.parse(text.slice(0, lf));
  } catch {
    return undefined;
  }
  if (typeof meta !== "object" || meta === null) return undefined;
  const expected = (meta as { digest?: unknown }).digest;
  if (typeof expected !== "string") return undefined;
  const lines = text.slice(lf + 1).split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return { expected, computed: traceDigest(lines) };
}

function caseText(args: readonly Canonical[]): string {
  const s = JSON.stringify(args);
  return s.length > 200 ? `${s.slice(0, 200)}...` : s;
}

type RecordedEntry = Extract<TraceEntry, { obs: Observation }>;

function isRecorded(e: TraceEntry): e is RecordedEntry {
  return "obs" in e;
}

// ---------------------------------------------------------------------------
// Replayer

/** Replays one Unit's Trace_File against the port. Writes no file. */
export async function replay(opts: ReplayOptions): Promise<ReplayResult> {
  const unit = unitId(opts.signature.unit);
  const audit = (detail: Record<string, unknown>): void => {
    opts.audit.append(REPLAYER_ENGINE, "verdict", { unit, stage: "replay", ...detail });
  };

  // 1. Digest before anything runs (Requirement 5.7).
  const digests = digestPair(opts.trace);
  if (digests !== undefined && digests.expected !== digests.computed) {
    audit({ verdict: "trace tampered", expectedDigest: digests.expected, computedDigest: digests.computed });
    return {
      status: "trace tampered",
      exitCode: 1,
      unit,
      expectedDigest: digests.expected,
      computedDigest: digests.computed,
      message: `${unit}: trace tampered: metadata digest ${digests.expected}, entries digest ${digests.computed}; no Case replayed`,
    };
  }

  // 2. Parse.
  const parsed = parseTrace(opts.trace);
  if (!parsed.ok) {
    audit({ verdict: "trace error", reason: parsed.error.reason, line: parsed.error.line });
    return { status: "trace error", exitCode: 1, unit, error: parsed.error, message: `${unit}: Trace_File rejected: ${parsed.error.message}` };
  }
  const { meta, entries } = parsed;
  if (meta.unit !== unit) {
    audit({ verdict: "trace error", reason: "unit mismatch", traceUnit: meta.unit });
    return { status: "trace error", exitCode: 1, unit, message: `${unit}: Trace_File was recorded for ${meta.unit}` };
  }

  // 3. Build first (Requirement 5.9).
  const build = await opts.adapter.build(opts.portDir);
  if (build.exitCode !== 0) {
    const buildTail = lastLines(build.output);
    audit({ verdict: "build failed", buildExitCode: build.exitCode, digest: meta.digest });
    return {
      status: "build failed",
      exitCode: 1,
      unit,
      traceDigest: meta.digest,
      buildExitCode: build.exitCode,
      buildTail,
      casesRun: 0,
      message: `${unit}: build failed with exit code ${build.exitCode}; no Case replayed`,
    };
  }

  // 4. Every entry under its own zone and locale, twice.
  const byCombo: ReplayComboCount[] = combinations(meta.env).map((c) => ({ zone: c.zone, locale: c.locale, real: 0, generated: 0 }));
  const comboOf = (zone: string, locale: string): ReplayComboCount => {
    let c = byCombo.find((x) => x.zone === zone && x.locale === locale);
    if (c === undefined) {
      c = { zone, locale, real: 0, generated: 0 };
      byCombo.push(c);
    }
    return c;
  };
  const comparisons: CaseComparison[] = [];
  const nondeterminism: NondeterminismSignal[] = [];
  const notReplayed: NotReplayedCase[] = [];

  for (const e of entries) {
    if (!isRecorded(e)) {
      notReplayed.push({ origin: e.origin, args: e.args, zone: e.zone, locale: e.locale, reason: e.unrecordable.reason });
      continue;
    }
    const env: CaseEnv = { instant: meta.env.instant, zone: e.zone, locale: e.locale, seed: meta.env.seed, vars: { ...meta.env.vars } };
    const cs = { origin: e.origin, ...(e.seed !== undefined ? { seed: e.seed } : {}), args: e.args };
    const first: ObservationView = await opts.adapter.runCase(opts.portDir, opts.signature, cs, env);
    const second: ObservationView = await opts.adapter.runCase(opts.portDir, opts.signature, cs, env);
    const fields = observationDiff(first, second);
    if (fields.length > 0) {
      nondeterminism.push({
        kind: "nondeterministic observation",
        unit,
        origin: e.origin,
        args: e.args,
        zone: e.zone,
        locale: e.locale,
        fields,
        first,
        second,
      });
    }
    comboOf(e.zone, e.locale)[e.origin]++;
    comparisons.push({ case: e.args, origin: e.origin, zone: e.zone, locale: e.locale, source: e.obs, target: first });
  }

  // 5. Differ.
  const divergences = compareCases(comparisons, opts.differ);

  const counts: ReplayCounts = { real: 0, generated: 0, unrecordable: notReplayed.length, replayed: comparisons.length, notReplayed: notReplayed.length };
  for (const c of comparisons) counts[c.origin]++;
  const exitCode = counts.replayed > 0 && divergences.length === 0 && nondeterminism.length === 0 ? 0 : 1;

  audit({
    verdict: exitCode === 0 ? "replayed clean" : "replayed with failures",
    digest: meta.digest,
    counts,
    divergences: divergences.length,
    nondeterminism: nondeterminism.map((s) => ({ origin: s.origin, args: caseText(s.args), zone: s.zone, locale: s.locale, fields: s.fields })),
  });

  return {
    status: "replayed",
    exitCode,
    unit,
    meta,
    traceDigest: meta.digest,
    buildExitCode: 0,
    comparisons,
    divergences,
    nondeterminism,
    notReplayed,
    counts,
    byCombo,
  };
}
