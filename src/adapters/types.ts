// Adapter interfaces (task 3.2; Requirements 2.1, 2.3, 2.4, 2.6; design "Adapter registry").
//
// Every language-specific step sits behind these interfaces: discovering Units,
// reading a Unit_Signature, harvesting Real_Inputs, building, running one Case,
// capturing stdout and mapping errors (Requirement 2.1). The Parity_Engine only
// sees these shapes. Language names live in Adapter_Pair records, which only
// the adapter registry (`./registry.ts`) inspects (Requirement 2.2).

import type { CanonicalTag } from "../engine/canonical.js";
import type { Scanner } from "../engine/refuse.js";
import type { PortParam } from "../engine/contract.js";
import type { Case, ObservationView, UnitRef, UnitSignature } from "../engine/types.js";

/**
 * The environment one Case runs under: the Pinned_Environment with a single
 * zone and locale picked from its lists (the engine runs every zone x locale
 * combination as a separate call).
 */
export interface CaseEnv {
  /** ISO-8601 instant, for example "2026-01-15T12:00:00.000Z". */
  instant: string;
  /** One IANA zone name. */
  zone: string;
  /** One BCP 47 tag. */
  locale: string;
  seed: number;
  /** User-declared variables passed to the child. */
  vars: Record<string, string>;
}

/**
 * What an adapter returns for one Case: an Observation, or `missing` with the
 * adapter's reason when it could not produce one (the input cannot be built,
 * the child exited without an outcome, or the stdout cap was exceeded;
 * Requirement 3.7). A Case over the 10 s limit is an Observation of kind
 * "throw" with error kind "timeout", not `missing` (Requirement 2.8).
 */
export type CaseResult = ObservationView;

/** Real_Inputs read from the source project's test files (Requirement 3.4). */
export interface HarvestResult {
  /** Cases with origin "real", in the order they were read; duplicates kept (the Recorder drops them). */
  cases: Case[];
  /** Calls to the Unit skipped because an argument was not a Canonical_Value literal. */
  skipped: number;
}

export interface BuildResult {
  /** Exit code of the build command; 0 means the build passed. */
  exitCode: number;
  /** Combined build output; the engine keeps the last 50 lines on failure. */
  output: string;
}

/** Runs a Unit in the source language and returns Observations. */
export interface SourceAdapter {
  /** Units in the source checkout; `UnitRef.file` is relative to `repoRoot`. */
  discoverUnits(repoRoot: string): Promise<UnitRef[]>;
  /**
   * Real_Input Cases from outside the checkout (a fixture file); an adapter
   * may use their values to infer an untyped parameter.
   */
  readSignature(repoRoot: string, unit: UnitRef, evidence?: readonly Case[]): Promise<UnitSignature>;
  harvestRealInputs(repoRoot: string, signature: UnitSignature): Promise<HarvestResult>;
  /**
   * Runs the Unit once on one Case in a child process with a 10 s wall-clock
   * limit (Requirement 2.7). Stdout capture and error mapping happen here.
   */
  runCase(repoRoot: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult>;
  /** Releases temporary files and caches; the adapter is not used afterwards. */
  dispose?(): void;
}

/** Builds and runs the ported Unit in the target language. */
export interface TargetAdapter {
  build(portDir: string): Promise<BuildResult>;
  /** Same contract as `SourceAdapter.runCase`, run against the built port in `portDir`. */
  runCase(portDir: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult>;
  /** Releases temporary build directories and caches; the adapter is not used afterwards. */
  dispose?(): void;
  /**
   * The parameter types the port declares for the Unit's symbol, as Canonical
   * tags (input contract, `src/engine/contract.ts`); undefined when unknown.
   */
  portParams?(portDir: string, symbol: string): PortParam[] | undefined;
}

/** Marks a Canonical_Value type the language cannot hold. */
export const UNSUPPORTED = "unsupported";

/** Inclusive integer range as decimal digit strings, for example "-9223372036854775808". */
export interface IntRange {
  min: string;
  max: string;
}

/** One Type_Map row: a Canonical_Value type and the source and target types it maps to. */
export interface TypeMapRow {
  canonical: CanonicalTag;
  /** Source type name, or "unsupported". */
  source: string;
  /** Target type name, or "unsupported". */
  target: string;
  /**
   * Integer width of the target type. Required on the "int" row unless the
   * target is "unsupported"; "unbounded" for arbitrary precision.
   */
  targetIntRange?: IntRange | "unbounded";
}

/** One Error_Map row: a source error kind and the target error kind it maps to (Requirement 9). */
export interface ErrorMapRow {
  source: string;
  target: string;
  /** Only for this Unit (`<file>#<symbol>`); a row with a unit wins over the pair-wide rows. */
  unit?: string;
}

/** A toolchain an adapter needs, with the version query run before any LLM call (Requirement 2.3). */
export interface ToolchainReq {
  /** Which adapter of the pair needs it. */
  adapter: "source" | "target";
  /** Toolchain name printed when it is missing, for example the compiler's command name. */
  name: string;
  /**
   * Version query: an executable and its arguments, run without a shell. It
   * must be a real executable on PATH or an absolute path; a `.cmd` shim does
   * not start without a shell on Windows.
   */
  versionQuery: { command: string; args: string[] };
  /** Printed when the toolchain is missing or its version query fails (Requirement 2.4). */
  installHint: string;
  /** Names of parent variables the toolchain needs; passed to its child processes (Requirement 6.9). */
  envVars: string[];
}

/** One registered Language_Pair (glossary "Adapter_Pair"). */
export interface AdapterPair {
  /** Language_Pair name, `${sourceLang}->${targetLang}`. */
  pair: string;
  sourceLang: string;
  targetLang: string;
  source: () => SourceAdapter;
  target: () => TargetAdapter;
  /** One row per Canonical_Value type. */
  typeMap: TypeMapRow[];
  /** Includes "timeout" -> "timeout". */
  errorMap: ErrorMapRow[];
  toolchains: ToolchainReq[];
  /** Nondeterminism_Signal scan of a source Unit and its callees (Requirement 6.5), when the source language has one. */
  scanner?: Scanner;
}
