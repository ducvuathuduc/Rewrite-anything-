// Focused tests for the child runner (task 4.1; Requirements 2.7, 2.8, 3.2, 3.7, 6.9).
// Task 4.5 extends this file.

import { describe, expect, it } from "vitest";
import type { CaseEnv } from "../../src/adapters/types.js";
import {
  CASE_TIME_LIMIT_MS,
  KILL_GRACE_MS,
  childEnv,
  runCaseInChild,
  runChild,
  type ChildCommand,
} from "../../src/engine/child-runner.js";
import { STDOUT_CAP_BYTES, stdoutLimitReason } from "../../src/engine/harness-protocol.js";
import type { Case, UnitSignature } from "../../src/engine/types.js";

const sig: UnitSignature = { unit: { file: "src/a.ts", symbol: "f" }, params: [], returns: { t: "str" } };
const cs: Case = { origin: "generated", seed: 1, args: [] };
const env: CaseEnv = { instant: "2026-01-15T12:00:00.000Z", zone: "UTC", locale: "en-US", seed: 1, vars: { TWINPORT_USER_VAR: "declared" } };

function node(script: string): ChildCommand {
  return { command: process.execPath, args: ["-e", script], cwd: process.cwd() };
}

/** A child that answers with one return Observation holding `expr` as a string. */
function answer(expr: string): string {
  return `process.stdin.resume();process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({v:1,kind:"return",value:{t:"str",v:${expr}},stdout:"",mutated:[]})+"\\n")});`;
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

describe("child runner", () => {
  it("uses a 10 s wall limit and a 2 s kill grace", () => {
    expect(CASE_TIME_LIMIT_MS).toBe(10_000);
    expect(KILL_GRACE_MS).toBe(2_000);
  });

  it("returns the Observation a well-behaved child writes", async () => {
    const r = await runCaseInChild(node(answer(`"ok"`)), sig, cs, env, { toolchainVars: [] });
    expect(r).toEqual({ kind: "return", value: { t: "str", v: "ok" }, stdout: "", mutated: [] });
  });

  it("times out a sleeping child as throw/timeout and ends its process tree within 2 s", async () => {
    const grandchild = `require("child_process").spawn(process.execPath,["-e","setInterval(()=>{},1000)"],{stdio:"ignore"})`;
    const script = `const g=${grandchild};process.stderr.write("GRANDCHILD="+g.pid+"\\n");setInterval(()=>{},1000);`;
    const started = Date.now();
    const run = await runChild(node(script), { stdin: "", env: {}, timeoutMs: 1_500 });
    expect(run.kind).toBe("timeout");
    if (run.kind !== "timeout") return;
    expect(run.treeEndedMs).toBeDefined();
    expect(run.treeEndedMs!).toBeLessThanOrEqual(KILL_GRACE_MS);
    expect(Date.now() - started).toBeLessThan(1_500 + KILL_GRACE_MS + 1_000);
    const pid = Number(/GRANDCHILD=(\d+)/.exec(run.stderr)?.[1]);
    expect(pid).toBeGreaterThan(0);
    // taskkill /T /F and SIGKILL to the group are synchronous enough; allow the OS a moment.
    const deadline = Date.now() + KILL_GRACE_MS;
    while (alive(pid) && Date.now() < deadline) await new Promise((r) => setTimeout(r, 50));
    expect(alive(pid)).toBe(false);

    const obs = await runCaseInChild(node("setInterval(()=>{},1000)"), sig, cs, env, { toolchainVars: [], timeoutMs: 1_000 });
    expect(obs.kind).toBe("throw");
    if (obs.kind === "throw") expect(obs.error.kind).toBe("timeout");

    // The next Case of the same run still runs.
    const next = await runCaseInChild(node(answer(`"next"`)), sig, cs, env, { toolchainVars: [] });
    expect(next.kind).toBe("return");
  });

  it("passes only user-declared and toolchain variables; a planted FAKE key never reaches the child", async () => {
    const planted = "TWINPORT_FAKE_PARENT_SECRET";
    const fakeKey = "FAKE-sie-key-value-0123456789abcdef";
    process.env[planted] = "FAKE-planted-value";
    process.env.SIE_API_KEY_TWINPORT_PROBE = "unused";
    const parentEnv: NodeJS.ProcessEnv = {
      ...process.env,
      SIE_API_KEY: fakeKey,
      FIREWORKS_API_KEY: "FAKE-fireworks",
      TOOL_HOME: "/opt/tool",
      COPIES_A_KEY: fakeKey,
    };
    try {
      const r = await runCaseInChild(node(answer("JSON.stringify(process.env)")), sig, cs, env, {
        toolchainVars: ["TOOL_HOME", "SIE_API_KEY", "FIREWORKS_API_KEY", "COPIES_A_KEY"],
        parentEnv,
        keyValues: [fakeKey],
      });
      expect(r.kind).toBe("return");
      if (r.kind !== "return" || r.value.t !== "str") return;
      const seen = JSON.parse(r.value.v) as Record<string, string>;
      const names = Object.keys(seen).map((n) => n.toUpperCase());
      expect(seen.TWINPORT_USER_VAR).toBe("declared");
      expect(seen.TOOL_HOME).toBe("/opt/tool");
      expect(names).not.toContain(planted);
      expect(names).not.toContain("SIE_API_KEY");
      expect(names).not.toContain("FIREWORKS_API_KEY");
      expect(names).not.toContain("COPIES_A_KEY");
      expect(r.value.v).not.toContain(fakeKey);
      expect(r.value.v).not.toContain("FAKE-planted-value");
    } finally {
      delete process.env[planted];
      delete process.env.SIE_API_KEY_TWINPORT_PROBE;
    }
  });

  it("builds the child env from exactly the declared names", () => {
    const out = childEnv({
      toolchainVars: ["Path", "GOROOT", "MISSING"],
      vars: { USER_VAR: "1" },
      parentEnv: { PATH: "/bin", GOROOT: "/go", OTHER: "x", STEPFUN_API_KEY: "k" },
      platform: "win32",
    });
    expect(out).toEqual({ PATH: "/bin", GOROOT: "/go", USER_VAR: "1" });
    const posix = childEnv({ toolchainVars: ["Path"], vars: {}, parentEnv: { PATH: "/bin" }, platform: "linux" });
    expect(posix).toEqual({});
  });

  it("reports a Unit stdout over 1,048,576 bytes as unrecordable", async () => {
    const big = `process.stdin.resume();process.stdin.on("end",()=>{process.stdout.write(JSON.stringify({v:1,kind:"return",value:{t:"null"},stdout:"a".repeat(${STDOUT_CAP_BYTES + 1}),mutated:[]})+"\\n")});`;
    const r = await runCaseInChild(node(big), sig, cs, env, { toolchainVars: [] });
    expect(r).toEqual({ kind: "missing", reason: stdoutLimitReason() });
  });

  it("stops a child that floods stdout and reports it as unrecordable", async () => {
    const flood = `const b=Buffer.alloc(65536,97);function w(){while(process.stdout.write(b)){}process.stdout.once("drain",w)}w();`;
    const r = await runCaseInChild(node(flood), sig, cs, env, { toolchainVars: [], stdoutCapBytes: 16 });
    expect(r).toEqual({ kind: "missing", reason: stdoutLimitReason(16) });
  });

  it("reports a child that exits without an Observation as missing", async () => {
    const r = await runCaseInChild(node(`process.stderr.write("boom");process.exit(3)`), sig, cs, env, { toolchainVars: [] });
    expect(r.kind).toBe("missing");
    if (r.kind === "missing") expect(r.reason).toMatch(/exited with code 3 without reporting an outcome; stderr: boom/);
  });
});
