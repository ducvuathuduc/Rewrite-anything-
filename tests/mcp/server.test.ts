/**
 * MCP_Server request handling (task 15.1; Requirements 13.3, 13.4, 13.5,
 * 13.8, 13.9, 32.7). Calls `handleCall` in-process, the same function the
 * stdio `tools/call` handler runs.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { type TwinportMcp, createTwinportMcp } from "../../src/mcp/server.js";

const FAKE_KEY = "twfake-0123456789abcdefghijklmnop";

let root: string;
let runsDir: string;
let mcp: TwinportMcp;

function open(approved = false): TwinportMcp {
  mcp = createTwinportMcp({ approved, runsDir, cwd: root, keyValues: [FAKE_KEY], log: () => {} });
  return mcp;
}

async function call(name: string, args: unknown): Promise<{ body: Record<string, unknown>; text: string; isError: boolean }> {
  const r = await mcp.handleCall(name, args);
  const text = (r.content[0] as { text: string }).text;
  return { body: r.structuredContent as Record<string, unknown>, text, isError: r.isError === true };
}

const toolEntries = () => AuditLog.readAll(mcp.session.filePath).filter((e) => e.type === "tool_call");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-mcp-"));
  runsDir = join(root, "runs");
  mkdirSync(join(root, "repo", "src"), { recursive: true });
  writeFileSync(join(root, "repo", "src", "math.ts"), "export function add(a: number, b: number): number { return a + b; }\n");
  mkdirSync(join(root, "port"));
  writeFileSync(join(root, "add.trace"), "not a real trace\n");
  writeFileSync(join(root, "repo", ".env"), `FIREWORKS_API_KEY=${FAKE_KEY}\n`);
  writeFileSync(join(root, "repo", ".env.local"), `SIE_API_KEY=${FAKE_KEY}\n`);
});

afterEach(async () => {
  await mcp?.close();
  rmSync(root, { recursive: true, force: true });
});

const replayArgs = () => ({
  pair: "typescript->go",
  unit: "src/math.ts#add",
  repoRoot: join(root, "repo"),
  tracePath: join(root, "add.trace"),
  portDir: join(root, "port"),
});

describe("MCP_Server tool calls", () => {
  it("returns approval required with the Guard rule id for a write without --approve, runs nothing and ignores an approve argument", async () => {
    open(false);
    const r = await call("replay", { ...replayArgs(), approve: true, approved: true });
    expect(r.body).toMatchObject({ status: "approval required", ruleId: "G-GATE-7", tool: "replay" });
    expect(r.body.ignoredApprovalFields).toEqual(["approve", "approved"]);
    expect(r.isError).toBe(true);
    // No file in any engine run's sandbox output directory.
    const outputs = readdirSync(runsDir).filter((d) => d !== mcp.session.sessionId);
    for (const d of outputs) expect(readdirSync(join(runsDir, d, "output"))).toEqual([]);
    const [entry] = toolEntries();
    expect(entry.detail).toMatchObject({ tool: "replay", status: "approval required", ruleId: "G-GATE-7", ignoredApprovalFields: ["approve", "approved"] });
    expect((entry.detail.actions as { decision: string }[]).at(-1)?.decision).toBe("needs-approval");
  });

  it("denies .env and .env.local reads in every path form and returns no content", async () => {
    open(true);
    const forms = [
      join(root, "repo", ".env"),
      join(root, "repo", "src", "..", ".env.local"),
      join(root, "repo", ".ENV"),
      relative(root, join(root, "repo", ".Env.Local")),
    ];
    for (const auditPath of forms) {
      const r = await call("audit_verify", { auditPath });
      expect(r.body).toMatchObject({ status: "denied", ruleId: "G-DENY-5" });
      expect(r.text).not.toContain(FAKE_KEY);
    }
    const p = await call("parity_report", { reportPath: join(root, "repo", ".env") });
    expect(p.body).toMatchObject({ status: "denied", ruleId: "G-DENY-5" });
    expect(p.text).not.toContain("FIREWORKS_API_KEY");
  });

  it("names each invalid field and each missing item, then keeps answering", async () => {
    open(true);
    const bad = await call("fuzz", { pair: "typescript->go", seed: -1, budget: 1.5, portDir: "" });
    expect(bad.body.status).toBe("invalid arguments");
    expect((bad.body.errors as { field: string }[]).map((e) => e.field).sort()).toEqual(["budget", "portDir", "seed", "unit"]);

    const missing = await call("gate", { ...replayArgs(), pair: "cobol->go", tracePath: join(root, "nope.trace") });
    expect(missing.body.status).toBe("not found");
    expect((missing.body.errors as { field: string }[]).map((e) => e.field).sort()).toEqual(["pair", "tracePath"]);
    expect(readdirSync(runsDir)).toEqual([mcp.session.sessionId]);

    const unknown = await call("delete_everything", {});
    expect(unknown.body.status).toBe("not found");

    const pairs = await call("list_pairs", {});
    expect(pairs.body.status).toBe("ok");
    expect((pairs.body.pairs as { pair: string; priority: string }[]).map((p) => [p.pair, p.priority])).toEqual([
      ["typescript->go", "P0"],
      ["python->go", "P0"],
      ["javascript->typescript", "P0"],
      ["python->typescript", "P0"],
    ]);
  });

  it("writes one redacted entry per call before the response and keeps the hash chain intact", async () => {
    open(false);
    await call("audit_verify", { auditPath: join(root, `missing-${FAKE_KEY}.jsonl`) });
    await call("plan", { pair: "typescript->go" });
    await call("audit_verify", { auditPath: join(root, "repo", ".env") });
    await call("replay", replayArgs());
    const r = await call("audit_verify", { auditPath: mcp.session.filePath });
    // The audit_verify call ran before its own entry was appended.
    expect(r.body).toMatchObject({ status: "ok", intact: true });
    expect(r.text).not.toContain(FAKE_KEY);
    const entries = toolEntries();
    expect(entries.map((e) => [e.detail.tool, e.detail.status])).toEqual([
      ["audit_verify", "not found"],
      ["plan", "invalid arguments"],
      ["audit_verify", "denied"],
      ["replay", "approval required"],
      ["audit_verify", "ok"],
    ]);
    expect(AuditLog.verifyChain(mcp.session.filePath)).toMatchObject({ ok: true, brokenLine: null });
    const log = readFileSync(mcp.session.filePath, "utf8");
    expect(log).not.toContain(FAKE_KEY);
    expect(log).toContain("[redacted]");
    expect(existsSync(join(root, "repo", "traces"))).toBe(false);
  });
});
