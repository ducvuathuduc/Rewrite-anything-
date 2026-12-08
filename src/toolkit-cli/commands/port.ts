// `port`: plan -> record -> LLM port -> replay -> fuzz -> gate for one Unit
// (task 20.1; Requirements 2.3, 5.6, 10.7, 10.8, 10.10, 18.2).
//
// The LLM is StepFun Step Plan (model `STEPFUN_MODEL`, default step-5) through
// the existing OpenAI-compatible client in `src/analyst/llm.ts`; its key comes
// from `STEPFUN_API_KEY` in the environment (or the ignored `.env`) only. A
// missing key stops the command before anything runs. SIE_Context is added
// when `SIE_API_KEY` is set; otherwise the run is labelled "no SIE".
//
// `--port-dir` is the destination: read for the Units already ported there,
// never written. The port is generated into the run's sandbox output
// directory (`output/port/`) and, at verdict "parity", delivered as one
// Patch_Artifact against `--port-dir`. Exit code 0 only at "parity".

import { createStepfunClient } from "../../analyst/llm.js";
import { allowedHosts, currentKeyValues, readEnv } from "../../config.js";
import { SANDBOX_PORT_DIR, type PortLlm, type PortSie, runPort } from "../../engine/port.js";
import { traceFileName } from "../../engine/recorder.js";
import { unitId } from "../../engine/run-config.js";
import { HttpSIEClient } from "../../sie/client.js";
import type { CommandContext, CommandSpec } from "../command.js";
import { CliStop, loadRunConfigFile, lookupPair, openRunSandbox, printEngineResult, reportFiles, requireWrites, resolveUnit, sourceCommit } from "../shared.js";

export const PORT_COMMAND = "port";

/** `ctx.services` key of the LLM factory; tests pass a fake. */
export const PORT_LLM_SERVICE = "portLlm";
/** `ctx.services` key of the SIE factory (`() => PortSie | undefined`); tests pass `() => undefined`. */
export const PORT_SIE_SERVICE = "portSie";

/** StepFun from the environment; stops with exit 1 when `STEPFUN_API_KEY` is not set. */
export function stepfunFromEnv(): () => PortLlm {
  const env = readEnv();
  if (env.stepfunApiKey.trim() === "") {
    throw new CliStop(1, "port needs an LLM key: set STEPFUN_API_KEY in the environment or in .env (see .env.example)");
  }
  return () => {
    const { llm, label } = createStepfunClient({ apiKey: env.stepfunApiKey, baseUrl: env.stepfunBaseUrl, model: env.stepfunModel });
    return { client: llm, label, endpoint: `${env.stepfunBaseUrl.replace(/\/$/, "")}/chat/completions` };
  };
}

/** SIE from the environment when `SIE_API_KEY` is set (Requirement 10.8); undefined gives "no SIE" (Requirement 10.10). */
export function sieFromEnv(): PortSie | undefined {
  const env = readEnv();
  if (env.sieApiKey.trim() === "") return undefined;
  return { client: new HttpSIEClient({ baseUrl: env.sieBaseUrl, apiKey: env.sieApiKey }), endpoint: env.sieBaseUrl };
}

function service<T>(ctx: CommandContext, name: string, fallback: () => T): T {
  const s = ctx.services[name];
  return s === undefined ? fallback() : (s as () => T)();
}

export const portCommand: CommandSpec = {
  name: PORT_COMMAND,
  summary: "port one Unit with the LLM and gate it: plan, record, port, replay, fuzz, gate",
  usesLlm: true,
  flags: [
    { name: "pair", kind: "string", value: "<source->target>", description: 'Language_Pair, as `pairs` lists it, e.g. "typescript->go".', required: true },
    { name: "unit", kind: "string", value: "<file>#<symbol>", description: "Unit: source file relative to --repo plus symbol, or a symbol name that matches one Unit.", required: true },
    { name: "port-dir", kind: "path", value: "<dir>", description: "Destination port directory; only read. The patch at verdict parity applies to it.", required: true },
    { name: "repo", kind: "dir", value: "<dir>", description: "Source checkout root; only read. Default: the current directory." },
    { name: "config", kind: "file", value: "<file>", description: "Run configuration JSON (Pinned_Environment, caseBudget, fuzzSeed, floatTolerance, messageMatching). Default: built-in defaults." },
    { name: "seed", kind: "int", value: "<n>", description: "Fuzzer seed, 0 to 4294967295; overrides the run configuration." },
    { name: "budget", kind: "int", value: "<n>", description: "Random Fuzzer Cases, 0 to 100000; overrides the run configuration." },
    { name: "runs-dir", kind: "path", value: "<dir>", description: "Parent of the run directory (Audit_Log and sandbox output). Default: ~/.{cli}/runs." },
    { name: "approve", kind: "boolean", description: "Approve the run's writes into its sandbox output directory (trace, port, reports, patch)." },
  ],
  examples: [
    'port --pair "typescript->go" --unit addDays --port-dir port --approve',
    'port --pair "javascript->typescript" --unit "src/pricing.js#lineTotal" --port-dir port --repo . --seed 1 --budget 200 --approve',
  ],
  async run(flags, ctx) {
    const registry = ctx.registry();
    const pair = lookupPair(registry, flags.pair as string);
    const repoRoot = (flags.repo as string | undefined) ?? ctx.cwd;
    const unit = await resolveUnit(pair, repoRoot, flags.unit as string);
    const keyValues = currentKeyValues();
    const config = loadRunConfigFile(flags.config as string | undefined, unit, keyValues, {
      ...(flags.budget === undefined ? {} : { caseBudget: flags.budget as number }),
      ...(flags.seed === undefined ? {} : { fuzzSeed: flags.seed as number }),
    });
    // Provider checks before any file is written: a missing key stops here.
    const llm = ctx.services[PORT_LLM_SERVICE] === undefined ? stepfunFromEnv() : (ctx.services[PORT_LLM_SERVICE] as () => PortLlm);
    const sie = service<PortSie | undefined>(ctx, PORT_SIE_SERVICE, sieFromEnv);
    const sandbox = openRunSandbox(ctx, repoRoot, { approved: flags.approve === true, allowedHosts: allowedHosts(readEnv()), engine: "toolkit-cli" });
    sandbox.audit.append("toolkit-cli", "run_start", { command: PORT_COMMAND, pair: pair.pair, unit: unitId(unit), context: sie === undefined ? "no SIE" : "SIE" });
    requireWrites(sandbox, [traceFileName(unit), SANDBOX_PORT_DIR, ...reportFiles(unit)]);
    const r = await runPort({
      unit,
      repoRoot,
      pair,
      checkToolchains: (audit) => registry.checkToolchains(pair.pair, { audit }),
      destPortDir: flags["port-dir"] as string,
      config,
      sandbox,
      commit: sourceCommit(repoRoot),
      llm,
      ...(sie === undefined ? {} : { sie }),
      keyValues,
    });
    const code = printEngineResult(ctx, PORT_COMMAND, r.result, sandbox);
    ctx.io.out(`context: ${r.context}\nllm calls: ${r.llmCalls}\nport dir: ${r.portDir}\n${r.portFiles.length === 0 ? "" : `port files: ${r.portFiles.join(", ")}\n`}`);
    if (r.result.status === "error" && r.costLedger !== undefined) ctx.io.err(`cost ledger: ${r.costLedger}\n`);
    sandbox.audit.append("toolkit-cli", "run_done", {
      command: PORT_COMMAND,
      unit: r.result.unit,
      ...(r.result.status === "verdict" ? { verdict: r.result.verdict } : { error: r.result.message }),
      llmCalls: r.llmCalls,
      exitCode: code,
    });
    return code;
  },
};
