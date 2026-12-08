import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog, chainHash } from "../src/audit.js";

function tmpAudit(): { log: AuditLog; path: string } {
  const dir = mkdtempSync(join(tmpdir(), "audit-"));
  const path = join(dir, "audit.jsonl");
  return { log: new AuditLog(path, "run-test"), path };
}

describe("audit log", () => {
  it("appends JSON lines with a hash chain", () => {
    const { log, path } = tmpAudit();
    const e1 = log.append("planner", "tool_call", { fn: "isValid" });
    const e2 = log.append("verifier", "verdict", { build: "pass" });
    expect(e1.hash).toMatch(/^[0-9a-f]{64}$/);
    expect(e2.hash).not.toBe(e1.hash);
    const lines = readFileSync(path, "utf-8").trim().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0]).type).toBe("tool_call");
  });

  it("verifies an intact chain", () => {
    const { log, path } = tmpAudit();
    log.append("cli", "run_start", {});
    log.append("guard", "guard_decision", { decision: "allowed" });
    log.append("verifier", "verdict", { build: "pass" });
    const v = AuditLog.verifyChain(path);
    expect(v.ok).toBe(true);
    expect(v.brokenLine).toBeNull();
    expect(v.lines).toBe(3);
  });

  it("detects a tampered line and names it", () => {
    const { log, path } = tmpAudit();
    log.append("cli", "run_start", {});
    log.append("guard", "guard_decision", { decision: "allowed" });
    log.append("verifier", "verdict", { build: "pass" });
    const lines = readFileSync(path, "utf-8").trim().split("\n");
    const tampered = JSON.parse(lines[1]) as Record<string, unknown>;
    tampered.detail = { decision: "denied" };
    lines[1] = JSON.stringify(tampered);
    writeFileSync(path, lines.join("\n") + "\n");
    const v = AuditLog.verifyChain(path);
    expect(v.ok).toBe(false);
    expect(v.brokenLine).toBe(2);
  });

  it("chainHash is deterministic and links to the previous hash", () => {
    const e = { ts: "2026-12-04T00:00:00.000Z", runId: "r", engine: "x", type: "run_start" as const, detail: {} };
    expect(chainHash("0".repeat(64), e)).toBe(chainHash("0".repeat(64), e));
    expect(chainHash("a".repeat(64), e)).not.toBe(chainHash("b".repeat(64), e));
  });

  it("readAll returns events in order", () => {
    const { log, path } = tmpAudit();
    log.append("a", "tool_call", { n: 1 });
    log.append("b", "verdict", { n: 2 });
    const all = AuditLog.readAll(path);
    expect(all.map((e) => e.engine)).toEqual(["a", "b"]);
  });

  it("redacts key values and auth headers before hashing, so the chain still verifies", () => {
    const fake = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
    const dir = mkdtempSync(join(tmpdir(), "audit-"));
    const path = join(dir, "audit.jsonl");
    const log = new AuditLog(path, "run-test", [fake]);
    log.append("researcher", "sie_call", {
      error: `HTTP 401: key ${fake} rejected`,
      request: { headers: { authorization: `Bearer ${fake}` } },
      chunks: 3,
    });
    log.append("cli", "run_done", { status: "fail" });
    const raw = readFileSync(path, "utf-8");
    expect(raw).not.toContain(fake);
    const [first] = AuditLog.readAll(path);
    expect(first.detail).toEqual({
      error: "HTTP 401: key [redacted] rejected",
      request: { headers: { authorization: "Bearer [redacted]" } },
      chunks: 3,
    });
    expect(AuditLog.verifyChain(path)).toEqual({ ok: true, brokenLine: null, lines: 2 });
  });
});
