/**
 * catalog-check: compares the committed Catalog with a fresh Catalog_Generator
 * run (task 17.3; Requirements 15.6, 17.3, 17.5, 17.7, 17.8).
 *
 * Usage: node dist-scripts/scripts/catalog-check.js [--root <dir>]
 *
 * Checks, in this order:
 *   fresh-render   the generator renders without a CatalogRenderError
 *   differs        a committed file under plugins/{claude,codex,cursor} or the
 *                  Docs_Site Skills and agents page differs from the fresh run
 *   missing        a generated file is not in the working tree
 *   stray          a file under the plugin directories is not generated
 *   name / description / duplicate-name
 *                  frontmatter rules of Requirement 17.8 on every committed
 *                  Skill and Subagent
 *   codex-skill-set / codex-invocation
 *                  Codex and Claude Code Skill names are equal and each pair of
 *                  same-named SKILL.md files differs only on invocation lines
 *   gate-rule      every file-editing Skill carries the Parity_Gate rule
 *   count          every Skill or Subagent count printed in README.md, the
 *                  Homepage (site/index.html) and the Docs_Site sources
 *                  (site/docs-src/*.md) equals the generator output
 *
 * Prints one line per failure as `<path>: <rule>: <message>`, a `note:` line for
 * each surface that prints no count, and a summary. Exit 0 with no failures,
 * 1 on failures, 2 on a usage error.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildCatalogTree, DOCS_PAGE, PLUGIN_DIRS, type CatalogBuild } from "../src/catalog/build.js";
import {
  CatalogRenderError,
  GATE_RULE_TEMPLATE,
  generateCatalog,
  MAX_DESCRIPTION,
  NAME_PATTERN,
  type Catalog,
} from "../src/catalog/generator.js";
import { PRODUCT, type Product } from "../src/product.js";

const USAGE = "Usage: catalog-check [--root <dir>]";

export interface CatalogCheckIo {
  out(text: string): void;
  err(text: string): void;
}

export interface CheckFailure {
  path: string;
  rule: string;
  message: string;
}

export interface CatalogCheckResult {
  failures: CheckFailure[];
  /** Surfaces that print no Skill or Subagent count. */
  noCount: string[];
  countsLine: string | null;
  filesChecked: number;
}

class UsageError extends Error {}

/** Surfaces that print the Catalog counts (Requirement 17.3). */
export const README_FILE = "README.md";
export const HOMEPAGE_FILE = "site/index.html";
export const DOCS_SRC_DIR = "site/docs-src";

function listFiles(absDir: string, rel: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(absDir, { withFileTypes: true })) {
    const childRel = `${rel}/${entry.name}`;
    if (entry.isDirectory()) out.push(...listFiles(join(absDir, entry.name), childRel));
    else out.push(childRel);
  }
  return out;
}

function abs(root: string, path: string): string {
  return join(root, ...path.split("/"));
}

function readText(root: string, path: string): string | null {
  const file = abs(root, path);
  if (!existsSync(file) || !statSync(file).isFile()) return null;
  return readFileSync(file, "utf8");
}

/** First line number where two texts differ, 1-based. */
function firstDiffLine(a: string, b: string): number {
  const x = a.split("\n");
  const y = b.split("\n");
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) if (x[i] !== y[i]) return i + 1;
  return n;
}

interface Frontmatter {
  name: string | undefined;
  description: string | undefined;
}

function frontmatter(content: string): Frontmatter | null {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(content);
  if (!m) return null;
  const fields: Record<string, string> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    const kv = /^([a-z-]+):\s?(.*)$/.exec(line);
    if (kv) fields[kv[1]!] = kv[2]!.trim();
  }
  return { name: fields.name, description: fields.description };
}

interface Entry {
  kind: "Skill" | "Subagent";
  path: string;
  /** Name from the path: the Skill directory or the agent file name. */
  pathName: string;
  content: string;
}

/** Committed Skills (`skills/<name>/SKILL.md`) and Subagents (`agents/<name>.md`) of one plugin. */
function entriesOf(root: string, dir: string, files: readonly string[]): Entry[] {
  const out: Entry[] = [];
  for (const path of files) {
    const rest = path.slice(dir.length + 1);
    const skill = /^skills\/([^/]+)\/SKILL\.md$/.exec(rest);
    const agent = /^agents\/([^/]+)\.md$/.exec(rest);
    if (!skill && !agent) continue;
    out.push({
      kind: skill ? "Skill" : "Subagent",
      path,
      pathName: (skill ?? agent)![1]!,
      content: readText(root, path) ?? "",
    });
  }
  return out;
}

/** Requirement 17.8 on committed files: name, description and duplicate names. */
function checkEntries(entries: readonly Entry[], fail: (f: CheckFailure) => void): Map<string, Entry> {
  const byName = new Map<string, Entry>();
  for (const entry of entries) {
    const fm = frontmatter(entry.content);
    const name = fm?.name;
    const description = fm?.description;
    if (!name) {
      fail({ path: entry.path, rule: "name", message: `${entry.kind} "${entry.pathName}" has no name in its frontmatter` });
    } else if (!NAME_PATTERN.test(name)) {
      fail({ path: entry.path, rule: "name", message: `${entry.kind} name "${name}" must be 1 to 64 characters of lowercase letters, digits and hyphens` });
    }
    if (!description) {
      fail({ path: entry.path, rule: "description", message: `${entry.kind} "${name ?? entry.pathName}" has no description` });
    } else if (description.length > MAX_DESCRIPTION) {
      fail({
        path: entry.path,
        rule: "description",
        message: `${entry.kind} "${name ?? entry.pathName}" description has ${description.length} characters, outside 1 to ${MAX_DESCRIPTION}`,
      });
    }
    const key = name ?? entry.pathName;
    const seen = byName.get(key);
    if (seen) {
      fail({ path: entry.path, rule: "duplicate-name", message: `${entry.kind} name "${key}" is also used by ${seen.path}` });
    } else {
      byName.set(key, entry);
    }
  }
  return byName;
}

/** Requirement 15.3 and 15.6: same Skill set, differences only on invocation lines. */
function checkCodexVsClaude(
  claude: ReadonlyMap<string, Entry>,
  codex: ReadonlyMap<string, Entry>,
  product: Product,
  fail: (f: CheckFailure) => void,
): void {
  for (const [name, entry] of claude) {
    if (!codex.has(name)) fail({ path: entry.path, rule: "codex-skill-set", message: `Skill "${name}" is in the Claude Code plugin but not in the Codex plugin` });
  }
  for (const [name, entry] of codex) {
    if (!claude.has(name)) fail({ path: entry.path, rule: "codex-skill-set", message: `Skill "${name}" is in the Codex plugin but not in the Claude Code plugin` });
  }
  for (const [name, left] of claude) {
    const right = codex.get(name);
    if (!right) continue;
    const a = left.content.split("\n");
    const b = right.content.split("\n");
    if (a.length !== b.length) {
      fail({ path: right.path, rule: "codex-invocation", message: `Skill "${name}" has ${b.length} lines in Codex and ${a.length} in Claude Code` });
      continue;
    }
    const claudeCall = `/${product.cliName}:${name}`;
    const codexCall = `$${name}`;
    for (let i = 0; i < a.length; i++) {
      if (a[i] === b[i]) continue;
      if (a[i]!.includes(claudeCall) && b[i]!.includes(codexCall)) continue;
      fail({ path: right.path, rule: "codex-invocation", message: `Skill "${name}" line ${i + 1} differs from Claude Code outside the invocation` });
      break;
    }
  }
}

/** Requirement 17.7: every file-editing Skill carries the Parity_Gate rule. */
function checkGateRule(
  entries: readonly Entry[],
  editsFiles: ReadonlyMap<string, boolean>,
  fail: (f: CheckFailure) => void,
): void {
  for (const entry of entries) {
    if (entry.kind !== "Skill") continue;
    const name = frontmatter(entry.content)?.name ?? entry.pathName;
    if (editsFiles.get(name) !== true) continue;
    if (!entry.content.includes(GATE_RULE_TEMPLATE)) {
      fail({ path: entry.path, rule: "gate-rule", message: `Skill "${name}" edits files but lacks the Parity_Gate instruction` });
    }
  }
}

const COUNT_PATTERN = /\b(\d[\d,]*)\s+(skills?|subagents?)\b/gi;

/** Requirement 17.3: every printed count equals the generator output. */
function checkCounts(
  root: string,
  skillCount: number,
  agentCount: number,
  fail: (f: CheckFailure) => void,
): string[] {
  const surfaces: string[] = [README_FILE, HOMEPAGE_FILE];
  const docsDir = abs(root, DOCS_SRC_DIR);
  if (existsSync(docsDir)) {
    surfaces.push(...listFiles(docsDir, DOCS_SRC_DIR).filter((path) => path.endsWith(".md")).sort());
  }
  const noCount: string[] = [];
  for (const path of surfaces) {
    const text = readText(root, path);
    if (text === null) {
      noCount.push(`${path} (file not found)`);
      continue;
    }
    let found = 0;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const plain = lines[i]!.replace(/<[^>]*>/g, "");
      for (const m of plain.matchAll(COUNT_PATTERN)) {
        found++;
        const value = Number(m[1]!.replace(/,/g, ""));
        const isSkill = m[2]!.toLowerCase().startsWith("skill");
        const expected = isSkill ? skillCount : agentCount;
        if (value !== expected) {
          fail({
            path: path,
            rule: "count",
            message: `line ${i + 1} prints "${m[0]}" but the generator renders ${expected} ${isSkill ? "Skills" : "Subagents"}`,
          });
        }
      }
    }
    if (found === 0) noCount.push(path);
  }
  return noCount;
}

/** Runs every check against the tree under `root`. Reads only; writes nothing. */
export function checkCatalog(rootArg: string, product: Product = PRODUCT): CatalogCheckResult {
  const root = resolve(rootArg);
  const failures: CheckFailure[] = [];
  const fail = (f: CheckFailure): void => {
    failures.push(f);
  };

  let build: CatalogBuild | null = null;
  let catalog: Catalog | null = null;
  try {
    build = buildCatalogTree({ root, product });
    catalog = generateCatalog({ templatesDir: join(root, "templates"), agent: "claude", product });
  } catch (err) {
    if (!(err instanceof CatalogRenderError)) throw err;
    fail({ path: err.template, rule: "fresh-render", message: `parameter "${err.parameter}": ${err.reason}` });
  }

  const committed = new Map<string, string[]>();
  for (const dir of Object.values(PLUGIN_DIRS)) {
    const absDir = abs(root, dir);
    committed.set(dir, existsSync(absDir) ? listFiles(absDir, dir).sort() : []);
  }
  const onDisk = new Set([...committed.values()].flat());
  let filesChecked = onDisk.size;

  if (build) {
    const produced = new Set<string>();
    for (const file of build.files) {
      produced.add(file.path);
      const text = readText(root, file.path);
      if (file.path === DOCS_PAGE) filesChecked++;
      if (text === null) {
        fail({ path: file.path, rule: "missing", message: "the generator produces this file but it is not committed (run npm run catalog-gen)" });
      } else if (text !== file.content) {
        fail({
          path: file.path,
          rule: "differs",
          message: `differs from a fresh generator run from line ${firstDiffLine(text, file.content)} (run npm run catalog-gen)`,
        });
      }
    }
    for (const path of [...onDisk].sort()) {
      if (!produced.has(path)) fail({ path, rule: "stray", message: "this file is not produced by the generator" });
    }
  }

  const entries = {
    claude: entriesOf(root, PLUGIN_DIRS.claude, committed.get(PLUGIN_DIRS.claude)!),
    codex: entriesOf(root, PLUGIN_DIRS.codex, committed.get(PLUGIN_DIRS.codex)!),
    cursor: entriesOf(root, PLUGIN_DIRS.cursor, committed.get(PLUGIN_DIRS.cursor)!),
  };
  const skillMaps: Record<string, Map<string, Entry>> = {};
  for (const [agent, list] of Object.entries(entries)) {
    skillMaps[agent] = checkEntries(list.filter((e) => e.kind === "Skill"), fail);
    checkEntries(list.filter((e) => e.kind === "Subagent"), fail);
  }
  checkCodexVsClaude(skillMaps.claude!, skillMaps.codex!, product, fail);

  if (catalog) {
    const editsFiles = new Map(catalog.skills.map((skill) => [skill.name, skill.editsFiles]));
    for (const list of Object.values(entries)) checkGateRule(list, editsFiles, fail);
  }

  let noCount: string[] = [];
  if (build) noCount = checkCounts(root, build.skillCount, build.agentCount, fail);

  return { failures, noCount, countsLine: build?.countsLine ?? null, filesChecked };
}

function parseRoot(argv: readonly string[]): string {
  let root = process.cwd();
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (flag === "--root") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) throw new UsageError(`missing value for ${flag}`);
      root = value;
      i++;
    } else {
      throw new UsageError(`unknown argument: ${flag}`);
    }
  }
  return resolve(root);
}

/** Command entry: prints failures, notes and a summary, returns the exit code. */
export function runCatalogCheck(argv: readonly string[], io: CatalogCheckIo, product: Product = PRODUCT): number {
  let root: string;
  try {
    root = parseRoot(argv);
  } catch (err) {
    if (err instanceof UsageError) {
      io.err(`catalog-check: ${err.message}\n${USAGE}\n`);
      return 2;
    }
    throw err;
  }
  const result = checkCatalog(root, product);
  for (const f of result.failures) io.err(`${f.path}: ${f.rule}: ${f.message}\n`);
  for (const path of result.noCount) io.out(`note: ${path} prints no Skill or Subagent count\n`);
  if (result.countsLine) io.out(`${result.countsLine}\n`);
  io.out(`catalog-check: ${result.filesChecked} files checked, ${result.failures.length} failures\n`);
  return result.failures.length === 0 ? 0 : 1;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  process.exitCode = runCatalogCheck(process.argv.slice(2), {
    out: (text) => process.stdout.write(text),
    err: (text) => process.stderr.write(text),
  });
}
