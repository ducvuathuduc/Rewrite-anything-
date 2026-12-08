/**
 * MCP server — exposes the agent over the Model Context Protocol (stdio,
 * newline-delimited JSON-RPC 2.0). No new dependency: the protocol is
 * hand-rolled (~200 lines) on top of the agent's existing modules.
 *
 * Read tools are always available. `migrate_function` writes files and
 * spends LLM credits, so it is gated exactly like the CLI: the server
 * must be started with `--approve`, and the same guard + audit chain
 * apply. Without `--approve` the tool returns an MCP error, never a
 * silent no-op.
 *
 * Protocol: initialize → notifications/initialized → tools/list →
 * tools/call. Ping is answered. Unknown methods return -32601.
 * Run: `node dist/cli.js mcp [--approve] [--fireworks-llm | --mock-llm]`
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { AuditLog } from "../audit.js";

export const MCP_PROTOCOL_VERSION = "2024-11-05";

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: { type: "object"; properties: Record<string, { type: string; description: string }>; required?: string[] };
}

export interface McpContext {
  projectRoot: string;
  runsDir: string;
  /** Runs one migration (the CLI's runMigrate). Throws on failure. */
  migrate: (name: string, opts: { arm: string; difficulty?: string }) => Promise<{ runId: string; status: string; verdict?: { build: string; testsPassed: number; testsTotal: number; testsSkipped: number; repairsUsed: number } }>;
  approved: boolean;
}

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, "utf-8"));
}

function compositeRows(root: string): Record<string, { difficulty: string; ambiguitySignals: string[]; ambiguityScore: number; sourceLines: number }> {
  try {
    const d = readJson(join(root, "sie-jobs", "classify-253", "difficulties-composite.json")) as { rows: { functionName: string; difficulty: string; ambiguitySignals: string[]; ambiguityScore: number; sourceLines: number }[] };
    return Object.fromEntries(d.rows.map((r) => [r.functionName, { difficulty: r.difficulty, ambiguitySignals: r.ambiguitySignals, ambiguityScore: r.ambiguityScore, sourceLines: r.sourceLines }]));
  } catch {
    return {};
  }
}

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: "list_functions",
    description: "List the 248 date-fns functions in the migration plan with SIE classifier label and composite difficulty.",
    inputSchema: { type: "object", properties: { difficulty: { type: "string", description: "Optional composite difficulty filter: trivial | medium | hard" } } },
  },
  {
    name: "get_function",
    description: "One function's plan unit: source/test lines, internal deps, SIE classifier label, composite difficulty and ambiguity signals.",
    inputSchema: { type: "object", properties: { name: { type: "string", description: "Function name, e.g. isValid" } }, required: ["name"] },
  },
  {
    name: "refuse_candidates",
    description: "Refuse candidates ranked by the composite signal (most ambiguity signals, then largest source). Case 3 is parse, operator-selected.",
    inputSchema: { type: "object", properties: { limit: { type: "string", description: "Max candidates to return (default 5)" } } },
  },
  {
    name: "ab_table",
    description: "The with/without-SIE A/B table (live isValid pair, failed format arms, batch-10 summary) as Markdown.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "run_report",
    description: "The report.md for a run id.",
    inputSchema: { type: "object", properties: { runId: { type: "string", description: "Run id, e.g. run-mxe1cfjg-1cf196" } }, required: ["runId"] },
  },
  {
    name: "verify_audit",
    description: "Verify the SHA-256 audit chain for a run id. Returns intact/broken and the line count.",
    inputSchema: { type: "object", properties: { runId: { type: "string", description: "Run id" } }, required: ["runId"] },
  },
  {
    name: "migrate_function",
    description: "Migrate one function end to end (SIE context → LLM port → guarded write → verify → repair, max 3). Writes files and spends LLM credits. Requires the server to be started with --approve; otherwise refused.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Function name, e.g. isValid" },
        arm: { type: "string", description: "with-sie (default) or without-sie" },
        difficulty: { type: "string", description: "Operator difficulty override: trivial | medium | hard | ambiguous" },
      },
      required: ["name"],
    },
  },
];

export function textResult(text: string): { content: { type: "text"; text: string }[] } {
  return { content: [{ type: "text", text }] };
}

export function errorResult(message: string): { content: { type: "text"; text: string }[]; isError: true } {
  return { content: [{ type: "text", text: `error: ${message}` }], isError: true };
}

/** Dispatch one tools/call. Pure except for migrate_function. */
export async function callTool(ctx: McpContext, name: string, args: Record<string, unknown>): Promise<{ content: { type: "text"; text: string }[]; isError?: true }> {
  const plan = readJson(join(ctx.projectRoot, "plan.json")) as {
    functions: { name: string; sourceLines: number; testLines: number; internalDeps: string[]; difficulty: string }[];
    ambiguous: string[];
  };
  const comp = compositeRows(ctx.projectRoot);
  switch (name) {
    case "list_functions": {
      const filter = typeof args.difficulty === "string" ? args.difficulty : null;
      const rows = plan.functions
        .filter((f) => !filter || comp[f.name]?.difficulty === filter)
        .map((f) => ({ name: f.name, sourceLines: f.sourceLines, testLines: f.testLines, internalDeps: f.internalDeps, classifierLabel: f.difficulty, compositeDifficulty: comp[f.name]?.difficulty ?? "(not computed)" }));
      return textResult(JSON.stringify({ count: rows.length, functions: rows }, null, 2));
    }
    case "get_function": {
      const fn = plan.functions.find((f) => f.name === args.name);
      if (!fn) return errorResult(`no function named ${String(args.name)} in plan.json`);
      return textResult(JSON.stringify({ ...fn, classifierLabel: fn.difficulty, composite: comp[fn.name] ?? null }, null, 2));
    }
    case "refuse_candidates": {
      const limit = Number(args.limit ?? 5) || 5;
      const ranked = Object.entries(comp)
        .filter(([, c]) => c.ambiguityScore > 0)
        .sort((a, b) => b[1].ambiguityScore - a[1].ambiguityScore || b[1].sourceLines - a[1].sourceLines)
        .slice(0, limit)
        .map(([fn, c]) => ({ functionName: fn, ...c }));
      return textResult(JSON.stringify({ note: "Case 3 is parse (operator-selected); the classifier's only ambiguous pick (endOfToday) is a near-tie, not separation.", candidates: ranked }, null, 2));
    }
    case "ab_table": {
      const p = join(ctx.projectRoot, "docs", "ab-table-2026-12-08.md");
      if (!existsSync(p)) return errorResult("A/B table not found");
      return textResult(readFileSync(p, "utf-8"));
    }
    case "run_report": {
      const p = join(ctx.runsDir, String(args.runId), "report.md");
      if (!existsSync(p)) return errorResult(`no report for run ${String(args.runId)}`);
      return textResult(readFileSync(p, "utf-8"));
    }
    case "verify_audit": {
      const p = join(ctx.runsDir, String(args.runId), "audit.jsonl");
      if (!existsSync(p)) return errorResult(`no audit log for run ${String(args.runId)}`);
      const chain = AuditLog.verifyChain(p);
      return textResult(JSON.stringify({ runId: args.runId, chainIntact: chain.ok, lines: chain.lines, brokenLine: chain.brokenLine }, null, 2));
    }
    case "migrate_function": {
      if (!ctx.approved) {
        return errorResult("migrate_function needs human approval: restart the MCP server with --approve. No files were written and no LLM call was made.");
      }
      const fnName = String(args.name ?? "");
      if (!fnName) return errorResult("migrate_function needs a function name");
      if (!plan.functions.some((f) => f.name === fnName)) return errorResult(`no function named ${fnName} in plan.json`);
      try {
        const result = await ctx.migrate(fnName, {
          arm: typeof args.arm === "string" ? args.arm : "with-sie",
          difficulty: typeof args.difficulty === "string" ? args.difficulty : undefined,
        });
        return textResult(JSON.stringify(result, null, 2));
      } catch (e) {
        return errorResult((e as Error).message);
      }
    }
    default:
      return errorResult(`unknown tool: ${name}`);
  }
}

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

/** Handle one JSON-RPC message. Returns a response object, or null for
 *  notifications (no reply). */
export async function handleMcpMessage(ctx: McpContext, raw: JsonRpcRequest): Promise<Record<string, unknown> | null> {
  const id = raw.id ?? null;
  const respond = (result: unknown): Record<string, unknown> => ({ jsonrpc: "2.0", id, result });
  const fail = (code: number, message: string): Record<string, unknown> => ({ jsonrpc: "2.0", id, error: { code, message } });
  switch (raw.method) {
    case "initialize": {
      const requested = (raw.params as { protocolVersion?: string } | undefined)?.protocolVersion;
      return respond({
        protocolVersion: requested === MCP_PROTOCOL_VERSION ? requested : MCP_PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: "inferathon-migration-agent", version: "0.1.0" },
      });
    }
    case "ping":
      return respond({});
    case "tools/list":
      return respond({ tools: MCP_TOOLS });
    case "tools/call": {
      const params = (raw.params ?? {}) as { name?: string; arguments?: Record<string, unknown> };
      if (!params.name) return fail(-32602, "tools/call needs a tool name");
      return respond(await callTool(ctx, params.name, params.arguments ?? {}));
    }
    default:
      // Notifications (no id) get no reply; unknown requests get -32601.
      if (id === null || id === undefined) return null;
      return fail(-32601, `method not found: ${raw.method ?? "(missing)"}`);
  }
}

/** Serve MCP over stdio (newline-delimited JSON). Runs until stdin closes. */
export async function serveMcpStdio(ctx: McpContext): Promise<void> {
  let buf = "";
  for await (const chunk of process.stdin) {
    buf += chunk.toString();
    const lines = buf.split("\n");
    buf = lines.pop() ?? "";
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      let req: JsonRpcRequest;
      try {
        req = JSON.parse(trimmed) as JsonRpcRequest;
      } catch {
        process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "parse error" } }) + "\n");
        continue;
      }
      const res = await handleMcpMessage(ctx, req);
      if (res) process.stdout.write(JSON.stringify(res) + "\n");
    }
  }
}
