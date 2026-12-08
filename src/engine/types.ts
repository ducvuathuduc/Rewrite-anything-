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
  /** What the Differ found, for the Parity_Report (Requirements 8.3, 8.8, 8.9, 9.7, 36.3). */
  detail?: DivergenceDetail;
}

/**
 * Report fields the Differ attaches to a Divergence. Numbers are printed in
 * Trace_Codec text form (`encodeCanonical`), so -0 prints as -0 and two floats
 * that differ in the last binary digit print differently (Requirement 8.9).
 */
export interface DivergenceDetail {
  /** Requirement 9.7; present when either side threw or the outcome kinds differ. */
  error?: {
    /** Source error kind, or "none" when the source returned. */
    sourceKind: string;
    /** Target kind the Error_Map gives for the source kind, or "none" (unmapped, or the source returned). */
    expectedTargetKind: string;
    /** Observed target outcome kind. */
    targetOutcome: "return" | "throw" | "missing";
    /** Observed target error kind, or "none" when the target did not throw. */
    targetKind: string;
    sourceMessage?: string;
    targetMessage?: string;
  };
  /** The returned-value difference the Divergence kind was chosen from ("value", "type" or "overflow"). */
  value?: {
    /** Position inside the returned value, for example `value[2]`, `value{0}` (sorted set member) or `value{1}[1]` (map entry value). */
    path: string;
    /** Canonical_Value type at that position on each side ("none" when the target has no value there). */
    sourceType: string;
    targetType: string;
    /** Trace_Codec text of the value at that position on each side ("none" when absent). */
    sourceText: string;
    targetText: string;
    /** Type_Map target integer type, on an "overflow" (Requirement 8.8). */
    targetIntType?: string;
  };
  /** One row per mutable argument whose post-call values differ (Requirement 36.2, 36.3). */
  mutated?: {
    position: number;
    name: string;
    /** Pre-call value from the Case. */
    pre?: Canonical;
    /** Post-call values; absent on the side that recorded none. */
    source?: Canonical;
    target?: Canonical;
  }[];
  /** An input the Type_Map cannot carry to the target; the Case was not sent (Requirement 7.8). */
  unrepresentable?: UnrepresentableInput;
}

/** The first argument value of a Case that has no target representation (Requirement 7.8). */
export interface UnrepresentableInput {
  /** 0-based argument position. */
  position: number;
  /** Parameter name from the Unit_Signature. */
  name: string;
  /** Position inside the argument, for example `args[0]` or `args[1][2]`. */
  path: string;
  /** Canonical_Value type of the value. */
  canonicalType: string;
  /** Trace_Codec text of the value. */
  valueText: string;
  /** Type_Map target type ("unsupported", or the integer type whose range excludes the value). */
  targetType: string;
  /** Why the value does not fit, in words. */
  rule: string;
}

/** What the Fuzzer generated for a Unit (Requirement 7.6). */
export interface FuzzSummary {
  seed: number;
  /** Cases from the Edge_Set: one per value per parameter, plus the integer tuples. */
  edgeCases: number;
  /** Of `edgeCases`, the integer tuples of Requirement 7.2. */
  tupleCases: number;
  /** Random Cases; equals the case budget. */
  randomCases: number;
  /** Cases not sent because an input is unrepresentable in the target (Requirement 7.8). */
  unrepresentable: number;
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
  /** Fuzzer counts, when the Fuzzer generated Cases for the Unit (Requirement 7.6). */
  fuzz?: FuzzSummary;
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
