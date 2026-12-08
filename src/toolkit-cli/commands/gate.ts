// `gate`: the definition of done (task 20.1; Requirements 5.6, 10.1, 18.2, 18.8).
//
// Replays a Trace_File (or records the source first when `--trace` is not
// given) against the port, fuzzes, runs the Stub_Gate and decides the
// Parity_Gate verdict from exit codes and Differ output only. Prints the
// verdict and the Parity_Report path on stdout and exits 0 only at "parity",
// 1 at every other verdict ("failed", "trace tampered", "refused") and on any
// stop (Requirement 18.2). Makes no LLM and no SIE call and no network call
// (Requirement 18.8): the Sandbox allows no host.
//
// The run's writes (Parity_Report, Cost_Ledger summary, Trace_File when it
// records, Patch_Artifact at "parity") all go to the run's sandbox output
// directory and need `--approve`; without it the Guard gates them (G-GATE-7)
// and the command stops before any adapter or toolchain runs.

import { runEngine } from "../../engine/engine-run.js";
import { traceFileName } from "../../engine/recorder.js";
import { currentKeyValues } from "../../config.js";
import type { CommandSpec } from "../command.js";
import {
  checkToolchains,
  loadRunConfigFile,
  lookupPair,
  openRunSandbox,
  printEngineResult,
  reportFiles,
  requireWrites,
  resolveUnit,
  sourceCommit,
} from "../shared.js";

export const GATE_COMMAND = "gate";

export const gateCommand: CommandSpec = {
  name: GATE_COMMAND,
  summary: 'run the Parity_Gate for a port; exits 0 only at verdict "parity"',
  usesLlm: false,
  flags: [
    { name: "pair", kind: "string", value: "<source->target>", description: 'Language_Pair, as `pairs` lists it, e.g. "typescript->go".', required: true },
    { name: "unit", kind: "string", value: "<file>#<symbol>", description: 'Unit: source file relative to --repo plus symbol, or a symbol name that matches one Unit.', required: true },
    { name: "port-dir", kind: "dir", value: "<dir>", description: "Directory of the ported Unit; only read.", required: true },
    { name: "trace", kind: "file", value: "<file>", description: "Trace_File to gate against. Default: record the source first, into the run's sandbox." },
    { name: "repo", kind: "dir", value: "<dir>", description: "Source checkout root; only read. Default: the current directory." },
    { name: "config", kind: "file", value: "<file>", description: "Run configuration JSON (Pinned_Environment, caseBudget, fuzzSeed, floatTolerance, messageMatching). Default: built-in defaults." },
    { name: "seed", kind: "int", value: "<n>", description: "Fuzzer seed, 0 to 4294967295; overrides the run configuration." },
    { name: "budget", kind: "int", value: "<n>", description: "Random Fuzzer Cases, 0 to 100000; overrides the run configuration." },
    { name: "runs-dir", kind: "path", value: "<dir>", description: "Parent of the run directory (Audit_Log and sandbox output). Default: ~/.{cli}/runs." },
    { name: "approve", kind: "boolean", description: "Approve the run's writes into its sandbox output directory (reports, trace, patch)." },
  ],
  examples: [
    'gate --pair "typescript->go" --unit addDays --trace traces/addDays.trace.jsonl --port-dir port --approve',
    'gate --pair "javascript->typescript" --unit "src/pricing.js#lineTotal" --port-dir port --repo . --seed 1 --budget 200 --approve',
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
    const tracePath = flags.trace as string | undefined;
    const sandbox = openRunSandbox(ctx, repoRoot, { approved: flags.approve === true, allowedHosts: [], engine: "toolkit-cli" });
    sandbox.audit.append("toolkit-cli", "run_start", { command: GATE_COMMAND, pair: pair.pair, unit: `${unit.file}#${unit.symbol}`, ...(tracePath === undefined ? {} : { tracePath }) });
    requireWrites(sandbox, [...(tracePath === undefined ? [traceFileName(unit)] : []), ...reportFiles(unit)]);
    if (tracePath !== undefined) sandbox.require({ kind: "read", path: tracePath });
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
      ...(tracePath === undefined ? {} : { tracePath }),
      ...(pair.scanner === undefined ? {} : { scanner: pair.scanner }),
      keyValues,
      shrink: false,
    });
    const code = printEngineResult(ctx, GATE_COMMAND, r, sandbox);
    sandbox.audit.append("toolkit-cli", "run_done", { command: GATE_COMMAND, unit: r.unit, ...(r.status === "verdict" ? { verdict: r.verdict } : { error: r.message }), exitCode: code });
    return code;
  },
};
