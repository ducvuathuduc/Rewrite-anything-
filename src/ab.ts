/**
 * A/B measurement harness — same function, same model, same temperature,
 * same prompt except the SIE context block. The without-SIE arm gets the
 * TS source and TS tests only. One run per arm per function (N=1; the
 * report says so and claims no statistical weight).
 *
 * Record per arm: compile result, tests passed/total, input tokens,
 * output tokens, wall time, repairs used. The harness records the
 * numbers. It does not decide which arm is better.
 */
import type { Arm, FunctionUnit, RunResult } from "./types.js";
import type { RunDeps } from "./run.js";
import { migrateFunction } from "./run.js";

export interface ABRow {
  functionName: string;
  arm: Arm;
  compile: "pass" | "fail" | "refused";
  testsPassed: number;
  testsTotal: number;
  inputTokens: number;
  outputTokens: number;
  timeMs: number;
  repairs: number;
  contextSource: string;
}

function toRow(result: RunResult, startedMs: number): ABRow {
  const v = result.verdict;
  return {
    functionName: result.functionName,
    arm: result.arm,
    compile: result.status === "refused" ? "refused" : (v?.build ?? "fail"),
    testsPassed: v?.testsPassed ?? 0,
    testsTotal: v?.testsTotal ?? 0,
    inputTokens: result.goArtifact?.inputTokens ?? 0,
    outputTokens: result.goArtifact?.outputTokens ?? 0,
    timeMs: Date.now() - startedMs,
    repairs: v?.repairsUsed ?? 0,
    contextSource: result.arm === "with-sie" ? "sie" : "none",
  };
}

/** Runs both arms for one function. `makeDeps` builds fresh RunDeps per
 *  arm (separate sandbox + audit per arm). The with-SIE arm requires a
 *  live SIE client; without it, it throws instead of faking SIE. */
export async function runAB(
  unit: FunctionUnit,
  makeDeps: (arm: Arm) => RunDeps,
): Promise<{ withSie: ABRow; withoutSie: ABRow }> {
  const t0 = Date.now();
  const withSie = await migrateFunction(unit, makeDeps("with-sie"));
  const withRow = toRow(withSie, t0);

  const t1 = Date.now();
  const withoutSie = await migrateFunction(unit, makeDeps("without-sie"));
  const withoutRow = toRow(withoutSie, t1);

  return { withSie: withRow, withoutSie: withoutRow };
}

export function abTable(rows: ABRow[]): string {
  const head = "| Function | Arm | Compile | Tests | Input tokens | Output tokens | Time | Repairs |";
  const sep = "|---|---|---|---|---|---|---|---|";
  const lines = rows.map(
    (r) =>
      `| ${r.functionName} | ${r.arm} | ${r.compile} | ${r.testsPassed}/${r.testsTotal} | ${r.inputTokens} | ${r.outputTokens} | ${r.timeMs}ms | ${r.repairs} |`,
  );
  return [head, sep, ...lines].join("\n");
}
