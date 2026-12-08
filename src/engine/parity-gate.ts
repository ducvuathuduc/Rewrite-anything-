// Parity_Gate: the definition of done for one ported Unit (task 10.1;
// Requirements 5.3, 5.5, 5.6, 5.7, 5.11, 5.12, 10.1, 10.6; design
// "Parity_Engine stages / Parity_Gate", Property 12).
//
// `decideVerdict` is a pure function of facts the engine measured: the
// Trace_File digest check, the target build's exit code, the Stub_Gate hits,
// the replayed-Case count, the Divergence count (Replayer, unrepresentable
// Fuzzer Cases and shrunk Cases) and the target Nondeterminism_Signal count.
// No LLM output is an input (Requirement 5.6).
//
//   trace digest mismatch                      -> "trace tampered"
//   build not run or exit code != 0            -> "failed", check "build"
//   any Stub_Gate marker                       -> "failed", check "stub"
//   zero Cases replayed (or no usable trace)   -> "failed", check "no cases"
//   any Divergence or target nondeterminism    -> "failed", check "divergence"
//   otherwise                                  -> "parity"
//
// The checks are taken in that order and the first failing one is named
// (Requirement 10.1), so the Requirement 5 verdicts "build failed", "no
// cases" and "divergence" come out as "failed" with checks "build", "no
// cases" and "divergence" (Requirement 5.12). Exit code 0 only on "parity".
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { scanStubMarkers } from "../verifier/stub-gate.js";
import type { FailingCheck, StubHit, Verdict } from "./types.js";

/** Audit_Log `engine` field of the verdict entry. */
export const GATE_ENGINE = "parity-gate";

export interface GateInput {
  /** Set when the Trace_File digest did not match its entries (Requirement 5.7). */
  tampered?: { expectedDigest: string; computedDigest: string };
  /** Exit code of the target build; undefined when the build did not run. */
  buildExitCode?: number;
  /** Stub_Gate markers found in the ported files. */
  stubHits: readonly StubHit[];
  /** Case runs replayed against the port. */
  replayed: number;
  /** Every Divergence: replayed, unrepresentable and shrunk. */
  divergences: number;
  /** Replayed Cases whose two target runs differed (Requirement 6.7). */
  nondeterminism: number;
  /** Why no Case could be replayed when the Trace_File was unusable (not tampered). */
  traceError?: string;
}

export interface GateDecision {
  verdict: Verdict;
  failingCheck?: FailingCheck;
  /** One line naming the deciding fact. */
  reason: string;
  exitCode: 0 | 1;
}

const failed = (failingCheck: FailingCheck, reason: string): GateDecision => ({ verdict: "failed", failingCheck, reason, exitCode: 1 });

/** The Parity_Gate verdict (see the header). Pure. */
export function decideVerdict(input: GateInput): GateDecision {
  if (input.tampered !== undefined) {
    return {
      verdict: "trace tampered",
      reason: `Trace_File digest ${input.tampered.expectedDigest} does not match the entries digest ${input.tampered.computedDigest}`,
      exitCode: 1,
    };
  }
  if (input.buildExitCode === undefined) {
    // A trace that cannot be used stops replay before the build; no Case can
    // be replayed, so the failing check is "no cases", not "build".
    if (input.traceError !== undefined) return failed("no cases", `no Case can be replayed: ${input.traceError}`);
    return failed("build", "the target build did not run");
  }
  if (input.buildExitCode !== 0) return failed("build", `the target build exited with code ${input.buildExitCode}`);
  if (input.stubHits.length > 0) {
    const h = input.stubHits[0];
    const more = input.stubHits.length > 1 ? ` (and ${input.stubHits.length - 1} more)` : "";
    return failed("stub", `placeholder marker "${h.marker}" at ${h.file}:${h.line}${more}`);
  }
  if (input.traceError !== undefined) return failed("no cases", `no Case can be replayed: ${input.traceError}`);
  if (input.replayed < 1) return failed("no cases", "zero Cases were replayed");
  if (input.divergences > 0 || input.nondeterminism > 0) {
    const parts: string[] = [];
    if (input.divergences > 0) parts.push(`${input.divergences} Divergence${input.divergences === 1 ? "" : "s"}`);
    if (input.nondeterminism > 0) parts.push(`${input.nondeterminism} target Nondeterminism_Signal${input.nondeterminism === 1 ? "" : "s"}`);
    return failed("divergence", parts.join(" and "));
  }
  return { verdict: "parity", reason: `${input.replayed} Case run${input.replayed === 1 ? "" : "s"} replayed with zero Divergences`, exitCode: 0 };
}

/** Stub_Gate over the ported files; `file` is the path shown in the report. */
export function stubCheck(files: readonly { file: string; text: string }[]): StubHit[] {
  return scanStubMarkers(files).map((h) => ({ marker: h.marker, file: h.file, line: h.line }));
}
