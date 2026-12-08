import { copyFileSync, cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DOCS_PAGE, buildCatalogTree, isEnvReference, writeCatalogTree, type CatalogBuild } from "../../src/catalog/build.js";
import { countsLine, generateCatalog } from "../../src/catalog/generator.js";
import { PRODUCT, type Product } from "../../src/product.js";

const ROOT = process.cwd();
const temps: string[] = [];

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "catalog-build-"));
  temps.push(dir);
  return dir;
}

afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function byPath(build: CatalogBuild): Map<string, string> {
  return new Map(build.files.map((file) => [file.path, file.content]));
}

function namesUnder(files: Map<string, string>, dir: string, kind: "skills" | "agents"): string[] {
  const prefix = `plugins/${dir}/${kind}/`;
  const names = [...files.keys()]
    .filter((path) => path.startsWith(prefix))
    .map((path) => {
      const rest = path.slice(prefix.length);
      return kind === "skills" ? rest.split("/")[0]! : rest.replace(/\.md$/, "");
    });
  return [...new Set(names)].sort();
}

describe("Catalog_Build determinism (Req 17.4)", () => {
  it("builds the same file list and contents twice", () => {
    const a = buildCatalogTree({ root: ROOT });
    const b = buildCatalogTree({ root: ROOT });
    expect(a.files.map((file) => file.path)).toEqual(b.files.map((file) => file.path));
    expect(a.files.length).toBeGreaterThan(0);
    for (let i = 0; i < a.files.length; i++) {
      expect(a.files[i]!.content, a.files[i]!.path).toBe(b.files[i]!.content);
    }
  });
});

describe("Catalog_Build plugin sets (Req 15.3, 16.4)", () => {
  it("holds the same Skill names for all agents and the same Subagent names for claude and cursor", () => {
    const files = byPath(buildCatalogTree({ root: ROOT }));
    const catalog = generateCatalog({ templatesDir: join(ROOT, "templates"), agent: "claude" });
    const claudeSkills = namesUnder(files, "claude", "skills");
    const codexSkills = namesUnder(files, "codex", "skills");
    const cursorSkills = namesUnder(files, "cursor", "skills");
    expect(codexSkills).toEqual(claudeSkills);
    expect(cursorSkills).toEqual(claudeSkills);
    expect(claudeSkills).toEqual(catalog.skills.map((skill) => skill.name).sort());
    expect(claudeSkills).toHaveLength(catalog.skills.length);
    const claudeAgents = namesUnder(files, "claude", "agents");
    expect(namesUnder(files, "cursor", "agents")).toEqual(claudeAgents);
    expect(claudeAgents).toEqual(catalog.agents.map((agent) => agent.name).sort());
    expect(claudeAgents).toHaveLength(catalog.agents.length);
    expect([...files.keys()].some((path) => path.startsWith("plugins/codex/agents/"))).toBe(false);
  });

  it("differs between claude and codex only on the invocation lines", () => {
    const files = byPath(buildCatalogTree({ root: ROOT }));
    const catalog = generateCatalog({ templatesDir: join(ROOT, "templates"), agent: "claude" });
    for (const skill of catalog.skills) {
      const claude = files.get(`plugins/claude/skills/${skill.name}/SKILL.md`)!.split("\n");
      const codex = files.get(`plugins/codex/skills/${skill.name}/SKILL.md`)!.split("\n");
      expect(codex.length).toBe(claude.length);
      const differing = claude.map((line, i) => (line === codex[i] ? -1 : i)).filter((i) => i >= 0);
      expect(differing.length, skill.name).toBeGreaterThan(0);
      for (const i of differing) {
        expect(claude[i], skill.name).toContain(`/${PRODUCT.cliName}:${skill.name}`);
        expect(codex[i], skill.name).toContain(`$${skill.name}`);
      }
    }
  });
});

describe("Catalog_Build manifests (Req 14.1, 14.7, 15.1, 15.2, 16.1, 32.6)", () => {
  it("has no CLAUDE.md and a Claude manifest with one server", () => {
    const files = byPath(buildCatalogTree({ root: ROOT }));
    expect(files.has("plugins/claude/CLAUDE.md")).toBe(false);
    const manifest = JSON.parse(files.get("plugins/claude/.claude-plugin/plugin.json")!) as {
      name: string;
      mcpServers: Record<string, { command: string }>;
    };
    expect(manifest.name).toBe(PRODUCT.cliName);
    const servers = Object.keys(manifest.mcpServers);
    expect(servers).toHaveLength(1);
    expect(manifest.mcpServers[servers[0]!]!.command).toBe(`${PRODUCT.cliName}-mcp`);
  });

  it("wires the Codex manifest, both targets and the AGENTS.md block", () => {
    const files = byPath(buildCatalogTree({ root: ROOT }));
    const manifest = JSON.parse(files.get("plugins/codex/.codex-plugin/plugin.json")!) as {
      skills: string;
      mcpServers: string;
    };
    expect(manifest.skills).toBe("./skills/");
    expect(manifest.mcpServers).toBe("./.mcp.json");
    expect([...files.keys()].some((path) => path.startsWith("plugins/codex/skills/"))).toBe(true);
    expect(files.has("plugins/codex/.mcp.json")).toBe(true);

    const agents = files.get("plugins/codex/AGENTS.md")!;
    const start = `<!-- ${PRODUCT.cliName}:parity:start -->`;
    const end = `<!-- ${PRODUCT.cliName}:parity:end -->`;
    expect(agents.split(start).length - 1).toBe(1);
    expect(agents.split(end).length - 1).toBe(1);
    const from = agents.indexOf(start);
    const to = agents.indexOf(end);
    expect(from).toBeGreaterThan(-1);
    expect(to).toBeGreaterThan(from);
    const block = agents.slice(from, to);
    const positions = ["plan", "record", "port", "replay", "fuzz", "gate"].map((command) =>
      block.indexOf(`${PRODUCT.cliName} ${command} --pair`),
    );
    for (const position of positions) expect(position).toBeGreaterThan(-1);
    expect([...positions].sort((a, b) => a - b)).toEqual(positions);
  });

  it("ships the Cursor rule and its one-server mcp.json", () => {
    const files = byPath(buildCatalogTree({ root: ROOT }));
    const rule = files.get(`plugins/cursor/rules/${PRODUCT.cliName}-parity.mdc`);
    expect(rule).toBeDefined();
    const frontMatter = /^---\n([\s\S]*?)\n---\n/.exec(rule!);
    expect(frontMatter).not.toBeNull();
    expect(frontMatter![1]!).toMatch(/^alwaysApply: true$/m);
    const description = /^description: (.+)$/m.exec(frontMatter![1]!);
    expect(description).not.toBeNull();
    expect(description![1]!.trim().length).toBeGreaterThan(0);
    const mcp = JSON.parse(files.get("plugins/cursor/mcp.json")!) as { mcpServers: Record<string, unknown> };
    expect(Object.keys(mcp.mcpServers)).toHaveLength(1);
  });

  it("names every key only by environment variable and rejects a literal value", () => {
    const files = byPath(buildCatalogTree({ root: ROOT }));
    const claude = JSON.parse(files.get("plugins/claude/.claude-plugin/plugin.json")!) as {
      mcpServers: Record<string, { env?: Record<string, string> }>;
    };
    for (const server of Object.values(claude.mcpServers)) {
      for (const value of Object.values(server.env ?? {})) expect(isEnvReference(value)).toBe(true);
    }
    const codex = JSON.parse(files.get("plugins/codex/.mcp.json")!) as {
      mcpServers: Record<string, { env_vars: string[] }>;
    };
    for (const server of Object.values(codex.mcpServers)) {
      expect(Array.isArray(server.env_vars)).toBe(true);
      for (const name of server.env_vars) expect(name).toMatch(/^[A-Z][A-Z0-9_]*$/);
    }
    const cursor = JSON.parse(files.get("plugins/cursor/mcp.json")!) as {
      mcpServers: Record<string, { env?: Record<string, string> }>;
    };
    for (const server of Object.values(cursor.mcpServers)) {
      for (const value of Object.values(server.env ?? {})) expect(isEnvReference(value)).toBe(true);
    }
    expect(isEnvReference("abc123literal")).toBe(false);
    expect(isEnvReference("${SIE_API_KEY:-}")).toBe(true);
    expect(isEnvReference("${env:SIE_API_KEY}")).toBe(true);
  });

  it("holds no confirmed product name when given a test product (Req 23.3)", () => {
    const test: Product = { displayName: "Zzprod", cliName: "zzprod" };
    const build = buildCatalogTree({ root: ROOT, product: test });
    for (const file of build.files) {
      expect(file.path.toLowerCase(), file.path).not.toContain("twinport");
      expect(file.content.toLowerCase(), file.path).not.toContain("twinport");
    }
    expect(build.files.some((file) => file.path === "plugins/cursor/rules/zzprod-parity.mdc")).toBe(true);
  });
});

describe("Catalog_Build writes (Req 17.9)", () => {
  it("writes only changed files, removes a stray file and then writes nothing", () => {
    const temp = tempDir();
    cpSync(join(ROOT, "templates"), join(temp, "templates"), { recursive: true });
    copyFileSync(join(ROOT, "package.json"), join(temp, "package.json"));

    const first = buildCatalogTree({ root: temp });
    const one = writeCatalogTree(temp, first);
    expect(one.written.length).toBe(first.files.length);
    expect(one.removed).toEqual([]);
    expect(one.unchanged).toBe(0);

    writeFileSync(join(temp, "plugins", "codex", "stray.txt"), "stray\n");
    const two = writeCatalogTree(temp, buildCatalogTree({ root: temp }));
    expect(two.removed).toEqual(["plugins/codex/stray.txt"]);
    expect(two.written).toEqual([]);
    expect(two.unchanged).toBe(first.files.length);

    const three = writeCatalogTree(temp, buildCatalogTree({ root: temp }));
    expect(three.written).toEqual([]);
    expect(three.removed).toEqual([]);
    expect(three.unchanged).toBe(first.files.length);
  });
});

describe("Catalog_Build docs page (Req 17.6)", () => {
  it("lists every Skill and Subagent exactly once and prints the counts line", () => {
    const build = buildCatalogTree({ root: ROOT });
    const catalog = generateCatalog({ templatesDir: join(ROOT, "templates"), agent: "claude" });
    expect(build.countsLine).toBe(countsLine(catalog));
    expect(build.skillCount).toBe(catalog.skills.length);
    expect(build.agentCount).toBe(catalog.agents.length);

    const page = byPath(build).get(DOCS_PAGE);
    expect(page).toBeDefined();
    const lines = page!.split("\n");
    expect(lines).toContain(build.countsLine);
    const skillsAt = lines.indexOf("## Skills");
    const agentsAt = lines.indexOf("## Subagents");
    expect(skillsAt).toBeGreaterThan(-1);
    expect(agentsAt).toBeGreaterThan(skillsAt);
    const row = /^\| `[^`]+` \|/;
    expect(lines.slice(skillsAt, agentsAt).filter((line) => row.test(line))).toHaveLength(build.skillCount);
    expect(lines.slice(agentsAt).filter((line) => row.test(line))).toHaveLength(build.agentCount);
  });
});
