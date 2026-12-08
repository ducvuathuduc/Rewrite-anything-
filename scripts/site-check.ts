/**
 * site-check: checks the built Homepage and Docs_Site (task 28.4; Requirements
 * 24.9, 25.5, 25.8, 25.13, 26.9, 27.4, 27.7).
 *
 * Run `npm run site-build` first, then `node dist-scripts/scripts/site-check.js`.
 * It scans `site/index.html` (the Homepage), every `site/docs/**\/*.html` page and
 * `site/llms.txt`, prints one line per failure as `<file>:<line>: <rule>: <message>`
 * and a summary, and exits 0 only when it finds zero failures (1 on failures, 2 on
 * an internal error).
 *
 * Rules
 *   link             an internal href (a, link, use) points to a file missing from site/
 *   image-src        an img/source/script src or srcset points to a missing file
 *   anchor           a `#fragment` names no id (or `<a name>`) in its target page or SVG;
 *                    `#` and `#top` are accepted
 *   alt              an img has no alt, or the link it sits in holds only images and
 *                    none of them has a non-empty alt
 *   h1               a page has zero or more than one h1
 *   homepage-number  a numeral in Homepage body text, captions or alt text has no
 *                    Evidence_Index entry, or its value differs from the entry's
 *                    `number` or from the evidence file field the entry names
 *   command          a shown command has neither an evidence record nor a "not run"
 *                    label, or a command record is malformed or unindexed
 *   docs-page        one of the seven DOC_PAGES is not built, or site/docs holds an extra page
 *   llms-txt         llms.txt is missing, omits or repeats a page, lists a page that
 *                    does not exist, or has an entry with no summary or one over 160 characters
 *   sentence-length  a prose sentence (p, li, blockquote, dd) is over the Style_Guide maximum
 *   credits          an image, font or icon file in site/ has no site/CREDITS.md row with
 *                    author and licence, or a row names a file that does not exist
 *   contrast         a colour pair declared in site/styles.css falls below Requirement 24.5
 *   claim-check      `dist-scripts/scripts/claim-check.js` reports a failure, or is not built
 *
 * Homepage numbers. A numeral is backed when the HTML comment `<!--@id-->` follows it
 * directly (closing inline tags such as `</span>` may sit in between), the way
 * site-build writes Evidence_Index values. Numerals in alt text are backed when the img
 * carries `data-ev="<id> [<id> ...]"` and one listed entry has the same number.
 * Exempt: text inside code, pre, kbd, samp, script, style, svg and head; numerals that
 * are part of an identifier (step-5, SHA-256, run ids, hex digits); ISO and d/m/y dates;
 * three-part version strings.
 *
 * Shown commands. Every line of a `<pre>` whose code is tagged as a shell language
 * (bash, sh, shell, zsh, console, powershell, pwsh, ps1, cmd, bat, fish), except blank
 * and comment lines; every `$ `-prompted line of any other `<pre>`; and the text of any
 * element with a `data-command` attribute. The leading `$ ` or `PS> ` prompt is removed
 * and lines ending in ` \` or `` ` `` are joined with the next. A command is accepted when
 * an evidence record holds exactly that string, or when the words "not run" appear in
 * its code block (code-block wrapper included) or in the element right before or after it.
 *
 * Command evidence records (format defined here and in docs/evidence/commands/README.md):
 * `docs/evidence/commands/<name>.json`, one JSON object per command run:
 *   { "id": "cmd-<name>", "command": "<exact command string>", "ranAt": "<ISO 8601>",
 *     "exitCode": 0, "platform": "win32", "cwd": "<repo-relative dir, optional>",
 *     "output": "<repo-relative file with the redacted output, optional>",
 *     "note": "<optional>" }
 * A record counts only when docs/evidence/evidence-index.json has an entry whose `file`
 * is `commands/<name>.json` (`runId` = the record id, `field` = "exitCode",
 * `number` = the exit code).
 *
 * Options: --root <dir> (default: cwd), --base-url <url> (default: DEFAULT_BASE_URL).
 */
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { checkContrast } from "./lib/contrast.js";
import { type EvidenceEntry, numbersEqual, resolveField } from "./lib/numbers.js";
import { DEFAULT_BASE_URL, DOC_PAGES, normalizeBaseUrl, SUMMARY_MAX } from "./site-build.js";

export type Rule =
  | "link"
  | "image-src"
  | "anchor"
  | "alt"
  | "h1"
  | "homepage-number"
  | "command"
  | "docs-page"
  | "llms-txt"
  | "sentence-length"
  | "credits"
  | "contrast"
  | "claim-check";

export interface Failure {
  /** Path relative to the root, `/` separators. */
  file: string;
  line: number;
  rule: Rule;
  message: string;
}

export interface ClaimCheckRun {
  available: boolean;
  code: number;
  output: string;
}

export interface SiteCheckOptions {
  root: string;
  baseUrl?: string;
  /** Injected for tests. Default: runs dist-scripts/scripts/claim-check.js when it exists. */
  claimCheck?: (root: string) => ClaimCheckRun;
}

export interface SiteCheckResult {
  failures: Failure[];
  pages: number;
  maxWords: number;
}

export const DEFAULT_MAX_WORDS = 25;
export const CLAIM_CHECK_PATH = "dist-scripts/scripts/claim-check.js";

// ---------------------------------------------------------------------------
// Minimal HTML tree
// ---------------------------------------------------------------------------

export interface El {
  kind: "el";
  tag: string;
  attrs: Map<string, string>;
  children: Node[];
  parent: El | null;
  line: number;
}
export interface TextNode {
  kind: "text";
  text: string;
  line: number;
  parent: El;
}
export interface CommentNode {
  kind: "comment";
  text: string;
  line: number;
  parent: El;
}
export type Node = El | TextNode | CommentNode;

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
const RAW = new Set(["script", "style", "title", "textarea"]);

export function decodeEntities(s: string): string {
  const named: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", ndash: "–", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“", times: "×", middot: "·", copy: "©" };
  return s.replace(/&(#\d+|#x[0-9a-f]+|[a-z][a-z0-9]*);/gi, (m, body: string) => {
    if (body[0] === "#") {
      const n = body[1] === "x" || body[1] === "X" ? parseInt(body.slice(2), 16) : Number(body.slice(1));
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : m;
    }
    return named[body.toLowerCase()] ?? m;
  });
}

function parseAttrs(s: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of s.matchAll(/([^\s"'=<>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g)) {
    out.set(m[1]!.toLowerCase(), decodeEntities(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return out;
}

/** Parses HTML into a tree rooted at a synthetic `#root` element. Tolerates stray end tags. */
export function parseHtml(html: string): El {
  const root: El = { kind: "el", tag: "#root", attrs: new Map(), children: [], parent: null, line: 1 };
  const stack: El[] = [root];
  let i = 0;
  let line = 1;
  let counted = 0;
  const lineAt = (pos: number): number => {
    for (; counted < pos; counted++) if (html.charCodeAt(counted) === 10) line++;
    return line;
  };
  const top = (): El => stack[stack.length - 1]!;
  const addText = (raw: string, at: number): void => {
    if (raw === "") return;
    top().children.push({ kind: "text", text: decodeEntities(raw), line: lineAt(at), parent: top() });
  };

  while (i < html.length) {
    const lt = html.indexOf("<", i);
    if (lt < 0) {
      addText(html.slice(i), i);
      break;
    }
    if (lt > i) addText(html.slice(i, lt), i);
    if (html.startsWith("<!--", lt)) {
      const end = html.indexOf("-->", lt + 4);
      const stop = end < 0 ? html.length : end + 3;
      top().children.push({ kind: "comment", text: html.slice(lt + 4, end < 0 ? html.length : end), line: lineAt(lt), parent: top() });
      i = stop;
      continue;
    }
    if (html.startsWith("<!", lt) || html.startsWith("<?", lt)) {
      const end = html.indexOf(">", lt);
      i = end < 0 ? html.length : end + 1;
      continue;
    }
    const close = /^<\/([A-Za-z][A-Za-z0-9:-]*)\s*>/.exec(html.slice(lt, lt + 200));
    if (close) {
      const tag = close[1]!.toLowerCase();
      for (let k = stack.length - 1; k > 0; k--) {
        if (stack[k]!.tag === tag) {
          stack.length = k;
          break;
        }
      }
      i = lt + close[0].length;
      continue;
    }
    const open = /^<([A-Za-z][A-Za-z0-9:-]*)((?:[^>"']|"[^"]*"|'[^']*')*)>/.exec(html.slice(lt));
    if (!open) {
      addText("<", lt);
      i = lt + 1;
      continue;
    }
    const tag = open[1]!.toLowerCase();
    const rawAttrs = open[2]!;
    const selfClosing = /\/\s*$/.test(rawAttrs);
    const el: El = { kind: "el", tag, attrs: parseAttrs(rawAttrs.replace(/\/\s*$/, "")), children: [], parent: top(), line: lineAt(lt) };
    top().children.push(el);
    i = lt + open[0].length;
    if (RAW.has(tag)) {
      const endRe = new RegExp(`</${tag}\\s*>`, "i");
      const rest = html.slice(i);
      const m = endRe.exec(rest);
      const body = m ? rest.slice(0, m.index) : rest;
      if (body !== "") el.children.push({ kind: "text", text: tag === "title" || tag === "textarea" ? decodeEntities(body) : body, line: lineAt(i), parent: el });
      i += m ? m.index + m[0].length : rest.length;
      continue;
    }
    if (!VOID.has(tag) && !selfClosing) stack.push(el);
  }
  return root;
}

export function* walk(node: El): Generator<Node> {
  for (const c of node.children) {
    yield c;
    if (c.kind === "el") yield* walk(c);
  }
}

function elements(root: El): El[] {
  const out: El[] = [];
  for (const n of walk(root)) if (n.kind === "el") out.push(n);
  return out;
}

function hasAncestor(n: Node, tags: Set<string>): boolean {
  for (let p: El | null = n.parent; p; p = p.parent) if (tags.has(p.tag)) return true;
  return false;
}

/** Text content; elements in `skip` are left out. */
function textOf(el: El, skip: Set<string> = new Set()): string {
  let out = "";
  for (const c of el.children) {
    if (c.kind === "text") out += c.text;
    else if (c.kind === "el" && !skip.has(c.tag)) out += c.tag === "br" ? " " : textOf(c, skip);
  }
  return out;
}

function classes(el: El): string[] {
  return (el.attrs.get("class") ?? "").split(/\s+/).filter(Boolean);
}

function prevElement(el: El): El | null {
  if (!el.parent) return null;
  const sibs = el.parent.children;
  for (let k = sibs.indexOf(el) - 1; k >= 0; k--) {
    const s = sibs[k]!;
    if (s.kind === "el") return s;
    if (s.kind === "text" && s.text.trim() !== "") return null;
  }
  return null;
}

function nextElement(el: El): El | null {
  if (!el.parent) return null;
  const sibs = el.parent.children;
  for (let k = sibs.indexOf(el) + 1; k < sibs.length; k++) {
    const s = sibs[k]!;
    if (s.kind === "el") return s;
    if (s.kind === "text" && s.text.trim() !== "") return null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

function rel(root: string, p: string): string {
  return relative(root, p).split(sep).join("/");
}

function readText(p: string): string {
  const t = readFileSync(p, "utf-8");
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

function listFiles(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const out: string[] = [];
  const visit = (d: string): void => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, ent.name);
      if (ent.isDirectory()) visit(p);
      else if (ent.isFile()) out.push(p);
    }
  };
  visit(dir);
  return out.sort();
}

function within(base: string, p: string): boolean {
  const r = relative(base, p);
  return r === "" || (!r.startsWith("..") && !/^[a-zA-Z]:/.test(r) && !r.startsWith(sep));
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

// ---------------------------------------------------------------------------
// Links, images and anchors (Requirement 26.9, 27.4)
// ---------------------------------------------------------------------------

interface Page {
  abs: string;
  file: string;
  tree: El;
}

function idsOf(tree: El): Set<string> {
  const ids = new Set<string>();
  for (const el of elements(tree)) {
    const id = el.attrs.get("id");
    if (id) ids.add(id);
    if (el.tag === "a" && el.attrs.get("name")) ids.add(el.attrs.get("name")!);
  }
  return ids;
}

const LINK_ATTRS: Array<{ tags: Set<string> | null; attr: string; rule: Rule }> = [
  { tags: new Set(["a", "area", "link", "use", "image"]), attr: "href", rule: "link" },
  { tags: new Set(["use", "image"]), attr: "xlink:href", rule: "link" },
  { tags: new Set(["img", "source", "script", "iframe", "video", "audio", "track", "embed", "input"]), attr: "src", rule: "image-src" },
  { tags: new Set(["img", "source"]), attr: "srcset", rule: "image-src" },
  { tags: new Set(["video"]), attr: "poster", rule: "image-src" },
];

function checkLinks(page: Page, siteDir: string, anchorCache: Map<string, Set<string> | null>, fail: (f: Omit<Failure, "file">) => void): void {
  const anchorsIn = (abs: string): Set<string> | null => {
    if (anchorCache.has(abs)) return anchorCache.get(abs)!;
    let ids: Set<string> | null = null;
    const ext = extname(abs).toLowerCase();
    if (ext === ".html" || ext === ".htm") ids = idsOf(parseHtml(readText(abs)));
    else if (ext === ".svg") ids = new Set([...readText(abs).matchAll(/\sid\s*=\s*["']([^"']+)["']/g)].map((m) => m[1]!));
    anchorCache.set(abs, ids);
    return ids;
  };

  for (const el of elements(page.tree)) {
    for (const spec of LINK_ATTRS) {
      if (spec.tags && !spec.tags.has(el.tag)) continue;
      const raw = el.attrs.get(spec.attr);
      if (raw === undefined) continue;
      const urls = spec.attr === "srcset" ? raw.split(",").map((c) => c.trim().split(/\s+/)[0] ?? "").filter(Boolean) : [raw.trim()];
      for (const url of urls) {
        const where = `<${el.tag} ${spec.attr}="${url}">`;
        if (url === "") {
          fail({ line: el.line, rule: spec.rule, message: `${where} is empty` });
          continue;
        }
        if (/^[a-z][a-z0-9+.-]*:/i.test(url) || url.startsWith("//")) continue; // external, mailto, data
        const hash = url.indexOf("#");
        const pathPart = (hash >= 0 ? url.slice(0, hash) : url).split("?")[0]!;
        const fragment = hash >= 0 ? safeDecode(url.slice(hash + 1)) : null;
        let target = page.abs;
        if (pathPart !== "") {
          const p = safeDecode(pathPart);
          target = p.startsWith("/") ? resolve(siteDir, `.${p}`) : resolve(dirname(page.abs), p);
          if (!within(siteDir, target)) {
            fail({ line: el.line, rule: spec.rule, message: `${where} points outside the site build output` });
            continue;
          }
          if (existsSync(target) && statSync(target).isDirectory()) target = join(target, "index.html");
          else if (p.endsWith("/")) target = join(target, "index.html");
          if (!existsSync(target) || !statSync(target).isFile()) {
            fail({ line: el.line, rule: spec.rule, message: `${where} points to ${rel(siteDir, target)}, which is not in the build output` });
            continue;
          }
        }
        if (fragment === null || fragment === "" || fragment.toLowerCase() === "top") continue;
        const ids = anchorsIn(target);
        if (ids && !ids.has(fragment)) {
          fail({ line: el.line, rule: "anchor", message: `${where}: no element with id "${fragment}" in ${rel(siteDir, target)}` });
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// alt and h1 (Requirement 27.4)
// ---------------------------------------------------------------------------

function checkAltAndH1(page: Page, fail: (f: Omit<Failure, "file">) => void): void {
  const els = elements(page.tree);
  for (const img of els.filter((e) => e.tag === "img")) {
    if (!img.attrs.has("alt")) fail({ line: img.line, rule: "alt", message: `<img src="${img.attrs.get("src") ?? ""}"> has no alt attribute` });
  }
  for (const a of els.filter((e) => e.tag === "a")) {
    const imgs = elements(a).filter((e) => e.tag === "img");
    if (imgs.length === 0 || textOf(a, new Set(["svg"])).trim() !== "") continue;
    if (imgs.some((img) => (img.attrs.get("alt") ?? "").trim() !== "")) continue;
    for (const img of imgs) {
      if (img.attrs.has("alt")) {
        fail({ line: img.line, rule: "alt", message: `<img src="${img.attrs.get("src") ?? ""}"> has an empty alt and is the only content of a link` });
      }
    }
  }
  const h1s = els.filter((e) => e.tag === "h1");
  if (h1s.length === 0) fail({ line: 1, rule: "h1", message: "page has no h1" });
  for (const h of h1s.slice(1)) fail({ line: h.line, rule: "h1", message: `page has ${h1s.length} h1 elements; it needs exactly one` });
}

// ---------------------------------------------------------------------------
// Homepage numbers (Requirements 25.5, 27.4)
// ---------------------------------------------------------------------------

const NO_TEXT = new Set(["head", "script", "style", "template", "svg", "title"]);
const CODE = new Set(["code", "pre", "kbd", "samp"]);
const INLINE = new Set(["span", "strong", "em", "b", "i", "data", "mark", "small", "sub", "sup", "a", "abbr"]);
const UNITS = new Set(["ms", "s", "x", "px", "k", "kb", "mb", "gb", "h", "m", "min", "st", "nd", "rd", "th", "d", "w"]);
const NUMERAL = /(?<![\p{L}\p{N}_.,])(?<![\p{L}\p{N}][-‐])(\d+(?:,\d{3})*(?:\.\d+)?)([\p{L}_][\p{L}\p{N}_]*)?/gu;
const VALUE_BEFORE = /-?\d[\d,]*(?:\.\d+)?(?:\s?(?:tokens|ms|s))?$/;
const EXEMPT_SPANS = [/\b\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?\b/g, /\b\d{1,2}\/\d{1,2}\/\d{4}\b/g, /\bv?\d+\.\d+\.\d+(?:[-+][\w.]+)?\b/g];

export interface Numeral {
  value: string;
  /** Offset in the text. */
  at: number;
  line: number;
}

/** Numerals of a text, outside identifiers, dates and version strings. */
export function findNumerals(text: string, line = 1): Numeral[] {
  let masked = text;
  for (const re of EXEMPT_SPANS) masked = masked.replace(re, (m) => " ".repeat(m.length));
  const out: Numeral[] = [];
  for (const m of masked.matchAll(NUMERAL)) {
    const suffix = m[2];
    if (suffix !== undefined && !UNITS.has(suffix.toLowerCase())) continue;
    const at = m.index ?? 0;
    out.push({ value: m[1]!, at, line: line + (text.slice(0, at).match(/\n/g)?.length ?? 0) });
  }
  return out;
}

/** The text node an Evidence_Index anchor comment belongs to, skipping closing inline tags. */
function textBeforeComment(c: CommentNode): TextNode | null {
  const sibs = c.parent.children;
  let sib: Node | undefined = sibs[sibs.indexOf(c) - 1];
  while (sib && sib.kind === "el" && INLINE.has(sib.tag)) sib = sib.children[sib.children.length - 1];
  return sib && sib.kind === "text" ? sib : null;
}

interface Evidence {
  byId: Map<string, EvidenceEntry>;
  dir: string;
}

function entryProblem(ev: Evidence, id: string, printed: string): string | null {
  const e = ev.byId.get(id);
  if (!e) return `@${id} has no Evidence_Index entry`;
  if (e.unresolved === true) return `@${id} cites an Evidence_Index entry marked unresolved`;
  if (!numbersEqual(printed, e.number)) return `prints ${printed} but Evidence_Index entry @${id} has ${e.number}`;
  const r = resolveField(ev.dir, e.file, e.field);
  if (!r.ok) return `Evidence_Index entry @${id} cannot be resolved: ${r.detail}`;
  if (!numbersEqual(r.value, e.number)) return `Evidence_Index entry @${id} has ${e.number} but ${e.file} field ${e.field} is ${JSON.stringify(r.value)}`;
  return null;
}

function checkHomepageNumbers(page: Page, ev: Evidence, fail: (f: Omit<Failure, "file">) => void): void {
  const anchored = new Map<TextNode, Map<number, { id: string; printed: string }>>();
  for (const n of walk(page.tree)) {
    if (n.kind !== "comment") continue;
    const m = /^@([^\s>]+?)\s*$/.exec(n.text);
    if (!m) continue;
    const t = textBeforeComment(n);
    const v = t ? VALUE_BEFORE.exec(t.text) : null;
    if (!t || !v) {
      fail({ line: n.line, rule: "homepage-number", message: `anchor @${m[1]!} follows no number` });
      continue;
    }
    if (!anchored.has(t)) anchored.set(t, new Map());
    anchored.get(t)!.set(v.index, { id: m[1]!, printed: v[0] });
  }

  for (const n of walk(page.tree)) {
    if (n.kind === "text") {
      if (hasAncestor(n, NO_TEXT) || hasAncestor(n, CODE)) continue;
      const marks = anchored.get(n);
      for (const num of findNumerals(n.text, n.line)) {
        const a = marks?.get(num.at) ?? marks?.get(num.at - 1); // a leading minus belongs to the anchored value
        if (!a) {
          fail({ line: num.line, rule: "homepage-number", message: `number ${num.value} has no Evidence_Index entry` });
          continue;
        }
        const problem = entryProblem(ev, a.id, a.printed);
        if (problem) fail({ line: num.line, rule: "homepage-number", message: `number ${num.value}: ${problem}` });
      }
    } else if (n.kind === "el" && n.tag === "img" && !hasAncestor(n, NO_TEXT)) {
      const alt = n.attrs.get("alt") ?? "";
      const ids = (n.attrs.get("data-ev") ?? "").split(/\s+/).filter(Boolean);
      for (const num of findNumerals(alt, n.line)) {
        const backing = ids.find((id) => {
          const e = ev.byId.get(id);
          return e !== undefined && numbersEqual(num.value, e.number);
        });
        if (!backing) {
          fail({ line: n.line, rule: "homepage-number", message: `number ${num.value} in alt text has no Evidence_Index entry (list its id in data-ev)` });
          continue;
        }
        const problem = entryProblem(ev, backing, num.value);
        if (problem) fail({ line: n.line, rule: "homepage-number", message: `number ${num.value} in alt text: ${problem}` });
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Shown commands (Requirements 25.8, 26.7, 26.9)
// ---------------------------------------------------------------------------

const SHELL = new Set(["bash", "sh", "shell", "zsh", "console", "powershell", "pwsh", "ps1", "ps", "cmd", "bat", "fish"]);

export interface ShownCommand {
  command: string;
  line: number;
  /** The element whose text and neighbours may carry the "not run" label. */
  block: El;
}

function codeLanguage(pre: El): string {
  const code = pre.children.find((c): c is El => c.kind === "el" && c.tag === "code");
  for (const el of [code, pre]) {
    if (!el) continue;
    for (const c of classes(el)) {
      const m = /^(?:language|lang)-(.+)$/.exec(c);
      if (m) return m[1]!.toLowerCase();
    }
    const d = el.attrs.get("data-lang");
    if (d) return d.toLowerCase();
  }
  const wrap = pre.parent && classes(pre.parent).includes("code-block") ? pre.parent : null;
  const chip = wrap ? elements(wrap).find((e) => classes(e).includes("code-lang")) : undefined;
  return chip ? textOf(chip).trim().toLowerCase() : "";
}

function stripPrompt(s: string): string {
  return s.replace(/^(?:\$|PS>|PS [^>]*>|>)\s+/, "");
}

/** Every command shown on a page. */
export function shownCommands(tree: El): ShownCommand[] {
  const out: ShownCommand[] = [];
  for (const el of elements(tree)) {
    if (hasAncestor(el, NO_TEXT)) continue;
    if (el.attrs.has("data-command")) {
      const cmd = stripPrompt((el.attrs.get("data-command") || textOf(el)).trim());
      if (cmd !== "") out.push({ command: cmd, line: el.line, block: el });
      continue;
    }
    if (el.tag !== "pre" || hasAncestor(el, new Set(["pre"]))) continue;
    if (elements(el).some((e) => e.attrs.has("data-command"))) continue;
    const shell = SHELL.has(codeLanguage(el));
    const block = el.parent && classes(el.parent).includes("code-block") ? el.parent : el;
    const lines = textOf(el).split("\n");
    let pending: { text: string; line: number } | null = null;
    lines.forEach((rawLine, k) => {
      const line = el.line + k;
      const t = rawLine.trim();
      let cmd: string | null = null;
      if (pending) cmd = t;
      else if (shell) cmd = t === "" || /^(#|REM\b|::)/i.test(t) ? null : stripPrompt(t);
      else if (/^\$\s/.test(t)) cmd = stripPrompt(t);
      if (cmd === null) return;
      const joined = pending ? `${pending.text} ${cmd}` : cmd;
      const start = pending ? pending.line : line;
      if (/\s(\\|`)$/.test(joined)) {
        pending = { text: joined.replace(/\s(\\|`)$/, "").trimEnd(), line: start };
        return;
      }
      pending = null;
      if (joined !== "") out.push({ command: joined, line: start, block });
    });
    const left = pending as { text: string; line: number } | null;
    if (left && left.text !== "") out.push({ command: left.text, line: left.line, block });
  }
  return out;
}

function hasNotRunLabel(block: El): boolean {
  const near = [block, prevElement(block), nextElement(block)].filter((e): e is El => e !== null);
  return near.some((e) => /\bnot run\b/i.test(textOf(e)));
}

export interface CommandRecords {
  commands: Set<string>;
  failures: Failure[];
}

/** Reads and validates `docs/evidence/commands/*.json`. */
export function loadCommandRecords(root: string, evidenceDir: string, entries: EvidenceEntry[]): CommandRecords {
  const dir = join(evidenceDir, "commands");
  const commands = new Set<string>();
  const failures: Failure[] = [];
  const indexed = new Set(entries.map((e) => e.file.replace(/\\/g, "/").split("#")[0]!));
  if (!existsSync(dir)) return { commands, failures };
  for (const abs of listFiles(dir).filter((p) => p.toLowerCase().endsWith(".json"))) {
    const file = rel(root, abs);
    const bad = (message: string): void => {
      failures.push({ file, line: 1, rule: "command", message });
    };
    let rec: unknown;
    try {
      rec = JSON.parse(readText(abs));
    } catch (e) {
      bad(`command record is not valid JSON: ${(e as Error).message}`);
      continue;
    }
    if (rec === null || typeof rec !== "object" || Array.isArray(rec)) {
      bad("command record is not a JSON object");
      continue;
    }
    const r = rec as Record<string, unknown>;
    const missing: string[] = [];
    if (typeof r["id"] !== "string" || r["id"] === "") missing.push("id");
    if (typeof r["command"] !== "string" || r["command"].trim() === "") missing.push("command");
    if (typeof r["ranAt"] !== "string" || Number.isNaN(Date.parse(r["ranAt"]))) missing.push("ranAt");
    if (typeof r["exitCode"] !== "number" || !Number.isInteger(r["exitCode"])) missing.push("exitCode");
    if (typeof r["platform"] !== "string" || r["platform"] === "") missing.push("platform");
    if (missing.length > 0) {
      bad(`command record has a missing or invalid ${missing.join(", ")}`);
      continue;
    }
    const key = rel(evidenceDir, abs);
    if (!indexed.has(key)) {
      bad(`command record has no Evidence_Index entry with file "${key}"`);
      continue;
    }
    commands.add((r["command"] as string).trim());
  }
  return { commands, failures };
}

function checkCommands(page: Page, records: Set<string>, fail: (f: Omit<Failure, "file">) => void): void {
  for (const c of shownCommands(page.tree)) {
    if (records.has(c.command) || hasNotRunLabel(c.block)) continue;
    fail({ line: c.line, rule: "command", message: `command "${c.command}" has no evidence record in docs/evidence/commands/ and no "not run" label` });
  }
}

// ---------------------------------------------------------------------------
// Prose sentence length (Requirement 25.13)
// ---------------------------------------------------------------------------

const PROSE = new Set(["p", "li", "blockquote", "dd"]);
const NOT_PROSE = new Set([...NO_TEXT, "pre", "table", "h1", "h2", "h3", "h4", "h5", "h6", "noscript"]);

interface Block {
  text: string;
  /** Start offset in `text` and line of each piece. */
  pieces: Array<{ at: number; line: number; text: string }>;
}

function proseBlocks(tree: El): Block[] {
  const blocks: Block[] = [];
  const visit = (node: El, cur: Block | null): void => {
    for (const c of node.children) {
      if (c.kind === "text") {
        if (cur) {
          cur.pieces.push({ at: cur.text.length, line: c.line, text: c.text });
          cur.text += c.text;
        }
      } else if (c.kind === "el") {
        if (NOT_PROSE.has(c.tag)) continue;
        if (c.tag === "br" && cur) {
          cur.pieces.push({ at: cur.text.length, line: c.line, text: " " });
          cur.text += " ";
          continue;
        }
        if (PROSE.has(c.tag)) {
          const b: Block = { text: "", pieces: [] };
          visit(c, b);
          blocks.push(b);
        } else visit(c, cur);
      }
    }
  };
  visit(tree, null);
  return blocks;
}

function lineOf(b: Block, offset: number): number {
  let line = b.pieces[0]?.line ?? 1;
  for (const p of b.pieces) {
    if (p.at > offset) break;
    line = p.line + (p.text.slice(0, offset - p.at).match(/\n/g)?.length ?? 0);
  }
  return line;
}

export function countWords(sentence: string): number {
  return sentence.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

/** Sentences of a text with their start offsets; splits after . ! ? (and closing quotes) followed by whitespace. */
export function splitSentences(text: string): Array<{ text: string; at: number }> {
  const out: Array<{ text: string; at: number }> = [];
  let start = 0;
  const push = (end: number): void => {
    const s = text.slice(start, end);
    const lead = s.length - s.trimStart().length;
    if (s.trim() !== "") out.push({ text: s.trim(), at: start + lead });
  };
  for (const m of text.matchAll(/[.!?]+["'”’)\]]*(?=\s)/g)) {
    const end = (m.index ?? 0) + m[0].length;
    push(end);
    start = end;
  }
  push(text.length);
  return out;
}

function checkSentences(page: Page, maxWords: number, fail: (f: Omit<Failure, "file">) => void): void {
  for (const b of proseBlocks(page.tree)) {
    for (const s of splitSentences(b.text)) {
      const n = countWords(s.text);
      if (n <= maxWords) continue;
      const words = s.text.replace(/\s+/g, " ").split(" ");
      fail({
        line: lineOf(b, s.at),
        rule: "sentence-length",
        message: `sentence has ${n} words; the Style_Guide maximum is ${maxWords}: "${words.slice(0, 8).join(" ")} ..."`,
      });
    }
  }
}

export function styleGuideMax(text: string | null): number {
  const m = text ? /\*\*(\d+)\s+words or fewer\*\*/i.exec(text) : null;
  return m ? Number(m[1]) : DEFAULT_MAX_WORDS;
}

// ---------------------------------------------------------------------------
// Docs pages and llms.txt (Requirements 26.1, 26.6, 26.9)
// ---------------------------------------------------------------------------

function checkDocsPages(root: string, siteDir: string, docPages: string[], out: Failure[]): void {
  const expected = new Set(DOC_PAGES.map((p) => join(siteDir, "docs", p.slug, "index.html")));
  for (const p of expected) {
    if (!existsSync(p)) out.push({ file: rel(root, p), line: 1, rule: "docs-page", message: "docs page is missing from the build output (run npm run site-build)" });
  }
  for (const p of docPages) {
    if (!expected.has(p)) out.push({ file: rel(root, p), line: 1, rule: "docs-page", message: `not one of the seven docs pages (${DOC_PAGES.map((d) => d.slug).join(", ")})` });
  }
}

export function checkLlmsTxt(text: string | null, file: string, baseUrl: string, built: Set<string>): Failure[] {
  const out: Failure[] = [];
  const f = (line: number, message: string): void => {
    out.push({ file, line, rule: "llms-txt", message });
  };
  if (text === null) {
    f(1, "llms.txt is missing from the build output");
    return out;
  }
  const seen = new Map<string, number>();
  const prefix = `${baseUrl}/docs/`;
  text.split(/\r?\n/).forEach((l, k) => {
    const line = k + 1;
    const m = /^\s*[-*]\s+\[([^\]]*)\]\(([^)\s]+)\)(?::\s*(.*))?$/.exec(l);
    if (!m) return;
    const url = m[2]!;
    const summary = (m[3] ?? "").trim();
    const slugM = url.startsWith(prefix) ? /^([a-z0-9-]+)\/$/.exec(url.slice(prefix.length)) : null;
    const slug = slugM?.[1];
    if (!slug || !DOC_PAGES.some((p) => p.slug === slug)) {
      f(line, `lists ${url}, which is not one of the seven docs pages under ${prefix}`);
      return;
    }
    if (!built.has(slug)) f(line, `lists ${url}, but site/docs/${slug}/index.html does not exist`);
    if (seen.has(slug)) f(line, `lists ${slug} again (first at line ${seen.get(slug)!})`);
    else seen.set(slug, line);
    if (summary === "") f(line, `entry for ${slug} has no summary`);
    else if ([...summary].length > SUMMARY_MAX) f(line, `summary for ${slug} has ${[...summary].length} characters; the maximum is ${SUMMARY_MAX}`);
  });
  for (const p of DOC_PAGES) if (!seen.has(p.slug)) f(1, `omits the ${p.slug} page (${prefix}${p.slug}/)`);
  return out;
}

// ---------------------------------------------------------------------------
// Credits (Requirements 24.3, 24.9)
// ---------------------------------------------------------------------------

const CREDITED_EXT = new Set([".svg", ".png", ".jpg", ".jpeg", ".gif", ".webp", ".avif", ".ico", ".bmp", ".woff", ".woff2", ".ttf", ".otf", ".eot"]);

interface CreditRow {
  line: number;
  author: string;
  licence: string;
}

export function parseCredits(md: string): Map<string, CreditRow> {
  const rows = new Map<string, CreditRow>();
  const lines = md.split(/\r?\n/);
  const cells = (l: string): string[] => l.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
  let cols: { file: number; author: number; licence: number } | null = null;
  lines.forEach((l, k) => {
    if (!l.trim().startsWith("|")) {
      cols = null;
      return;
    }
    const c = cells(l);
    if (c.every((x) => /^:?-+:?$/.test(x))) return;
    if (!cols) {
      const file = c.findIndex((x) => /^file$/i.test(x));
      const author = c.findIndex((x) => /author/i.test(x));
      const licence = c.findIndex((x) => /licen[cs]e/i.test(x));
      if (file >= 0) cols = { file, author, licence };
      return;
    }
    const raw = c[cols.file] ?? "";
    const path = (/`([^`]+)`/.exec(raw)?.[1] ?? raw).trim().replace(/^\.?\//, "").replace(/^site\//, "");
    if (path === "") return;
    rows.set(path, { line: k + 1, author: cols.author >= 0 ? (c[cols.author] ?? "") : "", licence: cols.licence >= 0 ? (c[cols.licence] ?? "") : "" });
  });
  return rows;
}

function checkCredits(root: string, siteDir: string, out: Failure[]): void {
  const creditsPath = join(siteDir, "CREDITS.md");
  const creditsFile = rel(root, creditsPath);
  const files = listFiles(siteDir).filter((p) => CREDITED_EXT.has(extname(p).toLowerCase()));
  if (!existsSync(creditsPath)) {
    out.push({ file: creditsFile, line: 1, rule: "credits", message: "site/CREDITS.md is missing" });
    return;
  }
  const rows = parseCredits(readText(creditsPath));
  for (const abs of files) {
    const key = rel(siteDir, abs);
    const row = rows.get(key);
    if (!row) out.push({ file: rel(root, abs), line: 1, rule: "credits", message: `no row in ${creditsFile} names its author and licence` });
    else if (row.author === "" || row.licence === "") {
      out.push({ file: creditsFile, line: row.line, rule: "credits", message: `row for ${key} has no ${row.author === "" ? "author" : "licence"}` });
    }
  }
  for (const [key, row] of rows) {
    if (!existsSync(join(siteDir, ...key.split("/")))) out.push({ file: creditsFile, line: row.line, rule: "credits", message: `lists ${key}, which does not exist in site/` });
  }
}

// ---------------------------------------------------------------------------
// Claim check (Requirements 22.6, 27.4)
// ---------------------------------------------------------------------------

export function runClaimCheck(root: string): ClaimCheckRun {
  const script = join(root, ...CLAIM_CHECK_PATH.split("/"));
  if (!existsSync(script)) return { available: false, code: -1, output: "" };
  const r = spawnSync(process.execPath, [script], { cwd: root, encoding: "utf-8", timeout: 120_000 });
  const output = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  if (r.error) return { available: true, code: -1, output: `${output}\n${r.error.message}` };
  return { available: true, code: r.status ?? -1, output };
}

export function claimFailures(run: ClaimCheckRun, root: string): Failure[] {
  if (!run.available) return [{ file: CLAIM_CHECK_PATH, line: 1, rule: "claim-check", message: "claim check not available (build it with npm run build:scripts)" }];
  if (run.code === 0) return [];
  const out: Failure[] = [];
  for (const l of run.output.split(/\r?\n/)) {
    const m = /^(.+?):(\d+)(?::\d+)?:\s*(.+)$/.exec(l.trim());
    if (!m) continue;
    const p = m[1]!;
    const file = /^[a-zA-Z]:[\\/]|^\//.test(p) ? rel(root, p) : p.replace(/\\/g, "/");
    out.push({ file, line: Number(m[2]), rule: "claim-check", message: m[3]! });
  }
  if (out.length === 0) {
    const tail = run.output.trim().split(/\r?\n/).filter(Boolean).slice(-3).join(" | ");
    out.push({ file: CLAIM_CHECK_PATH, line: 1, rule: "claim-check", message: `claim check exited with code ${run.code}${tail ? `: ${tail}` : ""}` });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Entry
// ---------------------------------------------------------------------------

function loadEntries(path: string): { entries: EvidenceEntry[]; problem: string | null } {
  if (!existsSync(path)) return { entries: [], problem: "Evidence_Index file does not exist" };
  try {
    const parsed = JSON.parse(readText(path)) as { entries?: unknown };
    if (!Array.isArray(parsed.entries)) return { entries: [], problem: 'Evidence_Index has no "entries" array' };
    return { entries: parsed.entries as EvidenceEntry[], problem: null };
  } catch (e) {
    return { entries: [], problem: `Evidence_Index is not valid JSON: ${(e as Error).message}` };
  }
}

export function runSiteCheck(opts: SiteCheckOptions): SiteCheckResult {
  const root = resolve(opts.root);
  const siteDir = join(root, "site");
  const evidenceDir = join(root, "docs", "evidence");
  const baseUrl = normalizeBaseUrl(opts.baseUrl ?? DEFAULT_BASE_URL);
  const failures: Failure[] = [];

  const indexPath = join(evidenceDir, "evidence-index.json");
  const { entries, problem } = loadEntries(indexPath);
  if (problem) failures.push({ file: rel(root, indexPath), line: 1, rule: "homepage-number", message: problem });
  const ev: Evidence = { byId: new Map(entries.map((e) => [e.id, e])), dir: evidenceDir };

  const guidePath = join(root, "docs", "style-guide.md");
  const maxWords = styleGuideMax(existsSync(guidePath) ? readText(guidePath) : null);

  const records = loadCommandRecords(root, evidenceDir, entries);
  failures.push(...records.failures);

  const homeAbs = join(siteDir, "index.html");
  const docPages = listFiles(join(siteDir, "docs")).filter((p) => /\.html?$/i.test(p));
  const pageFiles = [...(existsSync(homeAbs) ? [homeAbs] : []), ...docPages];
  if (!existsSync(homeAbs)) failures.push({ file: rel(root, homeAbs), line: 1, rule: "link", message: "the Homepage site/index.html is missing" });

  const anchorCache = new Map<string, Set<string> | null>();
  for (const abs of pageFiles) {
    const page: Page = { abs, file: rel(root, abs), tree: parseHtml(readText(abs)) };
    anchorCache.set(abs, idsOf(page.tree));
    const fail = (f: Omit<Failure, "file">): void => {
      failures.push({ file: page.file, ...f });
    };
    checkLinks(page, siteDir, anchorCache, fail);
    checkAltAndH1(page, fail);
    if (abs === homeAbs) checkHomepageNumbers(page, ev, fail);
    checkCommands(page, records.commands, fail);
    checkSentences(page, maxWords, fail);
  }

  checkDocsPages(root, siteDir, docPages, failures);
  const llmsPath = join(siteDir, "llms.txt");
  const built = new Set(DOC_PAGES.filter((p) => existsSync(join(siteDir, "docs", p.slug, "index.html"))).map((p) => p.slug));
  failures.push(...checkLlmsTxt(existsSync(llmsPath) ? readText(llmsPath) : null, rel(root, llmsPath), baseUrl, built));

  checkCredits(root, siteDir, failures);

  const cssPath = join(siteDir, "styles.css");
  if (!existsSync(cssPath)) failures.push({ file: rel(root, cssPath), line: 1, rule: "contrast", message: "site/styles.css is missing" });
  else for (const c of checkContrast(readText(cssPath)).failures) failures.push({ file: rel(root, cssPath), line: c.line, rule: "contrast", message: c.message });

  failures.push(...claimFailures((opts.claimCheck ?? runClaimCheck)(root), root));

  failures.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : a.line - b.line));
  return { failures, pages: pageFiles.length, maxWords };
}

export function formatFailure(f: Failure): string {
  return `${f.file}:${f.line}: ${f.rule}: ${f.message}`;
}

export function formatSummary(r: SiteCheckResult): string {
  const counts = new Map<string, number>();
  for (const f of r.failures) counts.set(f.rule, (counts.get(f.rule) ?? 0) + 1);
  const byRule = [...counts].map(([k, v]) => `${k} ${v}`).join(", ");
  return `site check: ${r.pages} page(s) scanned, ${r.failures.length} failure(s)${byRule ? ` (${byRule})` : ""}.`;
}

export function main(argv: string[], out: (s: string) => void = (s) => console.log(s), err: (s: string) => void = (s) => console.error(s)): number {
  let root = ".";
  let baseUrl: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    const v = argv[i + 1];
    if ((a === "--root" || a === "--base-url") && v !== undefined && !v.startsWith("--")) {
      if (a === "--root") root = v;
      else baseUrl = v;
      i++;
    } else {
      err(`site-check: unknown or incomplete argument: ${a}`);
      err("usage: site-check [--root <dir>] [--base-url <url>]");
      return 2;
    }
  }
  let r: SiteCheckResult;
  try {
    r = runSiteCheck({ root, baseUrl });
  } catch (e) {
    err(`site-check: ${(e as Error).message}`);
    return 2;
  }
  for (const f of r.failures) out(formatFailure(f));
  out(formatSummary(r));
  return r.failures.length === 0 ? 0 : 1;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
