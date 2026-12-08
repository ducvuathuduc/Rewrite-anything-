// Catalog_Build (task 17.2; Requirements 14.1, 14.2, 14.3, 14.7, 15.1, 15.2,
// 15.3, 15.5, 16.1, 16.4, 17.6, 17.9, 32.6).
//
// Renders the three Plugin_Packages from one Catalog plus the plugin shells,
// and the Docs_Site Skills and agents page. Everything is rendered and checked
// in memory first, so a failure writes nothing. `writeCatalogTree` then writes
// only changed bytes and removes files the build no longer produces, but only
// under the three plugin directories.

import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { hostname, userInfo } from "node:os";
import { dirname, join, resolve } from "node:path";
import { PRODUCT, type Product } from "../product.js";
import {
  AGENT_TARGETS,
  type AgentTarget,
  type Catalog,
  CatalogRenderError,
  countsLine,
  generateCatalog,
} from "./generator.js";
import { renderShells } from "./plugin-shells.js";

/** Output directories of the three Plugin_Packages, relative to the repo root. */
export const PLUGIN_DIRS = {
  claude: "plugins/claude",
  codex: "plugins/codex",
  cursor: "plugins/cursor",
} as const;

/** The Docs_Site Skills and agents page (Requirement 17.6). */
export const DOCS_PAGE = "site/docs-src/skills-and-agents.md";

export interface BuiltFile {
  /** Path relative to the repo root, `/`-separated. */
  path: string;
  content: string;
}

export interface CatalogBuild {
  /** Every output file, sorted by path in code-unit order. */
  files: BuiltFile[];
  skillCount: number;
  agentCount: number;
  countsLine: string;
  /** File count per plugin directory, keyed by `PLUGIN_DIRS` value. */
  perDir: Record<string, number>;
}

/** A file held in memory together with the template that produced it. */
interface DraftFile extends BuiltFile {
  template: string;
}

const ENV_REFERENCE = /^\$\{(env:)?[A-Z][A-Z0-9_]*(:-)?\}$/;
const ENV_VAR_NAME = /^[A-Z][A-Z0-9_]*$/;

/** True when `value` names an environment variable, never a literal key (Requirement 32.6). */
export function isEnvReference(value: string): boolean {
  return ENV_REFERENCE.test(value);
}

function readVersion(root: string): string {
  const file = join(root, "package.json");
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? "read error";
    throw new CatalogRenderError("package.json", "version", `cannot read the file (${code})`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (err) {
    throw new CatalogRenderError("package.json", "version", `does not parse as JSON (${(err as Error).message})`);
  }
  const version = (parsed as { version?: unknown } | null)?.version;
  if (typeof version !== "string" || version === "") {
    throw new CatalogRenderError("package.json", "version", "missing or empty");
  }
  return version;
}

/** One table row per Skill and per Subagent (Requirement 17.6). */
function renderDocsPage(catalog: Catalog, product: Product): string {
  const plugin = product.cliName;
  const cell = (text: string): string => text.replace(/\|/g, "\\|");
  const pairCell = (pair: string | null): string => (pair === null ? "all pairs" : `\`${pair}\``);
  const lines: string[] = [
    "# Skills and agents",
    "",
    countsLine(catalog),
    "",
    "Every Skill and Subagent below is generated from the same templates for Claude Code, Codex and Cursor.",
    "",
    "## Skills",
    "",
    "| Name | Description | Language pair | Claude Code | Codex | Cursor |",
    "| --- | --- | --- | --- | --- | --- |",
  ];
  for (const skill of catalog.skills) {
    lines.push(
      `| \`${skill.name}\` | ${cell(skill.description)} | ${pairCell(skill.pair)} | \`/${plugin}:${skill.name}\` | \`$${skill.name}\` | \`/${skill.name}\` |`,
    );
  }
  lines.push(
    "",
    "## Subagents",
    "",
    "| Name | Description | Language pair | Claude Code | Codex | Cursor |",
    "| --- | --- | --- | --- | --- | --- |",
  );
  for (const agent of catalog.agents) {
    lines.push(
      `| \`${agent.name}\` | ${cell(agent.description)} | all pairs | \`${plugin}:${agent.name}\` | Skills only in the Codex plugin | \`${agent.name}\` |`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function sameNames(kind: "Skill" | "Subagent", left: Catalog, right: Catalog, rightName: string): void {
  const a = kind === "Skill" ? left.skills : left.agents;
  const b = kind === "Skill" ? right.skills : right.agents;
  const names = new Set(b.map((entry) => entry.name));
  for (const entry of a) {
    if (!names.has(entry.name)) {
      throw new CatalogRenderError(entry.template, "name", `the ${kind} "${entry.name}" is missing from the ${rightName} plugin`);
    }
  }
  const back = new Set(a.map((entry) => entry.name));
  for (const entry of b) {
    if (!back.has(entry.name)) {
      throw new CatalogRenderError(entry.template, "name", `the ${kind} "${entry.name}" is missing from the claude plugin`);
    }
  }
  if (a.length !== b.length) {
    throw new CatalogRenderError(
      a[0]?.template ?? "templates",
      "count",
      `the claude plugin has ${a.length} ${kind}s and the ${rightName} plugin has ${b.length}`,
    );
  }
}

function parseJsonObject(file: DraftFile, parameter: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(file.content);
  } catch (err) {
    throw new CatalogRenderError(file.template, parameter, `does not parse as JSON (${(err as Error).message})`);
  }
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new CatalogRenderError(file.template, parameter, "must be a JSON object");
  }
  return value as Record<string, unknown>;
}

/** The server entries of a config, asserting that there is exactly one. */
function serversOf(manifest: Record<string, unknown>, file: DraftFile): Record<string, Record<string, unknown>> {
  const value = manifest.mcpServers;
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new CatalogRenderError(file.template, "mcpServers", "must be an object of server entries");
  }
  const entries = value as Record<string, unknown>;
  const names = Object.keys(entries);
  if (names.length !== 1) {
    throw new CatalogRenderError(file.template, "mcpServers", `must define exactly one server, found ${names.length}`);
  }
  const out: Record<string, Record<string, unknown>> = {};
  for (const name of names) {
    const entry = entries[name];
    if (entry === null || typeof entry !== "object" || Array.isArray(entry)) {
      throw new CatalogRenderError(file.template, `mcpServers.${name}`, "must be an object");
    }
    out[name] = entry as Record<string, unknown>;
  }
  return out;
}

/** A server starts the MCP_Server by command name, and keys are env-var references only. */
function checkServer(file: DraftFile, name: string, entry: Record<string, unknown>, mcpCommand: string): void {
  const where = `mcpServers.${name}`;
  const command = entry.command;
  if (typeof command !== "string" || command !== mcpCommand) {
    throw new CatalogRenderError(file.template, `${where}.command`, `must be "${mcpCommand}"`);
  }
  if (/[\\/]/.test(command)) {
    throw new CatalogRenderError(file.template, `${where}.command`, "must be a command name with no path separator");
  }
  const env = entry.env;
  if (env !== undefined) {
    if (env === null || typeof env !== "object" || Array.isArray(env)) {
      throw new CatalogRenderError(file.template, `${where}.env`, "must be an object of environment variable references");
    }
    for (const [key, value] of Object.entries(env as Record<string, unknown>)) {
      if (typeof value !== "string" || !isEnvReference(value)) {
        throw new CatalogRenderError(file.template, `${where}.env.${key}`, "must be an environment variable reference, not a value");
      }
    }
  }
  const envVars = entry.env_vars;
  if (envVars !== undefined) {
    if (!Array.isArray(envVars)) {
      throw new CatalogRenderError(file.template, `${where}.env_vars`, "must be an array of environment variable names");
    }
    for (const item of envVars) {
      if (typeof item !== "string" || !ENV_VAR_NAME.test(item)) {
        throw new CatalogRenderError(file.template, `${where}.env_vars`, "must hold environment variable names only");
      }
    }
  }
}

function localNames(): string[] {
  const values: string[] = [];
  try {
    values.push(userInfo().username);
  } catch {
    // no user name available
  }
  try {
    values.push(hostname());
  } catch {
    // no host name available
  }
  return values.filter((value) => value.length >= 3);
}

/** Deterministic output checks (Requirement 17.4): LF, one final newline, no local path. */
function checkDraft(file: DraftFile, forbidden: readonly string[]): void {
  if (file.content.includes("\r")) {
    throw new CatalogRenderError(file.template, "output", "contains a CR byte");
  }
  if (!file.content.endsWith("\n") || file.content.endsWith("\n\n")) {
    throw new CatalogRenderError(file.template, "output", "must end with exactly one newline");
  }
  if (/[A-Za-z]:\\|\/(?:Users|home)\//.test(file.content)) {
    throw new CatalogRenderError(file.template, "output", "holds an absolute path");
  }
  const lower = file.content.toLowerCase();
  for (const value of forbidden) {
    if (lower.includes(value.toLowerCase())) {
      throw new CatalogRenderError(file.template, "output", "holds a local path, user name or machine name");
    }
  }
}

/**
 * Renders the whole output tree in memory. Throws `CatalogRenderError` before
 * any file is written when a render, a name set or a manifest check fails.
 */
export function buildCatalogTree(opts: { root: string; product?: Product; version?: string }): CatalogBuild {
  const root = resolve(opts.root);
  const product = opts.product ?? PRODUCT;
  const version = opts.version ?? readVersion(root);
  const templatesDir = join(root, "templates");
  const mcpCommand = `${product.cliName}-mcp`;

  const catalogs = {} as Record<AgentTarget, Catalog>;
  const shells = {} as Record<AgentTarget, ReturnType<typeof renderShells>>;
  for (const agent of AGENT_TARGETS) {
    catalogs[agent] = generateCatalog({ templatesDir, agent, product });
    shells[agent] = renderShells(agent, { templatesDir, product, version });
  }

  sameNames("Skill", catalogs.claude, catalogs.codex, "codex");
  sameNames("Skill", catalogs.claude, catalogs.cursor, "cursor");
  sameNames("Subagent", catalogs.claude, catalogs.cursor, "cursor");

  const drafts: DraftFile[] = [];
  for (const agent of AGENT_TARGETS) {
    const dir = PLUGIN_DIRS[agent];
    for (const shell of shells[agent]) drafts.push({ path: `${dir}/${shell.path}`, content: shell.content, template: shell.template });
    for (const entry of catalogs[agent].skills) drafts.push({ path: `${dir}/${entry.path}`, content: entry.content, template: entry.template });
    if (agent !== "codex") {
      for (const entry of catalogs[agent].agents) drafts.push({ path: `${dir}/${entry.path}`, content: entry.content, template: entry.template });
    }
  }

  const byPath = new Map<string, DraftFile>();
  for (const draft of drafts) {
    const seen = byPath.get(draft.path);
    if (seen) {
      throw new CatalogRenderError(draft.template, "path", `the output path ${draft.path} is also produced by ${seen.template}`);
    }
    byPath.set(draft.path, draft);
  }

  const claudeMd = byPath.get(`${PLUGIN_DIRS.claude}/CLAUDE.md`);
  if (claudeMd) {
    throw new CatalogRenderError(claudeMd.template, "path", "the Claude Code plugin must not contain a CLAUDE.md");
  }

  const codexManifestFile = byPath.get(`${PLUGIN_DIRS.codex}/.codex-plugin/plugin.json`);
  if (!codexManifestFile) {
    throw new CatalogRenderError("templates/plugins/codex/.codex-plugin/plugin.json", "manifest", "the Codex plugin manifest is missing");
  }
  const codexManifest = parseJsonObject(codexManifestFile, "manifest");
  if (codexManifest.skills !== "./skills/") {
    throw new CatalogRenderError(codexManifestFile.template, "skills", 'must be "./skills/"');
  }
  if (codexManifest.mcpServers !== "./.mcp.json") {
    throw new CatalogRenderError(codexManifestFile.template, "mcpServers", 'must be "./.mcp.json"');
  }
  if (!drafts.some((draft) => draft.path.startsWith(`${PLUGIN_DIRS.codex}/skills/`))) {
    throw new CatalogRenderError(codexManifestFile.template, "skills", 'the target "./skills/" holds no Skill');
  }
  const codexMcpFile = byPath.get(`${PLUGIN_DIRS.codex}/.mcp.json`);
  if (!codexMcpFile) {
    throw new CatalogRenderError(codexManifestFile.template, "mcpServers", 'the target "./.mcp.json" does not exist');
  }

  const claudeManifestFile = byPath.get(`${PLUGIN_DIRS.claude}/.claude-plugin/plugin.json`);
  if (!claudeManifestFile) {
    throw new CatalogRenderError("templates/plugins/claude/.claude-plugin/plugin.json", "manifest", "the Claude Code plugin manifest is missing");
  }
  for (const [name, entry] of Object.entries(serversOf(parseJsonObject(claudeManifestFile, "manifest"), claudeManifestFile))) {
    checkServer(claudeManifestFile, name, entry, mcpCommand);
  }
  for (const [name, entry] of Object.entries(serversOf(parseJsonObject(codexMcpFile, "mcpServers"), codexMcpFile))) {
    checkServer(codexMcpFile, name, entry, mcpCommand);
  }
  const cursorMcpFile = byPath.get(`${PLUGIN_DIRS.cursor}/mcp.json`);
  if (!cursorMcpFile) {
    throw new CatalogRenderError("templates/plugins/cursor/mcp.json", "mcpServers", "the Cursor MCP config is missing");
  }
  for (const [name, entry] of Object.entries(serversOf(parseJsonObject(cursorMcpFile, "mcpServers"), cursorMcpFile))) {
    checkServer(cursorMcpFile, name, entry, mcpCommand);
  }

  const docs: DraftFile = { path: DOCS_PAGE, content: renderDocsPage(catalogs.claude, product), template: DOCS_PAGE };
  const all = [...drafts, docs];
  const forbidden = [root, ...localNames()].filter((value) => value.length >= 3);
  for (const file of all) checkDraft(file, forbidden);

  const files: BuiltFile[] = all
    .map((file) => ({ path: file.path, content: file.content }))
    .sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  const perDir: Record<string, number> = {};
  for (const dir of Object.values(PLUGIN_DIRS)) perDir[dir] = 0;
  for (const file of files) {
    for (const dir of Object.values(PLUGIN_DIRS)) {
      if (file.path.startsWith(`${dir}/`)) perDir[dir] = (perDir[dir] ?? 0) + 1;
    }
  }

  return {
    files,
    skillCount: catalogs.claude.skills.length,
    agentCount: catalogs.claude.agents.length,
    countsLine: countsLine(catalogs.claude),
    perDir,
  };
}

function listFilesUnder(absDir: string, rel: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const childRel = rel === "" ? entry.name : `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFilesUnder(join(absDir, entry.name), childRel));
    else out.push(childRel);
  }
  return out;
}

function pruneEmptyDirs(absDir: string): void {
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const child = join(absDir, entry.name);
    pruneEmptyDirs(child);
    if (readdirSync(child).length === 0) rmSync(child, { recursive: true, force: true });
  }
}

/**
 * Writes the tree under `root`. Call only after `buildCatalogTree` returned.
 * Writes a file only when its bytes differ, deletes files the build does not
 * produce under the three plugin directories, and removes empty directories.
 */
export function writeCatalogTree(
  root: string,
  build: CatalogBuild,
): { written: string[]; removed: string[]; unchanged: number } {
  const rootDir = resolve(root);
  const written: string[] = [];
  const removed: string[] = [];
  let unchanged = 0;

  for (const file of build.files) {
    const abs = join(rootDir, ...file.path.split("/"));
    if (existsSync(abs) && readFileSync(abs, "utf8") === file.content) {
      unchanged++;
      continue;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, file.content, "utf8");
    written.push(file.path);
  }

  const produced = new Set(build.files.map((file) => file.path));
  for (const dir of Object.values(PLUGIN_DIRS)) {
    const absDir = join(rootDir, ...dir.split("/"));
    if (!existsSync(absDir)) continue;
    for (const rel of listFilesUnder(absDir, "")) {
      const path = `${dir}/${rel}`;
      if (produced.has(path)) continue;
      rmSync(join(absDir, ...rel.split("/")));
      removed.push(path);
    }
    pruneEmptyDirs(absDir);
  }

  return { written: written.sort(), removed: removed.sort(), unchanged };
}
