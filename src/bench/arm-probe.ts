/**
 * Arm configuration probe (task 23.3; Requirements 20.2, 20.8).
 *
 * Asks the Coding_Agent itself what an arm loads. `codex debug prompt-input`
 * renders the model-visible input of a new session for a given CODEX_HOME and
 * working directory without calling the model. From it the probe reads:
 *
 *   - every Skill in the `<skills_instructions>` list, with the root it was
 *     loaded from (system, user, project or a plugin) and the SHA-256 of its
 *     SKILL.md;
 *   - every MCP server namespace in the `<tools>` list (`mcp__<server>...`);
 *   - every plugin whose skill root sits in the arm's plugin cache.
 *
 * Entries carry fingerprint "loaded:..." so they never collide with the
 * static config entries of `inspectArm`. Language-neutral and free of
 * Task_Set ids, repo URLs and source file names (Requirement 38.9).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { ArmEntry } from "./arm-check.js";
import type { CodexCommand } from "./codex-driver.js";
import { fileDigest, isInside } from "./held-out.js";

export const PROBE_PROMPT = "arm configuration probe";
export const PROBE_TIMEOUT_MS = 180_000;

interface PromptItem {
  content?: { text?: unknown }[];
}

/** Text blocks of a `codex debug prompt-input` JSON document. */
export function promptTexts(json: string): string[] {
  const items = JSON.parse(json) as unknown;
  if (!Array.isArray(items)) throw new Error("prompt-input output is not a JSON array");
  const out: string[] = [];
  for (const item of items as PromptItem[]) {
    for (const c of item?.content ?? []) if (typeof c?.text === "string") out.push(c.text);
  }
  return out;
}

const norm = (p: string) => resolve(p.replace(/\//g, sep));

/** Label of a skill root: plugin id, system, project or user. */
export function rootLabel(root: string, codexHome: string, projectDir: string): { scope: ArmEntry["scope"]; label: string } {
  const r = norm(root);
  const cache = join(norm(codexHome), "plugins", "cache");
  if (isInside(cache, r) && r !== cache) {
    const parts = r.slice(cache.length + 1).split(sep);
    if (parts.length >= 2) return { scope: "user", label: `plugin:${parts[1]}@${parts[0]}` };
  }
  if (isInside(join(norm(codexHome), "skills", ".system"), r)) return { scope: "user", label: "system" };
  if (isInside(norm(projectDir), r)) return { scope: "project", label: "project" };
  return { scope: "user", label: "user" };
}

/**
 * Parses the model-visible input into loaded entries. `codexHome` and
 * `projectDir` place each skill root.
 */
export function parsePromptInput(json: string, codexHome: string, projectDir: string): ArmEntry[] {
  const entries = new Map<string, ArmEntry>();
  const put = (e: ArmEntry) => entries.set(JSON.stringify([e.scope, e.kind, e.name, e.fingerprint]), e);
  for (const text of promptTexts(json)) {
    if (text.includes("<skills_instructions>")) {
      const roots = new Map<string, string>();
      for (const m of text.matchAll(/^- `(r\d+)` = `([^`]+)`\s*$/gm)) roots.set(m[1]!, m[2]!);
      for (const m of text.matchAll(/^- (\S+?): .*\(file: (r\d+)\/([^)]+)\)\s*$/gm)) {
        const root = roots.get(m[2]!);
        if (root === undefined) throw new Error(`skill ${m[1]} names unknown root ${m[2]}`);
        const { scope, label } = rootLabel(root, codexHome, projectDir);
        const file = join(norm(root), m[3]!.replace(/\//g, sep));
        const digest = existsSync(file) ? fileDigest(readFileSync(file)) : "missing";
        put({ scope, kind: "skill", name: m[1]!.trim(), fingerprint: `loaded:${label}:${digest}` });
        if (label.startsWith("plugin:")) put({ scope: "user", kind: "plugin", name: label.slice("plugin:".length), fingerprint: "loaded" });
      }
    }
    if (text.includes("<tools>")) {
      for (const m of text.matchAll(/^- mcp__([a-zA-Z0-9_-]+?)(?:__[^\s:]*)?(?::|\s*$)/gm)) {
        put({ scope: "user", kind: "mcp", name: m[1]!, fingerprint: "loaded" });
      }
    }
  }
  return [...entries.values()];
}

export interface ProbeOptions {
  codex: CodexCommand;
  codexHome: string;
  /** Working directory of the probe: the task snapshot. */
  cwd: string;
  /** Child environment (the same one the run gets). */
  env: NodeJS.ProcessEnv;
  timeoutMs?: number;
}

/** Runs `codex debug prompt-input` for an arm and parses what it loads. Throws when Codex fails. */
export function probeArm(o: ProbeOptions): ArmEntry[] {
  const r = spawnSync(o.codex.command, [...o.codex.prefixArgs, "debug", "prompt-input", PROBE_PROMPT], {
    cwd: o.cwd, env: o.env, encoding: "utf8", windowsHide: true, timeout: o.timeoutMs ?? PROBE_TIMEOUT_MS,
    stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024,
  });
  if (r.status !== 0 || typeof r.stdout !== "string") throw new Error(`codex debug prompt-input failed (exit ${r.status ?? r.error?.message})`);
  return parsePromptInput(r.stdout, o.codexHome, o.cwd);
}

/** Skill name from a SKILL.md front matter, else the directory name. */
function skillName(file: string, dir: string): string {
  const m = /^---\s*\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(file, "utf8"));
  const name = m ? /^name:\s*["']?([^"'\r\n]+?)["']?\s*$/m.exec(m[1]!)?.[1] : undefined;
  return name ?? dir;
}

/**
 * Loaded entries the Toolkit's plugin adds: the plugin, its MCP server and
 * one Skill per `skills/<dir>/SKILL.md` of the plugin directory.
 */
export function toolkitLoadedEntries(pluginDir: string, pluginId: string, mcpName: string): ArmEntry[] {
  const skillsDir = join(pluginDir, "skills");
  const skills: ArmEntry[] = existsSync(skillsDir)
    ? readdirSync(skillsDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && existsSync(join(skillsDir, d.name, "SKILL.md")))
      .map((d) => {
        const file = join(skillsDir, d.name, "SKILL.md");
        return { scope: "user", kind: "skill", name: `${pluginId.split("@")[0]}:${skillName(file, d.name)}`, fingerprint: `loaded:plugin:${pluginId}:${fileDigest(readFileSync(file))}` } satisfies ArmEntry;
      })
    : [];
  return [
    { scope: "user", kind: "plugin", name: pluginId, fingerprint: "loaded" },
    { scope: "user", kind: "mcp", name: mcpName, fingerprint: "loaded" },
    ...skills,
  ];
}
