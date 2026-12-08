// Engine data types (task 3.1; design "Data Models"; Requirements 2.1, 3, 4, 5, 6, 8, 9, 36).
// Types only. The wire format of these shapes is owned by the Trace_Codec (task 5.1).

import type { Canonical, CanonicalTag } from "./canonical.js";

/** One function or method selected for porting: source file and symbol name. */
export interface UnitRef {
  /** Path relative to the source checkout root, with "/" separators. */
  file: string;
  symbol: string;
}

/**
 * A Canonical_Value type, used in a Unit_Signature. Scalars are named by tag;
 * collections carry their member types; `union` covers optional and nullable
 * parameters (for example `int | null`).
 */
export type CanonicalType =
  | { t: Exclude<CanonicalTag, "list" | "set" | "map"> }
  | { t: "list"; of: CanonicalType }
  | { t: "set"; of: CanonicalType }
  | { t: "map"; key: CanonicalType; value: CanonicalType }
  | { t: "union"; of: CanonicalType[] };

export interface ParamSignature {
  name: string;
  type: CanonicalType;
  /** Post-call state is recorded and compared only for parameters marked mutable (Requirement 36.1). */
  mutable?: boolean;
}

/** The declared input and output types of a Unit, in Canonical_Value types. */
export interface UnitSignature {
  unit: UnitRef;
  params: ParamSignature[];
  returns: CanonicalType;
}

export type CaseOrigin = "real" | "generated";

/** One input tuple for a Unit, with its origin and seed. */
export interface Case {
  origin: CaseOrigin;
  /** The seed the Case was generated or recorded under. */
  seed?: number;
  args: Canonical[];
}

/** The fixed clock, zones, locales, seed and variables both adapters run under (Requirement 6). */
export interface PinnedEnv {
  /** ISO-8601 instant, for example "2026-01-15T12:00:00.000Z". */
  instant: string;
  /** IANA zone names; zones × locales is at most 25 (Requirement 6.4). */
  zones: string[];
  /** BCP 47 tags. */
  locales: string[];
  seed: number;
  /** User-declared variables passed to the child; every other parent variable is stripped. */
  vars: Record<string, string>;
  /** Fields left at their default value. */
  defaults: Array<"instant" | "zones" | "locales" | "seed" | "vars">;
}

/** Post-call state of one mutable argument (Requirement 36.1). */
export interface MutatedArg {
  /** 0-based argument position. */
  position: number;
  /** Parameter name from the Unit_Signature. */
  name: string;
  value: Canonical;
}

export interface ObservedError {
  /** Error kind as the harness reported it, for example "RangeError", "ValueError" or "timeout". */
  kind: string;
  /** The Error_Map target kind, when the map was applied (design writes it as "RangeError->panic"). */
  mappedKind?: string;
  message: string;
}

/** The recorded outcome of running one Case. */
export type Observation =
  | { kind: "return"; value: Canonical; stdout: string; mutated: MutatedArg[] }
  | { kind: "throw"; error: ObservedError; stdout: string; mutated: MutatedArg[] };

/** One Trace_File entry line: a recorded Case, or a Case the source could not observe. */
export type TraceEntry =
  | (Case & { zone: string; locale: string; obs: Observation })
  | (Case & { zone: string; locale: string; unrecordable: { reason: string } });

/**
 * An Observation as a Parity_Report shows it. `missing` covers a side with no
 * Observation: a target Case the adapter could not run, or an "unrepresentable"
 * input that was never sent (Requirement 7.8).
 */
export type ObservationView = Observation | { kind: "missing"; reason: string };

export type DivergenceKind =
  | "value"
  | "type"
  | "overflow"
  | "outcome"
  | "unmapped error"
  | "error kind"
  | "error message"
  | "mutation"
  | "unrepresentable";

export interface Divergence {
  case: Canonical[];
  origin: CaseOrigin;
  zone: string;
  locale: string;
  kind: DivergenceKind;
  /** Compared fields that differ. */
  fields: string[];
  source: ObservationView;
  target: ObservationView;
  /** The original Case when this one is a shrunk Case. */
  shrunkFrom?: Canonical[];
}

export type Verdict = "parity" | "failed" | "trace tampered";
export type FailingCheck = "build" | "stub" | "no cases" | "divergence";

export interface ParityReport {
  unit: string;
  verdict: Verdict;
  failingCheck?: FailingCheck;
  counts: { real: number; generated: number; unrecordable: number; replayed: number; notReplayed: number };
  byCombo: { zone: string; locale: string; real: number; generated: number }[];
  numericPolicy: { kind: "exact" | "absolute" | "relative"; tolerance?: string; reason?: string };
  seed: number;
  traceDigest: string;
  /** Non-literal test calls skipped while harvesting Real_Inputs. */
  skippedRealInputs: number;
  nondeterminism?: { kind: string; file: string; line: number }[];
  /** Every Divergence, no cap. */
  divergences: Divergence[];
  buildExitCode?: number;
  /** Last 50 lines of build output on build failure. */
  buildTail?: string;
}
