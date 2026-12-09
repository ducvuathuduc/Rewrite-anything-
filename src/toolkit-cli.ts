#!/usr/bin/env node
/**
 * Toolkit_CLI entry (`twinport`; task 1.2, dispatch in task 20.1;
 * Requirements 18.1, 18.2, 18.4, 18.6).
 *
 * `COMMANDS` is the dispatch table: one `CommandSpec` per line, in the order
 * the top-level `--help` lists them. A new command is one import and one line
 * in the table. The dispatcher answers `--help` / `--version`, picks the
 * command by its leading words ("audit verify" is two words), answers the
 * command's `--help` from its spec, parses its flags (usage error: exit 2 with
 * the reason and the usage line on stderr, before the command runs), then runs
 * it with one adapter registry whose adapters are disposed afterwards.
 *
 * `run` returns a number for help, version and usage errors and a promise for
 * a command run. Every name it prints comes from `PRODUCT` (Requirement 23.3).
 * The Legacy_CLI `migration-agent` stays in `src/cli.ts` (Requirement 23.8).
 */
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDefaultRegistry, type DefaultRegistry } from "./adapters/index.js";
import { currentKeyValues } from "./config.js";
import { GuardBlockedError } from "./engine/sandbox.js";
import { PRODUCT, type Product } from "./product.js";
import { redact } from "./redact.js";
import { EXIT_USAGE, type CommandContext, type CommandSpec, type Io, commandHelp, commandUsage, findCommand, parseFlags } from "./toolkit-cli/command.js";
import { renderHelp, renderUsageLine } from "./toolkit-cli/help.js";
import { auditVerifyCommand } from "./toolkit-cli/commands/audit-verify.js";
import { benchCommand } from "./toolkit-cli/commands/bench.js";
import { fuzzCommand } from "./toolkit-cli/commands/fuzz.js";
import { gateCommand } from "./toolkit-cli/commands/gate.js";
import { initCommand } from "./toolkit-cli/commands/init.js";
import { pairsCommand } from "./toolkit-cli/commands/pairs.js";
import { planCommand } from "./toolkit-cli/commands/plan.js";
import { portCommand } from "./toolkit-cli/commands/port.js";
import { recordCommand } from "./toolkit-cli/commands/record.js";
import { replayCommand } from "./toolkit-cli/commands/replay.js";
import { reportCommand } from "./toolkit-cli/commands/report.js";
import { CliStop, defaultRunsDir, newRunId } from "./toolkit-cli/shared.js";

export { EXIT_USAGE, type CommandContext, type CommandSpec, type Io };

/**
 * The dispatch table, in the order the top-level `--help` lists the commands.
 * Task 20.2 adds `init`, `pairs`, `plan`, `record`, `replay`, `fuzz`, `report`
 * and `audit verify`; task 23.8 adds `bench`.
 */
export const COMMANDS: readonly CommandSpec[] = [
  initCommand,
  pairsCommand,
  planCommand,
  recordCommand,
  replayCommand,
  fuzzCommand,
  gateCommand,
  portCommand,
  benchCommand,
  reportCommand,
  auditVerifyCommand,
];

export function usageLine(product: Product = PRODUCT): string {
  return renderUsageLine(product);
}

export function helpText(product: Product = PRODUCT, commands: readonly CommandSpec[] = COMMANDS): string {
  return renderHelp(product, commands);
}

export function versionText(version: string, product: Product = PRODUCT): string {
  return `${product.cliName} ${version}\n`;
}

/** Reads `version` from the package.json next to `src/` or `dist/`. */
export function packageVersion(): string {
  const path = fileURLToPath(new URL("../package.json", import.meta.url));
  const pkg = JSON.parse(readFileSync(path, "utf8")) as { version?: unknown };
  if (typeof pkg.version !== "string") {
    throw new Error(`no "version" string in ${path}`);
  }
  return pkg.version;
}

/** Replaceable parts of a command run (tests). */
export interface RunDeps {
  commands?: readonly CommandSpec[];
  context?: Partial<Omit<CommandContext, "io" | "product">>;
}

/** Runs the CLI on `argv` (without node and script path); returns the exit code, or a promise of it for a command run. */
export function run(
  argv: readonly string[],
  io: Io,
  product: Product = PRODUCT,
  version: () => string = packageVersion,
  deps: RunDeps = {},
): number | Promise<number> {
  const commands = deps.commands ?? COMMANDS;
  const [first] = argv;
  if (first === "--help" || first === "-h") {
    io.out(helpText(product, commands));
    return 0;
  }
  if (first === "--version" || first === "-V") {
    io.out(versionText(version(), product));
    return 0;
  }
  const found = first === undefined || first.startsWith("-") ? undefined : findCommand(commands, argv);
  if (found === undefined) {
    const reason =
      first === undefined ? "missing command" : first.startsWith("-") ? `unknown flag: ${first}` : `unknown command: ${first}`;
    io.err(`${product.cliName}: ${reason}\n${usageLine(product)}\n`);
    return EXIT_USAGE;
  }
  const { spec, rest } = found;
  if (rest.includes("--help") || rest.includes("-h")) {
    io.out(commandHelp(product, spec));
    return 0;
  }
  const cwd = deps.context?.cwd ?? process.cwd();
  const parsed = parseFlags(spec, rest, cwd);
  if (!parsed.ok) {
    io.err(`${product.cliName} ${spec.name}: ${parsed.reason}\n${commandUsage(product, spec)}\n`);
    return EXIT_USAGE;
  }
  const runsFlag = parsed.flags["runs-dir"];
  const ctx: CommandContext = {
    io,
    product,
    cwd,
    env: deps.context?.env ?? process.env,
    registry: deps.context?.registry ?? (() => createDefaultRegistry()),
    runsDir: typeof runsFlag === "string" ? runsFlag : (deps.context?.runsDir ?? defaultRunsDir(product)),
    newRunId: deps.context?.newRunId ?? (() => newRunId()),
    services: deps.context?.services ?? {},
  };
  return runCommand(spec, parsed.flags, ctx);
}

async function runCommand(spec: CommandSpec, flags: Record<string, string | number | boolean | undefined>, ctx: CommandContext): Promise<number> {
  const { io, product } = ctx;
  let registry: DefaultRegistry | undefined;
  const once: CommandContext = { ...ctx, registry: () => (registry ??= ctx.registry()) };
  const say = (text: string): string => redact(text, currentKeyValues());
  try {
    return await spec.run(flags, once);
  } catch (e) {
    if (e instanceof CliStop) {
      io.err(`${product.cliName} ${spec.name}: ${say(e.message)}\n${e.usage ? `${commandUsage(product, spec)}\n` : ""}`);
      return e.exitCode;
    }
    if (e instanceof GuardBlockedError) {
      io.err(`${product.cliName} ${spec.name}: ${say(e.message)}\n`);
      return 1;
    }
    io.err(`${product.cliName} ${spec.name}: error: ${say(e instanceof Error ? e.message : String(e))}\n`);
    return 1;
  } finally {
    try {
      registry?.disposeAll();
    } catch (e) {
      io.err(`${product.cliName} ${spec.name}: cleanup: ${say((e as Error).message)}\n`);
    }
  }
}

function isMain(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(resolve(entry)) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isMain()) {
  Promise.resolve(
    run(process.argv.slice(2), {
      out: (text) => process.stdout.write(text),
      err: (text) => process.stderr.write(text),
    }),
  ).then(
    (code) => {
      process.exitCode = code;
    },
    (e: unknown) => {
      process.stderr.write(`${PRODUCT.cliName}: ${(e as Error).message}\n`);
      process.exitCode = 1;
    },
  );
}
