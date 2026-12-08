// `fuzz`: record the source on the Edge_Set and seeded random Cases, replay
// them against the port and shrink each diverging Case (task 20.2;
// Requirements 7, 18.8).
//
// Mirrors the MCP `fuzz` tool: like `gate` but it records the source first
// (no `--trace`), shrinking stays on, and `--seed`/`--budget` override the run
// configuration. Makes no LLM or SIE call: the Sandbox allows no host. Writes
// the Trace_File, the report and the Cost_Ledger summary into the run's
// sandbox output directory; without `--approve` the Guard gates them and the
// command stops before any adapter or toolchain runs.

import { currentKeyValues } from "../../config.js";
import { runEngine } from "../../engine/engine-run.js";
import { traceFileName } from "../../engine/recorder.js";
import type { CommandSpec } from "../command.js";
import { checkToolchains, loadRunConfigFile, lookupPair, openRunSandbox, printEngineResult, reportFiles, requireWrites, resolveUnit, sourceCommit } from "../shared.js";

export const FUZZ_COMMAND = "fuzz";

export const fuzzCommand: CommandSpec = {
  name: FUZZ_COMMAND,
  summary: "record the source on Edge_Set and seeded random Cases, replay them and shrink each divergence",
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
      name: "port-dir",
      kind: "dir",
      value: "<dir>",
      description: "Directory of the ported Unit; only read.",
      required: true,
      example: "--port-dir port",
    },
    { name: "seed", kind: "int", value: "<n>", description: "Fuzzer seed, 0 to 4294967295; overrides the run configuration.", example: "--seed 1" },
    { name: "budget", kind: "int", value: "<n>", description: "Random Fuzzer Cases, 0 to 100000; overrides the run configuration.", example: "--budget 200" },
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
    { name: "approve", kind: "boolean", description: "Approve the run's writes into its sandbox output directory (trace, reports).", example: "--approve" },
  ],
  examples: [
    'fuzz --pair "typescript->go" --unit addDays --port-dir port --seed 1 --budget 200 --approve',
    'fuzz --pair "javascript->typescript" --unit "src/pricing.js#lineTotal" --port-dir port --repo . --budget 50 --approve',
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
    const sandbox = openRunSandbox(ctx, repoRoot, { approved: flags.approve === true, allowedHosts: [], engine: "toolkit-cli" });
    sandbox.audit.append("toolkit-cli", "run_start", { command: FUZZ_COMMAND, pair: pair.pair, unit: `${unit.file}#${unit.symbol}` });
    requireWrites(sandbox, [traceFileName(unit), ...reportFiles(unit)]);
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
      ...(pair.scanner === undefined ? {} : { scanner: pair.scanner }),
      keyValues,
    });
    const code = printEngineResult(ctx, FUZZ_COMMAND, r, sandbox);
    sandbox.audit.append("toolkit-cli", "run_done", { command: FUZZ_COMMAND, unit: r.unit, ...(r.status === "verdict" ? { verdict: r.verdict } : { error: r.message }), exitCode: code });
    return code;
  },
};
