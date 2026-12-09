/**
 * Codex driver and transcript redaction (task 23.2; Requirements 20.1, 20.4,
 * 20.6, 20.10, 32.3, 32.8). Runs tests/fixtures/bench/fake-codex.mjs in place
 * of Codex; every key value is built at runtime and is fake.
 */
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PATTERN_CHECKS } from "../../scripts/secret-scan.js";
import {
  type ArmHome,
  type CodexCli,
  type CodexCommand,
  NOT_REPORTED,
  buildChildEnv,
  buildCodexArgs,
  parseCodexEvents,
  runCodex,
  syncAuthBack,
  writeArmConfig,
} from "../../src/bench/codex-driver.js";
import {
  TRANSCRIPT_PATTERN_CHECKS,
  collectKeyValues,
  redactTranscript,
  writeRedactedTranscripts,
} from "../../src/bench/transcript-redact.js";

const FAKE: CodexCommand = { command: process.execPath, prefixArgs: [resolve("tests/fixtures/bench/fake-codex.mjs")] };
const fakeKey = (prefix: string) => prefix + randomBytes(18).toString("hex");

let tmp: string;
let realHome: string;
let heldOut: string;
let snapshot: string;
let transcripts: string;
let authText: string;

function armHome(arm: "baseline" | "toolkit" = "baseline", cli?: CodexCli): ArmHome {
  return writeArmConfig({
    arm,
    codexHome: join(tmp, `arm-${arm}`),
    realHome,
    forbiddenRoots: [snapshot],
    heldOutPaths: [heldOut],
    toolkit: arm === "toolkit" ? { marketplaceRoot: "C:/repo", pluginId: "twinport@twinport", mcpName: "twinport", mcpCommand: "node", mcpArgs: ["dist/mcp/main.js"] } : undefined,
    cli,
  });
}

function run(prompt: string, extra: Partial<Parameters<typeof runCodex>[0]> = {}) {
  return runCodex({
    taskId: "t-demo",
    arm: "baseline",
    prompt,
    model: "gpt-6.2-sol",
    reasoningEffort: "high",
    snapshot,
    armHome: armHome(),
    transcriptDir: transcripts,
    heldOutPaths: [heldOut],
    keyValues: [],
    codex: FAKE,
    runId: "run-1",
    ...extra,
  });
}

function probe(stdoutPath: string): { argv: string[]; env_names: string[]; codex_home: string; cwd: string } {
  const line = readFileSync(stdoutPath, "utf-8").split("\n").find((l) => l.includes('"fake_probe"'));
  return JSON.parse(line!).item;
}

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "codex-driver-"));
  realHome = join(tmp, "real-codex");
  heldOut = join(tmp, "bench", "private");
  snapshot = join(tmp, "snapshot");
  transcripts = join(tmp, "transcripts");
  for (const d of [realHome, heldOut, snapshot]) mkdirSync(d, { recursive: true });
  authText = JSON.stringify({ auth_mode: "chatgpt", tokens: { access_token: fakeKey("at"), refresh_token: fakeKey("rt") } });
  writeFileSync(join(realHome, "auth.json"), authText);
});

afterEach(() => rmSync(tmp, { recursive: true, force: true }));

describe("parseCodexEvents", () => {
  it("reads turn.completed.usage and leaves the model not reported when absent", () => {
    const s = [
      JSON.stringify({ type: "thread.started", thread_id: "abc" }),
      "not json",
      JSON.stringify({ type: "turn.completed", usage: { input_tokens: 10, cached_input_tokens: 2, output_tokens: 3, reasoning_output_tokens: 1 } }),
    ].join("\n");
    const p = parseCodexEvents(s);
    expect(p.usage).toEqual({ input_tokens: 10, cached_input_tokens: 2, output_tokens: 3, reasoning_output_tokens: 1 });
    expect(p.model).toBe(NOT_REPORTED);
    expect(p.threadId).toBe("abc");
    expect(p.badLines).toBe(1);
  });

  it("marks every count not reported with no turn.completed, and a missing field not reported", () => {
    expect(Object.values(parseCodexEvents("").usage)).toEqual(Array(4).fill(NOT_REPORTED));
    const p = parseCodexEvents(JSON.stringify({ type: "turn.completed", usage: { input_tokens: 4, output_tokens: 5 } }));
    expect(p.usage).toEqual({ input_tokens: 4, cached_input_tokens: NOT_REPORTED, output_tokens: 5, reasoning_output_tokens: NOT_REPORTED });
  });
});

describe("command line and environment", () => {
  it("builds the codex exec arguments with the prompt on stdin", () => {
    expect(buildCodexArgs({ model: "gpt-6.2-sol", reasoningEffort: "high", snapshot: "C:/snap" })).toEqual([
      "exec", "-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=high", "--json", "-s", "workspace-write", "-C", "C:/snap", "--skip-git-repo-check", "-",
    ]);
    expect(buildCodexArgs({ model: "m", reasoningEffort: "high", snapshot: "s", ignoreUserConfig: true })).toContain("--ignore-user-config");
  });

  it("passes allowlisted names only, never keys or held-out paths", () => {
    const key = fakeKey("sk-");
    const env = buildChildEnv(
      { PATH: "/bin", TEMP: "/tmp", FIREWORKS_API_KEY: key, OPENAI_API_KEY: key, GITHUB_TOKEN: "x", RANDOM_VAR: "1", GOPATH: join(heldOut, "go"), LANG: key },
      { codexHome: "/arm", heldOutPaths: [heldOut], keyValues: [key] },
    );
    expect(env).toEqual({ PATH: "/bin", TEMP: "/tmp", CODEX_HOME: "/arm" });
  });

  it("keeps the redaction patterns equal to Secret_Scan's", () => {
    expect(TRANSCRIPT_PATTERN_CHECKS.map((p) => [p.name, p.js.source, p.js.flags])).toEqual(PATTERN_CHECKS.map((p) => [p.name, p.js.source, p.js.flags]));
  });
});

describe("arm home", () => {
  it("copies only the auth file and writes an empty Baseline config", () => {
    const h = armHome();
    expect(readFileSync(join(h.codexHome, "auth.json"), "utf-8")).toBe(authText);
    expect(readFileSync(join(h.codexHome, "config.toml"), "utf-8")).not.toMatch(/mcp_servers|plugins|marketplaces/);
    expect(readdirSync(h.codexHome).sort()).toEqual([".twinport-arm", "auth.json", "config.toml"]);
  });

  it("installs the plugin, its marketplace and the MCP server for the Toolkit_Arm", () => {
    const calls: { args: string[]; home?: string }[] = [];
    const h = armHome("toolkit", (args, env) => (calls.push({ args, home: env.CODEX_HOME }), { status: 0, stderr: "" }));
    expect(calls.map((c) => c.args.slice(0, 3))).toEqual([["plugin", "marketplace", "add"], ["plugin", "add", "twinport@twinport"], ["mcp", "add", "twinport"]]);
    expect(calls[2].args).toEqual(["mcp", "add", "twinport", "--", "node", "dist/mcp/main.js"]);
    expect(calls.every((c) => c.home === h.codexHome)).toBe(true);
  });

  it("refuses a failed install, a foreign directory and a home inside the snapshot", () => {
    expect(() => armHome("toolkit", () => ({ status: 1, stderr: "" }))).toThrow(/plugin marketplace add|marketplace add/);
    const foreign = join(tmp, "foreign");
    mkdirSync(foreign);
    writeFileSync(join(foreign, "keep.txt"), "x");
    expect(() => writeArmConfig({ arm: "baseline", codexHome: foreign, realHome, forbiddenRoots: [], heldOutPaths: [heldOut] })).toThrow(/not a Twinport arm home/);
    expect(existsSync(join(foreign, "keep.txt"))).toBe(true);
    expect(() => writeArmConfig({ arm: "baseline", codexHome: join(snapshot, "h"), realHome, forbiddenRoots: [snapshot], heldOutPaths: [heldOut] })).toThrow(/overlaps/);
  });

  it("writes a refreshed auth file back only when the real one is unchanged", () => {
    const h = armHome();
    expect(syncAuthBack(h)).toBe("unchanged");
    writeFileSync(join(h.codexHome, "auth.json"), '{"refreshed":1}');
    expect(syncAuthBack(h)).toBe("synced");
    expect(readFileSync(join(realHome, "auth.json"), "utf-8")).toBe('{"refreshed":1}');
    writeFileSync(join(h.codexHome, "auth.json"), '{"refreshed":2}');
    writeFileSync(join(realHome, "auth.json"), '{"other":1}');
    expect(syncAuthBack(h)).toBe("conflict");
    expect(readFileSync(join(realHome, "auth.json"), "utf-8")).toBe('{"other":1}');
  });
});

describe("runCodex with the fake Codex", () => {
  it("records a completed run with usage, flags, CODEX_HOME and an allowlisted env", async () => {
    const key = fakeKey("fw_");
    const saved = { ...process.env };
    process.env.FIREWORKS_API_KEY = key;
    process.env.OPENAI_API_KEY = key;
    process.env.TWINPORT_BENCH_HOME = join(tmp, "bench");
    try {
      const r = await run("Port the function. MODE:ok", { keyValues: undefined });
      expect(r.status).toBe("completed");
      expect(r.exitCode).toBe(0);
      expect(r.usage).toEqual({ input_tokens: 12345, cached_input_tokens: 2048, output_tokens: 678, reasoning_output_tokens: 90 });
      expect(r.otherUsage).toEqual({ cache_write_input_tokens: 512 });
      expect(r.returnedModel).toBe(NOT_REPORTED);
      expect(r.startedAt).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
      expect(r.transcripts).toHaveLength(2);
      const p = probe(r.transcripts[0]);
      expect(p.argv).toEqual(buildCodexArgs({ model: "gpt-6.2-sol", reasoningEffort: "high", snapshot }));
      expect(resolve(p.codex_home)).toBe(resolve(join(tmp, "arm-baseline")));
      expect(resolve(p.cwd).toLowerCase()).toBe(resolve(snapshot).toLowerCase());
      const names = p.env_names.map((n) => n.toUpperCase());
      for (const n of ["FIREWORKS_API_KEY", "OPENAI_API_KEY", "TWINPORT_BENCH_HOME"]) expect(names).not.toContain(n);
      expect(readFileSync(r.transcripts[0], "utf-8")).not.toContain(key);
    } finally {
      for (const k of Object.keys(process.env)) if (!(k in saved)) delete process.env[k];
      Object.assign(process.env, saved);
    }
  });

  it("records not reported counts, the returned model, a non-zero exit and a start failure", async () => {
    expect(Object.values((await run("MODE:no-usage")).usage)).toEqual(Array(4).fill(NOT_REPORTED));
    expect((await run("MODE:model")).returnedModel).toBe("gpt-6.2-sol-2026-11-30");
    expect((await run("MODE:two-turns")).usage.output_tokens).toBe(685);
    const e = await run("MODE:exit3");
    expect([e.status, e.reason, e.exitCode]).toEqual(["failed", "non-zero exit", 3]);
    const s = await run("MODE:ok", { codex: { command: join(tmp, "no-such-codex.exe"), prefixArgs: [] }, runId: "run-nostart" });
    expect([s.status, s.reason]).toEqual(["failed", "failed to start"]);
  });

  it("redacts key values and authorization headers before writing the transcript", async () => {
    const key = fakeKey("sk-");
    const r = await run(`MODE:leak KEY=${key}`, { keyValues: [key] });
    expect(r.status).toBe("completed");
    const all = r.transcripts.map((p) => readFileSync(p, "utf-8")).join("\n");
    expect(all).not.toContain(key);
    expect(all).toContain("Authorization: [redacted]");
    expect(all).toContain("[redacted]");
  });

  it("writes no transcript and fails with transcript redaction when redaction fails", async () => {
    const key = fakeKey("sk-");
    const leaky = await run(`MODE:leak KEY=${key}`, { keyValues: [key], redactFn: (t) => t });
    expect([leaky.status, leaky.reason]).toEqual(["failed", "transcript redaction"]);
    expect(leaky.redactionFindings.length).toBeGreaterThan(0);
    expect(JSON.stringify(leaky)).not.toContain(key);
    const thrown = await run("MODE:ok", { redactFn: () => { throw new Error("boom"); }, runId: "run-2" });
    expect(thrown.reason).toBe("transcript redaction");
    expect(existsSync(transcripts) ? readdirSync(transcripts) : []).toEqual([]);
  });

  it("stops the whole process tree within 10 s of the wall limit", async () => {
    const r = await run("MODE:hang", { wallLimitMs: 1500 });
    expect([r.status, r.reason, r.timedOut]).toEqual(["failed", "wall-time limit", true]);
    expect(r.stopAfterLimitMs!).toBeLessThan(10_000);
    expect(r.durationMs).toBeLessThan(1500 + 10_000);
    // The fake printed its grandchild's pid before hanging; it must be gone.
    const line = readFileSync(r.transcripts[0], "utf-8").split("\n").find((l) => l.includes("fake.grandchild"));
    const pid = JSON.parse(line!).pid as number;
    await new Promise((d) => setTimeout(d, 500));
    expect(() => process.kill(pid, 0)).toThrow();
  }, 30_000);

  it("refuses a snapshot or prompt that exposes the held-out directory", async () => {
    await expect(run("MODE:ok", { snapshot: join(heldOut, "snap") })).rejects.toThrow(/held-out/);
    await expect(run(`read ${heldOut}\\traces`)).rejects.toThrow(/held-out/);
  });
});

describe("transcript-redact", () => {
  it("collects keys from the environment and .env without changing process.env", () => {
    const a = fakeKey("sk-");
    const b = fakeKey("fw_");
    writeFileSync(join(tmp, ".env"), `STEPFUN_API_KEY=${b}\r\nOTHER=1\n`);
    const before = process.env.STEPFUN_API_KEY;
    expect(collectKeyValues({ env: { SIE_API_KEY: a }, root: tmp }).sort()).toEqual([a, b].sort());
    expect(process.env.STEPFUN_API_KEY).toBe(before);
  });

  it("replaces header values, Bearer tokens and key patterns, leaving usage fields", () => {
    const k = fakeKey("sk-");
    const text = `{"usage":{"input_tokens":12}}\n"x-api-key": "abc"\nBearer ${fakeKey("tok")}\n{\\"api_key\\":\\"${fakeKey("zz")}\\"}\n${k}`;
    const out = redactTranscript(text, []);
    expect(out).toContain('"input_tokens":12');
    expect(out).not.toMatch(/abc|tok[0-9a-f]{10}|zz[0-9a-f]{10}|sk-[0-9a-f]{10}/);
    expect(writeRedactedTranscripts([{ path: join(tmp, "o.txt"), text }], []).ok).toBe(true);
  });
});
