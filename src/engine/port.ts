// Port pipeline for one Unit: plan -> record -> LLM port -> replay -> fuzz ->
// gate (task 20.1; Requirements 2.3, 5.6, 10.4, 10.7, 10.8, 10.10; design
// "Control flow of one port/gate run", "twinport CLI command map").
//
// Order:
//  1. The target's porting prompt is looked up (`portTargetFor`); a target
//     without one stops before anything runs.
//  2. Toolchain version queries of the Adapter_Pair, recorded in the Audit_Log,
//     before any LLM call and before the Recorder writes (Requirement 2.3). A
//     missing toolchain stops the run with its install hint (Requirement 2.4).
//  3. The destination port directory (`destPortDir`, only read) is copied into
//     `<sandbox output>/port/`, so the port builds next to the Units already
//     ported there. Every read and write goes through the Guard.
//  4. The engine run (`runEngine`): signature, Nondeterminism scan and
//     Refuse_Path, Fuzzer plan, record. The LLM step runs in its
//     `beforeReplay` hook, so a refused Unit or a Unit with no recordable Case
//     never reaches the LLM (Requirement 10.4).
//  5. LLM step: SIE_Context when an SIE client is configured, each SIE call
//     recorded with capability and outcome in the Audit_Log (Requirement
//     10.8); otherwise the run is labelled "no SIE" and makes zero SIE calls
//     (Requirement 10.10). The Guard checks the endpoint as a network action
//     before every SIE and LLM call. The prompt comes from
//     `src/analyst/prompts.ts`; the returned files are written into the
//     sandbox port directory. Each LLM and SIE call is one Cost_Ledger entry
//     for the Unit (`src/cost.ts`), so the engine's per-Unit summary holds the
//     tokens and cost (Requirement 10.7).
//  6. Replay, fuzz, Stub_Gate and Parity_Gate as in `runEngine`. The verdict
//     comes from exit codes and Differ output only (Requirement 5.6). At
//     "parity" the Patch_Artifact holds the diff from the destination port
//     directory to the generated files; nothing outside the sandbox is written.
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language;
// the per-language prompt rules live in `src/analyst/prompts.ts`.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { isAbsolute, join, relative } from "node:path";
import type { LlmClient, LlmResponse } from "../analyst/llm.js";
import {
  type PortPromptInput,
  type PortSieContext,
  type PortTarget,
  type PortTypeText,
  PortOutputError,
  UnsupportedPortTargetError,
  portTargetFor,
} from "../analyst/prompts.js";
import { ToolchainMissingError, type ToolchainResult } from "../adapters/registry.js";
import type { AdapterPair } from "../adapters/types.js";
import type { AuditLog } from "../audit.js";
import { currentKeyValues } from "../config.js";
import { type LlmCostDraft, type SieCapability, type SieCostDraft, appendCost, readCostEntries, withCost } from "../cost.js";
import { redact } from "../redact.js";
import { SIE_MODELS, type SIEClient } from "../sie/client.js";
import { NOT_REPORTED, tokenCount } from "../types.js";
import {
  COST_LEDGER_FILE,
  type BeforeReplayContext,
  type BeforeReplayResult,
  type EngineRunResult,
  costLedgerSummary,
  runEngine,
  unitCost,
} from "./engine-run.js";
import { type RunConfig, unitId } from "./run-config.js";
import { GuardBlockedError, type Sandbox } from "./sandbox.js";
import type { Toolchain } from "./trace-codec.js";
import type { CanonicalType, UnitRef, UnitSignature } from "./types.js";

/** Audit_Log `engine` field of the port step's events. */
export const PORT_ENGINE = "port";

/** Port directory inside the sandbox output directory. */
export const SANDBOX_PORT_DIR = "port";

/** Trace_File entries shown to the model by default. */
export const DEFAULT_TRACE_SAMPLE = 20;

/** Top SIE-reranked chunks kept in the prompt. */
const SIE_TOP_CHUNKS = 5;
/** Source chunk size sent to the reranker. */
const SIE_CHUNK_CHARS = 1500;
const SIE_MAX_CHUNKS = 12;

/** The LLM provider behind the port step. */
export interface PortLlm {
  client: LlmClient;
  /** Model label used when the provider returns no model name, e.g. "stepfun/step-5". */
  label: string;
  /** Chat-completions endpoint; the Guard checks it as a network action before the call. Absent only for an in-process client (tests). */
  endpoint?: string;
}

/** SIE, when an SIE key is configured (Requirement 10.8). */
export interface PortSie {
  client: Pick<SIEClient, "rerank" | "extract">;
  /** SIE base URL; the Guard checks it as a network action before the calls. */
  endpoint: string;
}

export interface PortOptions {
  unit: UnitRef;
  /** Source checkout root; only read. */
  repoRoot: string;
  /** The Adapter_Pair from the registry (its factories are tracked for `disposeAll`). */
  pair: AdapterPair;
  /** The registry's toolchain version queries for this pair (Requirement 2.3). */
  checkToolchains: (audit: AuditLog) => Promise<ToolchainResult[]>;
  /** Destination port directory: read for the existing port, never written. May not exist yet. */
  destPortDir: string;
  config: RunConfig;
  sandbox: Sandbox;
  /** Source repository commit recorded in the Trace_File. */
  commit: string;
  /** Created only after the toolchain queries pass. */
  llm: () => PortLlm;
  /** Absent: "no SIE" (Requirement 10.10). */
  sie?: PortSie;
  fixture?: { path: string; text: string | Uint8Array };
  /** Trace_File entries shown to the model. Default 20. */
  traceSample?: number;
  keyValues?: readonly string[];
  /** Price table for the Cost_Ledger entries. Default `docs/prices.json`. */
  pricesPath?: string;
  /** Clock for call durations. */
  now?: () => number;
  /** Shrinking of diverging Generated_Inputs (passed to `runEngine`). Default: the first diverging Case only. */
  shrink?: false | { maxCases?: number; maxSteps?: number; timeLimitMs?: number };
}

export interface PortRunResult {
  result: EngineRunResult;
  /** Generated files, relative to the port directory. */
  portFiles: string[];
  /** Absolute path of the sandbox port directory. */
  portDir: string;
  llmCalls: number;
  sieCalls: number;
  context: "SIE" | "no SIE";
  /** Cost_Ledger summary path (also written when the run stopped with an error). */
  costLedger?: string;
}

// ---------------------------------------------------------------------------
// Helpers

function typeOf(t: CanonicalType): PortTypeText {
  switch (t.t) {
    case "list":
    case "set":
      return { t: t.t, of: typeOf(t.of) };
    case "map":
      return { t: "map", key: typeOf(t.key), value: typeOf(t.value) };
    case "union":
      return { t: "union", of: t.of.map(typeOf) };
    default:
      return { t: t.t };
  }
}

/** Files under `root` (relative, "/" separators), skipping dot-directories and `node_modules`. */
function listTree(root: string, dir = root): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...listTree(root, p));
    else if (e.isFile()) out.push(relative(root, p).replace(/\\/g, "/"));
  }
  return out.sort();
}

/** A relative path that stays inside its directory. */
function safeRelative(p: string): boolean {
  const parts = p.split(/[\\/]/);
  return p !== "" && !isAbsolute(p) && !/^[A-Za-z]:/.test(p) && !parts.includes("..") && !parts.includes("");
}

function chunks(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  for (const block of text.split(/\n\s*\n/)) {
    if (cur !== "" && cur.length + block.length + 2 > SIE_CHUNK_CHARS) {
      out.push(cur);
      cur = "";
    }
    cur = cur === "" ? block : `${cur}\n\n${block}`;
    while (cur.length > SIE_CHUNK_CHARS) {
      out.push(cur.slice(0, SIE_CHUNK_CHARS));
      cur = cur.slice(SIE_CHUNK_CHARS);
    }
  }
  if (cur.trim() !== "") out.push(cur);
  return out.slice(0, SIE_MAX_CHUNKS);
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

// ---------------------------------------------------------------------------
// Port run

/** Runs the port pipeline for one Unit (see the header). Exit code 0 only at "parity". */
export async function runPort(opts: PortOptions): Promise<PortRunResult> {
  const id = unitId(opts.unit);
  const sandbox = opts.sandbox;
  const keyValues = opts.keyValues ?? currentKeyValues();
  const now = opts.now ?? Date.now;
  const context: "SIE" | "no SIE" = opts.sie === undefined ? "no SIE" : "SIE";
  const portDir = sandbox.resolvePath(SANDBOX_PORT_DIR);
  const state = { llmCalls: 0, sieCalls: 0, portFiles: [] as string[] };

  const out = (result: EngineRunResult, costLedger?: string): PortRunResult => ({
    result,
    portFiles: state.portFiles,
    portDir,
    llmCalls: state.llmCalls,
    sieCalls: state.sieCalls,
    context,
    ...(costLedger === undefined ? {} : { costLedger }),
  });

  // A stop before a verdict still leaves the Unit's Cost_Ledger summary (Requirement 10.7).
  const stop = (message: string, ruleId?: string): PortRunResult => {
    const result: EngineRunResult = { status: "error", unit: id, exitCode: 1, ...(ruleId === undefined ? {} : { ruleId }), message: message.startsWith(`${id}: `) ? message : `${id}: ${message}` };
    return out(result, writeLedger());
  };

  const writeLedger = (): string | undefined => {
    try {
      const summary = costLedgerSummary(sandbox.runId, opts.sie !== undefined, [unitCost(id, readCostEntries(sandbox.runDir).entries)]);
      return sandbox.writeFile(COST_LEDGER_FILE, `${JSON.stringify(summary, null, 2)}\n`, PORT_ENGINE);
    } catch (e) {
      if (e instanceof GuardBlockedError) return undefined;
      throw e;
    }
  };

  // ---- 1. porting prompt of the target --------------------------------------
  let target: PortTarget;
  try {
    target = portTargetFor(opts.pair.targetLang);
  } catch (e) {
    if (e instanceof UnsupportedPortTargetError) return stop(e.message);
    throw e;
  }

  // ---- 2. toolchains, before any LLM call (Requirement 2.3) -----------------
  let toolchain: Toolchain;
  try {
    const results = await opts.checkToolchains(sandbox.audit);
    const src = results.find((r) => r.adapter === "source");
    toolchain = { name: src?.toolchain ?? "unknown", version: src?.version ?? "unknown" };
  } catch (e) {
    if (e instanceof ToolchainMissingError) return stop(e.message);
    throw e;
  }

  try {
    // ---- 3. existing port into the sandbox ----------------------------------
    const existing: Record<string, string> = {};
    const dest = opts.destPortDir;
    sandbox.require({ kind: "read", path: dest }, PORT_ENGINE);
    if (existsSync(dest) && statSync(dest).isDirectory()) {
      for (const rel of listTree(dest)) {
        const abs = join(dest, ...rel.split("/"));
        sandbox.require({ kind: "read", path: abs }, PORT_ENGINE);
        const bytes = readFileSync(abs);
        sandbox.writeFile(`${SANDBOX_PORT_DIR}/${rel}`, bytes, PORT_ENGINE);
        existing[rel] = bytes.toString("utf8");
      }
    }
    sandbox.mkdir(SANDBOX_PORT_DIR, PORT_ENGINE);

    // ---- 5. the LLM step, run by the engine between record and replay -------
    const beforeReplay = async (ctx: BeforeReplayContext): Promise<BeforeReplayResult> => {
      try {
        return await portStep(ctx, existing);
      } catch (e) {
        if (e instanceof GuardBlockedError) return { ok: false, ruleId: e.ruleId, message: e.message };
        if (e instanceof PortOutputError) return { ok: false, message: `LLM output: ${e.message}` };
        throw e;
      }
    };

    const portStep = async (ctx: BeforeReplayContext, existingFiles: Record<string, string>): Promise<BeforeReplayResult> => {
      const sourceAbs = join(opts.repoRoot, ...opts.unit.file.split("/"));
      sandbox.require({ kind: "read", path: sourceAbs }, PORT_ENGINE);
      const sourceText = readFileSync(sourceAbs, "utf8");
      const entryLines = ctx.traceText.split("\n").slice(1).filter((l) => l !== "");
      const sample = entryLines.slice(0, opts.traceSample ?? DEFAULT_TRACE_SAMPLE);

      const sie = opts.sie === undefined ? undefined : await sieContext(opts.sie, sourceText, ctx.signature);
      if (sie !== undefined && "failed" in sie) return { ok: false, message: sie.failed };
      if (opts.sie === undefined) {
        sandbox.audit.append(PORT_ENGINE, "sie_call", { unit: id, context: "no SIE", calls: 0 });
      }

      const input: PortPromptInput = {
        unitId: id,
        symbol: opts.unit.symbol,
        sourceLang: opts.pair.sourceLang,
        targetLang: opts.pair.targetLang,
        sourceFile: opts.unit.file,
        sourceText,
        params: ctx.signature.params.map((p) => ({ name: p.name, type: typeOf(p.type) })),
        returns: typeOf(ctx.signature.returns),
        typeMap: opts.pair.typeMap,
        errorMap: opts.pair.errorMap,
        traceSample: sample,
        traceTotal: entryLines.length,
        ...(sie === undefined ? {} : { sie }),
        existing: existingFiles,
      };
      const prompt = target.build(input);

      const llm = opts.llm();
      if (llm.endpoint !== undefined) sandbox.require({ kind: "network", url: llm.endpoint }, PORT_ENGINE);
      const started = now();
      let res: LlmResponse;
      try {
        res = await llm.client.complete(prompt.system, prompt.user);
      } catch (e) {
        const message = redact(errorText(e), [...keyValues]);
        state.llmCalls++;
        costLlm({ kind: "llm", runId: sandbox.runId, functionName: id, outcome: "failed", durationMs: Math.max(0, now() - started), model: llm.label, finishReason: "error", inputTokens: NOT_REPORTED, outputTokens: NOT_REPORTED, reasoningTokens: NOT_REPORTED, error: message });
        sandbox.audit.append(PORT_ENGINE, "llm_call", { unit: id, model: llm.label, outcome: "failed", error: message });
        return { ok: false, message: `LLM call failed: ${message}` };
      }
      state.llmCalls++;
      const model = res.providerModel ?? res.requestedModel ?? llm.label;
      const inputTokens = tokenCount(res.usage.inputTokens);
      const outputTokens = tokenCount(res.usage.outputTokens);
      costLlm({ kind: "llm", runId: sandbox.runId, functionName: id, outcome: "success", durationMs: Math.max(0, now() - started), model, finishReason: "stop", inputTokens, outputTokens, reasoningTokens: NOT_REPORTED });
      sandbox.audit.append(PORT_ENGINE, "llm_call", {
        unit: id,
        model,
        ...(res.requestedModel === undefined ? {} : { requestedModel: res.requestedModel }),
        inputTokens,
        outputTokens,
        context,
        outcome: "success",
      });

      const files = target.files(res.text, input);
      const before: Record<string, string> = {};
      for (const [rel, text] of Object.entries(files)) {
        if (!safeRelative(rel)) return { ok: false, message: `LLM output: port file path ${JSON.stringify(rel)} leaves the port directory` };
        sandbox.writeFile(`${SANDBOX_PORT_DIR}/${rel}`, text, PORT_ENGINE);
        if (existingFiles[rel] !== undefined) before[rel] = existingFiles[rel];
      }
      state.portFiles = Object.keys(files).sort();
      sandbox.audit.append(PORT_ENGINE, "tool_call", { step: "port_files", unit: id, files: state.portFiles });
      return { ok: true, portFiles: state.portFiles, before };
    };

    const costLlm = (draft: LlmCostDraft): void => appendCost(sandbox.runDir, withCost(draft, opts.pricesPath));
    const costSie = (draft: SieCostDraft): void => appendCost(sandbox.runDir, withCost(draft, opts.pricesPath));

    /** SIE_Context: rerank of the source's chunks, then extract. Each call audited and costed (Requirement 10.8). */
    const sieContext = async (sie: PortSie, sourceText: string, signature: UnitSignature): Promise<PortSieContext | { failed: string }> => {
      sandbox.require({ kind: "network", url: sie.endpoint }, PORT_ENGINE);
      const call = async <T>(capability: SieCapability, label: "rerank" | "extract", run: () => Promise<T>): Promise<T | { failed: string }> => {
        const started = now();
        try {
          const r = await run();
          state.sieCalls++;
          costSie({ kind: "sie", runId: sandbox.runId, functionName: id, outcome: "success", durationMs: Math.max(0, now() - started), capability, model: SIE_MODELS[label], inputTokens: NOT_REPORTED });
          sandbox.audit.append(PORT_ENGINE, "sie_call", { unit: id, capability: label, model: SIE_MODELS[label], outcome: "success" });
          return r;
        } catch (e) {
          const message = redact(errorText(e), [...keyValues]);
          state.sieCalls++;
          costSie({ kind: "sie", runId: sandbox.runId, functionName: id, outcome: "failed", durationMs: Math.max(0, now() - started), capability, model: SIE_MODELS[label], inputTokens: NOT_REPORTED, error: message });
          sandbox.audit.append(PORT_ENGINE, "sie_call", { unit: id, capability: label, model: SIE_MODELS[label], outcome: "failed", error: message });
          return { failed: `SIE ${label} failed: ${message}` };
        }
      };
      const ranked = await call("rerank", "rerank", () =>
        sie.client.rerank({ query: `${signature.unit.symbol}: behaviour, edge cases and helpers`, chunks: chunks(sourceText).map((text) => ({ text, source: opts.unit.file })) }),
      );
      if ("failed" in ranked) return ranked;
      const extracted = await call("extract", "extract", () => sie.client.extract({ functionName: signature.unit.symbol, source: sourceText, tests: "" }));
      if ("failed" in extracted) return extracted;
      return {
        rankedChunks: ranked.ranked.slice(0, SIE_TOP_CHUNKS),
        purpose: extracted.purpose,
        signature: extracted.signature,
        edgeCases: extracted.edgeCases,
      };
    };

    // ---- 4 + 6. record, (port step), replay, fuzz, gate ---------------------
    const result = await runEngine({
      unit: opts.unit,
      repoRoot: opts.repoRoot,
      source: opts.pair.source(),
      target: opts.pair.target(),
      portDir,
      pair: opts.pair,
      config: opts.config,
      sandbox,
      commit: opts.commit,
      toolchain,
      ...(opts.fixture === undefined ? {} : { fixture: opts.fixture }),
      ...(opts.pair.scanner === undefined ? {} : { scanner: opts.pair.scanner }),
      sieConfigured: opts.sie !== undefined,
      keyValues,
      shrink: opts.shrink ?? { maxCases: 1 },
      // Only the generated files are gated and patched; a refused or no-case Unit has none.
      portFiles: [],
      beforeReplay,
    });
    if (result.status === "error") return out(result, writeLedger());
    return out(result, result.files.costLedger);
  } catch (e) {
    if (e instanceof GuardBlockedError) return stop(e.message, e.ruleId);
    throw e;
  }
}
