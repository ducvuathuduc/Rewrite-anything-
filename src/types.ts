/**
 * Shared types for the Verifiable Migration Agent.
 * Mirrors the typed contracts in the spec plan (section 4.7).
 * No engine imports another engine's internals — only these types.
 */

import type { StubGateResult } from "./verifier/stub-gate.js";

export type Difficulty = "trivial" | "medium" | "hard" | "ambiguous" | "pending";

/** What each difficulty label means, in the project's own words. Shared
 *  by the classification job (human-readable prompt) and the SIE client
 *  (sent to the classifier as label definitions — a zero-shot classifier
 *  cannot apply labels it has never seen defined). */
export const CLASSIFY_LABELS: Record<Exclude<Difficulty, "pending">, string> = {
  trivial:
    "Pure logic, no internal dependencies, small surface. A direct port with no judgement calls.",
  medium:
    "Some internal dependencies or moderate size. Port is mechanical once the dependencies are ported or stubbed.",
  hard:
    "Many internal dependencies, large surface, or tricky semantics (locale data, format tokens, calendar math). Port is doable but needs care and may partially pass.",
  ambiguous:
    "Behaviour cannot be pinned down from the source and tests alone (lenient parsing, locale-dependent rules, underspecified edge cases). A port would be a guess. The agent should refuse, not guess.",
};

export interface FunctionUnit {
  /** e.g. "isValid" */
  name: string;
  /** Path of the function directory, relative to the repo root, e.g. "pkgs/core/src/isValid" */
  sourcePath: string;
  sourceLines: number;
  testLines: number;
  /** Other date-fns functions it imports (by function name). */
  internalDeps: string[];
  /** Bare npm imports, if any. */
  externalDeps: string[];
  /** Files elsewhere in the repo that import this function (relative paths). */
  callers: string[];
  /** From SIE classification. "pending" until the classification job runs. */
  difficulty: Difficulty;
}

export interface SIEContext {
  callers: string[];
  /** Already-ported Go types this function can reuse. */
  migratedTypes: string[];
  rankedChunks: { text: string; score: number; source: string }[];
  extracted: { purpose: string; signature: string; edgeCases: string[] };
  /** "sie" when the context came from a real SIE call, "local-scaffold"
   *  when it came from the AST-only scaffold (never presented as SIE),
   *  "none" for the without-SIE A/B control arm (source + tests only). */
  contextSource: "sie" | "local-scaffold" | "none";
}

/** A token count as the provider reported it. "not reported" when the
 *  provider omitted it; never 0 in its place (Requirement 3.5). */
export type TokenCount = number | "not reported";

export const NOT_REPORTED = "not reported" as const;

/** The provider's count when it is a finite non-negative number, else
 *  "not reported". */
export function tokenCount(v: unknown): TokenCount {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : NOT_REPORTED;
}

export interface GoArtifact {
  /** One .go file. */
  code: string;
  /** One _test.go file, table tests built from the TS test cases. */
  tests: string;
  inputTokens: TokenCount;
  outputTokens: TokenCount;
  /** Model name the provider returned when it sent one, else the runner's
   *  model label. A/B rows read this field (Requirement 2.2). */
  model: string;
  /** Model id the client requested (Requirement 3.2). */
  requestedModel?: string;
  /** Model name from the provider response `model` field, when sent. */
  providerModel?: string;
}

export type Arm = "with-sie" | "without-sie";

export interface Verdict {
  functionName: string;
  build: "pass" | "fail";
  testsPassed: number;
  testsTotal: number;
  failingCases: string[];
  durationMs: number;
  arm: Arm;
  repairsUsed: number;
  /** Stub_Gate result when the gate ran (Requirement 6). A failed gate fails the overall verdict; build and test numbers stay as measured. */
  stubGate?: StubGateResult;
  /** Raw command logs, saved to disk alongside the verdict. */
  buildLog: string;
  testLog: string;
}

export type GuardAction =
  | { kind: "write"; path: string }
  | {
      kind: "exec";
      command: string;
      args: string[];
      /** Working directory. Harness runs (`node`, `python`) need one inside
       *  the sandbox; unset means the process working directory. */
      cwd?: string;
    }
  | { kind: "network"; url: string }
  | { kind: "git"; command: string; args?: string[] }
  | { kind: "read"; path: string }
  /** Opening a pull request. Always denied (G-DENY-8): a human opens every
   *  pull request from the Patch_Artifact. `target` is the repository,
   *  e.g. "date-fns/date-fns" or a GitHub URL. */
  | { kind: "pr"; target: string };

export interface GuardDecision {
  decision: "allowed" | "denied" | "needs-approval";
  ruleId: string;
  reason: string;
}

export interface MigrationPlan {
  repo: string;
  /** Pinned commit SHA the plan was built against. */
  commitSha: string;
  module: string;
  generatedAt: string;
  functions: FunctionUnit[];
  /** Deterministic migration order: dependency-light functions first,
   *  ambiguous functions flagged, never ordered for migration. */
  order: string[];
  ambiguous: string[];
}

/** Why a run is "failed": the provider returned no content because it hit
 *  the output-token limit (finish reason "length"), Requirement 3.4. */
export interface RunFailure {
  finishReason: string;
  reasoningTokens: TokenCount;
  completionTokens: TokenCount;
  inputTokens: TokenCount;
  requestedModel?: string;
  providerModel?: string;
  /** Repair number when a repair call failed; absent for the first call. */
  repair?: number;
  error: string;
}

/** TS test cases against the Go port (Requirement 3.6), from
 *  `compareCaseLists`. `unported` lists TS cases with no Go counterpart. */
export interface CaseCoverage {
  tsTotal: number;
  unported: string[];
}

export interface RunResult {
  runId: string;
  functionName: string;
  arm: Arm;
  /** "fail": built and tested, not passing. "failed": the LLM call
   *  produced no Go code, so the Verifier never ran. */
  status: "pass" | "fail" | "refused" | "failed";
  verdict?: Verdict;
  refusalReason?: string;
  goArtifact?: GoArtifact;
  failure?: RunFailure;
  /** Present when the Verifier ran on the final attempt. */
  caseCoverage?: CaseCoverage;
}
