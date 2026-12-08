// `replay`: replay a Trace_File against the port and diff every Case (task
// 20.2; Requirements 5.1, 18.8).
//
// Mirrors the MCP `replay` tool: the `gate` body with a required `--trace` and
// shrinking off. Prints the verdict and the Parity_Report path on stdout and
// exits 0 only at "parity". Makes no LLM or SIE call: the Sandbox allows no
// host. Writes the report, the Cost_Ledger summary and (at "parity") the
// patch into the run's sandbox output directory; without `--approve` the Guard
// gates them and the command stops before any adapter or toolchain runs.

import { currentKeyValues } from "../../config.js";
import { runEngine } from "../../engine/engine-run.js";
import type { CommandSpec } from "../command.js";
import { checkToolchains, loadRunConfigFile, lookupPair, openRunSandbox, printEngineResult, reportFiles, requireWrites, resolveUnit, sourceCommit } from "../shared.js";

export const REPLAY_COMMAND = "replay";

export const replayCommand: CommandSpec = {
  name: REPLAY_COMMAND,
  summary: "replay a Trace_File against the port and diff every Case",
  usesLlm: false,
  flags: [
    {
      name: "pair",
      kind: "string",
      value: "<source->target>",
      description: 'Language_Pair, as `pairs` lists it, e.g. "typescript->go".',
      required: true,
      example: '--pair "typescript->go"',
    },
    {
      name: "unit",
      kind: "string",
      value: "<file>#<symbol>",
      description: 'Unit: source file relative to --repo plus symbol, or a symbol name that matches one Unit.',
      required: true,
      example: "--unit addDays",
    },
    {
      name: "trace",
      kind: "file",
      value: "<file>",
      description: "Trace_File to replay.",
      required: true,
      example: "--trace traces/addDays.trace.jsonl",
    },
    {
      name: "port-dir",
      kind: "dir",
      value: "<dir>",
      description: "Directory of the ported Unit; only read.",
      required: true,
      example: "--port-dir port",
    },
    {
      name: "repo",
      kind: "dir",
      value: "<dir>",
      description: "Source checkout root; only read. Default: the current directory.",
      example: "--repo .",
    },
    {
      name: "config",
      kind: "file",
      value: "<file>",
      description: "Run configuration JSON (Pinned_Environment, caseBudget, fuzzSeed, floatTolerance, messageMatching). Default: built-in defaults.",
      example: "--config {cli}.config.json",
    },
    {
      name: "runs-dir",
      kind: "path",
      value: "<dir>",
      description: "Parent of the run directory (Audit_Log and sandbox output). Default: ~/.{cli}/runs.",
      example: "--runs-dir runs",
    },
    { name: "approve", kind: "boolean", description: "Approve the run's writes into its sandbox output directory (reports, patch).", example: "--approve" },
  ],
  examples: [
    'replay --pair "typescript->go" --unit addDays --trace traces/addDays.trace.jsonl --port-dir port --approve',
    'replay --pair "javascript->typescript" --unit "src/pricing.js#lineTotal" --trace traces/lineTotal.trace.jsonl --port-dir port --repo . --approve',
  ],
  async run(flags, ctx) {
    const registry = ctx.registry();
    const pair = lookupPair(registry, flags.pair as string);
    const repoRoot = (flags.repo as string | undefined) ?? ctx.cwd;
    const unit = await resolveUnit(pair, repoRoot, flags.unit as string);
    const keyValues = currentKeyValues();
    const config = loadRunConfigFile(flags.config as string | undefined, unit, keyValues);
    const tracePath = flags.trace as string;
    const sandbox = openRunSandbox(ctx, repoRoot, { approved: flags.approve === true, allowedHosts: [], engine: "toolkit-cli" });
    sandbox.audit.append("toolkit-cli", "run_start", { command: REPLAY_COMMAND, pair: pair.pair, unit: `${unit.file}#${unit.symbol}`, tracePath });
    requireWrites(sandbox, reportFiles(unit));
    sandbox.require({ kind: "read", path: tracePath });
    const toolchain = await checkToolchains(registry, pair, sandbox);
    const r = await runEngine({
      unit,
      repoRoot,
      source: pair.source(),
      target: pair.target(),
      portDir: flags["port-dir"] as string,
      pair,
      config,
      sandbox,
      commit: sourceCommit(repoRoot),
      toolchain,
      tracePath,
      ...(pair.scanner === undefined ? {} : { scanner: pair.scanner }),
      keyValues,
      shrink: false,
    });
    const code = printEngineResult(ctx, REPLAY_COMMAND, r, sandbox);
    sandbox.audit.append("toolkit-cli", "run_done", { command: REPLAY_COMMAND, unit: r.unit, ...(r.status === "verdict" ? { verdict: r.verdict } : { error: r.message }), exitCode: code });
    return code;
  },
};
