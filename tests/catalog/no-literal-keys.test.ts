/**
 * Keys by environment variable name only (task 17.5; Requirements 15.5, 16.2, 32.6).
 *
 * The Plugin_Package manifests, the `.mcp.json` and `mcp.json` files (generated
 * and their templates), and every MCP config snippet in README.md and
 * site/docs-src/** must name each key by environment variable only. A key
 * field holding anything other than an environment variable reference, or any
 * string matching a Secret_Scan key pattern, fails the test. Failure messages
 * give the file and the JSON path or line, never the value.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PATTERN_CHECKS } from "../../scripts/secret-scan.js";
import { isEnvReference } from "../../src/catalog/build.js";

const ROOT = resolve(__dirname, "..", "..");

/** Field names that hold a key or credential. `keywords` and similar do not match. */
const KEY_FIELD = /(api[_-]?key|_key$|^key$|token|secret|password|passwd|authorization|credential)/i;
const ENV_VAR_NAME = /^[A-Z][A-Z0-9_]*$/;
/** A long run of key alphabet characters mixing letters and digits. */
const KEY_LIKE = /^(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{32,}$/;
/** Shell or config env reference forms accepted in non-JSON snippets. */
const SNIPPET_REF = /^(\$[A-Z][A-Z0-9_]*|\$\{(env:)?[A-Z][A-Z0-9_]*(:-)?\})$/;

const PLUGIN_JSON = [
  "plugins/claude/.claude-plugin/plugin.json",
  "plugins/codex/.codex-plugin/plugin.json",
  "plugins/codex/.mcp.json",
  "plugins/cursor/.cursor-plugin/plugin.json",
  "plugins/cursor/mcp.json",
  "templates/plugins/claude/.claude-plugin/plugin.json",
  "templates/plugins/codex/.codex-plugin/plugin.json",
  "templates/plugins/codex/.mcp.json",
  "templates/plugins/cursor/.cursor-plugin/plugin.json",
  "templates/plugins/cursor/mcp.json",
];

/** Checks one parsed config; returns `<jsonPath>: <reason>` lines with no value text. */
export function literalKeyProblems(value: unknown, path = "$", parentKey = ""): string[] {
  const out: string[] = [];
  if (Array.isArray(value)) {
    value.forEach((v, i) => {
      if (parentKey === "env_vars" && (typeof v !== "string" || !ENV_VAR_NAME.test(v))) out.push(`${path}[${i}]: env_vars item is not a variable name`);
      out.push(...literalKeyProblems(v, `${path}[${i}]`, parentKey));
    });
    return out;
  }
  if (value !== null && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) {
      const p = `${path}.${k}`;
      if (typeof v === "string" && (parentKey === "env" || parentKey === "headers" || KEY_FIELD.test(k)) && !isEnvReference(v)) {
        out.push(`${p}: key field holds a literal value, not an environment variable reference`);
      }
      out.push(...literalKeyProblems(v, p, k));
    }
    return out;
  }
  if (typeof value === "string") {
    for (const c of PATTERN_CHECKS) if (c.js.test(value)) out.push(`${path}: matches Secret_Scan ${c.name}`);
    if (KEY_LIKE.test(value)) out.push(`${path}: key-like literal`);
  }
  return out;
}

/** Fenced code blocks that are MCP config snippets (JSON `mcpServers` or Codex TOML `mcp_servers`). */
export function mcpSnippets(md: string): { lang: string; body: string; line: number }[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const out: { lang: string; body: string; line: number }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = /^\s*(```+|~~~+)\s*([\w-]*)/.exec(lines[i]!);
    if (!open) continue;
    const fence = open[1]!;
    const start = i;
    let j = i + 1;
    while (j < lines.length && !lines[j]!.trim().startsWith(fence)) j++;
    const body = lines.slice(start + 1, j).join("\n");
    if (/mcpServers|mcp_servers/.test(body)) out.push({ lang: open[2]!.toLowerCase(), body, line: start + 2 });
    i = j;
  }
  return out;
}

/** Checks one snippet; JSON is parsed, other languages are checked line by line. */
export function snippetProblems(s: { lang: string; body: string; line: number }): string[] {
  if (s.lang === "json" || s.lang === "jsonc" || (s.lang === "" && s.body.trimStart().startsWith("{"))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(s.body);
    } catch {
      return [`line ${s.line}: JSON snippet does not parse`];
    }
    return literalKeyProblems(parsed);
  }
  const out: string[] = [];
  s.body.split("\n").forEach((text, i) => {
    const line = s.line + i;
    for (const c of PATTERN_CHECKS) if (c.js.test(text)) out.push(`line ${line}: matches Secret_Scan ${c.name}`);
    // KEY = "value" (TOML) or KEY=value (shell/env) where KEY names a key.
    for (const m of text.matchAll(/([A-Za-z_][\w-]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s,}\]]+))/g)) {
      if (!KEY_FIELD.test(m[1]!)) continue;
      const v = m[3] ?? m[4] ?? m[5] ?? "";
      if (!SNIPPET_REF.test(v)) out.push(`line ${line}: ${m[1]} holds a literal value, not an environment variable reference`);
    }
  });
  return out;
}

function markdownFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...markdownFiles(p));
    else if (name.endsWith(".md")) out.push(p);
  }
  return out;
}

describe("Plugin manifests and MCP configs name keys by variable only (Req 15.5, 32.6)", () => {
  for (const rel of PLUGIN_JSON) {
    it(rel, () => {
      const parsed = JSON.parse(readFileSync(join(ROOT, rel), "utf8")) as unknown;
      expect(literalKeyProblems(parsed)).toEqual([]);
    });
  }
});

describe("MCP config snippets in README and Docs_Site name keys by variable only (Req 16.2, 32.6)", () => {
  const files = [join(ROOT, "README.md"), ...markdownFiles(join(ROOT, "site", "docs-src"))].filter((f) => existsSync(f));

  it("every MCP snippet parses (JSON) and holds no literal key value", () => {
    const problems: string[] = [];
    for (const f of files) {
      for (const s of mcpSnippets(readFileSync(f, "utf8"))) {
        for (const p of snippetProblems(s)) problems.push(`${relative(ROOT, f)}: ${p}`);
      }
    }
    expect(problems).toEqual([]);
  });
});

describe("the literal-key detector", () => {
  const fakeKey = ["fw", "_", "A1b2C3d4E5f6G7h8I9j0K1l2"].join("");

  it("accepts environment variable references and names", () => {
    expect(
      literalKeyProblems({
        keywords: ["porting", "mcp"],
        mcpServers: { t: { command: "twinport-mcp", args: [], env: { SIE_API_KEY: "${env:SIE_API_KEY}", B: "${B:-}" }, env_vars: ["SIE_API_KEY"] } },
      }),
    ).toEqual([]);
  });

  it("rejects a literal in env, a key-named field, an env_vars value and a pattern match in args", () => {
    const problems = literalKeyProblems({
      mcpServers: {
        t: {
          command: "twinport-mcp",
          args: [`--key=${fakeKey}`],
          env: { SIE_API_KEY: "abc" },
          env_vars: ["not a name"],
          headers: { Authorization: "Bearer x" },
          apiKey: "plain",
        },
      },
    });
    expect(problems).toEqual(
      expect.arrayContaining([
        "$.mcpServers.t.args[0]: matches Secret_Scan pattern fw_",
        "$.mcpServers.t.env.SIE_API_KEY: key field holds a literal value, not an environment variable reference",
        "$.mcpServers.t.env_vars[0]: env_vars item is not a variable name",
        "$.mcpServers.t.headers.Authorization: key field holds a literal value, not an environment variable reference",
        "$.mcpServers.t.apiKey: key field holds a literal value, not an environment variable reference",
      ]),
    );
    expect(problems.join("\n")).not.toContain(fakeKey);
  });

  it("finds JSON and TOML MCP snippets and flags literal values in them", () => {
    const md = [
      "# Install",
      "```json",
      '{ "mcpServers": { "t": { "command": "twinport-mcp", "env": { "SIE_API_KEY": "literal" } } } }',
      "```",
      "```toml",
      "[mcp_servers.twinport]",
      'command = "twinport-mcp"',
      'env = { SIE_API_KEY = "literal" }',
      "```",
      "```toml",
      "[mcp_servers.twinport]",
      'env_vars = ["SIE_API_KEY"]',
      "```",
      "```sh",
      "export SIE_API_KEY=whatever",
      "```",
    ].join("\n");
    const snippets = mcpSnippets(md);
    expect(snippets.map((s) => s.lang)).toEqual(["json", "toml", "toml"]);
    expect(snippetProblems(snippets[0]!)).toHaveLength(1);
    expect(snippetProblems(snippets[1]!)).toEqual(["line 8: SIE_API_KEY holds a literal value, not an environment variable reference"]);
    expect(snippetProblems(snippets[2]!)).toEqual([]);
    expect(snippetProblems({ lang: "json", body: "{ nope", line: 3 })).toEqual(["line 3: JSON snippet does not parse"]);
  });
});
