/**
 * Codex_Plugin `.mcp.json` offline start test (task 17.5; Requirement 15.5).
 *
 * Reads the single server entry in plugins/codex/.mcp.json and starts the
 * MCP_Server from it over stdio. The `twinport-mcp` bin is not on PATH in
 * tests, so the command is mapped to its package.json bin target
 * (dist/mcp/main.js) run by this Node, or to src/mcp/main.ts through tsx when
 * dist has not been built. Args come from the entry unchanged; `env_vars`
 * names are forwarded from this process's environment, as Codex does.
 * The home directory points at a temp dir so the default runs dir
 * (~/.twinport/runs) is not written on the real machine.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..");
const NINE = ["list_pairs", "plan", "record", "replay", "fuzz", "gate", "parity_report", "audit_verify", "evidence_check"];

interface CodexEntry {
  command: string;
  args?: string[];
  env?: Record<string, string>;
  env_vars?: string[];
}

function readEntry(): { name: string; entry: CodexEntry } {
  const json = JSON.parse(readFileSync(join(ROOT, "plugins", "codex", ".mcp.json"), "utf8")) as { mcpServers: Record<string, CodexEntry> };
  const names = Object.keys(json.mcpServers);
  expect(names).toHaveLength(1);
  return { name: names[0]!, entry: json.mcpServers[names[0]!]! };
}

/** Maps a package bin name to `node <target>` (built) or `node --import tsx <src>.ts`. */
function resolveBin(command: string): { command: string; prefix: string[] } {
  const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as { bin: Record<string, string> };
  const target = pkg.bin[command];
  expect(target, `package.json bin "${command}"`).toBeTypeOf("string");
  const built = join(ROOT, target!);
  if (existsSync(built)) return { command: process.execPath, prefix: [built] };
  const src = join(ROOT, target!.replace(/^dist\//, "src/").replace(/\.js$/, ".ts"));
  expect(existsSync(src), `source for ${target}`).toBe(true);
  return { command: process.execPath, prefix: ["--import", "tsx", src] };
}

const temps: string[] = [];
let client: Client | undefined;

afterAll(async () => {
  await client?.close();
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

describe("Codex_Plugin .mcp.json entry (Req 15.5)", () => {
  it("is one stdio entry that launches twinport-mcp and names keys by variable name only", () => {
    const { entry } = readEntry();
    expect(entry.command).toBe("twinport-mcp");
    expect((entry as { url?: unknown }).url).toBeUndefined();
    for (const v of entry.env_vars ?? []) expect(v).toMatch(/^[A-Z][A-Z0-9_]*$/);
  });

  it("starts the MCP_Server from the entry and lists the nine tools within 10 s", async () => {
    const { entry } = readEntry();
    const bin = resolveBin(entry.command);
    const home = mkdtempSync(join(tmpdir(), "twinport-codex-home-"));
    temps.push(home);

    const env: Record<string, string> = { HOME: home, USERPROFILE: home };
    for (const name of entry.env_vars ?? []) {
      const v = process.env[name];
      if (v !== undefined) env[name] = v;
    }
    for (const [k, v] of Object.entries(entry.env ?? {})) {
      const ref = /^\$\{(?:env:)?([A-Z][A-Z0-9_]*)(?::-)?\}$/.exec(v);
      const value = ref ? process.env[ref[1]!] : v;
      if (value !== undefined) env[k] = value;
    }

    // Warm-up outside the timed window: `--help` loads the whole module graph
    // and exits, so a tsx run has its transform cache filled before the
    // timed start (the published bin is plain JS with no transform step).
    const warm = spawnSync(bin.command, [...bin.prefix, "--help"], { cwd: ROOT, env: { ...process.env, ...env }, timeout: 60_000 });
    expect(warm.status, warm.stderr?.toString()).toBe(0);

    const started = Date.now();
    const transport = new StdioClientTransport({
      command: bin.command,
      args: [...bin.prefix, ...(entry.args ?? [])],
      env,
      cwd: ROOT,
      stderr: "pipe",
    });
    let stderr = "";
    transport.stderr?.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    client = new Client({ name: "codex-entry", version: "0.0.0" });
    await client.connect(transport);
    const { tools } = await client.listTools();
    const elapsed = Date.now() - started;

    expect(tools.map((t) => t.name), stderr).toEqual(NINE);
    expect(elapsed).toBeLessThan(10_000);
    expect(stderr).toContain(join(home, ".twinport", "runs"));
  }, 90_000);
});
