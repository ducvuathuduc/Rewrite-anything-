// `record`: record what the source Unit returns, throws and prints into a
// Trace_File (task 20.2; Requirements 3, 6.8, 7.10, 18.8).
//
// Mirrors the MCP `record` tool: pair lookup, Unit resolution, run
// configuration, Sandbox with no allowed host, write pre-check through the
// Guard, toolchain version queries, signature, source scan -> Refuse_Path,
// Fuzzer plan, Recorder. Makes no LLM or SIE call and needs no key. The only
// write is the Trace_File in the run's sandbox output directory; without
// `--approve` the Guard gates it and the command stops before any adapter or
// toolchain runs.

import { readFileSync } from "node:fs";
import { currentKeyValues } from "../../config.js";
import { fixtureEvidence } from "../../engine/fixture-file.js";
import { Fuzzer } from "../../engine/fuzzer.js";
import { record, traceFileName } from "../../engine/recorder.js";
import { fromRun, fromScan, mustRefuse, refuse } from "../../engine/refuse.js";
import { unitId } from "../../engine/run-config.js";
import type { UnitSignature } from "../../engine/types.js";
import type { CommandSpec, Io } from "../command.js";
import { CliStop, checkToolchains, loadRunConfigFile, lookupPair, openRunSandbox, requireWrites, resolveUnit, sourceCommit } from "../shared.js";

export const RECORD_COMMAND = "record";

function printRefused(io: Io, id: string, reason: string, auditPath: string): void {
  io.out(`unit: ${id}\nverdict: refused\nreason: ${reason}\naudit log: ${auditPath}\n`);
}

export const recordCommand: CommandSpec = {
  name: RECORD_COMMAND,
  summary: "record what the source Unit returns, throws and prints into a Trace_File",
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
      name: "config",
      kind: "file",
      value: "<file>",
      description: "Run configuration JSON (Pinned_Environment, caseBudget, fuzzSeed, floatTolerance, messageMatching). Default: built-in defaults.",
      example: "--config {cli}.config.json",
    },
    {
      name: "fixture",
      kind: "file",
      value: "<file>",
      description: "Fixture file of Real_Inputs for the Unit.",
      example: "--fixture fixtures/addDays.json",
    },
    {
      name: "repo",
      kind: "dir",
      value: "<dir>",
      description: "Source checkout root; only read. Default: the current directory.",
      example: "--repo .",
    },
    { name: "seed", kind: "int", value: "<n>", description: "Fuzzer seed, 0 to 4294967295; overrides the run configuration.", example: "--seed 1" },
    { name: "budget", kind: "int", value: "<n>", description: "Random Fuzzer Cases, 0 to 100000; overrides the run configuration.", example: "--budget 200" },
    {
      name: "runs-dir",
      kind: "path",
      value: "<dir>",
      description: "Parent of the run directory (Audit_Log and sandbox output). Default: ~/.{cli}/runs.",
      example: "--runs-dir runs",
    },
    { name: "approve", kind: "boolean", description: "Approve the run's writes into its sandbox output directory (trace).", example: "--approve" },
  ],
  examples: [
    'record --pair "typescript->go" --unit addDays --repo . --budget 200 --approve',
    'record --pair "javascript->typescript" --unit "src/pricing.js#lineTotal" --repo . --fixture fixtures/lineTotal.json --approve',
  ],
  async run(flags, ctx) {
    const { io } = ctx;
    const registry = ctx.registry();
    const pair = lookupPair(registry, flags.pair as string);
    const repoRoot = (flags.repo as string | undefined) ?? ctx.cwd;
    const unit = await resolveUnit(pair, repoRoot, flags.unit as string);
    const id = unitId(unit);
    const keyValues = currentKeyValues();
    const config = loadRunConfigFile(flags.config as string | undefined, unit, keyValues, {
      ...(flags.budget === undefined ? {} : { caseBudget: flags.budget as number }),
      ...(flags.seed === undefined ? {} : { fuzzSeed: flags.seed as number }),
    });
    const fixturePath = flags.fixture as string | undefined;
    const sandbox = openRunSandbox(ctx, repoRoot, { approved: flags.approve === true, allowedHosts: [], engine: "toolkit-cli" });
    sandbox.audit.append("toolkit-cli", "run_start", { command: RECORD_COMMAND, pair: pair.pair, unit: id });
    let code = 1;
    try {
      const tracePath = traceFileName(unit);
      requireWrites(sandbox, [tracePath]);
      if (fixturePath !== undefined) sandbox.require({ kind: "read", path: fixturePath });
      const fixture = fixturePath === undefined ? undefined : { path: fixturePath, text: readFileSync(fixturePath) };
      const toolchain = await checkToolchains(registry, pair, sandbox);
      const source = pair.source();
      let signature: UnitSignature;
      try {
        signature = await source.readSignature(repoRoot, unit, fixture === undefined ? undefined : fixtureEvidence(fixture.text));
      } catch (e) {
        throw new CliStop(1, `${id}: ${(e as Error).message}`);
      }
      if (pair.scanner !== undefined) {
        const signals = (await pair.scanner(repoRoot, signature)).map(fromScan);
        if (mustRefuse(signals)) {
          const r = refuse(id, signals, sandbox.audit);
          printRefused(io, id, r.reason, sandbox.audit.filePath);
          code = 1;
          return code;
        }
      }
      const fuzzPlan = new Fuzzer({ seed: config.fuzzSeed, caseBudget: config.caseBudget, typeMap: pair.typeMap }).plan(signature);
      const rec = await record({
        repoRoot,
        unit,
        adapter: source,
        env: config.pinned,
        seed: config.fuzzSeed,
        commit: sourceCommit(repoRoot),
        toolchain,
        sandbox,
        generated: fuzzPlan.cases,
        tracePath,
        keyValues,
        ...(fixture === undefined ? {} : { fixture }),
      });
      switch (rec.status) {
        case "recorded": {
          const lines = [
            `unit: ${id}`,
            `trace: ${rec.tracePath}`,
            `digest: ${rec.digest}`,
            `cases: real ${rec.counts.real}, generated ${rec.counts.generated}, unrecordable ${rec.counts.unrecordable}`,
            `audit log: ${sandbox.audit.filePath}`,
          ];
          io.out(`${lines.join("\n")}\n`);
          code = 0;
          return code;
        }
        case "guard blocked":
          throw new CliStop(1, `${rec.message} [${rec.ruleId}]`);
        case "fixture error":
          throw new CliStop(1, rec.message);
        case "nondeterminism": {
          const r = refuse(id, [fromRun(rec.signal, unit.file, "source")], sandbox.audit);
          printRefused(io, id, r.reason, sandbox.audit.filePath);
          code = 1;
          return code;
        }
        default:
          throw new CliStop(1, rec.message);
      }
    } catch (e) {
      code = e instanceof CliStop ? e.exitCode : 1;
      throw e;
    } finally {
      sandbox.audit.append("toolkit-cli", "run_done", { command: RECORD_COMMAND, unit: id, exitCode: code });
    }
  },
};
