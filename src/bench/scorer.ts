/**
 * Benchmark scorer (task 23.4; Requirements 20.3, 20.6, 21.1, 21.7; design
 * "Benchmark_Harness").
 *
 * When the Coding_Agent process of either arm exits or is stopped, the
 * harness calls `scoreRun` once for the run. The scorer:
 *
 *  1. Skips the port when the run is kept as "failed" (Requirement 20.6) or
 *     the final port is missing: not at parity, build not passed, 0 tests
 *     passed of the task's full total (Requirement 21.7).
 *  2. Otherwise opens the task's Held_Out_Trace through the vault
 *     (`withHeldOutTrace`: no live Codex process, digest equal to the
 *     manifest, plaintext deleted afterwards) and replays it through the
 *     Parity_Engine's Replayer with the pair's Target_Adapter from
 *     `createDefaultRegistry`. The Replayer builds the port first.
 *  3. Decides parity with the Parity_Gate's own rule (`decideVerdict`) over
 *     the build exit code, the replayed Case count, the Divergence count and
 *     the target Nondeterminism_Signals. The Stub_Gate is not part of the
 *     benchmark rule (Requirement 20.3: builds and zero Divergences).
 *  4. Counts Escaped_Divergences: the Divergences the Held_Out_Trace finds in
 *     a final port the agent claimed done (the run completed with a port).
 *  5. Counts Divergences_Caught (Toolkit_Arm only): the distinct Divergences
 *     the arm's own Parity_Gate reported on intermediate ports during the run
 *     that are absent from the final port. Each one is run again against the
 *     built final port and compared with its recorded source Observation;
 *     absent means the Differ finds no Divergence for that Case now.
 *
 * One scorer policy for both arms: exact numeric comparison with the Type_Map
 * integer bounds, error kinds through the pair's Error_Map, no message
 * matching, no tolerance. `SCORER_VERSION` names that policy and this code;
 * every ScoreRecord carries it (Requirement 20.3).
 *
 * Language-neutral (Requirement 2.2) and free of Task_Set ids, repo URLs and
 * source file names (Requirement 38.9).
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { type DefaultRegistry, createDefaultRegistry } from "../adapters/index.js";
import type { AdapterPair, CaseEnv, TargetAdapter } from "../adapters/types.js";
import type { AuditEvent, AuditEventType } from "../audit.js";
import { type ContractConfig, type InputContract, inferContract, outsideContract } from "../engine/contract.js";
import { type DifferOptions, compareCases } from "../engine/differ.js";
import { errorRowsFor } from "../engine/error-hierarchy.js";
import { parseTrace } from "../engine/trace-codec.js";
import { fixtureEvidence } from "../engine/fixture-file.js";
import { intBoundsFromTypeMap } from "../engine/numeric-policy.js";
import { decideVerdict } from "../engine/parity-gate.js";
import { replay } from "../engine/replayer.js";
import { unitId } from "../engine/run-config.js";
import type { Divergence, PinnedEnv, UnitRef, UnitSignature } from "../engine/types.js";
import { type HeldOutOptions, withHeldOutTrace } from "./held-out-vault.js";

/**
 * Scorer version, the same for both arms; bump it when the scoring rule or policy changes.
 * 2 (2026-12-09): the Go runner calls a variadic port with the Case's arguments and passes a nil
 * zero value for an absent trailing pointer, interface, slice, map or func parameter; version 1
 * scored such ports "input cannot be built". Every run of a table is scored with one version.
 */
export const SCORER_VERSION_V2 = "twinport-scorer/2";
/**
 * 3 (2026-12-10): contract-typed inputs and hierarchy-aware error matching. A held-out Case
 * whose argument type is outside the parameter's inferred input contract (typed source
 * signature, else the types of the trace's Real_Inputs widened by the port's own parameter
 * types; `src/engine/contract.ts`) is counted in `outsideContract`, not as a held-out
 * Divergence. A source error kind matches the Error_Map row of its nearest ancestor
 * (`src/engine/error-hierarchy.ts`, e.g. IllegalMonthError -> ValueError). Version 2 stays
 * selectable through `ScoreOptions.scorerVersion`.
 */
export const SCORER_VERSION_V3 = "twinport-scorer/3";
export const SCORER_VERSIONS = [SCORER_VERSION_V2, SCORER_VERSION_V3] as const;
export type ScorerVersion = (typeof SCORER_VERSIONS)[number];
/** Default scorer version. */
export const SCORER_VERSION: ScorerVersion = SCORER_VERSION_V3;

export type BenchArm = "baseline" | "toolkit";

/** Thrown when the scorer itself cannot score (a bad input or an unusable Held_Out_Trace), not a run outcome. */
export class ScorerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScorerError";
  }
}

/** One Parity_Gate report of the Toolkit_Arm during the run: the Pinned_Environment its Cases ran under and its Divergences. */
export interface ToolkitGateReport {
  env: Pick<PinnedEnv, "instant" | "seed" | "vars">;
  divergences: readonly Divergence[];
}

export interface ScoreInput {
  runId: string;
  taskId: string;
  arm: BenchArm;
  /** Language_Pair name, for example `<source>-><target>`. */
  pair: string;
  unit: UnitRef;
  /** Pinned source checkout of the task, for the Unit_Signature. Not needed when `signature` is given. */
  repoRoot?: string;
  /** Real_Inputs fixture the Held_Out_Trace was recorded with, as signature evidence. */
  fixtureText?: string | Uint8Array;
  /** The Unit_Signature, when the caller has it already. */
  signature?: UnitSignature;
  /** Directory of the final port; undefined when the run left none. */
  portDir: string | undefined;
  /** "failed" when the run is kept as failed under Requirement 20.6. */
  runStatus: "completed" | "failed";
  /** The agent exited normally with a port it presents as finished. */
  claimedDone: boolean;
  /** Result of the source project's tests ported to the target, run against the final port. */
  testResults?: { passed: number; total: number };
  /** The task's full ported-tests total, used when the tests did not run (Requirement 21.7). */
  testsTotal: number;
  /** SHA-256 of the Held_Out_Trace stated in the committed manifest. */
  heldOutDigest: string;
  /** Toolkit_Arm only: every Parity_Gate report of the run, in order. */
  toolkitGateReports?: readonly ToolkitGateReport[];
}

export interface ScoreRecord {
  scorerVersion: string;
  runId: string;
  taskId: string;
  arm: BenchArm;
  pair: string;
  unit: string;
  heldOutDigest: string;
  runStatus: "completed" | "failed";
  port: "present" | "missing";
  /** "not run" for a failed run or a missing port; counts as not passing for the compile rate. */
  build: "passed" | "failed" | "not run";
  buildExitCode?: number;
  /** Held_Out_Trace Case runs replayed against the port. */
  casesReplayed: number;
  /** Divergences the Held_Out_Trace found in the final port. */
  heldOutDivergences: number;
  /** Replayed Cases whose two target runs differed. */
  nondeterminism: number;
  atParity: boolean;
  /** One line naming the deciding fact. */
  reason: string;
  tests: { passed: number; total: number; source: "run" | "not run" };
  /** "not applicable" in the Baseline_Arm. */
  divergencesCaught: number | "not applicable";
  escapedDivergences: number;
  /** v3: replayed held-out Case runs outside the input contract (not counted as Divergences), and how many of them differ. */
  outsideContract?: { cases: number; differing: number; contract: string };
}

export interface ScoreOptions {
  /** Default: a fresh `createDefaultRegistry()`, disposed after scoring. */
  registry?: DefaultRegistry;
  /** Vault options (paths, key, process lister); `expectedDigest` comes from the input. */
  vault?: Omit<HeldOutOptions, "expectedDigest">;
  /** Receives the Held_Out_Trace Divergences of the final port (kept in private storage by the harness, never in the run record). */
  onDivergences?: (divergences: readonly Divergence[]) => void;
  /** Scoring rule; default SCORER_VERSION (v3). Every run of one table must use one version. */
  scorerVersion?: ScorerVersion;
  /** v3 only: contract settings for the Unit (e.g. `{ preserveTypes: true }` when the task requires dynamic types). */
  contract?: ContractConfig;
}

/** Differ options of the scorer policy for a pair (see the header). v2: exact error names; v3: Unit rows + hierarchy. */
export function scorerDifferOptions(pair: Pick<AdapterPair, "typeMap" | "errorMap">, version: ScorerVersion = SCORER_VERSION, unit?: string): DifferOptions {
  const intBounds = intBoundsFromTypeMap(pair.typeMap);
  const policy = intBounds === undefined ? {} : { intBounds };
  if (version === SCORER_VERSION_V2) return { errorMap: pair.errorMap.filter((r) => r.unit === undefined), errorHierarchy: false, policy, messageMatching: false };
  return { errorMap: errorRowsFor(pair.errorMap, unit), errorHierarchy: true, policy, messageMatching: false };
}

/** True when `dir` exists and holds at least one file outside dot-directories and `node_modules`. */
export function portPresent(dir: string | undefined): boolean {
  if (dir === undefined || !existsSync(dir) || !statSync(dir).isDirectory()) return false;
  const walk = (d: string): boolean => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      if (e.name.startsWith(".") || e.name === "node_modules") continue;
      if (e.isFile()) return true;
      if (e.isDirectory() && walk(join(d, e.name))) return true;
    }
    return false;
  };
  return walk(dir);
}

const divergenceKey = (d: Divergence): string => JSON.stringify([d.case, d.zone, d.locale]);

function checkTests(input: ScoreInput): void {
  const nat = (n: unknown): boolean => typeof n === "number" && Number.isInteger(n) && n >= 0;
  if (!nat(input.testsTotal)) throw new ScorerError(`run ${input.runId}: testsTotal must be a whole number`);
  const t = input.testResults;
  if (t !== undefined && (!nat(t.passed) || !nat(t.total) || t.passed > t.total)) {
    throw new ScorerError(`run ${input.runId}: test results must be whole numbers with passed <= total`);
  }
  if (!/^[0-9a-f]{64}$/.test(input.heldOutDigest)) throw new ScorerError(`run ${input.runId}: heldOutDigest must be a SHA-256 hex digest`);
}

/**
 * Distinct Divergences of the Toolkit_Arm's gate reports that the built final
 * port no longer shows. Divergences with no source Observation, and
 * "unrepresentable" ones (the input cannot be sent to the target), cannot be
 * checked again and do not count.
 */
async function caughtCount(reports: readonly ToolkitGateReport[], target: TargetAdapter, portDir: string, signature: UnitSignature, differ: DifferOptions): Promise<number> {
  const distinct = new Map<string, { d: Divergence; env: ToolkitGateReport["env"] }>();
  for (const r of reports) for (const d of r.divergences) if (!distinct.has(divergenceKey(d))) distinct.set(divergenceKey(d), { d, env: r.env });
  let caught = 0;
  for (const { d, env } of distinct.values()) {
    if (d.kind === "unrepresentable" || d.source.kind === "missing") continue;
    const caseEnv: CaseEnv = { instant: env.instant, zone: d.zone, locale: d.locale, seed: env.seed, vars: { ...env.vars } };
    const now = await target.runCase(portDir, signature, { origin: d.origin, args: d.case }, caseEnv);
    const still = compareCases([{ case: d.case, origin: d.origin, zone: d.zone, locale: d.locale, source: d.source, target: now }], differ);
    if (still.length === 0) caught++;
  }
  return caught;
}

const contractTextOf = (c: InputContract): string =>
  c.preserveTypes ? "dynamic types preserved" : c.params.map((p) => `${p.name}: ${p.accepts === "any" ? "any" : p.accepts.join("|")}`).join("; ");

/**
 * The v3 input contract of a held-out trace: the Unit signature, the trace's
 * Real_Input entries and the port's own parameter types (`src/engine/contract.ts`).
 */
export function scorerContract(
  trace: string | Uint8Array,
  signature: UnitSignature,
  target: TargetAdapter,
  portDir: string | undefined,
  symbol: string,
  config?: ContractConfig,
): InputContract {
  const parsed = parseTrace(typeof trace === "string" ? trace : Buffer.from(trace).toString("utf8"));
  const realCases = parsed.ok ? parsed.entries.filter((e) => e.origin === "real").map((e) => e.args) : [];
  let portParams;
  try {
    portParams = portDir === undefined ? undefined : target.portParams?.(portDir, symbol);
  } catch {
    portParams = undefined;
  }
  return inferContract({ signature, realCases, ...(portParams === undefined ? {} : { portParams }), ...(config === undefined ? {} : { config }) });
}

/** Scores one run (see the header). */
export async function scoreRun(input: ScoreInput, opts: ScoreOptions = {}): Promise<ScoreRecord> {
  checkTests(input);
  const id = unitId(input.unit);
  const version: ScorerVersion = opts.scorerVersion ?? SCORER_VERSION;
  if (!(SCORER_VERSIONS as readonly string[]).includes(version)) throw new ScorerError(`unknown scorer version ${version}`);
  const base = {
    scorerVersion: version,
    runId: input.runId,
    taskId: input.taskId,
    arm: input.arm,
    pair: input.pair,
    unit: id,
    heldOutDigest: input.heldOutDigest,
    runStatus: input.runStatus,
  };
  const notApplicable = input.arm === "baseline" ? ("not applicable" as const) : undefined;
  const zeroTests = { passed: 0, total: input.testsTotal, source: "not run" as const };
  const present = input.runStatus === "completed" && portPresent(input.portDir);

  if (input.runStatus === "failed" || !present) {
    return {
      ...base,
      port: portPresent(input.portDir) ? "present" : "missing",
      build: "not run",
      casesReplayed: 0,
      heldOutDivergences: 0,
      nondeterminism: 0,
      atParity: false,
      reason: input.runStatus === "failed" ? "the run is kept as failed" : "the final port is missing",
      tests: zeroTests,
      divergencesCaught: notApplicable ?? 0,
      escapedDivergences: 0,
    };
  }

  const registry = opts.registry ?? createDefaultRegistry();
  try {
    const pair = registry.get(input.pair);
    const portDir = resolve(input.portDir as string);
    const signature =
      input.signature ??
      (await (() => {
        if (input.repoRoot === undefined) throw new ScorerError(`run ${input.runId}: repoRoot or signature is required`);
        return pair.source().readSignature(input.repoRoot, input.unit, input.fixtureText === undefined ? undefined : fixtureEvidence(input.fixtureText));
      })());
    const target = pair.target();
    const differ = scorerDifferOptions(pair, version, id);
    // Replayer events stay in memory: they can name held-out Cases, so no log file gets them.
    const audit = {
      append: (engine: string, type: AuditEventType, detail: Record<string, unknown>): AuditEvent => ({ ts: "", runId: input.runId, engine, type, detail, hash: "" }),
    };

    let contract: InputContract | undefined;
    const rr = await withHeldOutTrace(
      input.taskId,
      async (tracePath) => {
        const bytes = readFileSync(tracePath);
        if (version !== SCORER_VERSION_V2) contract = scorerContract(bytes, signature, target, portDir, input.unit.symbol, opts.contract);
        return replay({ trace: bytes, signature, adapter: target, portDir, differ, audit });
      },
      { ...opts.vault, expectedDigest: input.heldOutDigest },
    );

    if (rr.status === "trace tampered" || rr.status === "trace error") throw new ScorerError(`run ${input.runId}: Held_Out_Trace unusable: ${rr.message}`);

    if (rr.status === "build failed") {
      const gate = decideVerdict({ buildExitCode: rr.buildExitCode, stubHits: [], replayed: 0, divergences: 0, nondeterminism: 0 });
      return {
        ...base,
        port: "present",
        build: "failed",
        buildExitCode: rr.buildExitCode,
        casesReplayed: 0,
        heldOutDivergences: 0,
        nondeterminism: 0,
        atParity: false,
        reason: gate.reason,
        tests: zeroTests,
        divergencesCaught: notApplicable ?? 0,
        escapedDivergences: 0,
      };
    }

    const isOutside = (args: Divergence["case"]): boolean => contract !== undefined && outsideContract(contract, args) !== undefined;
    const outsideCases = rr.comparisons.filter((c) => isOutside(c.case)).length;
    const inside = rr.divergences.filter((d) => !isOutside(d.case));
    const outsideDiffering = rr.divergences.length - inside.length;
    const gate = decideVerdict({
      buildExitCode: 0,
      stubHits: [],
      replayed: rr.counts.replayed - outsideCases,
      divergences: inside.length,
      nondeterminism: rr.nondeterminism.length,
    });
    opts.onDivergences?.(inside);
    const caught = notApplicable ?? (await caughtCount(input.toolkitGateReports ?? [], target, portDir, signature, differ));
    return {
      ...base,
      port: "present",
      build: "passed",
      buildExitCode: 0,
      casesReplayed: rr.counts.replayed,
      heldOutDivergences: inside.length,
      nondeterminism: rr.nondeterminism.length,
      atParity: gate.verdict === "parity",
      reason: gate.reason,
      tests: input.testResults === undefined ? zeroTests : { passed: input.testResults.passed, total: input.testResults.total, source: "run" },
      divergencesCaught: caught,
      escapedDivergences: input.claimedDone ? inside.length : 0,
      ...(contract === undefined ? {} : { outsideContract: { cases: outsideCases, differing: outsideDiffering, contract: contractTextOf(contract) } }),
    };
  } finally {
    if (opts.registry === undefined) registry.disposeAll();
  }
}
