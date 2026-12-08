#!/usr/bin/env node
/**
 * MCP_Server entry (`twinport-mcp`; task 15.1; Requirements 13.1, 13.9).
 *
 * Usage: twinport-mcp [--approve] [--runs-dir <dir>] [--help]
 *
 *   --approve         allow the gated writes of record, replay, fuzz and gate
 *                     for this server process. The only source of write
 *                     approval: an approval field in tool-call arguments is
 *                     ignored (Requirement 13.9).
 *   --runs-dir <dir>  parent of the session Audit_Log and the engine run
 *                     directories (default ~/.twinport/runs). Must not be
 *                     inside a source checkout the tools run on.
 *
 * Speaks MCP over stdio. stdout carries protocol messages only; every
 * diagnostic, including any console.log from a dependency, goes to stderr
 * (Requirement 13.1).
 */
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT } from "../product.js";
import { packageVersion } from "../toolkit-cli.js";
import { DEFAULT_RUNS_DIR, startStdioServer } from "./server.js";

const NAME = `${PRODUCT.cliName}-mcp`;

export interface McpArgs {
  approved: boolean;
  runsDir: string;
  help: boolean;
}

export function usage(): string {
  return `Usage: ${NAME} [--approve] [--runs-dir <dir>] [--help]\n`;
}

/** Parses the start options; throws on an unknown flag or a missing value. */
export function parseMcpArgs(argv: readonly string[], cwd: string = process.cwd()): McpArgs {
  const out: McpArgs = { approved: false, runsDir: DEFAULT_RUNS_DIR, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--approve") out.approved = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a === "--runs-dir") {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error("--runs-dir needs a value");
      out.runsDir = resolve(cwd, v);
      i++;
    } else throw new Error(`unknown option: ${a}`);
  }
  return out;
}

export async function main(argv: readonly string[]): Promise<number> {
  // Keep stdout for protocol messages only.
  console.log = console.error;
  console.info = console.error;
  console.debug = console.error;
  let args: McpArgs;
  try {
    args = parseMcpArgs(argv);
  } catch (e) {
    process.stderr.write(`${NAME}: ${(e as Error).message}\n${usage()}`);
    return 2;
  }
  if (args.help) {
    process.stderr.write(usage());
    return 0;
  }
  const mcp = await startStdioServer({ approved: args.approved, runsDir: args.runsDir, version: packageVersion() });
  process.stderr.write(`${NAME}: listening on stdio; session Audit_Log ${mcp.session.filePath}; write approval ${args.approved ? "on (--approve)" : "off"}\n`);
  let closing = false;
  const shutdown = (): void => {
    if (closing) return;
    closing = true;
    mcp
      .close()
      .catch((e: unknown) => process.stderr.write(`${NAME}: shutdown: ${(e as Error).message}\n`))
      .finally(() => process.exit(0));
  };
  process.stdin.on("end", shutdown);
  process.stdin.on("close", shutdown);
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
  return 0;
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
  main(process.argv.slice(2)).then(
    (code) => {
      if (code !== 0) process.exitCode = code;
    },
    (e: unknown) => {
      process.stderr.write(`${NAME}: ${(e as Error).message}\n`);
      process.exitCode = 1;
    },
  );
}
