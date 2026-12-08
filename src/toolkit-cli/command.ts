// Toolkit_CLI command model: the dispatch-table entry type, the flag parser and
// the per-command usage and help text (task 20.1; Requirements 18.1, 18.4, 18.6).
//
// A command is one `CommandSpec` value; `src/toolkit-cli.ts` lists them in its
// dispatch table, one line per command. The dispatcher matches the longest run
// of leading words ("audit verify" before "audit"), answers `--help` from the
// spec, parses the flags with `parseFlags` and only then calls `run`. A usage
// error (unknown flag, missing value or required flag, bad integer, input path
// that does not exist) exits 2 before the command runs, with the reason and the
// command's usage line on stderr and no file written (Requirement 18.6).

import { existsSync, statSync } from "node:fs";
import { resolve } from "node:path";
import type { DefaultRegistry } from "../adapters/index.js";
import type { Product } from "../product.js";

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

export type ParseResult = { ok: true; flags: FlagValues } | { ok: false; reason: string };

/** Parses `--name value`, `--name=value` and boolean `--name`; rejects positionals, unknown and repeated flags. */
export function parseFlags(spec: CommandSpec, argv: readonly string[], cwd: string): ParseResult {
  const byName = new Map(spec.flags.map((f) => [f.name, f]));
  const flags: FlagValues = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith("--") || a === "--") return { ok: false, reason: `unexpected argument: ${a}` };
    const eq = a.indexOf("=");
    const name = a.slice(2, eq < 0 ? undefined : eq);
    const f = byName.get(name);
    if (f === undefined) return { ok: false, reason: `unknown flag: --${name}` };
    if (flags[name] !== undefined) return { ok: false, reason: `flag given twice: --${name}` };
    if (f.kind === "boolean") {
      if (eq >= 0) return { ok: false, reason: `--${name} takes no value` };
      flags[name] = true;
      continue;
    }
    let raw: string | undefined;
    if (eq >= 0) raw = a.slice(eq + 1);
    else {
      raw = argv[i + 1];
      if (raw === undefined || raw.startsWith("--")) return { ok: false, reason: `missing value for --${name}` };
      i++;
    }
    if (raw === "") return { ok: false, reason: `empty value for --${name}` };
    const v = parseValue(f, raw, cwd);
    if (!v.ok) return v;
    flags[name] = v.value;
  }
  for (const f of spec.flags) {
    if (f.required === true && flags[f.name] === undefined) return { ok: false, reason: `missing required flag: --${f.name}` };
  }
  return { ok: true, flags };
}

function parseValue(f: FlagSpec, raw: string, cwd: string): { ok: true; value: string | number } | { ok: false; reason: string } {
  switch (f.kind) {
    case "int": {
      if (!/^-?\d+$/.test(raw)) return { ok: false, reason: `--${f.name} must be an integer, got ${JSON.stringify(raw)}` };
      const n = Number(raw);
      if (!Number.isSafeInteger(n)) return { ok: false, reason: `--${f.name} is out of range: ${raw}` };
      return { ok: true, value: n };
    }
    case "path":
      return { ok: true, value: resolve(cwd, raw) };
    case "file":
    case "dir": {
      const abs = resolve(cwd, raw);
      const st = existsSync(abs) ? statSync(abs) : undefined;
      if (st === undefined) return { ok: false, reason: `--${f.name}: path does not exist: ${abs}` };
      if (f.kind === "file" && !st.isFile()) return { ok: false, reason: `--${f.name}: not a file: ${abs}` };
      if (f.kind === "dir" && !st.isDirectory()) return { ok: false, reason: `--${f.name}: not a directory: ${abs}` };
      return { ok: true, value: abs };
    }
    default:
      return { ok: true, value: raw };
  }
}

function flagToken(f: FlagSpec): string {
  return f.kind === "boolean" ? `--${f.name}` : `--${f.name} ${f.value ?? "<value>"}`;
}

/** `Usage: twinport gate --pair <name> ... [--approve]`: required flags first, optional ones in brackets. */
export function commandUsage(product: Product, spec: CommandSpec): string {
  const req = spec.flags.filter((f) => f.required === true).map(flagToken);
  const opt = spec.flags.filter((f) => f.required !== true).map((f) => `[${flagToken(f)}]`);
  return `Usage: ${product.cliName} ${spec.name} ${[...req, ...opt].join(" ")}`.trimEnd();
}

/** `--help` text of one command: every flag with its description, and the examples (Requirement 18.4). `{cli}` in a description becomes the CLI name. */
export function commandHelp(product: Product, spec: CommandSpec): string {
  const cli = (s: string): string => s.split("{cli}").join(product.cliName);
  const rows = [...spec.flags.map((f) => ({ left: flagToken(f), text: cli(`${f.description}${f.required === true ? " Required." : ""}`) })), { left: "-h, --help", text: "Print this help and exit." }];
  const width = Math.max(...rows.map((r) => r.left.length));
  return [
    `${product.cliName} ${spec.name}: ${spec.summary}`,
    "",
    commandUsage(product, spec),
    "",
    "Flags:",
    ...rows.map((r) => `  ${r.left.padEnd(width)}  ${r.text}`),
    "",
    "Examples:",
    ...spec.examples.map((e) => `  ${product.cliName} ${e}`),
    "",
  ].join("\n");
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
