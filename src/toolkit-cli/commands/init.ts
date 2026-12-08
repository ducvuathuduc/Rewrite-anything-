// `init`: write the run configuration file with Pinned_Environment defaults
// (task 20.2; Requirements 18.3, 18.7, 18.8).
//
// Writes exactly one file, with node:fs, and nothing else: no Sandbox, no
// Audit_Log, no run directory. Without `--approve` an existing file is left
// byte-identical and the command exits 1. The content is validated with
// `resolveRunConfig` before it is written, so a bad default cannot ship.
// Makes no LLM or SIE call and needs no key.

import { existsSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { ConfigError, DEFAULT_INSTANT, DEFAULT_LOCALE, DEFAULT_SEED, DEFAULT_ZONE, createSecretTest } from "../../engine/pinned-env.js";
import { DEFAULT_CASE_BUDGET, resolveRunConfig } from "../../engine/run-config.js";
import { envSupport } from "../../mcp/tools.js";
import type { CommandSpec } from "../command.js";
import { CliStop } from "../shared.js";

export const INIT_COMMAND = "init";

/** The run configuration `init` writes, in file order. */
export function defaultRunConfig(): Record<string, unknown> {
  return {
    pinned: { instant: DEFAULT_INSTANT, zones: [DEFAULT_ZONE], locales: [DEFAULT_LOCALE], seed: DEFAULT_SEED, vars: {} },
    caseBudget: DEFAULT_CASE_BUDGET,
    fuzzSeed: DEFAULT_SEED,
    floatTolerance: {},
    messageMatching: [],
  };
}

export const initCommand: CommandSpec = {
  name: INIT_COMMAND,
  summary: "write the run configuration file with Pinned_Environment defaults",
  usesLlm: false,
  flags: [
    {
      name: "path",
      kind: "path",
      value: "<file>",
      description: "Run configuration file to write. Default: {cli}.config.json in the current directory.",
      example: "--path {cli}.config.json",
    },
    { name: "approve", kind: "boolean", description: "Overwrite an existing run configuration file.", example: "--approve" },
  ],
  examples: ["init", "init --path my.config.json --approve"],
  async run(flags, ctx) {
    const config = defaultRunConfig();
    const checked = resolveRunConfig(config, { support: envSupport(config), secret: createSecretTest([]), units: [] });
    if (!checked.ok) {
      const err = new ConfigError(checked.issues);
      throw new CliStop(err.exitCode, err.message);
    }
    const path = (flags.path as string | undefined) ?? join(ctx.cwd, `${ctx.product.cliName}.config.json`);
    const exists = existsSync(path);
    if (exists && statSync(path).isDirectory()) throw new CliStop(1, `--path: not a file: ${path}`);
    if (exists && flags.approve !== true) {
      throw new CliStop(1, `run configuration file already exists: ${path}; rerun with --approve to overwrite`);
    }
    const dir = dirname(path);
    if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new CliStop(2, `--path: directory does not exist: ${dir}`, true);
    writeFileSync(path, `${JSON.stringify(config, null, 2)}\n`);
    ctx.io.out(`wrote ${path}\n`);
    return 0;
  },
};
