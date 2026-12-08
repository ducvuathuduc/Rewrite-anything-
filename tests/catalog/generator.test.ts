import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir, hostname, userInfo } from "node:os";
import { join, relative, sep } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_TARGETS,
  CatalogRenderError,
  DEFAULT_TEMPLATES_DIR,
  GATE_RULE_TEMPLATE,
  MAX_DESCRIPTION,
  NAME_PATTERN,
  countsLine,
  generateCatalog,
  renderTemplate,
  runGenerator,
  writeCatalog,
  type GeneratorIo,
} from "../../src/catalog/generator.js";
import { CATALOG_PAIRS, PORT_SKILL, ROLES, TASK_KINDS } from "../../src/catalog/task-kinds.js";
import type { Product } from "../../src/product.js";
import { findBanned } from "../../scripts/lib/banned-words.js";
import { EM_DASH, splitBodyParagraphs } from "../../scripts/lib/style-check.js";

const temps: string[] = [];
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "catalog-"));
  temps.push(d);
  return d;
}
afterEach(() => {
  while (temps.length) rmSync(temps.pop()!, { recursive: true, force: true });
});

function listFiles(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out.push(relative(root, p).split(sep).join("/"));
    }
  };
  walk(root);
  return out.sort();
}

function capture(argv: string[]): { code: number; out: string; err: string } {
  let out = "";
  let err = "";
  const io: GeneratorIo = { out: (t) => (out += t), err: (t) => (err += t) };
  return { code: runGenerator(argv, io), out, err };
}

describe("Catalog_Generator determinism (Req 17.4)", () => {
  it.each(AGENT_TARGETS)("renders byte-identical files twice into two temp dirs for %s", (agent) => {
    const a = tempDir();
    const b = tempDir();
    expect(capture(["--out", a, "--agent", agent]).code).toBe(0);
    expect(capture(["--out", b, "--agent", agent]).code).toBe(0);
    const filesA = listFiles(a);
    expect(filesA).toEqual(listFiles(b));
    expect(filesA.length).toBe(9 * CATALOG_PAIRS.length + 1 + ROLES.length);
    const forbidden = [a, b, process.cwd(), DEFAULT_TEMPLATES_DIR, userInfo().username, hostname()]
      .filter((v) => v.length >= 3)
      .map((v) => v.toLowerCase());
    for (const f of filesA) {
      const bytesA = readFileSync(join(a, f));
      expect(bytesA.equals(readFileSync(join(b, f))), f).toBe(true);
      const text = bytesA.toString("utf8");
      expect(text.includes("\r"), f).toBe(false);
      expect(text.endsWith("\n") && !text.endsWith("\n\n"), f).toBe(true);
      for (const v of forbidden) expect(text.toLowerCase().includes(v), `${f} holds ${v}`).toBe(false);
    }
  });
});

describe("Catalog counts (Req 14.5, 17.1, 17.2, 17.3)", () => {
  it("renders 9 Skills per pair plus port, and 6 Subagents, and prints the counts", () => {
    const catalog = generateCatalog();
    expect(TASK_KINDS).toHaveLength(9);
    expect(ROLES.map((r) => r.slug)).toEqual([
      "planner",
      "recorder",
      "porter",
      "parity-reviewer",
      "numeric-auditor",
      "safety-reviewer",
    ]);
    expect(catalog.skills).toHaveLength(TASK_KINDS.length * CATALOG_PAIRS.length + 1);
    expect(catalog.agents).toHaveLength(ROLES.length);
    expect(capture([]).out).toBe(`${countsLine(catalog)}\n`);
    expect(countsLine(catalog)).toBe(`Catalog: ${catalog.skills.length} Skills, ${catalog.agents.length} Subagents`);
  });

  /** Property 13: Catalog determinism, counts and naming. **Validates: Requirements 17.1, 17.2, 17.3, 17.4** */
  it("for any non-empty pair subset of size k renders 9k + 1 Skills and 6 Subagents with valid, unique names", () => {
    fc.assert(
      fc.property(fc.subarray([...CATALOG_PAIRS], { minLength: 1 }), (pairs) => {
        const one = generateCatalog({ pairs });
        const two = generateCatalog({ pairs });
        expect(one.skills).toHaveLength(9 * pairs.length + 1);
        expect(one.agents).toHaveLength(6);
        expect(two).toEqual(one);
        for (const list of [one.skills, one.agents]) {
          const names = list.map((e) => e.name);
          expect(new Set(names).size).toBe(names.length);
          for (const n of names) expect(n).toMatch(NAME_PATTERN);
        }
      }),
      { numRuns: 15 },
    );
  });
});

describe("Catalog naming and content (Req 14.5, 14.6, 17.1, 17.7, 17.8)", () => {
  const catalog = generateCatalog();

  it("gives every Skill and Subagent a valid name, a description and frontmatter", () => {
    for (const e of [...catalog.skills, ...catalog.agents]) {
      expect(e.name).toMatch(NAME_PATTERN);
      expect(e.description.length).toBeGreaterThanOrEqual(1);
      expect(e.description.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
      expect(e.content.startsWith(`---\nname: ${e.name}\ndescription: ${e.description}\n---\n`)).toBe(true);
    }
  });

  it("names the source language, the target language and the task kind in each pair Skill description", () => {
    for (const pair of CATALOG_PAIRS) {
      for (const kind of TASK_KINDS) {
        const skill = catalog.skills.find((s) => s.name === `${pair.slug}-${kind.slug}`);
        expect(skill, `${pair.slug}-${kind.slug}`).toBeDefined();
        const d = skill!.description.toLowerCase();
        expect(d).toContain(pair.params.source.toLowerCase());
        expect(d).toContain(pair.params.target.toLowerCase());
        expect(d).toContain(kind.title.toLowerCase().replace(/_/g, " "));
        expect(skill!.pair).toBe(pair.id);
      }
    }
  });

  it("puts the parity gate rule in every Skill that edits files", () => {
    const editing = catalog.skills.filter((s) => s.editsFiles);
    expect(editing.length).toBe(6 * CATALOG_PAIRS.length + 1);
    for (const s of editing) {
      expect(s.content).toContain(GATE_RULE_TEMPLATE);
      expect(s.content).toContain("verdict `parity`");
    }
  });

  it("runs plan, record, port, replay, fuzz and gate in order in the port Skill and stops on non-parity", () => {
    const port = catalog.skills.find((s) => s.name === PORT_SKILL.slug)!;
    expect(port.pair).toBeNull();
    const at = ["2. Plan.", "3. Record.", "4. Port.", "5. Replay.", "6. Fuzz.", "7. Gate."].map((m) => port.content.indexOf(m));
    for (const i of at) expect(i).toBeGreaterThan(-1);
    expect([...at].sort((x, y) => x - y)).toEqual(at);
    expect(port.content).toContain("run no later step and write no patch artifact");
    expect(port.content).toContain("`trace tampered`");
    for (const tool of ["list_pairs", "plan", "record", "replay", "fuzz", "gate", "parity_report"]) {
      expect(port.content).toContain(`\`${tool}\` tool`);
    }
  });

  it("renders only the invocation lines differently across agents", () => {
    const claude = generateCatalog({ agent: "claude" });
    const codex = generateCatalog({ agent: "codex" });
    expect(codex.skills.map((s) => s.name)).toEqual(claude.skills.map((s) => s.name));
    for (let i = 0; i < claude.skills.length; i++) {
      const a = claude.skills[i].content.split("\n");
      const b = codex.skills[i].content.split("\n");
      expect(b.length).toBe(a.length);
      const diff = a.map((line, j) => (line === b[j] ? -1 : j)).filter((j) => j >= 0);
      expect(diff.length).toBe(1);
      expect(a[diff[0]]).toContain(`/twinport:${claude.skills[i].name}`);
      expect(b[diff[0]]).toContain(`$${claude.skills[i].name}`);
    }
  });

  it("follows the style guide: no banned word, no em dash, sentences of 25 words or fewer", () => {
    for (const e of [...catalog.skills, ...catalog.agents]) {
      expect(findBanned(e.content), e.name).toEqual([]);
      expect(e.content.includes(EM_DASH), e.name).toBe(false);
      const body = e.content.replace(/^---\n[\s\S]*?\n---\n/, "");
      const prose = [e.description, ...splitBodyParagraphs(body).map((p) => p.text.replace(/\n/g, " "))];
      for (const text of prose) {
        for (const sentence of text.split(/(?<=[.!?])\s+/)) {
          const words = sentence.split(/\s+/).filter(Boolean).length;
          expect(words, `${e.name}: ${sentence}`).toBeLessThanOrEqual(25);
        }
      }
    }
  });

  it("reads the product name from the Product constant (Req 23.3)", () => {
    const test: Product = { displayName: "Zeta Test Name", cliName: "zeta-test" };
    const c = generateCatalog({ product: test });
    for (const e of [...c.skills, ...c.agents]) expect(e.content.toLowerCase()).not.toContain("twinport");
    expect(c.skills.some((s) => s.content.includes("Zeta Test Name"))).toBe(true);
    expect(c.skills.find((s) => s.name === "port")!.content).toContain("`/zeta-test:port`");
  });
});

describe("Catalog render failures (Req 17.9)", () => {
  function brokenTemplates(file: string, text: string): string {
    const dir = join(tempDir(), "templates");
    cpSync(DEFAULT_TEMPLATES_DIR, dir, { recursive: true });
    writeFileSync(join(dir, file), text);
    return dir;
  }

  it("throws naming the template and the parameter with no value", () => {
    expect(() => renderTemplate("a {{missing}} b", {}, "templates/skills/x.md.tmpl")).toThrow(
      'templates/skills/x.md.tmpl: parameter "missing"',
    );
    expect(() => renderTemplate("a {{ok}} {{ b", { ok: "1" }, "t")).toThrow(CatalogRenderError);
  });

  it("exits 1, names the template and parameter, and leaves the output directory unchanged", () => {
    const templates = brokenTemplates(
      "skills/map-errors.md.tmpl",
      "---\nname: {{name}}\ndescription: x {{noSuchParam}}\n---\n",
    );
    const out = tempDir();
    mkdirSync(join(out, "skills", "kept"), { recursive: true });
    writeFileSync(join(out, "skills", "kept", "SKILL.md"), "committed\n");
    const before = listFiles(out);
    const r = capture(["--out", out, "--templates", templates]);
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toContain("templates/skills/map-errors.md.tmpl");
    expect(r.err).toContain('parameter "noSuchParam"');
    expect(listFiles(out)).toEqual(before);
    expect(readFileSync(join(out, "skills", "kept", "SKILL.md"), "utf8")).toBe("committed\n");
  });

  it("fails the pair-agnostic port Skill when it references a pair parameter", () => {
    const templates = brokenTemplates("skills/port.md.tmpl", "---\nname: {{name}}\ndescription: {{source}}\n---\n");
    const r = capture(["--templates", templates]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('templates/skills/port.md.tmpl: parameter "source"');
  });

  it("fails an editing Skill that drops the gate rule", () => {
    const templates = brokenTemplates(
      "skills/port-unit.md.tmpl",
      "---\nname: {{name}}\ndescription: Port {{source}} to {{target}}.\n---\n\nNo gate here.\n",
    );
    const r = capture(["--templates", templates]);
    expect(r.code).toBe(1);
    expect(r.err).toContain('templates/skills/port-unit.md.tmpl: parameter "gateRule"');
  });

  it("exits 2 on a usage error", () => {
    expect(capture(["--bogus"]).code).toBe(2);
    expect(capture(["--agent", "vim"]).code).toBe(2);
    expect(capture(["--out"]).code).toBe(2);
  });

  it("writes nothing for a render that fails before writeCatalog", () => {
    const out = tempDir();
    expect(() => generateCatalog({ templatesDir: join(out, "none") })).toThrow(CatalogRenderError);
    expect(listFiles(out)).toEqual([]);
    expect(writeCatalog(out, generateCatalog()).length).toBe(9 * CATALOG_PAIRS.length + 1 + 6);
  });
});
