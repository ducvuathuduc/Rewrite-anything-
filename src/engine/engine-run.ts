// Engine run: record -> replay -> diff -> fuzz (+ shrink) -> gate for one Unit
// (task 10.1; Requirements 5.3-5.6, 5.11, 5.12, 6.5, 8.6, 10.1, 10.2, 10.4,
// 10.5, 10.7, 10.10; design "Control flow of one port/gate run").
//
// Order for one Unit, given a Source_Adapter, a Target_Adapter and the port
// directory:
//
//  1. Read the Unit_Signature; run the source scanner when one is given. Any
//     Nondeterminism_Signal sends the Unit to the Refuse_Path (`./refuse.ts`)
//     before anything is recorded and before any LLM call (Requirement 6.5).
//  2. Plan the Fuzzer Cases (Edge_Set, integer tuples, N random) from the run
//     configuration's seed and case budget.
//  3. Record the source over the Real_Inputs and the representable Fuzzer
//     Cases (`record`), or take the given Trace_File. Two source runs that
//     differ send the Unit to the Refuse_Path (Requirement 6.6); zero
//     recordable Cases gives "no cases".
//  3b. When the caller passes `beforeReplay` (the `port` pipeline,
//     `./port.ts`), it runs here: after the Refuse_Path and "no cases"
//     checks, before replay. The LLM call lives in that hook, not here.
//  4. Replay every recorded Case against the port (`replay`, which checks the
//     digest, builds the port and runs the Differ). A digest mismatch is
//     "trace tampered"; a failed build stops with its exit code and tail.
//  5. Fuzz: every unrepresentable Fuzzer Case becomes an "unrepresentable"
//     Divergence; each diverging Generated_Input is shrunk and the shrunk Case
//     is recorded into the Trace_File (digest recomputed, Requirement 7.7).
//  6. Stub_Gate over the ported files, then the Parity_Gate (`decideVerdict`)
//     from exit codes, Stub_Gate hits and Differ output only (Requirement 5.6).
//
// Then, for every verdict (refused included): one Audit_Log "verdict" entry
// with the Unit, the verdict, the Case counts by origin, the Divergence count,
// the Trace_File digest, the numeric policy text and the context label
// (Requirements 8.6, 10.2, 10.10); the Cost_Ledger summary for the Unit, zeros
// when the run made no LLM or SIE call (Requirement 10.7); the Parity_Report
// as JSON and markdown. Only at "parity" is a Patch_Artifact written, through
// `src/patch.ts`, with the Parity_Report summary and the digest in the
// pull-request body (Requirement 10.5). Every write goes through the Sandbox,
// so the Guard confines it to the sandbox output directory and records it;
// a gated or denied write stops the run with the rule id (Requirement 10.9).
// This module makes no LLM and no SIE call. Exit code 0 only at "parity".
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import type { AdapterPair, SourceAdapter, TargetAdapter } from "../adapters/types.js";
import { currentKeyValues } from "../config.js";
import { type CostEntry, SIE_CAPABILITIES, type SieCapability, formatUsd6, parseUsd6, readCostEntries } from "../cost.js";
import { renderParityPatchArtifact } from "../patch.js";
import { type ContractSummary, type InputContract, contractText, inferContract, outsideContract, outsideText } from "./contract.js";
import { type DifferOptions, differOptions } from "./differ.js";
import { fixtureEvidence } from "./fixture-file.js";
import { type FuzzPlan, Fuzzer, unrepresentableDivergences } from "./fuzzer.js";
import { GATE_ENGINE, type GateDecision, type GateInput, decideVerdict, stubCheck } from "./parity-gate.js";
import { buildParityReport, parityReportJson, parityReportSummary, renderParityReportMarkdown } from "./parity-report.js";
import { combinations } from "./pinned-env.js";
import { record } from "./recorder.js";
import { type Scanner, fromRun, fromScan, mustRefuse, refuse } from "./refuse.js";
import { type ReplayResult, lastLines, replay } from "./replayer.js";
import { type RunConfig, numericPolicy, unitId } from "./run-config.js";
import { GuardBlockedError, type Sandbox } from "./sandbox.js";
import { shrinkAndRecord } from "./shrinker.js";
import { type Toolchain, parseTrace } from "./trace-codec.js";
import type {
  Divergence,
  NondeterminismRecord,
  ParityReport,
  ReportVerdict,
  ReportedCase,
  StubHit,
  TraceEntry,
  UnitRef,
  UnitSignature,
} from "./types.js";

/** Audit_Log `engine` field of the engine run's own events. */
export const ENGINE_RUN_ENGINE = "engine-run";

/** Cost_Ledger summary file in the sandbox output directory. */
export const COST_LEDGER_FILE = "cost-ledger.json";

export interface EngineRunOptions {
  unit: UnitRef;
  /** Source checkout root; only read. */
  repoRoot: string;
  source: SourceAdapter;
  target: TargetAdapter;
  /** Directory of the ported Unit; passed to the Target_Adapter and read for the Stub_Gate and the patch. */
  portDir: string;
  /** The Adapter_Pair's name and tables. */
  pair: Pick<AdapterPair, "pair" | "typeMap" | "errorMap">;
  /** Validated run configuration (`loadRunConfig`). */
  config: RunConfig;
  sandbox: Sandbox;
  /** Source repository commit and toolchain, recorded in the Trace_File. */
  commit: string;
  toolchain: Toolchain;
  /** Ported files, relative to `portDir`. Default: every file under it, except dot-directories and `node_modules`. */
  portFiles?: string[];
  /** Contents of the ported files before the port (missing key = new file), for the patch. Default: all new. */
  before?: Record<string, string>;
  /** User fixture file of Real_Inputs. */
  fixture?: { path: string; text: string | Uint8Array };
  /** Replay this Trace_File instead of recording (`gate` on an existing trace). Relative to the sandbox output directory or absolute. */
  tracePath?: string;
  /** Source scanner for clock, zone, locale and random sources the adapter cannot pin (Requirement 6.5). */
  scanner?: Scanner;
  /** An SIE key is configured. Default: `SIE_API_KEY` is set in the environment. */
  sieConfigured?: boolean;
  /** Shrinking of diverging Generated_Inputs; `false` turns it off. */
  shrink?: false | { maxCases?: number; maxSteps?: number; timeLimitMs?: number; now?: () => number };
  /** Key values to redact; default `currentKeyValues()`. */
  keyValues?: readonly string[];
  /**
   * The port step of `port` (src/engine/port.ts): runs once the Trace_File
   * exists and before replay, so the Refuse_Path and "no cases" stop the run
   * before it (no LLM call for a refused Unit, Requirement 10.4). It writes the
   * ported files into `portDir` and may name them (`portFiles`, `before`
   * replace the options of the same name). A failure stops the run with
   * status "error".
   */
  beforeReplay?: (ctx: BeforeReplayContext) => Promise<BeforeReplayResult>;
}

export interface BeforeReplayContext {
  signature: UnitSignature;
  /** Absolute path of the Trace_File. */
  tracePath: string;
  traceText: string;
}

export type BeforeReplayResult =
  | { ok: true; portFiles?: string[]; before?: Record<string, string> }
  | { ok: false; message: string; ruleId?: string };

export interface WrittenFiles {
  reportJson: string;
  reportMarkdown: string;
  costLedger: string;
  /** Present only at "parity". */
  patch?: { patchPath: string; prBodyPath: string; prBody: string };
}

export type EngineRunResult =
  | {
      status: "verdict";
      unit: string;
      verdict: ReportVerdict;
      failingCheck?: ParityReport["failingCheck"];
      exitCode: 0 | 1;
      report: ParityReport;
      files: WrittenFiles;
      /** Absolute path of the final Trace_File, when one exists. */
      tracePath?: string;
      message: string;
    }
  | {
      /** The run stopped before a verdict: fixture error, unwritable trace, or a Guard block. */
      status: "error";
      unit: string;
      exitCode: 1;
      /** Present when the report was built before the stop (a Guard-blocked write). */
      report?: ParityReport;
      ruleId?: string;
      message: string;
    };

// ---------------------------------------------------------------------------
// Cost_Ledger summary (Requirement 10.7)

export interface UnitCost {
  unit: string;
  /** One row per model, in first-seen order. */
  llm: { model: string; calls: number; inputTokens: number; outputTokens: number }[];
  llmInputTokens: number;
  llmOutputTokens: number;
  /** Every SIE capability, zero when not called. */
  sieCalls: Record<SieCapability, number>;
  /** Sum of the priced entries, 6 decimals. */
  costUsd: string;
  /** True when an entry is unpriced or a token count was not reported. */
  incomplete: boolean;
}

export interface CostLedgerSummary {
  runId: string;
  /** "no SIE" when no SIE key is configured (Requirement 10.10). */
  context: "SIE" | "no SIE";
  costLabel: "estimated";
  units: UnitCost[];
  run: Omit<UnitCost, "unit" | "llm">;
}

function zeroSie(): Record<SieCapability, number> {
  return Object.fromEntries(SIE_CAPABILITIES.map((c) => [c, 0])) as Record<SieCapability, number>;
}

/** The Unit's cost from the run's Cost_Ledger entries; all zeros when there are none. */
export function unitCost(unit: string, entries: readonly CostEntry[]): UnitCost {
  const out: UnitCost = { unit, llm: [], llmInputTokens: 0, llmOutputTokens: 0, sieCalls: zeroSie(), costUsd: formatUsd6(0n), incomplete: false };
  let micro = 0n;
  for (const e of entries) {
    if (e.functionName !== unit) continue;
    const m = parseUsd6(e.costUsd);
    if (m === null) out.incomplete = true;
    else micro += m;
    if (e.kind === "sie") {
      out.sieCalls[e.capability]++;
      continue;
    }
    let row = out.llm.find((r) => r.model === e.model);
    if (row === undefined) {
      row = { model: e.model, calls: 0, inputTokens: 0, outputTokens: 0 };
      out.llm.push(row);
    }
    row.calls++;
    if (typeof e.inputTokens === "number") row.inputTokens += e.inputTokens;
    else out.incomplete = true;
    if (typeof e.outputTokens === "number") row.outputTokens += e.outputTokens;
    else out.incomplete = true;
  }
  out.llmInputTokens = out.llm.reduce((s, r) => s + r.inputTokens, 0);
  out.llmOutputTokens = out.llm.reduce((s, r) => s + r.outputTokens, 0);
  out.costUsd = formatUsd6(micro);
  return out;
}

/** Run totals over the Unit rows. */
export function costLedgerSummary(runId: string, sieConfigured: boolean, units: readonly UnitCost[]): CostLedgerSummary {
  const sieCalls = zeroSie();
  let micro = 0n;
  for (const u of units) {
    for (const c of SIE_CAPABILITIES) sieCalls[c] += u.sieCalls[c];
    micro += parseUsd6(u.costUsd) ?? 0n;
  }
  return {
    runId,
    context: sieConfigured ? "SIE" : "no SIE",
    costLabel: "estimated",
    units: [...units],
    run: {
      llmInputTokens: units.reduce((s, u) => s + u.llmInputTokens, 0),
      llmOutputTokens: units.reduce((s, u) => s + u.llmOutputTokens, 0),
      sieCalls,
      costUsd: formatUsd6(micro),
      incomplete: units.some((u) => u.incomplete),
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers

/** File-name-safe stem for a Unit's report and patch files. */
export function unitFileStem(unit: UnitRef): string {
  const id = unitId(unit);
  const safe = id.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^[._-]+/, "").slice(0, 120) || "unit";
  return `${safe}-${createHash("sha256").update(id, "utf8").digest("hex").slice(0, 12)}`;
}

function listFiles(root: string, dir = root): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listFiles(root, p));
    else if (e.isFile()) out.push(relative(root, p).replace(/\\/g, "/"));
  }
  return out.sort();
}

function reported(e: { origin: ReportedCase["origin"]; args: ReportedCase["args"]; zone: string; locale: string; reason: string }): ReportedCase {
  return { origin: e.origin, args: e.args, zone: e.zone, locale: e.locale, reason: e.reason };
}

function entriesOf(text: string): { entries: TraceEntry[]; digest: string } | undefined {
  const p = parseTrace(text);
  return p.ok ? { entries: p.entries, digest: p.meta.digest } : undefined;
}

// ---------------------------------------------------------------------------
// Engine run

/** Runs the engine for one Unit (see the header). A gated or denied action stops the run with the Guard rule id (Requirement 10.9). */
export async function runEngine(opts: EngineRunOptions): Promise<EngineRunResult> {
  try {
    return await runEngineSteps(opts);
  } catch (e) {
    if (!(e instanceof GuardBlockedError)) throw e;
    return { status: "error", unit: unitId(opts.unit), exitCode: 1, ruleId: e.ruleId, message: `${unitId(opts.unit)}: ${e.message}` };
  }
}

async function runEngineSteps(opts: EngineRunOptions): Promise<EngineRunResult> {
  const id = unitId(opts.unit);
  const sandbox = opts.sandbox;
  const keyValues = opts.keyValues ?? currentKeyValues();
  const sieConfigured = opts.sieConfigured ?? (process.env.SIE_API_KEY ?? "").trim() !== "";
  const combos = combinations(opts.config.pinned);
  const policy = numericPolicy(opts.config, id);
  const differ: DifferOptions = differOptions(opts.pair, opts.config, id);
  const portDir = opts.portDir;
  const portAbs = isAbsolute(portDir) ? portDir : resolve(portDir);
  const notes: string[] = [];
  // Set from the options, or by the port step (`beforeReplay`).
  let portFiles = opts.portFiles;
  let before = opts.before;

  const evidence = opts.fixture === undefined ? undefined : fixtureEvidence(opts.fixture.text);
  const signature: UnitSignature = await opts.source.readSignature(opts.repoRoot, opts.unit, evidence);

  // State gathered by the stages, for the report.
  let skippedRealInputs = 0;
  let duplicateRealInputs = 0;
  let unrecordable: ReportedCase[] = [];
  let traceText: string | undefined;
  let tracePath: string | undefined;

  // ---- finish: audit, cost, report, patch --------------------------------
  const finish = async (
    verdict: ReportVerdict,
    decision: Omit<GateDecision, "verdict" | "exitCode">,
    facts: {
      plan?: FuzzPlan;
      replayRes?: ReplayResult;
      divergences?: Divergence[];
      nondeterminism?: NondeterminismRecord[];
      stubHits?: StubHit[];
      buildExitCode?: number;
      buildTail?: string;
      contract?: ContractSummary;
    },
  ): Promise<EngineRunResult> => {
    const final = traceText === undefined ? undefined : entriesOf(traceText);
    const rr = facts.replayRes;
    const replayed = rr?.status === "replayed" ? rr.comparisons.map((c) => ({ origin: c.origin, zone: c.zone, locale: c.locale })) : [];
    const notReplayed = rr?.status === "replayed" ? rr.notReplayed.map(reported) : [];
    if (final !== undefined && unrecordable.length === 0) {
      unrecordable = final.entries.filter((e) => "unrecordable" in e).map((e) => reported({ ...e, reason: (e as { unrecordable: { reason: string } }).unrecordable.reason }));
    }
    const report = buildParityReport({
      unit: id,
      pair: opts.pair.pair,
      verdict,
      ...(decision.failingCheck === undefined ? {} : { failingCheck: decision.failingCheck }),
      reason: decision.reason,
      numericPolicy: policy,
      seed: opts.config.fuzzSeed,
      ...(facts.plan === undefined ? {} : { fuzz: facts.plan.summary }),
      traceDigest: final?.digest ?? "",
      entries: final?.entries ?? [],
      combos,
      replayed,
      skippedRealInputs,
      duplicateRealInputs,
      unrecordable,
      notReplayed,
      nondeterminism: facts.nondeterminism ?? [],
      stubHits: facts.stubHits ?? [],
      divergences: facts.divergences ?? [],
      ...(facts.buildExitCode === undefined ? {} : { buildExitCode: facts.buildExitCode }),
      ...(facts.buildTail === undefined ? {} : { buildTail: facts.buildTail }),
      ...(rr?.status === "trace tampered" ? { tampered: { expectedDigest: rr.expectedDigest, computedDigest: rr.computedDigest } } : {}),
      sieConfigured,
      notes,
      ...(facts.contract === undefined ? {} : { contract: facts.contract }),
    });

    // One verdict entry per verdict (Requirement 10.2).
    sandbox.audit.append(GATE_ENGINE, "verdict", {
      unit: id,
      pair: opts.pair.pair,
      verdict,
      ...(report.failingCheck === undefined ? {} : { failingCheck: report.failingCheck }),
      reason: report.reason,
      counts: { real: report.counts.real, generated: report.counts.generated, unrecordable: report.counts.unrecordable },
      replayed: report.counts.replayed,
      divergences: report.divergenceCount,
      traceDigest: report.traceDigest,
      numericPolicy: report.numericPolicyText,
      context: report.context,
      ...(report.nondeterminism.length === 0 ? {} : { nondeterminism: report.nondeterminism.length }),
      ...(report.tampered === undefined ? {} : { tampered: report.tampered }),
    });

    const stem = unitFileStem(opts.unit);
    try {
      // Cost_Ledger summary: merged with the Units this run already summarised.
      const ledger = readCostEntries(sandbox.runDir);
      const mine = unitCost(id, ledger.entries);
      const ledgerPath = sandbox.resolvePath(COST_LEDGER_FILE);
      let units: UnitCost[] = [];
      if (existsSync(ledgerPath)) {
        try {
          units = (JSON.parse(readFileSync(ledgerPath, "utf8")) as CostLedgerSummary).units.filter((u) => u.unit !== id);
        } catch {
          notes.push(`${COST_LEDGER_FILE} was unreadable and is rewritten`);
        }
      }
      const summary = costLedgerSummary(sandbox.runId, sieConfigured, [...units, mine]);
      const costLedger = sandbox.writeFile(COST_LEDGER_FILE, `${JSON.stringify(summary, null, 2)}\n`, ENGINE_RUN_ENGINE);
      const reportJson = sandbox.writeFile(`reports/${stem}.parity.json`, parityReportJson(report, keyValues), ENGINE_RUN_ENGINE);
      const reportMarkdown = sandbox.writeFile(`reports/${stem}.parity.md`, renderParityReportMarkdown(report, keyValues), ENGINE_RUN_ENGINE);
      const files: WrittenFiles = { reportJson, reportMarkdown, costLedger };

      if (verdict === "parity") {
        const names = portFiles ?? listFiles(portAbs);
        const after: Record<string, string> = {};
        for (const f of names) after[f.replace(/\\/g, "/")] = readPortFile(f);
        const artifact = renderParityPatchArtifact(before ?? {}, after, {
          unit: id,
          pair: opts.pair.pair,
          runId: sandbox.runId,
          summary: parityReportSummary(report),
          traceDigest: report.traceDigest,
          files: Object.keys(after),
        });
        const patchPath = sandbox.writeFile(`patches/${stem}/changes.patch`, artifact.patch, ENGINE_RUN_ENGINE);
        const prBodyPath = sandbox.writeFile(`patches/${stem}/pr-body.md`, artifact.prBody, ENGINE_RUN_ENGINE);
        files.patch = { patchPath, prBodyPath, prBody: artifact.prBody };
      }
      const exitCode: 0 | 1 = verdict === "parity" ? 0 : 1;
      return {
        status: "verdict",
        unit: id,
        verdict,
        ...(report.failingCheck === undefined ? {} : { failingCheck: report.failingCheck }),
        exitCode,
        report,
        files,
        ...(tracePath === undefined ? {} : { tracePath }),
        message: `${id}: ${report.failingCheck === undefined ? verdict : `${verdict} (${report.failingCheck})`}: ${report.reason}`,
      };
    } catch (e) {
      if (!(e instanceof GuardBlockedError)) throw e;
      return { status: "error", unit: id, exitCode: 1, report, ruleId: e.ruleId, message: `${id}: ${e.message}` };
    }
  };

  const readPortFile = (rel: string): string => {
    const abs = isAbsolute(rel) ? rel : join(portAbs, rel);
    sandbox.require({ kind: "read", path: abs }, ENGINE_RUN_ENGINE);
    return readFileSync(abs, "utf8");
  };

  const stubHits = (): StubHit[] => {
    const names = portFiles ?? listFiles(portAbs);
    return stubCheck(names.map((f) => ({ file: f.replace(/\\/g, "/"), text: readPortFile(f) })));
  };

  // ---- 1. source scan -> Refuse_Path ---------------------------------------
  if (opts.scanner !== undefined) {
    const signals = (await opts.scanner(opts.repoRoot, signature)).map(fromScan);
    if (mustRefuse(signals)) {
      const r = refuse(id, signals, sandbox.audit);
      return finish("refused", { reason: r.reason }, { nondeterminism: r.signals });
    }
  }

  // ---- 2. Fuzzer plan ------------------------------------------------------
  const plan = new Fuzzer({ seed: opts.config.fuzzSeed, caseBudget: opts.config.caseBudget, typeMap: opts.pair.typeMap }).plan(signature);

  // ---- 3. record, or read the given Trace_File -----------------------------
  if (opts.tracePath === undefined) {
    const rec = await record({
      repoRoot: opts.repoRoot,
      unit: opts.unit,
      adapter: opts.source,
      env: opts.config.pinned,
      seed: opts.config.fuzzSeed,
      commit: opts.commit,
      toolchain: opts.toolchain,
      sandbox,
      generated: plan.cases,
      ...(opts.fixture === undefined ? {} : { fixture: opts.fixture }),
      keyValues,
    });
    skippedRealInputs = rec.skippedRealInputs;
    duplicateRealInputs = rec.duplicateRealInputs;
    switch (rec.status) {
      case "recorded":
        traceText = rec.text;
        tracePath = rec.tracePath;
        unrecordable = rec.unrecordable.map(reported);
        break;
      case "nondeterminism": {
        const r = refuse(id, [fromRun(rec.signal, opts.unit.file, "source")], sandbox.audit);
        return finish("refused", { reason: r.reason }, { plan, nondeterminism: r.signals });
      }
      case "no recordable cases": {
        // No Trace_File (Requirement 3.10). Build and Stub_Gate still run so
        // the first failing check is named in the gate's order.
        unrecordable = rec.unrecordable.map(reported);
        const build = await opts.target.build(portDir);
        const hits = stubHits();
        const gate = decideVerdict({ buildExitCode: build.exitCode, stubHits: hits, replayed: 0, divergences: 0, nondeterminism: 0, traceError: "no recordable cases" });
        return finish(gate.verdict, gate, {
          plan,
          stubHits: hits,
          buildExitCode: build.exitCode,
          ...(build.exitCode === 0 ? {} : { buildTail: lastLines(build.output) }),
        });
      }
      case "guard blocked":
        return { status: "error", unit: id, exitCode: 1, ruleId: rec.ruleId, message: rec.message };
      default:
        return { status: "error", unit: id, exitCode: 1, message: rec.message };
    }
  } else {
    const abs = sandbox.resolvePath(opts.tracePath);
    try {
      sandbox.require({ kind: "read", path: abs }, ENGINE_RUN_ENGINE);
    } catch (e) {
      if (!(e instanceof GuardBlockedError)) throw e;
      return { status: "error", unit: id, exitCode: 1, ruleId: e.ruleId, message: `${id}: ${e.message}` };
    }
    if (!existsSync(abs)) return { status: "error", unit: id, exitCode: 1, message: `${id}: Trace_File not found: ${abs}` };
    traceText = readFileSync(abs, "utf8");
    tracePath = abs;
  }

  // ---- 3b. port step (LLM), after record and before replay ----------------
  if (opts.beforeReplay !== undefined && tracePath !== undefined) {
    const step = await opts.beforeReplay({ signature, tracePath, traceText });
    if (!step.ok) {
      return { status: "error", unit: id, exitCode: 1, ...(step.ruleId === undefined ? {} : { ruleId: step.ruleId }), message: `${id}: ${step.message}` };
    }
    if (step.portFiles !== undefined) portFiles = step.portFiles;
    if (step.before !== undefined) before = step.before;
  }

  // ---- 4. replay + diff ----------------------------------------------------
  const replayRes = await replay({ trace: traceText, signature, adapter: opts.target, portDir, differ, audit: sandbox.audit });
  const hits = stubHits();
  const gateBase: Omit<GateInput, "replayed" | "divergences" | "nondeterminism"> = { stubHits: hits };

  if (replayRes.status === "trace tampered") {
    const gate = decideVerdict({ ...gateBase, tampered: replayRes, replayed: 0, divergences: 0, nondeterminism: 0 });
    // The tampered text is not this run's trace: report no digest of it as final.
    traceText = undefined;
    return finish(gate.verdict, gate, { plan, replayRes, stubHits: hits });
  }
  if (replayRes.status === "trace error") {
    notes.push(replayRes.message);
    traceText = undefined;
    const build = await opts.target.build(portDir);
    const gate = decideVerdict({ ...gateBase, buildExitCode: build.exitCode, replayed: 0, divergences: 0, nondeterminism: 0, traceError: replayRes.message });
    return finish(gate.verdict, gate, {
      plan,
      replayRes,
      stubHits: hits,
      buildExitCode: build.exitCode,
      ...(build.exitCode === 0 ? {} : { buildTail: lastLines(build.output) }),
    });
  }
  if (replayRes.status === "build failed") {
    const gate = decideVerdict({ ...gateBase, buildExitCode: replayRes.buildExitCode, replayed: 0, divergences: 0, nondeterminism: 0 });
    return finish(gate.verdict, gate, { plan, replayRes, stubHits: hits, buildExitCode: replayRes.buildExitCode, buildTail: replayRes.buildTail });
  }

  // ---- 4b. input contract: Cases outside it are reported, never gated -----
  const contract = unitContract(opts, signature, traceText, portAbs, id);
  const isOutside = (args: Divergence["case"]): boolean => outsideContract(contract, args) !== undefined;
  const outsideComparisons = replayRes.comparisons.filter((c) => isOutside(c.case));
  const insideDivergences = replayRes.divergences.filter((d) => !isOutside(d.case));
  const outsideDivergences = replayRes.divergences.filter((d) => isOutside(d.case));
  const unrep = unrepresentableDivergences(plan, combos);
  const contractSummary = summarizeContract(contract, outsideComparisons.map((c) => c.case), outsideDivergences.length + unrep.filter((d) => isOutside(d.case)).length);

  // ---- 5. fuzz: unrepresentable Cases and shrinking ------------------------
  const divergences: Divergence[] = [...insideDivergences, ...unrep.filter((d) => !isOutside(d.case))];
  if (opts.shrink !== false && tracePath !== undefined) {
    const s = opts.shrink ?? {};
    const maxCases = s.maxCases ?? Number.POSITIVE_INFINITY;
    let shrunkCases = 0;
    for (const d of insideDivergences) {
      if (shrunkCases >= maxCases) {
        notes.push(`shrinking stopped after ${maxCases} diverging Case(s) (run option)`);
        break;
      }
      if (d.origin !== "generated" || d.source.kind === "missing" || d.fields.length === 0) continue;
      shrunkCases++;
      const sr = await shrinkAndRecord({
        divergence: d,
        source: opts.source,
        target: opts.target,
        repoRoot: opts.repoRoot,
        portDir,
        signature,
        env: replayRes.meta.env,
        differ,
        typeMap: opts.pair.typeMap,
        seed: replayRes.meta.seed,
        sandbox,
        tracePath,
        keyValues,
        ...(s.maxSteps === undefined ? {} : { maxSteps: s.maxSteps }),
        ...(s.timeLimitMs === undefined ? {} : { timeLimitMs: s.timeLimitMs }),
        ...(s.now === undefined ? {} : { now: s.now }),
      });
      if (sr.shrunk === undefined || isOutside(sr.shrunk.case)) continue;
      divergences.push(sr.shrunk);
      if (sr.record?.status === "recorded") traceText = sr.record.text;
      else if (sr.record !== undefined) notes.push(`shrunk Case not recorded into the Trace_File: ${sr.record.message}`);
    }
  }

  // ---- 6. gate --------------------------------------------------------------
  const targetSignals = replayRes.nondeterminism.map((n) => fromRun(n, opts.unit.file, "target"));
  const gate = decideVerdict({
    ...gateBase,
    buildExitCode: replayRes.buildExitCode,
    replayed: replayRes.counts.replayed - outsideComparisons.length,
    divergences: divergences.length,
    nondeterminism: targetSignals.length,
  });
  return finish(gate.verdict, gate, {
    plan,
    replayRes,
    divergences,
    nondeterminism: targetSignals,
    stubHits: hits,
    buildExitCode: replayRes.buildExitCode,
    ...(contractSummary === undefined ? {} : { contract: contractSummary }),
  });
}

/** The Unit's input contract from its signature, the trace's Real_Inputs, the port signature and the run configuration. */
function unitContract(opts: EngineRunOptions, signature: UnitSignature, traceText: string | undefined, portAbs: string, id: string): InputContract {
  const realCases = traceText === undefined ? [] : (entriesOf(traceText)?.entries ?? []).filter((e) => e.origin === "real").map((e) => e.args);
  let portParams;
  try {
    portParams = opts.target.portParams?.(portAbs, opts.unit.symbol);
  } catch {
    portParams = undefined;
  }
  return inferContract({ signature, realCases, ...(portParams === undefined ? {} : { portParams }), ...(opts.config.contracts?.[id] === undefined ? {} : { config: opts.config.contracts[id] }) });
}

/** Report block for the contract; undefined when it restricts nothing and nothing was outside. */
export function summarizeContract(contract: InputContract, outsideCases: readonly Divergence["case"][], outsideDiffering: number): ContractSummary | undefined {
  const restricts = !contract.preserveTypes && contract.params.some((p) => p.accepts !== "any");
  if (!restricts && !contract.preserveTypes) return undefined;
  const examples: ContractSummary["examples"] = [];
  const seen = new Set<string>();
  for (const args of outsideCases) {
    const r = outsideContract(contract, args);
    if (r === undefined) continue;
    const key = `${r.position}:${r.got}`;
    if (seen.has(key)) continue;
    seen.add(key);
    examples.push({ args: [...args], reason: outsideText(r) });
    if (examples.length >= 3) break;
  }
  return {
    text: contractText(contract),
    params: contract.params,
    preserveTypes: contract.preserveTypes,
    outsideCases: outsideCases.length,
    outsideDiffering,
    examples,
  };
}
