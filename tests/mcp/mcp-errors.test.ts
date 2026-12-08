/**
 * MCP_Server errors, approval and audit over stdio (task 15.4; Requirements
 * 13.3, 13.4, 13.8, 13.9, 13.10).
 *
 * End-to-end version of tests/mcp/server.test.ts: starts `src/mcp/main.ts` as
 * a child process and drives it with the SDK Client over stdio.
 * - A server started without `--approve` answers "approval required" with
 *   rule id G-GATE-7 for a gated write, also when the arguments carry
 *   approval fields, and writes nothing in the run's output directory.
 * - Denied and needs-approval results carry the rule id.
 * - A schema-invalid call names each invalid field; the session keeps
 *   answering afterwards.
 * - With `--approve`, the replay, fuzz (correct port) and gate results (verdict,
 *   divergenceCount, failingCheck) match the Parity_Report read back with
 *   `parity_report`, on the javascript->typescript fixture pair
 *   (tests/fixtures/pairs/js-ts: correct and mutant ports).
 * - `audit_verify` reports each session Audit_Log chain intact.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "pairs", "js-ts");
const PAIR = "javascript->typescript";
const UNIT = "src/pricing.js#lineTotal";
const CALL_TIMEOUT = { timeout: 180_000 };

// Built at runtime so no key-like literal sits in the source (Secret_Scan stays clean).
const FAKE_KEY = ["twfake", "mcp", "errors", "0123456789abcdef"].join("-");

type Body = Record<string, unknown>;

/** One twinport-mcp child process on stdio, with its stderr and session Audit_Log path. */
interface Session {
  client: Client;
  runsDir: string;
  stderr: () => string;
  auditPath: () => string;
  call: (name: string, args: Record<string, unknown>) => Promise<{ body: Body; text: string; isError: boolean }>;
}

async function startSession(runsDir: string, approve: boolean): Promise<Session> {
  let stderr = "";
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: ["--import", "tsx", join(ROOT, "src", "mcp", "main.ts"), ...(approve ? ["--approve"] : []), "--runs-dir", runsDir],
    cwd: ROOT,
    stderr: "pipe",
  });
  transport.stderr?.on("data", (d: Buffer) => {
    stderr += d.toString("utf8");
  });
  const client = new Client({ name: "mcp-errors", version: "0.0.0" });
  await client.connect(transport);
  return {
    client,
    runsDir,
    stderr: () => stderr,
    auditPath: () => {
      const m = /session Audit_Log (.+?audit\.jsonl)/.exec(stderr);
      if (m === null) throw new Error(`no session Audit_Log path on stderr:\n${stderr}`);
      return m[1];
    },
    async call(name, args) {
      const r = await client.callTool({ name, arguments: args }, undefined, CALL_TIMEOUT);
      const text = (r.content as { type: string; text: string }[])[0].text;
      return { body: r.structuredContent as Body, text, isError: r.isError === true };
    },
  };
}

let root: string;
let gated: Session; // started without --approve
let approved: Session; // started with --approve

const src = () => join(root, "source");
const port = (p: "port-correct" | "port-mutant") => join(root, p);

beforeAll(async () => {
  root = mkdtempSync(join(tmpdir(), "twinport-mcp-errors-"));
  for (const d of ["source", "port-correct", "port-mutant"]) cpSync(join(FIXTURE, d), join(root, d), { recursive: true });
  writeFileSync(join(root, "source", ".env"), `FIREWORKS_API_KEY=${FAKE_KEY}\n`);
  writeFileSync(join(root, "run-config.json"), JSON.stringify({ caseBudget: 12, fuzzSeed: 13 }));
  mkdirSync(join(root, "runs-gated"));
  mkdirSync(join(root, "runs-approved"));
  [gated, approved] = await Promise.all([startSession(join(root, "runs-gated"), false), startSession(join(root, "runs-approved"), true)]);
}, 120_000);

afterAll(async () => {
  await gated?.client.close();
  await approved?.client.close();
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

describe("twinport-mcp over stdio without --approve", () => {
  it("ignores approval fields in the arguments and answers approval required with G-GATE-7, writing nothing", async () => {
    expect(gated.stderr()).toContain("write approval off");
    const r = await gated.call("replay", {
      pair: PAIR,
      unit: UNIT,
      repoRoot: src(),
      tracePath: join(root, "run-config.json"),
      portDir: port("port-correct"),
      approve: true,
      approved: "yes",
    });
    expect(r.isError).toBe(true);
    expect(r.body).toMatchObject({ status: "approval required", ruleId: "G-GATE-7", tool: "replay" });
    expect(r.body.ignoredApprovalFields).toEqual(["approve", "approved"]);

    const rec = await gated.call("record", { pair: PAIR, unit: UNIT, repoRoot: src(), configPath: join(root, "run-config.json"), approval: true });
    expect(rec.body).toMatchObject({ status: "approval required", ruleId: "G-GATE-7", tool: "record" });

    // No engine run wrote into its sandbox output directory.
    const session = resolve(gated.auditPath(), "..");
    for (const d of readdirSync(gated.runsDir)) {
      const out = join(gated.runsDir, d, "output");
      if (join(gated.runsDir, d) !== session && existsSync(out)) expect(readdirSync(out)).toEqual([]);
    }
  });

  it("carries the rule id on a denied result and returns no secret content", async () => {
    const r = await gated.call("audit_verify", { auditPath: join(src(), "src", "..", ".ENV") });
    expect(r.isError).toBe(true);
    expect(r.body).toMatchObject({ status: "denied", ruleId: "G-DENY-5" });
    expect(r.text).not.toContain(FAKE_KEY);
  });

  it("names each invalid field of a schema-invalid call and keeps answering", async () => {
    const bad = await gated.call("fuzz", { pair: PAIR, seed: -1, budget: 1.5, portDir: "" });
    expect(bad.isError).toBe(true);
    expect(bad.body.status).toBe("invalid arguments");
    expect((bad.body.errors as { field: string }[]).map((e) => e.field).sort()).toEqual(["budget", "portDir", "seed", "unit"]);

    const wrongTypes = await gated.call("parity_report", { reportPath: 42 });
    expect(wrongTypes.body.status).toBe("invalid arguments");
    expect((wrongTypes.body.errors as { field: string }[]).map((e) => e.field)).toEqual(["reportPath"]);

    const pairs = await gated.call("list_pairs", {});
    expect(pairs.body.status).toBe("ok");
    expect((pairs.body.pairs as { pair: string }[]).map((p) => p.pair)).toContain(PAIR);
  });

  it("audit_verify reports the session chain intact, with one entry per earlier call", async () => {
    const r = await gated.call("audit_verify", { auditPath: gated.auditPath() });
    expect(r.body).toMatchObject({ status: "ok", intact: true, brokenLine: null });
    // Six tool calls before this one; engine runs never started, so no other events.
    expect(r.body.lines).toBe(6);
  });
});

describe("twinport-mcp over stdio with --approve", () => {
  let tracePath: string;

  /** Reads the call's Parity_Report back through parity_report and checks verdict, divergenceCount and failingCheck match. */
  async function expectReportMatches(body: Body): Promise<Body> {
    expect(body.status).toBe("ok");
    expect(typeof body.reportPath).toBe("string");
    const read = await approved.call("parity_report", { reportPath: body.reportPath as string });
    expect(read.body.status).toBe("ok");
    const report = read.body.report as Body;
    expect(report.verdict).toBe(body.verdict);
    expect(report.divergenceCount).toBe(body.divergenceCount);
    expect(report.failingCheck).toBe(body.failingCheck);
    expect(report.pair).toBe(PAIR);
    expect(report.unit).toBe(UNIT);
    return report;
  }

  it("records a Trace_File", async () => {
    expect(approved.stderr()).toContain("write approval on");
    const r = await approved.call("record", { pair: PAIR, unit: UNIT, repoRoot: src(), configPath: join(root, "run-config.json") });
    expect(r.body, r.text).toMatchObject({ status: "ok", unit: UNIT });
    tracePath = r.body.tracePath as string;
    expect(existsSync(tracePath)).toBe(true);
  }, 180_000);

  it("replay results match the written Parity_Report for the correct and the mutant port", async () => {
    const ok = await approved.call("replay", { pair: PAIR, unit: UNIT, repoRoot: src(), tracePath, portDir: port("port-correct") });
    expect(ok.body, ok.text).toMatchObject({ status: "ok", verdict: "parity", divergenceCount: 0 });
    expect(ok.body.failingCheck).toBeUndefined();
    await expectReportMatches(ok.body);

    const bad = await approved.call("replay", { pair: PAIR, unit: UNIT, repoRoot: src(), tracePath, portDir: port("port-mutant") });
    expect(bad.body, bad.text).toMatchObject({ status: "ok", verdict: "failed", failingCheck: "divergence" });
    expect(bad.body.divergenceCount as number).toBeGreaterThanOrEqual(1);
    await expectReportMatches(bad.body);
  }, 180_000);

  it("gate results match the written Parity_Report", async () => {
    const r = await approved.call("gate", { pair: PAIR, unit: UNIT, repoRoot: src(), tracePath, portDir: port("port-mutant"), configPath: join(root, "run-config.json") });
    expect(r.body, r.text).toMatchObject({ status: "ok", verdict: "failed", failingCheck: "divergence" });
    await expectReportMatches(r.body);
  }, 180_000);

  it("fuzz results match the written Parity_Report", async () => {
    // Correct port: the tool exposes no shrink limit, and shrinking every
    // diverging Case of the mutant (up to 60 s each) outlasts the call timeout.
    const r = await approved.call("fuzz", { pair: PAIR, unit: UNIT, repoRoot: src(), seed: 13, budget: 12, portDir: port("port-correct") });
    expect(r.body, r.text).toMatchObject({ status: "ok", verdict: "parity", divergenceCount: 0 });
    const report = await expectReportMatches(r.body);
    expect((report.counts as { generated: number }).generated).toBeGreaterThan(0);
  }, 180_000);

  it("a denied secret read carries its rule id with --approve too, and the session chain stays intact", async () => {
    const denied = await approved.call("parity_report", { reportPath: join(src(), ".env") });
    expect(denied.body).toMatchObject({ status: "denied", ruleId: "G-DENY-5" });
    expect(denied.text).not.toContain(FAKE_KEY);

    const v = await approved.call("audit_verify", { auditPath: approved.auditPath() });
    expect(v.body).toMatchObject({ status: "ok", intact: true, brokenLine: null });
    expect(v.body.lines as number).toBeGreaterThan(10);
  }, 60_000);
});
