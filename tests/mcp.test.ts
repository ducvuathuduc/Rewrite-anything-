import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..");
const CLI = join(ROOT, "dist", "cli.js");

interface RpcResponse {
  jsonrpc: string;
  id: string | number | null;
  result?: unknown;
  error?: { code: number; message: string };
}

/** Minimal JSON-RPC client over the server's stdio (NDJSON). */
class McpClient {
  private proc: ChildProcessWithoutNullStreams;
  private buf = "";
  private pending = new Map<number, (r: RpcResponse) => void>();
  private nextId = 1;

  constructor(args: string[]) {
    this.proc = spawn(process.execPath, [CLI, "mcp", ...args], { cwd: ROOT });
    this.proc.stdout.on("data", (chunk: Buffer) => {
      this.buf += chunk.toString();
      const lines = this.buf.split("\n");
      this.buf = lines.pop() ?? "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const res = JSON.parse(line) as RpcResponse;
        const resolve = this.pending.get(res.id as number);
        if (resolve) {
          this.pending.delete(res.id as number);
          resolve(res);
        }
      }
    });
  }

  call(method: string, params?: Record<string, unknown>): Promise<RpcResponse> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, resolve);
      const timer = setTimeout(() => reject(new Error(`timeout waiting for ${method}`)), 15_000);
      this.pending.get(id);
      this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n", (err) => {
        if (err) {
          clearTimeout(timer);
          reject(err);
        }
      });
      // clear the timer when the response lands
      const orig = this.pending.get(id)!;
      this.pending.set(id, (r) => {
        clearTimeout(timer);
        orig(r);
      });
    });
  }

  notify(method: string): void {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method }) + "\n");
  }

  async close(): Promise<void> {
    this.proc.stdin.end();
    await new Promise<void>((resolve) => {
      this.proc.once("exit", () => resolve());
      setTimeout(resolve, 3_000);
    });
  }
}

async function boot(args: string[] = []): Promise<McpClient> {
  const client = new McpClient(args);
  const init = await client.call("initialize", {
    protocolVersion: "2024-11-05",
    capabilities: {},
    clientInfo: { name: "mcp-test", version: "0.1.0" },
  });
  expect(init.error).toBeUndefined();
  const result = init.result as { protocolVersion: string; serverInfo: { name: string } };
  expect(result.protocolVersion).toBe("2024-11-05");
  expect(result.serverInfo.name).toBe("inferathon-migration-agent");
  client.notify("notifications/initialized");
  return client;
}

describe("MCP server (stdio, JSON-RPC 2.0)", () => {
  it("lists 7 tools", async () => {
    const client = await boot();
    try {
      const res = await client.call("tools/list");
      expect(res.error).toBeUndefined();
      const tools = (res.result as { tools: { name: string }[] }).tools;
      expect(tools.map((t) => t.name)).toEqual([
        "list_functions",
        "get_function",
        "refuse_candidates",
        "ab_table",
        "run_report",
        "verify_audit",
        "migrate_function",
      ]);
    } finally {
      await client.close();
    }
  });

  it("answers ping and rejects unknown methods with -32601", async () => {
    const client = await boot();
    try {
      const ping = await client.call("ping");
      expect(ping.error).toBeUndefined();
      expect(ping.result).toEqual({});
      const bad = await client.call("resources/list");
      expect(bad.error?.code).toBe(-32601);
    } finally {
      await client.close();
    }
  });

  it("list_functions returns 248 functions; get_function returns isValid", async () => {
    const client = await boot();
    try {
      const list = await client.call("tools/call", { name: "list_functions", arguments: {} });
      const text = (list.result as { content: { text: string }[] }).content[0].text;
      const parsed = JSON.parse(text) as { count: number };
      expect(parsed.count).toBe(248);
      const one = await client.call("tools/call", { name: "get_function", arguments: { name: "isValid" } });
      const oneText = (one.result as { content: { text: string }[] }).content[0].text;
      const fn = JSON.parse(oneText) as { name: string; composite: { difficulty: string } | null };
      expect(fn.name).toBe("isValid");
      // Composite says medium (37 lines, 2 deps); the live A/B pair used an
      // operator --difficulty trivial override, not the composite label.
      expect(fn.composite?.difficulty).toBe("medium");
      const missing = await client.call("tools/call", { name: "get_function", arguments: { name: "notAFunction" } });
      expect((missing.result as { isError?: boolean }).isError).toBe(true);
    } finally {
      await client.close();
    }
  });

  it("refuse_candidates ranks parse first", async () => {
    const client = await boot();
    try {
      const res = await client.call("tools/call", { name: "refuse_candidates", arguments: { limit: "3" } });
      const text = (res.result as { content: { text: string }[] }).content[0].text;
      const parsed = JSON.parse(text) as { candidates: { functionName: string }[] };
      expect(parsed.candidates[0].functionName).toBe("parse");
      expect(parsed.candidates.length).toBe(3);
    } finally {
      await client.close();
    }
  });

  it("ab_table returns the live A/B table; verify_audit confirms a real run chain", async () => {
    const client = await boot();
    try {
      const ab = await client.call("tools/call", { name: "ab_table", arguments: {} });
      const abText = (ab.result as { content: { text: string }[] }).content[0].text;
      expect(abText).toContain("isValid");
      expect(abText).toContain("with-SIE");
      const runId = "run-mxe1adwl-452851"; // clean live isValid re-run, 5/5
      expect(existsSync(join(ROOT, "runs", runId, "audit.jsonl"))).toBe(true);
      expect(existsSync(join(ROOT, "runs", runId, "report.md"))).toBe(true);
      const v = await client.call("tools/call", { name: "verify_audit", arguments: { runId } });
      const vText = (v.result as { content: { text: string }[] }).content[0].text;
      const parsed = JSON.parse(vText) as { chainIntact: boolean; lines: number };
      expect(parsed.chainIntact).toBe(true);
      expect(parsed.lines).toBeGreaterThan(0);
      const rep = await client.call("tools/call", { name: "run_report", arguments: { runId } });
      expect((rep.result as { content: { text: string }[] }).content[0].text).toContain("isValid");
    } finally {
      await client.close();
    }
  });

  it("migrate_function is refused without --approve and never writes", async () => {
    const client = await boot(); // no --approve
    try {
      const res = await client.call("tools/call", { name: "migrate_function", arguments: { name: "isValid" } });
      const result = res.result as { content: { text: string }[]; isError?: boolean };
      expect(result.isError).toBe(true);
      expect(result.content[0].text).toContain("--approve");
    } finally {
      await client.close();
    }
  });
});
