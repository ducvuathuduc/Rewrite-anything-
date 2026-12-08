/**
 * MCP client integration test (task 15.2; Requirements 13.1, 13.7, 13.10).
 *
 * Starts the MCP_Server over stdio with Guard approval (`--approve`) and a
 * temporary `--runs-dir`, lists the nine tools, records the fixture Unit
 * `src/pricing.js#lineTotal` (javascript->typescript), then replays the Trace_File
 * against the port with one planted divergence (discount 0.9 changed to 0.8)
 * and expects verdict "failed" with at least one Divergence. Provider key
 * variables are empty in the server's environment, and the session Audit_Log
 * must show no network action. The whole file runs under 120 s.
 */
import { cpSync, existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { PROJECT_ROOT, type StartedServer, startMcpServer, toolBody } from "../helpers/mcp-client.js";

const NINE = ["list_pairs", "plan", "record", "replay", "fuzz", "gate", "parity_report", "audit_verify", "evidence_check"];
const FIXTURE = join(PROJECT_ROOT, "tests", "fixtures", "pairs", "js-ts");
const PAIR = "javascript->typescript";
const UNIT = "src/pricing.js#lineTotal";

let started = 0;
let root: string;
let runsDir: string;
let server: StartedServer;

beforeAll(async () => {
  started = Date.now();
  // Fixtures are copied so the run never touches the checked-in files.
  root = mkdtempSync(join(tmpdir(), "twinport-mcp-client-"));
  for (const d of ["source", "port-mutant"]) cpSync(join(FIXTURE, d), join(root, d), { recursive: true });
  writeFileSync(
    join(root, "run-config.json"),
    JSON.stringify({ pinned: { instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: 1 }, caseBudget: 12, fuzzSeed: 13 }),
  );
  runsDir = mkdtempSync(join(tmpdir(), "twinport-mcp-runs-"));
  server = await startMcpServer({ approve: true, runsDir });
}, 60_000);

afterAll(async () => {
  await server?.close();
  for (const d of [root, runsDir]) if (d !== undefined) rmSync(d, { recursive: true, force: true });
});

describe("MCP client over stdio (Requirements 13.1, 13.7, 13.10)", () => {
  let tracePath: string;

  it("starts with write approval on and lists exactly the nine tools", async () => {
    expect(server.stderr()).toContain("write approval on (--approve)");
    const { tools } = await server.client.listTools();
    expect(tools.map((t) => t.name)).toEqual(NINE);
  });

  it("records the fixture Unit into a Trace_File", async () => {
    const r = toolBody(
      await server.client.callTool({
        name: "record",
        arguments: { pair: PAIR, unit: UNIT, repoRoot: join(root, "source"), configPath: join(root, "run-config.json") },
      }),
    );
    expect(r, JSON.stringify(r)).toMatchObject({ tool: "record", status: "ok", unit: UNIT });
    tracePath = r.tracePath as string;
    expect(typeof tracePath).toBe("string");
    expect(existsSync(tracePath)).toBe(true);
    // The three literal calls of the source tests are Real_Inputs.
    expect((r.counts as { real: number }).real).toBe(3);
  }, 60_000);

  it("replays the port with one planted divergence: verdict failed, Divergence count >= 1", async () => {
    expect(tracePath, "record must run first").toBeDefined();
    const r = toolBody(
      await server.client.callTool({
        name: "replay",
        arguments: { pair: PAIR, unit: UNIT, tracePath, portDir: join(root, "port-mutant"), repoRoot: join(root, "source"), configPath: join(root, "run-config.json") },
      }),
    );
    expect(r, JSON.stringify(r)).toMatchObject({ tool: "replay", status: "ok", verdict: "failed", failingCheck: "divergence" });
    expect(r.divergenceCount as number).toBeGreaterThanOrEqual(1);
    expect(existsSync(r.reportPath as string)).toBe(true);

    // The report is readable through the parity_report tool and agrees.
    const rep = toolBody(await server.client.callTool({ name: "parity_report", arguments: { reportPath: r.reportPath } }));
    expect(rep).toMatchObject({ status: "ok", report: { verdict: "failed", divergenceCount: r.divergenceCount } });
  }, 60_000);

  it("used no network and no key, and kept the session Audit_Log chain intact, within 120 s", async () => {
    const sessions = readdirSync(runsDir).filter((d) => existsSync(join(runsDir, d, "audit.jsonl")));
    expect(sessions.length).toBeGreaterThanOrEqual(1);
    const kinds = new Set<string>();
    for (const s of sessions) {
      const file = join(runsDir, s, "audit.jsonl");
      for (const e of AuditLog.readAll(file)) {
        const kind = (e.detail as { kind?: unknown } | undefined)?.kind;
        if (e.type === "guard_decision" && typeof kind === "string") kinds.add(kind);
      }
      expect(AuditLog.verifyChain(file).ok).toBe(true);
    }
    // Guard decisions were logged (the writes of record and replay), none of them a network action.
    expect(kinds.has("write"), [...kinds].join(", ")).toBe(true);
    expect(kinds.has("network")).toBe(false);
    const v = toolBody(await server.client.callTool({ name: "audit_verify", arguments: { auditPath: join(runsDir, sessions[0]!, "audit.jsonl") } }));
    expect(v).toMatchObject({ status: "ok", intact: true });
    expect(Date.now() - started).toBeLessThan(120_000);
  });
});
