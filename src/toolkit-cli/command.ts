// Toolkit_CLI command model: the dispatch-table entry type and the command
// lookup (task 20.1; Requirements 18.1, 18.4, 18.6). Task 20.2 moved the flag
// parser to `./args.ts` and the usage/help text to `./help.ts`; both are
// re-exported here so the dispatcher's imports stay one module.
//
// A command is one `CommandSpec` value; `src/toolkit-cli.ts` lists them in its
// dispatch table, one line per command. The dispatcher matches the longest run
// of leading words ("audit verify" before "audit"), answers `--help` from the
// spec, parses the flags with `parseFlags` and only then calls `run`. A usage
// error (unknown flag, missing value or required flag, bad integer, input path
// that does not exist) exits 2 before the command runs, with the reason and the
// command's usage line on stderr and no file written (Requirement 18.6).

import type { DefaultRegistry } from "../adapters/index.js";
import type { Product } from "../product.js";

export { parseFlags, type ParseResult } from "./args.js";
export { commandHelp, commandUsage } from "./help.js";

/** Exit code for a usage error (Requirement 18.6). */
export const EXIT_USAGE = 2;

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
}

/**
 * Value kinds. A boolean flag takes no value. `file` and `dir` must exist
 * (exit 2 otherwise); `path` is resolved but not checked; `int` is a decimal
 * integer.
 */
export type FlagKind = "boolean" | "string" | "int" | "path" | "file" | "dir";

export interface FlagSpec {
  /** Long name without dashes: "port-dir" is `--port-dir`. */
  name: string;
  kind: FlagKind;
  /** Value placeholder in usage and help, e.g. "<file>#<symbol>". Ignored for booleans. */
  value?: string;
  /** One line for `--help` (Requirement 18.4). */
  description: string;
  required?: boolean;
  /** Full flag token for the `--help` example, e.g. `--seed 1`; derived when absent (task 20.2). */
  example?: string;
}

/** Parsed flag values by flag name: string for value flags (paths absolute), number for int, true for booleans. */
export type FlagValues = Record<string, string | number | boolean | undefined>;

/** Services a command runs with; tests replace them. */
export interface CommandContext {
  io: Io;
  product: Product;
  /** Base for relative paths. */
  cwd: string;
  env: NodeJS.ProcessEnv;
  /** The adapter registry for one command run; the dispatcher calls `disposeAll` after the command. */
  registry: () => DefaultRegistry;
  /** Parent of run directories, outside every source checkout. */
  runsDir: string;
  /** A fresh run id. */
  newRunId: () => string;
  /** Command-specific services (e.g. the `port` LLM factory), by name. */
  services: Readonly<Record<string, unknown>>;
}

export interface CommandSpec {
  /** Words after the CLI name: "gate", "audit verify". */
  name: string;
  /** One line for the top-level `--help`. */
  summary: string;
  flags: readonly FlagSpec[];
  /** Full invocations without the CLI name, e.g. `gate --pair "typescript->go" ...`. At least one (Requirement 18.4). */
  examples: readonly string[];
  /** Makes LLM calls (Requirement 18.8 lists the commands that make none). */
  usesLlm: boolean;
  run(flags: FlagValues, ctx: CommandContext): Promise<number>;
}

/** The command named by the longest run of leading words, and the arguments after it. */
export function findCommand(table: readonly CommandSpec[], argv: readonly string[]): { spec: CommandSpec; rest: string[] } | undefined {
  let best: CommandSpec | undefined;
  let bestWords = 0;
  for (const spec of table) {
    const words = spec.name.split(" ");
    if (words.length > argv.length || words.length <= bestWords) continue;
    if (words.every((w, i) => argv[i] === w)) {
      best = spec;
      bestWords = words.length;
    }
  }
  return best === undefined ? undefined : { spec: best, rest: argv.slice(bestWords) };
}
