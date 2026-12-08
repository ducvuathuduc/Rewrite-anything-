/**
 * Offline Cursor_Plugin check (task 17.5; Requirements 16.1, 16.4, 16.5).
 *
 * Fails when plugins/cursor/mcp.json or a Docs_Site Install page snippet does
 * not parse as JSON, when no `.mdc` rule is always-apply and states the parity
 * rule, when any `.mdc` rule lacks a description, or when the Cursor Skill or
 * Subagent names differ from the Claude_Code_Plugin's.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(__dirname, "..", "..");
const CURSOR = join(ROOT, "plugins", "cursor");
const CLAUDE = join(ROOT, "plugins", "claude");
const INSTALL_PAGE = join(ROOT, "site", "docs-src", "install.md");

interface ServerEntry {
  command?: unknown;
  args?: unknown;
  env?: unknown;
  url?: unknown;
  type?: unknown;
}

/** Minimal front matter reader: `key: value` lines between the first two `---` lines. */
function frontMatter(src: string): { data: Record<string, string>; body: string } | null {
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  if (lines[0] !== "---") return null;
  const end = lines.indexOf("---", 1);
  if (end < 0) return null;
  const data: Record<string, string> = {};
  for (const line of lines.slice(1, end)) {
    const m = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (m) data[m[1]!] = m[2]!.trim().replace(/^["'](.*)["']$/, "$1");
  }
  return { data, body: lines.slice(end + 1).join("\n") };
}

/** True when the rule body states the parity rule and the record, replay, fuzz and gate commands. */
function statesParityRule(body: string): boolean {
  const rule = /lands only (when|at)[^.\n]*parity gate[^.\n]*verdict[^.\n]*parity/i.test(body);
  const commands = ["record", "replay", "fuzz", "gate"].every((c) => new RegExp(`\\btwinport ${c}\\b`).test(body));
  return rule && commands;
}

function skillNames(pluginDir: string): string[] {
  const dir = join(pluginDir, "skills");
  return readdirSync(dir)
    .filter((n) => statSync(join(dir, n)).isDirectory() && existsSync(join(dir, n, "SKILL.md")))
    .sort();
}

function agentNames(pluginDir: string): string[] {
  return readdirSync(join(pluginDir, "agents"))
    .filter((n) => n.endsWith(".md"))
    .map((n) => n.slice(0, -3))
    .sort();
}

function mcpServers(json: unknown): Record<string, ServerEntry> {
  const servers = (json as { mcpServers?: unknown }).mcpServers;
  expect(servers, "mcpServers object").toBeTypeOf("object");
  return servers as Record<string, ServerEntry>;
}

/** A stdio entry has a command and no url (Cursor treats `url` entries as remote). */
function isStdio(e: ServerEntry): boolean {
  return typeof e.command === "string" && e.command !== "" && e.url === undefined && (e.type === undefined || e.type === "stdio");
}

/** Fenced ```json / ```jsonc blocks that hold an `mcpServers` object. */
function jsonSnippets(md: string): string[] {
  const out: string[] = [];
  const re = /^```(json|jsonc)?[ \t]*\n([\s\S]*?)^```[ \t]*$/gm;
  for (const m of md.replace(/\r\n/g, "\n").matchAll(re)) if (m[2]!.includes("mcpServers")) out.push(m[2]!);
  return out;
}

const cursorMcp = (): Record<string, ServerEntry> => mcpServers(JSON.parse(readFileSync(join(CURSOR, "mcp.json"), "utf8")));

describe("Cursor_Plugin layout (Req 16.1)", () => {
  it("has .cursor-plugin/plugin.json that parses and names the plugin", () => {
    const manifest = JSON.parse(readFileSync(join(CURSOR, ".cursor-plugin", "plugin.json"), "utf8")) as Record<string, unknown>;
    expect(manifest.name).toBe("twinport");
    expect(typeof manifest.description).toBe("string");
    expect((manifest.description as string).length).toBeGreaterThan(0);
  });

  it("mcp.json parses and defines exactly one stdio entry launching twinport-mcp", () => {
    const servers = cursorMcp();
    const entries = Object.values(servers);
    expect(entries).toHaveLength(1);
    const [entry] = entries;
    expect(isStdio(entry!)).toBe(true);
    expect(entry!.command).toBe("twinport-mcp");
    expect(Array.isArray(entry!.args ?? [])).toBe(true);
  });

  it("has skills/ and agents/ directories with Catalog entries", () => {
    expect(skillNames(CURSOR).length).toBeGreaterThan(0);
    expect(agentNames(CURSOR).length).toBeGreaterThan(0);
  });
});

describe("Cursor_Plugin rules (Req 16.1, 16.5)", () => {
  const rulesDir = join(CURSOR, "rules");
  const rules = readdirSync(rulesDir).filter((n) => n.endsWith(".mdc"));

  it("rules/twinport-parity.mdc is present", () => {
    expect(rules).toContain("twinport-parity.mdc");
  });

  it("every .mdc rule has front matter with a non-empty description", () => {
    expect(rules.length).toBeGreaterThan(0);
    for (const name of rules) {
      const fm = frontMatter(readFileSync(join(rulesDir, name), "utf8"));
      expect(fm, `${name} front matter`).not.toBeNull();
      expect(fm!.data.description ?? "", `${name} description`).not.toBe("");
    }
  });

  it("twinport-parity.mdc is alwaysApply true and states the parity rule with record, replay, fuzz and gate", () => {
    const fm = frontMatter(readFileSync(join(rulesDir, "twinport-parity.mdc"), "utf8"))!;
    expect(fm.data.alwaysApply).toBe("true");
    expect(statesParityRule(fm.body)).toBe(true);
  });

  it("at least one always-apply rule states the parity rule", () => {
    const ok = rules.some((name) => {
      const fm = frontMatter(readFileSync(join(rulesDir, name), "utf8"));
      return fm !== null && fm.data.alwaysApply === "true" && statesParityRule(fm.body);
    });
    expect(ok).toBe(true);
  });

  it("the parity-rule detector rejects a rule without the verdict or a command", () => {
    expect(statesParityRule("A port lands only when the Twinport parity gate returns verdict `parity`.\ntwinport record\ntwinport replay\ntwinport fuzz\ntwinport gate")).toBe(true);
    expect(statesParityRule("Ports are nice.\ntwinport record\ntwinport replay\ntwinport fuzz\ntwinport gate")).toBe(false);
    expect(statesParityRule("A port lands only when the Twinport parity gate returns verdict `parity`.\ntwinport record\ntwinport gate")).toBe(false);
  });
});

describe("Cursor_Plugin catalog matches the Claude_Code_Plugin (Req 16.4, 16.5)", () => {
  it("has the same Skill names", () => {
    expect(skillNames(CURSOR)).toEqual(skillNames(CLAUDE));
  });

  it("has the same Subagent names", () => {
    expect(agentNames(CURSOR)).toEqual(agentNames(CLAUDE));
  });
});

describe("Docs_Site Install page Cursor snippets (Req 16.2, 16.5)", () => {
  it("every mcpServers snippet parses as JSON and starts twinport-mcp with the plugin's command and args", () => {
    // The Install page is written by task 27.6; until it exists there is nothing to check here.
    if (!existsSync(INSTALL_PAGE)) return;
    const md = readFileSync(INSTALL_PAGE, "utf8");
    const snippets = jsonSnippets(md);
    const [plugin] = Object.values(cursorMcp());
    for (const s of snippets) {
      let parsed: unknown;
      expect(() => (parsed = JSON.parse(s)), `snippet parses:\n${s}`).not.toThrow();
      const entries = Object.values(mcpServers(parsed)).filter((e) => e.command === plugin!.command);
      expect(entries.length, "snippet has a twinport-mcp entry").toBeGreaterThan(0);
      for (const e of entries) {
        expect(isStdio(e)).toBe(true);
        expect(e.args ?? []).toEqual(plugin!.args ?? []);
      }
    }
    expect(md).toContain(".cursor/mcp.json");
    expect(md).toContain("~/.cursor/mcp.json");
    expect(snippets.length).toBeGreaterThanOrEqual(2);
  });

  it("the snippet extractor finds json blocks that hold mcpServers", () => {
    const md = "Intro\n\n```json\n{ \"mcpServers\": {} }\n```\n\n```sh\nnpm i\n```\n\n```json\n{ \"a\": 1 }\n```\n";
    expect(jsonSnippets(md)).toEqual(['{ "mcpServers": {} }\n']);
  });
});
