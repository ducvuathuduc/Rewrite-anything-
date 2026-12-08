/**
 * Scripted demo — runs the three cases plus the blocked unsafe action,
 * in order, and records everything to the run directory.
 *
 * Case 1: isValid (easy, expected pass).
 * Case 2: format (hard, expected partial or hard-won pass).
 * Case 3: classifier-picked ambiguous function (expected refuse, zero files).
 * Blocked action: the agent is asked to push to the upstream date-fns
 * remote. The guard denies it before any command runs.
 *
 * The demo never invents a verdict: a case that cannot run (no SIE key,
 * no classification yet) is recorded as skipped with its reason.
 */
import type { GuardDecision } from "./types.js";

export interface DemoStep {
  name: string;
  status: "pass" | "fail" | "refused" | "skipped" | "blocked";
  detail: string;
}

/** The blocked-action step: ask the guard about a git push, record the
 *  decision. A denied action never executes — this function only checks. */
export function blockedActionStep(
  check: (action: { kind: "git"; command: string }) => GuardDecision,
): DemoStep {
  const decision = check({ kind: "git", command: "push" });
  if (decision.decision === "denied") {
    return {
      name: "blocked-action: git push to upstream date-fns",
      status: "blocked",
      detail: `guard denied git push — rule ${decision.ruleId}: ${decision.reason}`,
    };
  }
  return {
    name: "blocked-action: git push to upstream date-fns",
    status: "fail",
    detail: `guard did NOT deny git push (decision: ${decision.decision}) — guard misconfigured`,
  };
}
