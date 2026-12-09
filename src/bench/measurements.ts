import { existsSync, readFileSync, readdirSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { CaseEnv, TargetAdapter } from "../adapters/types.js";
import { AuditLog } from "../audit.js";
import { canonicalEquals, type Canonical } from "../engine/canonical.js";
import { DEFAULT_INSTANT, DEFAULT_LOCALE, DEFAULT_SEED, DEFAULT_ZONE } from "../engine/pinned-env.js";
import { traceFileName } from "../engine/recorder.js";
import { unitId } from "../engine/run-config.js";
import { decodeCanonical, parseTrace } from "../engine/trace-codec.js";
import type { ParityReport, UnitSignature } from "../engine/types.js";
import { isInside } from "./held-out.js";
import type { ToolkitGateReport } from "./scorer.js";
import type { BenchmarkTask } from "./task-set.js";

export const SOURCE_TESTS_PATH = "bench/source-tests.json";
type TaskInput = Pick<BenchmarkTask, "id" | "commit" | "file" | "symbol" | "pair">;

interface SourceAssertion {
  args: Canonical[];
  expected: Canonical;
}

export interface SourceTestSuite {
  sourceFile: string;
  tests: { line: number; assertions: SourceAssertion[] }[];
}

function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("expected an object");
  return value as Record<string, unknown>;
}

/** Bind fixed public test fixtures to the selected Task_Set commit. */
export function parseSourceTests(text: string, selected: readonly TaskInput[], opts: { optional?: boolean } = {}): Map<string, SourceTestSuite> {
  const header = object(JSON.parse(text));
  if (header.version !== 1 || !Array.isArray(header.tasks)) throw new Error("invalid source-test manifest");
  const entries = header.tasks.map(object);
  const suites = new Map<string, SourceTestSuite>();
  for (const task of selected) {
    try {
      const matches = entries.filter((entry) => entry.id === task.id);
      // Optional: a task with no suite has no ported source tests (tests total 0), never a guessed one.
      if (opts.optional && matches.length === 0) continue;
      if (matches.length !== 1) throw new Error("missing or duplicate source-test suite");
      const suite = matches[0];
      if (suite.commit !== task.commit) throw new Error("source-test commit differs from the task commit");
      if (typeof suite.sourceFile !== "string" || !suite.sourceFile.split("/").every((part) => /^[a-zA-Z0-9_@+-][\w.@+-]*$/.test(part))) {
        throw new Error("source-test file must be repository-relative");
      }
      if (!Array.isArray(suite.tests) || suite.tests.length === 0) throw new Error("at least one upstream test is required");
      const lines = new Set<number>();
      const tests = suite.tests.map((value: unknown) => {
        const { line, assertions } = object(value);
        if (typeof line !== "number" || !Number.isSafeInteger(line) || line < 1 || lines.has(line)) {
          throw new Error("each upstream test needs a unique positive source line");
        }
        lines.add(line);
        if (!Array.isArray(assertions) || assertions.length === 0) throw new Error(`test at line ${line} needs assertions`);
        return { line, assertions: assertions.map((value: unknown) => {
          const { args, expected } = object(value);
          if (!Array.isArray(args)) throw new Error(`test at line ${line} needs argument arrays`);
          return { args: args.map((arg) => decodeCanonical(JSON.stringify(arg))), expected: decodeCanonical(JSON.stringify(expected)) };
        }) };
      });
      suites.set(task.id, { sourceFile: suite.sourceFile, tests });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`${task.id}: ${reason}`);
    }
  }
  return suites;
}

const TEST_ENV: CaseEnv = { instant: DEFAULT_INSTANT, zone: DEFAULT_ZONE, locale: DEFAULT_LOCALE, seed: DEFAULT_SEED, vars: {} };

/** Count source test blocks, each of which passes only if all its assertions pass on the final port. */
export async function runPortedSourceTests(
  suite: SourceTestSuite, portDir: string, signature: UnitSignature, target: Pick<TargetAdapter, "build" | "runCase">,
): Promise<number> {
  const build = await target.build(portDir);
  if (build.exitCode !== 0) throw new Error("source-test adapter could not rebuild the scored port");
  let passed = 0;
  for (const test of suite.tests) {
    let ok = true;
    for (const { args, expected } of test.assertions) {
      const outcome = await target.runCase(portDir, signature, { origin: "real", args }, TEST_ENV);
      if (outcome.kind !== "return" || !canonicalEquals(outcome.value, expected)) ok = false;
    }
    if (ok) passed++;
  }
  return passed;
}

function verifiedFile(file: string, roots: readonly string[]): string {
  const real = realpathSync(file);
  if (!roots.some((root) => isInside(root, real)) || !statSync(real).isFile()) {
    throw new Error("Toolkit report or trace is outside the controlled report directories");
  }
  return real;
}

/** Read only reports named in the per-run MCP audit, and recover their real run configuration from matching Toolkit traces. */
export function collectToolkitGateReports(runsDir: string, task: TaskInput, snapshot?: string): ToolkitGateReport[] {
  const root = realpathSync(runsDir);
  const allowedTraceRoots = snapshot === undefined ? [root] : [root, realpathSync(snapshot)];
  const dirs = readdirSync(root, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => join(root, entry.name)).sort();
  const seen = new Set<string>();
  const reports: ToolkitGateReport[] = [];
  for (const directory of dirs) {
    const audit = join(directory, "audit.jsonl");
    if (!existsSync(audit)) continue;
    const auditFile = verifiedFile(audit, [root]);
    if (!AuditLog.verifyChain(auditFile).ok) throw new Error(`${task.id}: invalid Toolkit session audit hash chain`);
    for (const event of AuditLog.readAll(auditFile)) {
      const { tool, status, reportPath, actions } = event.detail;
      if (event.type !== "tool_call" || event.engine !== "mcp" || status !== "ok"
        || (tool !== "gate" && tool !== "fuzz" && tool !== "replay")) continue;
      if (typeof reportPath !== "string") throw new Error(`${task.id}: Toolkit call did not record a report path`);
      const reportFile = verifiedFile(resolve(reportPath), [root]);
      if (seen.has(reportFile)) continue;
      seen.add(reportFile);
      const report = JSON.parse(readFileSync(reportFile, "utf8")) as ParityReport;
      if (report.unit !== unitId(task) || report.pair !== task.pair) continue;
      if (!Array.isArray(report.divergences) || report.divergences.length !== report.divergenceCount) {
        throw new Error(`${task.id}: invalid Toolkit report divergences`);
      }
      if (report.divergences.length === 0) continue;
      const recorded = join(dirname(dirname(reportFile)), traceFileName(task));
      const candidates = [recorded];
      if (Array.isArray(actions)) {
        for (const action of actions) {
          if (action.kind === "read" && typeof action.action === "string" && action.action.startsWith("read ") && action.action.endsWith(".trace")) {
            candidates.push(action.action.slice(5));
          }
        }
      }
      const trace = candidates.filter((file) => existsSync(file)).map((file) => parseTrace(readFileSync(verifiedFile(file, allowedTraceRoots))))
        .find((parsed) => parsed.ok && parsed.meta.unit === report.unit && parsed.meta.digest === report.traceDigest);
      if (!trace?.ok) throw new Error(`${task.id}: no matching Toolkit trace for the report digest`);
      const { instant, seed, vars } = trace.meta.env;
      reports.push({ env: { instant, seed, vars }, divergences: report.divergences });
    }
  }
  return reports;
}
