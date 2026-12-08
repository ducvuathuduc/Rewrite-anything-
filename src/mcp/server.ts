// MCP_Server (task 15.1; Requirements 13.1, 13.2, 13.4, 13.8, 13.9, 32.7;
// design "MCP_Server").
//
// A `McpServer` from @modelcontextprotocol/sdk 1.32.2 on a
// `StdioServerTransport`. The nine tools of `./tools.ts` are registered with
// `registerTool`, so `tools/list` publishes each zod input schema as JSON
// Schema (field names, types, required list). stdout carries MCP protocol
// messages only; diagnostics go to stderr (`main.ts` also routes console.log
// to stderr).
//
// Tool calls: the SDK's own call handler validates arguments before a tool
// callback runs and answers a validation failure itself, so such a call would
// leave no Audit_Log entry. The server therefore replaces the `tools/call`
// handler after registration with `handleCall`, which validates with the same
// zod schemas, runs the tool, appends the session Audit_Log entry and only
// then returns the response (Requirement 13.4). Calls run one at a time, so
// the Audit_Log order is the call order and each call's adapters are disposed
// before the next one starts. Every response is redacted with the key values
// Secret_Scan reads (Requirement 32.7).

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { CallToolRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { homedir } from "node:os";
import { join } from "node:path";
import { type DefaultRegistry, createDefaultRegistry } from "../adapters/index.js";
import { currentKeyValues } from "../config.js";
import { PRODUCT } from "../product.js";
import { redactValue } from "../redact.js";
import { SessionLog } from "./session-log.js";
import { TOOL_NAMES, TOOL_SCHEMAS, type ToolContext, type ToolOutcome, runTool } from "./tools.js";

/** Default parent of the session and engine run directories: outside any source checkout, so a sandbox never overlaps one. */
export const DEFAULT_RUNS_DIR = join(homedir(), `.${PRODUCT.cliName}`, "runs");

export interface ServerOptions {
  /** `--approve` given at process start: the only source of write approval (Requirement 13.9). */
  approved: boolean;
  runsDir?: string;
  /** Base for relative paths in tool arguments. Default `process.cwd()`. */
  cwd?: string;
  /** Default: `createDefaultRegistry()`. */
  registry?: DefaultRegistry;
  /** Default: the keys Secret_Scan reads (env, then `.env`). */
  keyValues?: string[];
  harnessDir?: string;
  version?: string;
  /** Diagnostics sink; default stderr. */
  log?: (line: string) => void;
}

export interface TwinportMcp {
  server: McpServer;
  session: SessionLog;
  registry: DefaultRegistry;
  /** Validates, runs and logs one call; the `tools/call` handler. */
  handleCall(name: string, args: unknown): Promise<CallToolResult>;
  close(): Promise<void>;
}

export function createTwinportMcp(opts: ServerOptions): TwinportMcp {
  const log = opts.log ?? ((line: string) => process.stderr.write(`${line}\n`));
  const keyValues = opts.keyValues ?? currentKeyValues();
  const runsDir = opts.runsDir ?? DEFAULT_RUNS_DIR;
  const registry = opts.registry ?? createDefaultRegistry();
  const session = new SessionLog(runsDir, undefined, keyValues);
  let runs = 0;
  const ctx: ToolContext = {
    registry,
    approved: opts.approved,
    runsDir,
    audit: session.audit,
    keyValues,
    cwd: opts.cwd ?? process.cwd(),
    ...(opts.harnessDir === undefined ? {} : { harnessDir: opts.harnessDir }),
    nextRunId: () => `${session.sessionId}-${++runs}`,
  };

  const server = new McpServer({ name: `${PRODUCT.cliName}-mcp`, version: opts.version ?? "0.0.0" });
  for (const name of TOOL_NAMES) {
    const t = TOOL_SCHEMAS[name];
    // The callback is not reached: `handleCall` replaces the SDK's tools/call handler below.
    server.registerTool(name, { description: t.description, inputSchema: t.shape }, async () => handleCall(name, {}));
  }

  let queue: Promise<unknown> = Promise.resolve();
  const handleCall = (name: string, args: unknown): Promise<CallToolResult> => {
    const run = async (): Promise<CallToolResult> => {
      const outcome: ToolOutcome = await runTool(ctx, name, args);
      const r = outcome.result;
      const errors = Array.isArray(r.errors) ? (r.errors as { field: string }[]) : [];
      // Audit_Log entry first, response second (Requirement 13.4).
      session.record({
        tool: name,
        status: r.status,
        actions: outcome.actions,
        ...(typeof r.ruleId === "string" ? { ruleId: r.ruleId } : {}),
        ignoredApprovalFields: outcome.ignoredApprovalFields,
        fields: errors.map((e) => e.field),
        ...(typeof r.verdict === "string" ? { verdict: r.verdict } : {}),
        ...(typeof r.divergenceCount === "number" ? { divergenceCount: r.divergenceCount } : {}),
        ...(typeof r.reportPath === "string" && name !== "parity_report" ? { reportPath: r.reportPath } : {}),
      });
      const result = redactValue(
        outcome.ignoredApprovalFields.length === 0 ? r : { ...r, ignoredApprovalFields: outcome.ignoredApprovalFields, approval: "ignored: approval comes only from the server's --approve start option" },
        keyValues,
      );
      return {
        content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
        structuredContent: result,
        ...(result.status === "ok" ? {} : { isError: true }),
      };
    };
    const next = queue.then(run, run);
    queue = next.catch(() => undefined);
    return next;
  };

  server.server.setRequestHandler(CallToolRequestSchema, async (request) => {
    try {
      return await handleCall(request.params.name, request.params.arguments);
    } catch (e) {
      // The Audit_Log append itself failed: report it without content from the call.
      log(`${PRODUCT.cliName}-mcp: tool call ${request.params.name} failed: ${(e as Error).message}`);
      return { content: [{ type: "text", text: JSON.stringify({ status: "error", tool: request.params.name, message: "session Audit_Log could not be written" }) }], isError: true };
    }
  });

  return {
    server,
    session,
    registry,
    handleCall,
    async close() {
      await queue;
      await server.close();
      registry.disposeAll();
    },
  };
}

/** Starts the server on stdio; resolves when the transport is connected. */
export async function startStdioServer(opts: ServerOptions): Promise<TwinportMcp> {
  const mcp = createTwinportMcp(opts);
  const transport = new StdioServerTransport();
  await mcp.server.connect(transport);
  return mcp;
}
