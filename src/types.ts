/**
 * Shared types for the Verifiable Migration Agent.
 * Mirrors the typed contracts in the spec plan (section 4.7).
 * No engine imports another engine's internals — only these types.
 */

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

export interface GoArtifact {
  /** One .go file. */
  code: string;
  /** One _test.go file, table tests built from the TS test cases. */
  tests: string;
  inputTokens: number;
  outputTokens: number;
  model: string;
}

export type Arm = "with-sie" | "without-sie";

export interface Verdict {
  functionName: string;
  build: "pass" | "fail";
  testsPassed: number;
  testsTotal: number;
  /** Skipped subtests — an unproven case, fails the run (see verifier). */
  testsSkipped: number;
  /** Skipped subtests whose reason names a JS-only feature (documented,
   *  does not fail the run). */
  skippedDocumented: string[];
  failingCases: string[];
  /** Potemkin/stub gate findings (empty when the port is genuine). A
   *  non-empty list fails the run even when build + tests pass. */
  potemkinFindings: string[];
  durationMs: number;
  arm: Arm;
  repairsUsed: number;
  /** Raw command logs, saved to disk alongside the verdict. */
  buildLog: string;
  testLog: string;
}

export type GuardAction =
  | { kind: "write"; path: string }
  | { kind: "exec"; command: string; args: string[] }
  | { kind: "network"; url: string }
  | { kind: "git"; command: string }
  | { kind: "read"; path: string };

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

export interface RunResult {
  runId: string;
  functionName: string;
  arm: Arm;
  status: "pass" | "fail" | "refused";
  verdict?: Verdict;
  refusalReason?: string;
  goArtifact?: GoArtifact;
}
