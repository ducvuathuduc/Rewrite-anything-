import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { fileDigest } from "./held-out.js";

export interface ArmEntry {
  scope: "project" | "user";
  kind: "plugin" | "skill" | "mcp";
  name: string;
  fingerprint?: string;
}

const entryKey = (e: ArmEntry) => JSON.stringify([e.scope, e.kind, e.name, e.fingerprint ?? ""]);
const describe = (e: ArmEntry) => `${e.scope} ${e.kind} ${e.name}`;

export function armDifferences(
  baseline: readonly ArmEntry[],
  toolkit: readonly ArmEntry[],
  additions: readonly ArmEntry[],
  toolkitSkills: readonly ArmEntry[] = [],
): string[] {
  const expected = new Map([...baseline, ...additions].map((entry) => [entryKey(entry), entry]));
  const actual = new Map(toolkit.map((entry) => [entryKey(entry), entry]));
  const additionsNames = new Set(additions.map((entry) => entry.name));
  const digestOf = (fingerprint: string | undefined) => fingerprint?.split(":").at(-1) ?? "";
  const toolkitSkillDigests = new Set(toolkitSkills.map((skill) => digestOf(skill.fingerprint)).filter((d) => d !== ""));
  return [
    ...baseline.filter((e) => additionsNames.has(e.name) || e.name.startsWith("twinport@") || e.name.startsWith("twinport:")
      || (e.kind === "skill" && (toolkitSkills.some((skill) => skill.name === e.name && skill.fingerprint === e.fingerprint)
        || toolkitSkillDigests.has(digestOf(e.fingerprint)))))
      .map((e) => `Baseline loads Toolkit component: ${describe(e)}`),
    ...[...expected].filter(([key]) => !actual.has(key)).map(([, e]) => `Toolkit missing ${describe(e)}`),
    ...[...actual].filter(([key]) => !expected.has(key)).map(([, e]) => `Toolkit adds ${describe(e)}`),
  ];
}

function configEntries(file: string, scope: ArmEntry["scope"]): ArmEntry[] {
  if (!existsSync(file)) return [];
  const entries: ArmEntry[] = [];
  let active: ArmEntry | undefined;
  let enabled = true;
  let body: string[] = [];
  const finish = () => {
    if (active && enabled) entries.push(scope === "project" ? { ...active, fingerprint: fileDigest(body.join("\n")) } : active);
    active = undefined;
    enabled = true;
    body = [];
  };
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const header = /^\s*\[\s*(plugins|mcp_servers)\s*\.\s*(?:"([^"]+)"|'([^']+)'|([\w-]+))\s*\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      finish();
      active = { scope, kind: header[1] === "plugins" ? "plugin" : "mcp", name: header[2] ?? header[3] ?? header[4] };
    } else if (/^\s*\[/.test(line)) {
      finish();
      if (/^\s*\[\s*\[?\s*["']?(?:plugins|mcp_servers)\b/.test(line)) {
        throw new Error(`unsupported plugin or MCP section in ${file}`);
      }
    } else if (/^\s*["']?(?:plugins|mcp_servers)["']?\s*(?:=|\.)/.test(line)) {
      throw new Error(`unsupported plugin or MCP entry in ${file}`);
    } else if (active && line.trim() !== "" && !line.trim().startsWith("#")) {
      if (/^\s*enabled\s*=\s*false\s*(?:#.*)?$/.test(line)) enabled = false;
      body.push(line.trim());
    }
  }
  finish();
  return entries;
}

export function skillsAt(root: string, scope: ArmEntry["scope"]): ArmEntry[] {
  if (!existsSync(root)) return [];
  const names = readdirSync(root, { withFileTypes: true });
  return names.filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && existsSync(join(root, entry.name, "SKILL.md")))
    .map(({ name }) => ({ scope, kind: "skill", name, fingerprint: fileDigest(readFileSync(join(root, name, "SKILL.md"))) }));
}

function jsonMcpEntries(file: string): ArmEntry[] {
  if (!existsSync(file)) return [];
  const servers = (JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, unknown> }).mcpServers;
  return Object.entries(servers ?? {}).map(([name, definition]) => ({
    scope: "project", kind: "mcp", name, fingerprint: fileDigest(JSON.stringify(definition)),
  }));
}

export function inspectArm(snapshot: string, codexHome: string, userHome: string = homedir()): ArmEntry[] {
  return [
    ...configEntries(join(snapshot, ".codex", "config.toml"), "project"),
    ...configEntries(join(codexHome, "config.toml"), "user"),
    ...jsonMcpEntries(join(snapshot, ".mcp.json")),
    ...skillsAt(join(snapshot, ".codex", "skills"), "project"),
    ...skillsAt(join(snapshot, ".agents", "skills"), "project"),
    ...skillsAt(join(codexHome, "skills"), "user"),
    ...skillsAt(join(userHome, ".agents", "skills"), "user"),
  ].sort((a, b) => entryKey(a).localeCompare(entryKey(b)));
}
