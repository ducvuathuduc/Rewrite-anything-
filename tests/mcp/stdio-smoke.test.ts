/**
 * MCP_Server stdio smoke test (task 15.1; Requirements 13.1, 13.2, 13.5).
 *
 * Starts `src/mcp/main.ts` as a child process over stdio with the SDK's own
 * client, which fails on any stdout line that is not an MCP message. Checks
 * the nine tool names and their schemas, a denied `.env` read, and the
 * session Audit_Log chain through `audit_verify`.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..");
const NINE = ["list_pairs", "plan", "record", "replay", "fuzz", "gate", "parity_report", "audit_verify", "evidence_check"];

let runsDir: string;
let client: Client;
let stderr = "";

beforeAll(async () => {
  runsDir = mkdtempSync(join(tmpdir(), "twinport-mcp-smoke-"));
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", join(ROOT, "src", "mcp", "main.ts"), "--runs-dir", runsDir],
    cwd: ROOT,
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString("utf8");
  });
  client = new Client({ name: "smoke", version: "0.0.0" });
  await client.connect(transport);
}, 60_000);

afterAll(async () => {
  await client?.close();
  rmSync(runsDir, { recursive: true, force: true });
});

const body = (r: Awaited<ReturnType<Client["callTool"]>>) => r.structuredContent as Record<string, unknown>;

describe("twinport-mcp over stdio", () => {
  it("lists exactly the nine tools, each with an object schema naming its fields and required list", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toEqual(NINE);
    for (const t of tools) {
      expect(t.inputSchema.type).toBe("object");
      expect(t.inputSchema.properties).toBeTypeOf("object");
    }
    const fuzz = tools.find((t) => t.name === "fuzz")!;
    expect(Object.keys(fuzz.inputSchema.properties ?? {})).toEqual(["pair", "unit", "seed", "budget", "portDir", "repoRoot", "configPath"]);
    expect(fuzz.inputSchema.required).toEqual(["pair", "unit", "seed", "budget", "portDir"]);
    expect(stderr).toContain("listening on stdio");
  });

  it("denies a .env read under the secret-file rule and keeps the session Audit_Log chain intact", async () => {
    const denied = body(await client.callTool({ name: "audit_verify", arguments: { auditPath: join(ROOT, "src", "..", ".ENV") } }));
    expect(denied).toMatchObject({ status: "denied", ruleId: "G-DENY-5" });

    const [session] = readdirSync(runsDir);
    const verify = body(await client.callTool({ name: "audit_verify", arguments: { auditPath: join(runsDir, session, "audit.jsonl") } }));
    expect(verify).toMatchObject({ status: "ok", intact: true, brokenLine: null });
    expect(verify.lines).toBe(1);
  });
});
