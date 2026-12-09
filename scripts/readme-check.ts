/**
 * readme-check (task 10.5; Requirements 12.1, 12.8, 12.9).
 *
 * Usage: node dist-scripts/scripts/readme-check.js [--offline] [--file <path>]... [--root <dir>]
 *   --offline       do not fetch external URLs (they are counted as not checked)
 *   --file <path>   also check this file (repeatable), e.g. the pitch deck
 *                   source or site/index.html; paths are relative to the root
 *   --root <dir>    repository root (default: the current directory)
 *
 * Files scanned: README.md, every file under docs/ that README.md links to
 * directly (a relative markdown link, image or HTML href/src/srcset outside
 * code; directory links and docs/banned-words.txt are left out), and every
 * --file. Binary files (a NUL byte in the first 8000 bytes) are skipped.
 *
 * Checks per file:
 *   banned words   scripts/lib/banned-words.ts on the full raw text (code
 *                  blocks, alt text and link text included); for .html the
 *                  visible text only (tags, scripts, styles and comments
 *                  removed, entities decoded) plus alt, title and aria-label
 *                  attribute values.
 *   style          scripts/lib/style-check.ts runStyleChecks for README.md and
 *                  linked docs (README-only rules apply to README.md only).
 *                  Extra markdown files also get the em-dash and emoji rules.
 *                  Extra .html files get: at most one em-dash per block
 *                  element (p, li, blockquote, dd, dt, td, th, figcaption,
 *                  h1-h6); zero emoji in visible text; superlatives (first,
 *                  only, best, unique, novel) in <title>, the first <h1> and
 *                  the first <p> after it need a URL (an <a href> counts) in
 *                  the same sentence.
 *   structure      scripts/lib/readme-structure.ts, README.md only. The
 *                  test-count rule uses numPassedTests / numFailedTests from
 *                  dist-scripts/vitest.json (`npm run test:json`); when that
 *                  file is missing the rule is reported as not checked.
 *   links          scripts/lib/link-check.ts on every markdown and .html file.
 *                  For .html, script and style bodies are ignored and every
 *                  `id="x"` attribute counts as an in-page anchor.
 *
 * Output: every problem on its own stdout line as `<path>:<line>: <what>`,
 * then a summary with the file and link counts. Exit 1 when there is at least
 * one problem, 0 when there is none, 2 when the check could not run.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { findBanned, parseBannedWords } from "./lib/banned-words.js";
import {
  checkLinks,
  classifyLink,
  extractLinks,
  type FetchLike,
  formatProblem,
  formatSummary,
  type LinkCheckResult,
  resolveRelative,
} from "./lib/link-check.js";
import { checkReadmeStructure, type VitestCounts } from "./lib/readme-structure.js";
import { checkEmDash, checkEmoji, findEmoji, runStyleChecks } from "./lib/style-check.js";

export const README = "README.md";
const DOCS_INSTALL = "site/docs-src/install.md";
export const BANNED_WORDS_FILE = "docs/banned-words.txt";
export const VITEST_JSON = "dist-scripts/vitest.json";

export interface ReadmeCheckOptions {
  /** Repository root. Default: process.cwd(). */
  root?: string;
  /** Extra files (relative to root or absolute). */
  files?: string[];
  offline?: boolean;
  /** Injected for tests; default `git ls-files` in root. */
  trackedFiles?: Iterable<string>;
  /** Injected for tests; default global fetch. */
  fetch?: FetchLike;
}

export interface CheckProblem {
  path: string;
  line: number;
  /** The full output line, `<path>:<line>: <what>`. */
  text: string;
}

export interface ReadmeCheckResult {
  /** Repository-relative paths of the files scanned, in scan order. */
  files: string[];
  skippedBinary: string[];
  problems: CheckProblem[];
  links: LinkCheckResult;
  /** False when dist-scripts/vitest.json was missing. */
  testCountChecked: boolean;
}

export class CheckError extends Error {}

const USAGE = "usage: readme-check [--offline] [--file <path>]... [--root <dir>]";

// ---------------------------------------------------------------------------
// Helpers

const toPosix = (p: string): string => p.split(sep).join("/");
const blank = (s: string): string => s.replace(/[^\n]/g, " ");
const lineOf = (text: string, index: number): number => text.slice(0, index).split("\n").length;
const isHtml = (p: string): boolean => /^\.html?$/i.test(extname(p));
const isMarkdown = (p: string): boolean => /^\.(md|markdown)$/i.test(extname(p));

function isBinary(buf: Buffer): boolean {
  return buf.subarray(0, 8000).includes(0);
}

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  mdash: "\u2014",
  ndash: "\u2013",
  hellip: "\u2026",
  copy: "\u00A9",
  reg: "\u00AE",
  trade: "\u2122",
  lsquo: "\u2018",
  rsquo: "\u2019",
  ldquo: "\u201C",
  rdquo: "\u201D",
  middot: "\u00B7",
  bull: "\u2022",
  rarr: "\u2192",
  larr: "\u2190",
};

/** Decodes numeric and common named HTML entities. Never adds or removes newlines. */
export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z][a-z0-9]*);/gi, (m, body: string) => {
    if (body[0] === "#") {
      const code = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
      if (!Number.isFinite(code) || code === 10 || code === 13 || code > 0x10ffff) return m;
      return String.fromCodePoint(code);
    }
    return NAMED_ENTITIES[body.toLowerCase()] ?? m;
  });
}

const COMMENT_RE = /<!--[\s\S]*?-->/g;
const SCRIPT_STYLE_RE = /(<(script|style)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi;

/** HTML with comments blanked and script/style bodies blanked (the tags stay). Offsets are kept. */
function maskHtml(html: string): string {
  return html.replace(COMMENT_RE, blank).replace(SCRIPT_STYLE_RE, (_m, open: string, _t, body: string, close: string) => open + blank(body) + close);
}

/** Replaces every tag with its alt/title/aria-label values (padded with spaces), keeping the tag's newlines. */
function stripTags(html: string, keepHref = false): string {
  return html
    .replace(/<![^>]*>/g, blank)
    .replace(/<\/?[A-Za-z][^>]*>/g, (tag) => {
      const values: string[] = [];
      for (const m of tag.matchAll(/\s(alt|title|aria-label|href)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
        if (m[1].toLowerCase() === "href" && !keepHref) continue;
        values.push(m[2] ?? m[3] ?? "");
      }
      const newlines = "\n".repeat(tag.match(/\n/g)?.length ?? 0);
      return values.length > 0 ? ` ${values.join(" ").replace(/\n/g, " ")} ${newlines}` : ` ${newlines}`;
    });
}

/**
 * Visible text of an HTML document, line for line with the source: comments,
 * scripts and styles removed, each tag replaced by its alt, title and
 * aria-label values, entities decoded.
 */
export function htmlVisibleText(html: string): string {
  const noCode = html.replace(COMMENT_RE, blank).replace(SCRIPT_STYLE_RE, blank);
  return stripTags(noCode)
    .split("\n")
    .map((l) => decodeEntities(l))
    .join("\n");
}

/** Text the link checker reads for an HTML file: script/style bodies blanked, and every `id="x"` attribute
 *  repeated at the end of its line as `<a id="x">` so link-check treats it as an in-page anchor. */
export function htmlForLinkCheck(html: string): string {
  return maskHtml(html)
    .split("\n")
    .map((line) => {
      const ids = [...line.matchAll(/\sid\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)].map((m) => m[1] ?? m[2] ?? "").filter((id) => id !== "");
      return ids.length > 0 ? `${line} ${ids.map((id) => `<a id="${id}">`).join(" ")}` : line;
    })
    .join("\n");
}

const EM_DASH_HTML_RE = /\u2014|&mdash;|&#8212;|&#x0*2014;/gi;
const BLOCK_RE = /<(p|li|blockquote|dd|dt|td|th|figcaption|h[1-6])\b[^>]*>([\s\S]*?)<\/\1\s*>/gi;
const SUPERLATIVE_RE = /(?<![\p{L}\p{N}_])(?:first|only|best|unique|novel)(?![\p{L}\p{N}_])/giu;
const URL_RE = /https?:\/\/[^\s)>\]]+/i;

interface LineProblem {
  line: number;
  what: string;
}

/** Em-dash, emoji and superlative rules for an HTML file (see the header comment). */
export function htmlStyleProblems(html: string): LineProblem[] {
  const out: LineProblem[] = [];
  const masked = maskHtml(html);

  for (const m of masked.matchAll(BLOCK_RE)) {
    const innerStart = (m.index ?? 0) + m[0].indexOf(">") + 1;
    const dashes = [...m[2].matchAll(EM_DASH_HTML_RE)];
    if (dashes.length > 1) {
      out.push({ line: lineOf(masked, innerStart + (dashes[1].index ?? 0)), what: `em-dash: ${dashes.length} em-dashes in one <${m[1].toLowerCase()}>` });
    }
  }

  htmlVisibleText(html)
    .split("\n")
    .forEach((text, i) => {
      for (const h of findEmoji(text)) out.push({ line: i + 1, what: `emoji: ${h.emoji}` });
    });

  const targets: Array<{ start: number; inner: string }> = [];
  const pick = (re: RegExp, from: number): number => {
    re.lastIndex = from;
    const m = re.exec(masked);
    if (!m) return -1;
    targets.push({ start: m.index + m[0].indexOf(">") + 1, inner: m[1] });
    return m.index + m[0].length;
  };
  pick(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/gi, 0);
  const afterH1 = pick(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi, 0);
  if (afterH1 >= 0) pick(/<p\b[^>]*>([\s\S]*?)<\/p\s*>/gi, afterH1);

  for (const t of targets) {
    const text = stripTags(t.inner, true)
      .split("\n")
      .map((l) => decodeEntities(l))
      .join("\n");
    const baseLine = lineOf(masked, t.start);
    let start = 0;
    const spans: Array<[number, number]> = [];
    for (const s of text.matchAll(/[.!?]+(?=\s|$)/g)) {
      const end = (s.index ?? 0) + s[0].length;
      spans.push([start, end]);
      start = end;
    }
    if (start < text.length) spans.push([start, text.length]);
    for (const [a, b] of spans) {
      const sentence = text.slice(a, b);
      if (URL_RE.test(sentence)) continue;
      for (const w of sentence.matchAll(SUPERLATIVE_RE)) {
        out.push({ line: baseLine + lineOf(text, a + (w.index ?? 0)) - 1, what: `superlative: ${w[0]}` });
      }
    }
  }
  return out.sort((x, y) => x.line - y.line);
}

function readVitestCounts(path: string): VitestCounts | undefined {
  if (!existsSync(path)) return undefined;
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    throw new CheckError(`${VITEST_JSON} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const d = data as Partial<Record<"numPassedTests" | "numFailedTests", unknown>>;
  if (typeof d?.numPassedTests !== "number" || typeof d?.numFailedTests !== "number") {
    throw new CheckError(`${VITEST_JSON} has no numeric numPassedTests and numFailedTests`);
  }
  return { numPassedTests: d.numPassedTests, numFailedTests: d.numFailedTests };
}

/** docs/ files README links to directly, repository-relative, in link order. */
export function linkedDocs(readme: string, root: string): string[] {
  const out: string[] = [];
  for (const { url } of extractLinks(readme)) {
    const cls = classifyLink(url);
    if (cls.type !== "relative") continue;
    const r = resolveRelative(cls.path, README, root);
    if ("reason" in r) continue;
    if (!r.path.startsWith("docs/") || r.path === BANNED_WORDS_FILE || out.includes(r.path)) continue;
    const abs = resolve(root, r.path);
    if (existsSync(abs) && statSync(abs).isFile()) out.push(r.path);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Main check

export async function runReadmeCheck(opts: ReadmeCheckOptions = {}): Promise<ReadmeCheckResult> {
  const root = resolve(opts.root ?? process.cwd());
  const relPath = (abs: string): string => toPosix(relative(root, abs));
  const readText = (abs: string): string => {
    try {
      return readFileSync(abs, "utf8");
    } catch (e) {
      throw new CheckError(`cannot read ${relPath(abs)}: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
    }
  };

  const readmeAbs = resolve(root, README);
  if (!existsSync(readmeAbs)) throw new CheckError(`${README} not found in ${root}`);
  const bannedAbs = resolve(root, BANNED_WORDS_FILE);
  if (!existsSync(bannedAbs)) throw new CheckError(`${BANNED_WORDS_FILE} not found in ${root}`);
  const words = parseBannedWords(readText(bannedAbs));

  const readme = readText(readmeAbs);
  const docs = linkedDocs(readme, root);
  const extras: string[] = [];
  for (const f of opts.files ?? []) {
    const abs = resolve(root, f);
    if (!existsSync(abs) || !statSync(abs).isFile()) throw new CheckError(`--file ${f}: not a file`);
    extras.push(relPath(abs));
  }

  const order: string[] = [];
  for (const p of [README, ...docs, ...extras]) if (!order.includes(p)) order.push(p);
  const extraSet = new Set(extras.filter((p) => p !== README && !docs.includes(p)));

  const problems: CheckProblem[] = [];
  const add = (path: string, line: number, what: string): void => {
    problems.push({ path, line, text: `${path}:${line}: ${what}` });
  };

  const files: string[] = [];
  const skippedBinary: string[] = [];
  const linkFiles: string[] = [];
  let testCountChecked = false;

  for (const path of order) {
    const abs = resolve(root, path);
    let buf: Buffer;
    try {
      buf = readFileSync(abs);
    } catch (e) {
      throw new CheckError(`cannot read ${path}: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
    }
    if (isBinary(buf)) {
      skippedBinary.push(path);
      continue;
    }
    files.push(path);
    const raw = buf.toString("utf8");
    const html = isHtml(path);
    const md = isMarkdown(path);

    for (const hit of findBanned(html ? htmlVisibleText(raw) : raw, words)) add(path, hit.line, `banned word: ${hit.word}`);

    if (md) {
      const style = runStyleChecks(raw, path).map((p) => ({ line: p.line, what: `${p.rule}: ${p.match}` }));
      if (extraSet.has(path) && !/(^|\/)readme\.md$/i.test(path)) {
        for (const p of [...checkEmDash(raw), ...checkEmoji(raw)]) style.push({ line: p.line, what: `${p.rule}: ${p.match}` });
        style.sort((a, b) => a.line - b.line);
      }
      for (const s of style) add(path, s.line, s.what);
      linkFiles.push(path);
    } else if (html) {
      if (extraSet.has(path)) for (const s of htmlStyleProblems(raw)) add(path, s.line, s.what);
      linkFiles.push(path);
    }

    if (path === README) {
      const vitest = readVitestCounts(resolve(root, VITEST_JSON));
      testCountChecked = vitest !== undefined;
      const installPath = resolve(root, DOCS_INSTALL);
      const installDocs = existsSync(installPath) ? readText(installPath) : /^# Twinport\s*$/m.test(raw) ? "" : undefined;
      for (const p of checkReadmeStructure(raw, { vitest, installDocs })) add(path, p.line, `${p.rule}: ${p.detail}`);
    }
  }

  const links = await checkLinks(linkFiles, {
    root,
    offline: opts.offline === true,
    trackedFiles: opts.trackedFiles,
    fetch: opts.fetch,
    readFile: (abs) => (isHtml(abs) ? htmlForLinkCheck(readText(abs)) : readText(abs)),
  });
  for (const p of links.problems) problems.push({ path: p.path, line: p.line, text: formatProblem(p) });

  const rank = new Map(order.map((p, i) => [p, i]));
  problems.sort((a, b) => (rank.get(a.path) ?? 0) - (rank.get(b.path) ?? 0) || a.line - b.line);
  return { files, skippedBinary, problems, links, testCountChecked };
}

export function formatResultSummary(r: ReadmeCheckResult): string {
  const parts = [`readme-check: ${r.files.length} file(s) scanned`, formatSummary(r.links), `${r.problems.length} problem(s) in total`];
  if (r.skippedBinary.length > 0) parts.push(`${r.skippedBinary.length} binary file(s) skipped`);
  if (!r.testCountChecked) parts.push(`test-count rule not checked (${VITEST_JSON} missing; run npm run test:json)`);
  return parts.join("; ");
}

export function parseArgs(argv: readonly string[]): ReadmeCheckOptions {
  const opts: ReadmeCheckOptions = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--offline") opts.offline = true;
    else if (a === "--file" || a === "--root") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new CheckError(`${a} needs a path\n${USAGE}`);
      if (a === "--file") opts.files!.push(v);
      else opts.root = v;
    } else throw new CheckError(`unknown argument: ${a}\n${USAGE}`);
  }
  return opts;
}

/** Runs the check, prints problems and the summary, returns the exit code. */
export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  try {
    const result = await runReadmeCheck(parseArgs(argv));
    for (const p of result.problems) process.stdout.write(`${p.text}\n`);
    if (!result.testCountChecked) {
      process.stderr.write(`readme-check: test-count rule not checked: ${VITEST_JSON} not found (run npm run test:json first)\n`);
    }
    process.stdout.write(`${formatResultSummary(result)}\n`);
    return result.problems.length > 0 ? 1 : 0;
  } catch (e) {
    const msg = e instanceof CheckError ? e.message : `unexpected: ${e instanceof Error ? e.message : String(e)}`;
    process.stderr.write(`readme-check: ERROR ${msg}\n`);
    return 2;
  }
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  main().then((code) => {
    process.exitCode = code;
  });
}
