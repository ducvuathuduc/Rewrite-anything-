#!/usr/bin/env node
/**
 * Toolkit_CLI entry (`twinport`). Task 1.2 ships `--help` and `--version`
 * only; task 20 adds the 11 commands of Requirement 18.1.
 *
 * Every name it prints comes from `PRODUCT` (Requirement 23.3). The
 * Legacy_CLI `migration-agent` stays in `src/cli.ts` (Requirement 23.8).
 */
import { readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT, type Product } from "./product.js";

/** Exit code for a usage error (Requirement 18.6). */
export const EXIT_USAGE = 2;

export function usageLine(product: Product = PRODUCT): string {
  return `Usage: ${product.cliName} [--help] [--version] <command> [flags]`;
}

export function helpText(product: Product = PRODUCT): string {
  return [
    `${product.displayName}: check that a port behaves like the original.`,
    "",
    usageLine(product),
    "",
    "Flags:",
    "  -h, --help     Print this help and exit.",
    "  -V, --version  Print the version and exit.",
    "",
    "Commands:",
    "  None in this build yet.",
    "",
    "Examples:",
    `  ${product.cliName} --help`,
    `  ${product.cliName} --version`,
    "",
  ].join("\n");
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

export interface Io {
  out: (text: string) => void;
  err: (text: string) => void;
}

/** Runs the CLI on `argv` (without node and script path); returns the exit code. */
export function run(
  argv: readonly string[],
  io: Io,
  product: Product = PRODUCT,
  version: () => string = packageVersion,
): number {
  const [first] = argv;
  if (first === "--help" || first === "-h") {
    io.out(helpText(product));
    return 0;
  }
  if (first === "--version" || first === "-V") {
    io.out(versionText(version(), product));
    return 0;
  }
  const reason =
    first === undefined
      ? "missing command"
      : first.startsWith("-")
        ? `unknown flag: ${first}`
        : `unknown command: ${first}`;
  io.err(`${product.cliName}: ${reason}\n${usageLine(product)}\n`);
  return EXIT_USAGE;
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
  process.exitCode = run(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
