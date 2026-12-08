// Refuse_Path for Units with a Nondeterminism_Signal (task 10.1;
// Requirements 6.5, 6.6, 10.4; design "Reuse of existing safety and
// accounting engines / Refuse_Path").
//
// A signal comes from two places:
//   - the Source_Adapter's scan of the Unit and its callees (task 12.4): a
//     clock, zone, locale or random source the adapter cannot pin, with its
//     kind, file and 1-based line (Requirement 6.5);
//   - the Recorder, when two runs of one Case differ (Requirement 6.6); it has
//     no source line, so it is listed with the Unit's file and line 0 and the
//     Case and differing fields in `detail`.
//
// `refuse` records every signal in the Audit_Log ("refusal" entries, kind,
// file and line) and returns the Parity_Report fields for a "refused" Unit.
// It makes no LLM or SIE call and writes no file: the engine run writes the
// Parity_Report and the zero Cost_Ledger entry inside the sandbox output
// directory, and nothing else (Requirement 10.4). Any caller that is about to
// make an LLM call for a Unit calls `mustRefuse` first, so a signalled Unit
// gets zero LLM calls.
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import type { AuditLog } from "../audit.js";
import type { Canonical } from "./canonical.js";
import type { NondeterminismSignal } from "./recorder.js";
import type { NondeterminismRecord, UnitSignature } from "./types.js";

/** Audit_Log `engine` field of every Refuse_Path event. */
export const REFUSE_ENGINE = "refuse";

/** One finding of a source scanner (task 12.4). */
export interface ScanSignal {
  /** Source kind, for example "clock", "zone", "locale", "random", "thread", "network". */
  kind: string;
  /** File relative to the source checkout root. */
  file: string;
  /** 1-based line. */
  line: number;
  detail?: string;
}

/** Scans a Unit and its callees for sources the adapter cannot pin. */
export type Scanner = (repoRoot: string, signature: UnitSignature) => Promise<readonly ScanSignal[]> | readonly ScanSignal[];

function caseText(args: readonly Canonical[]): string {
  const s = JSON.stringify(args);
  return s.length > 200 ? `${s.slice(0, 200)}...` : s;
}

/** A scanner finding as a report record. */
export function fromScan(s: ScanSignal): NondeterminismRecord {
  return { kind: s.kind, file: s.file, line: s.line, side: "source", ...(s.detail === undefined ? {} : { detail: s.detail }) };
}

/** A Recorder or Replayer signal (two runs of a Case differ) as a report record. */
export function fromRun(s: NondeterminismSignal, file: string, side: "source" | "target"): NondeterminismRecord {
  return {
    kind: s.kind,
    file,
    line: 0,
    side,
    detail: `${s.origin} Case ${caseText(s.args)} under ${s.zone} / ${s.locale} differs between two runs in ${s.fields.join(", ")}`,
  };
}

/** True when the Unit must go to the Refuse_Path: any signal at all. Call before any LLM call for the Unit. */
export function mustRefuse(signals: readonly NondeterminismRecord[]): boolean {
  return signals.length > 0;
}

export interface Refusal {
  verdict: "refused";
  reason: string;
  signals: NondeterminismRecord[];
}

/**
 * Records each signal in the Audit_Log and returns the refusal. Throws when
 * there is no signal: a Unit is never refused without one.
 */
export function refuse(unit: string, signals: readonly NondeterminismRecord[], audit: Pick<AuditLog, "append">): Refusal {
  if (!mustRefuse(signals)) throw new RangeError(`refuse: ${unit} has no Nondeterminism_Signal`);
  for (const s of signals) {
    audit.append(REFUSE_ENGINE, "refusal", {
      unit,
      reason: "nondeterminism",
      kind: s.kind,
      file: s.file,
      line: s.line,
      side: s.side,
      ...(s.detail === undefined ? {} : { detail: s.detail }),
    });
  }
  const first = signals[0];
  const where = first.line > 0 ? `${first.file}:${first.line}` : first.file;
  const more = signals.length > 1 ? ` (and ${signals.length - 1} more)` : "";
  return {
    verdict: "refused",
    reason: `Nondeterminism_Signal ${first.kind} at ${where}${more}; refused before any LLM call, no files written outside the sandbox`,
    signals: [...signals],
  };
}
