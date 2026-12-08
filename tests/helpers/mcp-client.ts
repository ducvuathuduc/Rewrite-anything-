/**
 * Starts the MCP_Server (`src/mcp/main.ts` through tsx) as a child process
 * and connects the SDK's own stdio client to it (task 15.2). The SDK client
 * rejects any stdout line that is not an MCP message, so a connected client
 * also proves stdout carries protocol messages only (Requirement 13.1).
 *
 * Provider key variables (KEY_ENV_NAMES) are set to "" in the child unless
 * `env` gives them a value: an empty value also stops the server's `.env`
 * loader from filling them in, so the server starts with no key.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { join, resolve } from "node:path";
import { KEY_ENV_NAMES } from "../../src/config.js";

export const PROJECT_ROOT = resolve(__dirname, "..", "..");

export interface StartOptions {
  /** Start with `--approve` (Guard approval for gated writes). */
  approve?: boolean;
  /** `--runs-dir` value; omitted means the server default. */
  runsDir?: string;
  /** Extra or overriding environment variables for the child. */
  env?: Record<string, string>;
  /** Child working directory. Default: the project root. */
  cwd?: string;
}

export interface StartedServer {
  client: Client;
  /** Everything the server wrote to stderr so far. */
  stderr: () => string;
  close: () => Promise<void>;
}

export async function startMcpServer(opts: StartOptions = {}): Promise<StartedServer> {
  const args = ["--import", "tsx", join(PROJECT_ROOT, "src", "mcp", "main.ts")];
  if (opts.approve) args.push("--approve");
  if (opts.runsDir !== undefined) args.push("--runs-dir", opts.runsDir);

  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined) env[k] = v;
  for (const k of KEY_ENV_NAMES) env[k] = "";
  Object.assign(env, opts.env ?? {});

  const transport = new StdioClientTransport({
    command: process.execPath,
    args,
    cwd: opts.cwd ?? PROJECT_ROOT,
    env,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString("utf8");
  });
  const client = new Client({ name: "twinport-test", version: "0.0.0" });
  await client.connect(transport);
  return { client, stderr: () => stderr, close: () => client.close() };
}

/** The structured body of a tool result. */
export const toolBody = (r: Awaited<ReturnType<Client["callTool"]>>): Record<string, unknown> =>
  r.structuredContent as Record<string, unknown>;
