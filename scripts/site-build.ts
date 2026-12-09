/**
 * site-build: puts Evidence_Index values into the homepage (Requirement 19.5, 19.11)
 * and generates the Docs_Site (Requirements 26.1, 26.2, 26.3, 26.6).
 *
 * Edits `site/index.html` in place, and, when `site/docs-src/` exists, writes
 * `site/docs/<slug>/index.html` for each of the seven pages and `site/llms.txt`.
 *
 * 1. Legacy results region. When `docs/evidence/ab-table.md` exists, the text between
 *    `<!--site:results:start-->` and `<!--site:results:end-->` is replaced with an
 *    HTML copy of its AB table: the caption from `abCaption`, then one table per
 *    settings group. Each row sits on one line, every numeric cell keeps the same
 *    `<!--@id-->` anchor the README uses, and each row shows its run id and its LLM
 *    label ("live LLM" or "mock LLM", read from that row's Evidence_Index entries).
 *    When the file does not exist, the region (the "published after the live run"
 *    state) is left unchanged.
 * 2. Single values. Every `<span data-ev="ID">value</span><!--@ID-->` gets the
 *    `number` of the index entry ID as its value.
 *
 * Fails with exit 1 and writes nothing on: missing or duplicated region markers,
 * an anchor with no index entry, an anchor whose printed value differs from its
 * entry's `number`, an entry marked `unresolved`, a "mock LLM" entry whose line
 * lacks the text "mock LLM", a `data-ev` span whose anchor names a different id,
 * or an AB table that does not parse.
 *
 * Docs pages (see `buildDocs`): each `site/docs-src/<slug>.md` (front matter
 * `title:` optional when the page has an H1, `summary:` required, at most 160
 * characters) is rendered with `site/templates/docs.html`: a sidebar navigation
 * of all seven pages (grouped as in NAV_GROUPS) marking the current one, with
 * that page's H2 and H3 headings nested under it, a `nav.docs-toc` copy of the
 * same headings, and a collapsed "On this page" `<details>` above the first H2 that the
 * stylesheet hides at 1024 px and wider. `llms.txt` lists each built page once
 * with its absolute URL and summary. Evidence_Index anchors in the sources are
 * checked like the homepage's. A missing docs-src folder only prints a message;
 * a missing page source prints a warning and that page is not built.
 *
 * Options:
 *   --root <dir>      repository root (default: process.cwd())
 *   --site <path>     page to edit (default: <root>/site/index.html)
 *   --check           report only; exit 1 when a page or docs file would change
 *   --base-url <url>  absolute site URL for llms.txt and canonical links
 *                     (default: https://twinport.pages.dev)
 *   --docs-src <dir>  docs sources (default: <root>/site/docs-src)
 *   --out <dir>       docs output root (default: <root>/site)
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { abCaption, parseAbTable } from "../src/ab.js";
import { buildCatalogTree, DOCS_PAGE } from "../src/catalog/build.js";
import { CATALOG_PAIRS } from "../src/catalog/task-kinds.js";
import { escHtml, type Heading, parseFrontMatter, renderMarkdown } from "./lib/markdown.js";
import { type EvidenceEntry, extractAnchors, numbersEqual } from "./lib/numbers.js";

export const RESULTS_START = "<!--site:results:start-->";
export const RESULTS_END = "<!--site:results:end-->";
const ANCHOR_RE = /<!--@([^\s>]+?)\s*-->/g;
const SPAN_RE = /<span data-ev="([^"]+)">([^<]*)<\/span><!--@([^\s>]+?)\s*-->/g;
const TWINPORT_HOME = /<main\b[^>]*\sdata-twinport-home(?=[\s>])/;
const HEAD_PREFIX = "| Function | Arm | Run id |";
const MOCK_TEXT = "mock LLM";
const LIVE_TEXT = "live LLM";

/** AB table columns shown on the page, by their header in `ab-table.md`. */
const SHOWN = [
  "Function",
  "Arm",
  "Run id",
  "Model",
  "Compile",
  "Tests",
  "Input tokens",
  "Output tokens",
  "Verify time",
  "Repairs",
  "N",
  "SIE",
  "Token limit",
  "Pair",
] as const;

export interface BuildResult {
  ok: boolean;
  html: string;
  problems: string[];
  /** One line per value set, `<id> = <number>`. */
  updates: string[];
  /** True when the results region was rebuilt from ab-table.md. */
  resultsBuilt: boolean;
}

/** Cell text as HTML: anchors kept verbatim, backticks dropped, everything else escaped. */
export function cellHtml(cell: string): string {
  let out = "";
  let last = 0;
  for (const m of cell.matchAll(ANCHOR_RE)) {
    out += escHtml(cell.slice(last, m.index).replace(/`/g, ""));
    out += `<!--@${m[1]}-->`;
    last = (m.index ?? 0) + m[0].length;
  }
  return out + escHtml(cell.slice(last).replace(/`/g, ""));
}

/** Splits a markdown table row into cells, honouring `\|` and `\\` escapes. */
function splitRow(line: string): string[] {
  const body = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "\\" && i + 1 < body.length && (body[i + 1] === "|" || body[i + 1] === "\\")) {
      cur += body[i + 1];
      i++;
    } else if (c === "|") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += c;
    }
  }
  cells.push(cur.trim());
  return cells;
}

function idPart(s: string): string {
  return s.replace(/[^A-Za-z0-9._-]/g, "_");
}

/** "mock LLM" when any index entry of the row is mock, else "live LLM" when any is live. */
function rowLabel(entries: EvidenceEntry[], fn: string, arm: string, runId: string): string {
  const prefix = `ab-${idPart(fn)}-${arm}-${idPart(runId)}-`;
  const mine = entries.filter((e) => e.id.startsWith(prefix));
  if (mine.some((e) => e.llmLabel === "mock LLM")) return MOCK_TEXT;
  if (mine.some((e) => e.llmLabel === "live LLM")) return LIVE_TEXT;
  return "LLM label not recorded";
}

/** Renders the AB table markdown as the HTML that goes inside the results region. */
export function renderResults(md: string, entries: EvidenceEntry[]): string {
  const rows = parseAbTable(md); // throws on a malformed table
  if (rows.length === 0) throw new Error("ab-table.md has no AB table rows");
  const out: string[] = [
    `    <p class="ab-caption">${escHtml(abCaption(rows))}</p>`,
    `    <p class="ab-source">Source: <a href="https://github.com/ducvuathuduc/inferathon-migration-agent/blob/master/docs/evidence/ab-table.md">docs/evidence/ab-table.md</a>. Each run directory is under <a href="https://github.com/ducvuathuduc/inferathon-migration-agent/tree/master/docs/evidence">docs/evidence</a>.</p>`,
  ];
  let header: string[] | null = null;
  const close = (): void => {
    if (header) out.push("        </tbody>", "      </table>", "    </div>");
    header = null;
  };
  for (const raw of md.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith("Settings group")) {
      close();
      out.push(`    <p class="ab-group">${cellHtml(line)}</p>`);
      continue;
    }
    if (line.startsWith(HEAD_PREFIX)) {
      close();
      header = splitRow(line);
      const th = ["Function", "Arm", "Run id", "LLM", ...SHOWN.slice(3)]
        .map((h) => `<th scope="col">${escHtml(h)}</th>`)
        .join("");
      out.push('    <div class="table-wrap">', '      <table class="ab-table">', `        <thead><tr>${th}</tr></thead>`, "        <tbody>");
      continue;
    }
    if (!header) continue;
    if (/^\|[-|\s:]+\|$/.test(line)) continue;
    if (!line.startsWith("|")) {
      close();
      continue;
    }
    const cells = splitRow(line);
    const at = (name: string): string => cells[header!.indexOf(name)] ?? "";
    const fn = at("Function");
    const arm = at("Arm");
    const runId = at("Run id");
    const label = rowLabel(entries, fn, arm, runId);
    const labelClass = label === MOCK_TEXT ? "label-mock" : label === LIVE_TEXT ? "label-live" : "";
    const td = (name: string, html: string, cls = ""): string =>
      `<td data-label="${escHtml(name)}"${cls ? ` class="${cls}"` : ""}>${html}</td>`;
    const tds = [
      td("Function", cellHtml(fn)),
      td("Arm", cellHtml(arm)),
      td("Run id", `<code>${cellHtml(runId)}</code>`),
      td("LLM", escHtml(label), labelClass),
      ...SHOWN.slice(3).map((name) => td(name, cellHtml(at(name)))),
    ];
    out.push(`          <tr>${tds.join("")}</tr>`);
  }
  close();
  return out.join("\n");
}

/** Applies both passes to `html`. Pure: reads nothing, writes nothing. */
export function buildSite(html: string, entries: EvidenceEntry[], abTableMd: string | null): BuildResult {
  const problems: string[] = [];
  const updates: string[] = [];
  const byId = new Map(entries.map((e) => [e.id, e]));
  let resultsBuilt = false;

  const starts = html.split(RESULTS_START).length - 1;
  const ends = html.split(RESULTS_END).length - 1;
  let out = html;
  if (TWINPORT_HOME.test(html)) {
    if (starts !== 0 || ends !== 0) problems.push("markers: Twinport cannot show legacy AB results");
  } else if (starts !== 1 || ends !== 1 || html.indexOf(RESULTS_START) > html.indexOf(RESULTS_END)) {
    problems.push(`markers: expected one ${RESULTS_START} before one ${RESULTS_END}, found ${starts} and ${ends}`);
  } else if (abTableMd !== null) {
    try {
      const body = renderResults(abTableMd, entries);
      const a = out.indexOf(RESULTS_START) + RESULTS_START.length;
      const b = out.indexOf(RESULTS_END);
      out = `${out.slice(0, a)}\n${body}\n${out.slice(b)}`;
      resultsBuilt = true;
    } catch (e) {
      problems.push(`ab-table: ${(e as Error).message}`);
    }
  }

  out = out.replace(SPAN_RE, (whole, dataId: string, _old: string, anchorId: string) => {
    if (dataId !== anchorId) {
      problems.push(`span: data-ev="${dataId}" is followed by anchor @${anchorId}`);
      return whole;
    }
    const e = byId.get(dataId);
    if (!e) return whole; // reported by the anchor pass below
    updates.push(`${e.id} = ${e.number}`);
    return `<span data-ev="${dataId}">${escHtml(e.number)}</span><!--@${anchorId}-->`;
  });

  const lines = out.split(/\r?\n/);
  for (const a of extractAnchors(out.replace(SPAN_RE, "$2<!--@$3-->"))) {
    const e = byId.get(a.id);
    if (!e) {
      problems.push(`anchor: @${a.id} at line ${a.line} has no Evidence_Index entry`);
      continue;
    }
    if (e.unresolved === true) problems.push(`anchor: @${a.id} at line ${a.line} cites an entry marked unresolved`);
    if (!numbersEqual(a.value, e.number)) {
      problems.push(`anchor: @${a.id} at line ${a.line} prints ${JSON.stringify(a.value)} but the Evidence_Index number is ${JSON.stringify(e.number)}`);
    }
    if (e.llmLabel === "mock LLM" && !(lines[a.line - 1] ?? "").includes(MOCK_TEXT)) {
      problems.push(`anchor: @${a.id} at line ${a.line} is a mock LLM number but the line lacks "${MOCK_TEXT}"`);
    }
    if (resultsBuilt && !updates.some((u) => u.startsWith(`${e.id} = `))) updates.push(`${e.id} = ${e.number}`);
  }

  return { ok: problems.length === 0, html: out, problems, updates, resultsBuilt };
}

// ---------------------------------------------------------------------------
// Docs generator (task 27.4, Requirements 26.1, 26.2, 26.3, 26.6)
// ---------------------------------------------------------------------------

export interface DocPage {
  slug: string;
  /** Label in the left navigation and the pager. */
  nav: string;
}

/** The seven Docs_Site pages, in navigation order (Requirement 26.1). */
export const DOC_PAGES: readonly DocPage[] = [
  { slug: "getting-started", nav: "Getting started" },
  { slug: "install", nav: "Install" },
  { slug: "catalog", nav: "Skills and agents catalog" },
  { slug: "language-pairs", nav: "Language pairs" },
  { slug: "parity-engine", nav: "Parity engine" },
  { slug: "benchmark", nav: "Benchmark" },
  { slug: "safety", nav: "Safety" },
];

export const DEFAULT_BASE_URL = "https://twinport.pages.dev";
export const SUMMARY_MAX = 160;
const TEMPLATE_KEYS = ["title", "description", "canonical", "root", "nav", "content", "pager", "toc"] as const;

export interface DocSource {
  slug: string;
  markdown: string;
}

export interface BuiltDoc {
  slug: string;
  /** Output path relative to the site root, with `/` separators. */
  path: string;
  url: string;
  title: string;
  summary: string;
  html: string;
  toc: Heading[];
}

export interface DocsResult {
  ok: boolean;
  problems: string[];
  /** Pages of DOC_PAGES with no source; they are left out of the build and of llms.txt. */
  missing: string[];
  pages: BuiltDoc[];
  llmsTxt: string;
}

export function normalizeBaseUrl(url: string): string {
  const u = url.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/?#]+(?:\/[^\s?#]*)?$/i.test(u)) throw new Error(`--base-url must be an http(s) URL, got ${JSON.stringify(url)}`);
  return u;
}

export function pageUrl(baseUrl: string, slug: string): string {
  return `${baseUrl}/docs/${slug}/`;
}

/**
 * Sidebar groups, in the order the Crush-style right sidebar shows them: a link to the
 * Homepage, the top-level pages, then collapsible groups. Every DOC_PAGES slug appears once.
 */
export const NAV_GROUPS: ReadonlyArray<{ label: string | null; slugs: readonly string[] }> = [
  { label: null, slugs: ["getting-started", "install"] },
  { label: "Reference", slugs: ["catalog", "language-pairs", "parity-engine"] },
  { label: "Proof", slugs: ["benchmark", "safety"] },
];

function navItem(slug: string, current: string, toc: Heading[]): string {
  const p = DOC_PAGES.find((d) => d.slug === slug)!;
  if (p.slug !== current) return `            <li><a href="../${p.slug}/">${escHtml(p.nav)}</a></li>`;
  const nested = toc.length
    ? `\n              <ul class="nav-toc">\n${toc.map((h) => `                <li class="toc-h${h.level}"><a href="#${h.id}">${h.text}</a></li>`).join("\n")}\n              </ul>\n            `
    : "";
  return `            <li><a href="../${p.slug}/" aria-current="page">${escHtml(p.nav)}</a>${nested}</li>`;
}

/** Right sidebar: Homepage link, pages and groups; the current page's H2 and H3 nest under it. */
function navHtml(current: string, toc: Heading[] = []): string {
  const out: string[] = [];
  for (const g of NAV_GROUPS) {
    const items = g.slugs.map((s) => navItem(s, current, toc));
    if (g.label === null) {
      out.push('          <ul class="nav-list">', '            <li><a href="../../">Twinport</a></li>', ...items, "          </ul>");
    } else {
      out.push(
        '          <details class="nav-group" open>',
        `            <summary>${escHtml(g.label)}</summary>`,
        '            <ul class="nav-list">',
        ...items,
        "            </ul>",
        "          </details>",
      );
    }
  }
  return out.join("\n");
}

function tocList(toc: Heading[]): string {
  return [
    '<ul class="toc-list">',
    ...toc.map((h) => `<li class="toc-h${h.level}"><a href="#${h.id}">${h.text}</a></li>`),
    "</ul>",
  ].join("\n");
}

function pagerHtml(slug: string, summaries: ReadonlyMap<string, string> = new Map()): string {
  const at = DOC_PAGES.findIndex((p) => p.slug === slug);
  const prev = DOC_PAGES[at - 1];
  const next = DOC_PAGES[at + 1];
  const desc = (s: string): string => {
    const d = summaries.get(s);
    return d ? `<span class="pager-desc">${escHtml(d)}</span>` : "";
  };
  const links: string[] = [];
  if (prev) links.push(`<a href="../${prev.slug}/"><span class="pager-label">Previous</span><span class="pager-title">${escHtml(prev.nav)}</span>${desc(prev.slug)}</a>`);
  if (next) links.push(`<a class="pager-next" href="../${next.slug}/"><span class="pager-label">Next</span><span class="pager-title">${escHtml(next.nav)}</span>${desc(next.slug)}</a>`);
  return `    <nav class="pager" aria-label="Previous and next page">\n${links.join("\n")}\n    </nav>`;
}

/** Puts the collapsed "On this page" control right above the first H2 (or the first TOC heading). */
export function insertMobileToc(html: string, toc: Heading[]): string {
  if (toc.length === 0) return html;
  const first = toc.find((h) => h.level === 2) ?? toc[0]!;
  const tag = `<h${first.level} id="${first.id}">`;
  const at = html.indexOf(tag);
  const details = `<details class="toc-mobile">\n<summary>On this page</summary>\n${tocList(toc)}\n</details>\n`;
  return at < 0 ? details + html : html.slice(0, at) + details + html.slice(at);
}

/** Replaces each `{{key}}`; throws on a key the template lacks or an unknown key it has. */
export function fillTemplate(template: string, values: Record<(typeof TEMPLATE_KEYS)[number], string>): string {
  for (const k of TEMPLATE_KEYS) {
    if (!template.includes(`{{${k}}}`)) throw new Error(`docs template has no {{${k}}} placeholder`);
  }
  const unknown = [...template.matchAll(/\{\{([^{}]+)\}\}/g)].map((m) => m[1]!).filter((k) => !(TEMPLATE_KEYS as readonly string[]).includes(k));
  if (unknown.length) throw new Error(`docs template has unknown placeholder(s): ${[...new Set(unknown)].map((k) => `{{${k}}}`).join(", ")}`);
  return template.replace(/\{\{([^{}]+)\}\}/g, (_, k: string) => values[k as (typeof TEMPLATE_KEYS)[number]]);
}

export function renderLlmsTxt(pages: BuiltDoc[]): string {
  const lines = [
    "# Twinport",
    "",
    "> Twinport documentation. Each page is listed once with its absolute URL and a one-line summary.",
    "",
    "## Docs",
    "",
    ...pages.map((p) => `- [${p.title}](${p.url}): ${p.summary}`),
  ];
  return lines.join("\n") + "\n";
}

function anchorProblems(slug: string, markdown: string, entries: EvidenceEntry[]): string[] {
  const byId = new Map(entries.map((e) => [e.id, e]));
  const out: string[] = [];
  for (const a of extractAnchors(markdown)) {
    const where = `docs-src/${slug}.md line ${a.line}`;
    const e = byId.get(a.id);
    if (!e) out.push(`anchor: @${a.id} at ${where} has no Evidence_Index entry`);
    else {
      if (e.unresolved === true) out.push(`anchor: @${a.id} at ${where} cites an entry marked unresolved`);
      if (!numbersEqual(a.value, e.number)) {
        out.push(`anchor: @${a.id} at ${where} prints ${JSON.stringify(a.value)} but the Evidence_Index number is ${JSON.stringify(e.number)}`);
      }
    }
  }
  return out;
}

/**
 * Renders the Docs_Site pages and llms.txt. Pure: reads and writes nothing.
 * Fails on an unknown page slug, a missing title or summary, a summary over
 * 160 characters, more than one H1, a bad template or an Evidence_Index anchor
 * problem. A page of DOC_PAGES with no source is reported in `missing`.
 */
export function buildDocs(
  sources: DocSource[],
  template: string,
  opts: { baseUrl: string; entries: EvidenceEntry[] },
): DocsResult {
  const problems: string[] = [];
  const known = new Set(DOC_PAGES.map((p) => p.slug));
  const bySlug = new Map<string, DocSource>();
  for (const s of sources) {
    if (!known.has(s.slug)) problems.push(`docs: ${s.slug}.md is not one of the seven pages (${DOC_PAGES.map((p) => p.slug).join(", ")})`);
    else bySlug.set(s.slug, s);
  }
  const missing = DOC_PAGES.filter((p) => !bySlug.has(p.slug)).map((p) => p.slug);
  const pages: BuiltDoc[] = [];
  // One-line summaries for the Previous / Next cards; a page whose front matter does not
  // parse is reported in the loop below and simply gets a card without a summary.
  const summaries = new Map<string, string>();
  for (const [slug, s] of bySlug) {
    try {
      const sum = (parseFrontMatter(s.markdown).data["summary"] ?? "").trim();
      if (sum) summaries.set(slug, sum);
    } catch {
      // reported below
    }
  }

  for (const page of DOC_PAGES) {
    const src = bySlug.get(page.slug);
    if (!src) continue;
    const file = `docs-src/${page.slug}.md`;
    let fm: ReturnType<typeof parseFrontMatter>;
    try {
      fm = parseFrontMatter(src.markdown);
    } catch (e) {
      problems.push(`docs: ${file}: ${(e as Error).message}`);
      continue;
    }
    const r = renderMarkdown(fm.body);
    let body = r.html;
    if (r.h1.length > 1) problems.push(`docs: ${file} has ${r.h1.length} H1 headings; a page has one`);
    if (r.h1.length > 0) body = body.replace(/<h1>[\s\S]*?<\/h1>\n?/, "");
    const fmTitle = fm.data["title"]?.trim();
    if (fmTitle && r.h1[0] !== undefined && r.h1[0] !== fmTitle) {
      problems.push(`docs: ${file} has front matter title ${JSON.stringify(fmTitle)} and H1 ${JSON.stringify(r.h1[0])}; keep one`);
    }
    const title = fmTitle || r.h1[0] || "";
    if (!title) problems.push(`docs: ${file} has no title (front matter "title:" or an H1)`);
    const summary = (fm.data["summary"] ?? "").trim();
    if (!summary) problems.push(`docs: ${file} has no front matter "summary:"`);
    else if ([...summary].length > SUMMARY_MAX) {
      problems.push(`docs: ${file} summary has ${[...summary].length} characters; the maximum is ${SUMMARY_MAX}`);
    }
    problems.push(...anchorProblems(page.slug, src.markdown, opts.entries));

    const url = pageUrl(opts.baseUrl, page.slug);
    const toc = r.toc.length
      ? `  <nav class="docs-toc" aria-label="On this page">\n<p class="toc-title">On this page</p>\n${tocList(r.toc)}\n  </nav>`
      : '  <nav class="docs-toc" aria-label="On this page"></nav>';
    let html: string;
    try {
      html = fillTemplate(template, {
        title: escHtml(title),
        description: escHtml(summary),
        canonical: escHtml(url),
        root: "../../",
        nav: navHtml(page.slug, r.toc),
        content: insertMobileToc(body, r.toc),
        pager: pagerHtml(page.slug, summaries),
        toc,
      });
    } catch (e) {
      problems.push(`docs: ${(e as Error).message}`);
      break;
    }
    pages.push({ slug: page.slug, path: `docs/${page.slug}/index.html`, url, title, summary, html, toc: r.toc });
  }

  return { ok: problems.length === 0, problems, missing, pages, llmsTxt: renderLlmsTxt(pages) };
}

interface Args {
  root: string;
  site?: string;
  check: boolean;
  baseUrl: string;
  docsSrc?: string;
  out?: string;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { root: ".", check: false, baseUrl: DEFAULT_BASE_URL };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${t} needs a value`);
      i++;
      return v;
    };
    if (t === "--root") a.root = next();
    else if (t === "--site") a.site = next();
    else if (t === "--check") a.check = true;
    else if (t === "--base-url") a.baseUrl = normalizeBaseUrl(next());
    else if (t === "--docs-src") a.docsSrc = next();
    else if (t === "--out") a.out = next();
    else throw new Error(`unknown argument: ${t}`);
  }
  return a;
}

/** Reads `<dir>/*.md` as docs sources, sorted by file name. */
function readDocSources(dir: string): DocSource[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => d.isFile() && d.name.toLowerCase().endsWith(".md"))
    .map((d) => d.name)
    .sort()
    .map((name) => {
      const markdown = readFileSync(join(dir, name), "utf-8");
      if (name === DOCS_PAGE.split("/").at(-1)) {
        return {
          slug: "catalog",
          markdown: "---\nsummary: Browse generated Twinport skills and subagents for your coding agent.\n---\n" + markdown,
        };
      }
      return { slug: name.slice(0, -3), markdown };
    });
}

function sameFile(path: string, content: string): boolean {
  return existsSync(path) && readFileSync(path, "utf-8") === content;
}

export function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
): number {
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(`site-build: ${(e as Error).message}`);
    err("usage: site-build [--root <dir>] [--site <path>] [--check] [--base-url <url>] [--docs-src <dir>] [--out <dir>]");
    return 1;
  }
  const root = resolve(args.root);
  const sitePath = resolve(root, args.site ?? join("site", "index.html"));
  const indexPath = join(root, "docs", "evidence", "evidence-index.json");
  const abPath = join(root, "docs", "evidence", "ab-table.md");
  const docsSrc = resolve(root, args.docsSrc ?? join("site", "docs-src"));
  const outDir = resolve(root, args.out ?? "site");
  const templatePath = join(root, "site", "templates", "docs.html");

  if (!existsSync(sitePath)) {
    err(`site-build: ${sitePath} does not exist`);
    return 1;
  }
  if (!existsSync(indexPath)) {
    err(`site-build: ${indexPath} does not exist`);
    return 1;
  }
  let entries: EvidenceEntry[];
  try {
    const text = readFileSync(indexPath, "utf-8");
    const parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as { entries?: unknown };
    if (!Array.isArray(parsed.entries)) throw new Error('no "entries" array');
    entries = parsed.entries as EvidenceEntry[];
  } catch (e) {
    err(`site-build: cannot read the Evidence_Index: ${(e as Error).message}`);
    return 1;
  }

  const before = readFileSync(sitePath, "utf-8");
  const abMd = existsSync(abPath) ? readFileSync(abPath, "utf-8") : null;
  const r = buildSite(before, entries, abMd);
  if (TWINPORT_HOME.test(before)) {
    try {
      const { skillCount, agentCount } = buildCatalogTree({ root });
      const catalogCounts = {
        "homepage-catalog-skills": skillCount,
        "homepage-catalog-subagents": agentCount,
        "homepage-catalog-pairs": CATALOG_PAIRS.length,
      };
      for (const [id, count] of Object.entries(catalogCounts)) {
        if (!numbersEqual(entries.find((entry) => entry.id === id)?.number, count)) {
          r.problems.push(`catalog: @${id} must match the generator count (${count})`);
        }
      }
    } catch (e) {
      r.problems.push(`catalog: ${(e as Error).message}`);
    }
  }

  // Docs pages and llms.txt. A missing docs-src folder is not an error: the
  // sources arrive with task 27.6.
  let docs: DocsResult | null = null;
  const docsProblems: string[] = [];
  if (!existsSync(docsSrc) || !statSync(docsSrc).isDirectory()) {
    out(`site-build: no docs sources at ${docsSrc}; docs pages and llms.txt not built.`);
  } else if (!existsSync(templatePath)) {
    docsProblems.push(`docs: template ${templatePath} does not exist`);
  } else {
    try {
      docs = buildDocs(readDocSources(docsSrc), readFileSync(templatePath, "utf-8"), { baseUrl: args.baseUrl, entries });
      docsProblems.push(...docs.problems);
    } catch (e) {
      docsProblems.push(`docs: ${(e as Error).message}`);
    }
  }

  const problems = [...r.problems, ...docsProblems];
  if (problems.length > 0) {
    for (const p of problems) err(`site-build: ${p}`);
    err(`site-build: FAILED with ${problems.length} problem(s); no file written.`);
    return 1;
  }
  for (const u of r.updates) out(`set ${u}`);
  const changed = r.html !== before;
  const results = r.resultsBuilt ? "results table rebuilt from docs/evidence/ab-table.md" : "no ab-table.md, results region left as is";

  const docFiles: { path: string; content: string }[] = docs
    ? [
        ...docs.pages.map((p) => ({ path: join(outDir, ...p.path.split("/")), content: p.html })),
        { path: join(outDir, "llms.txt"), content: docs.llmsTxt },
      ]
    : [];
  const staleDocs = docFiles.filter((f) => !sameFile(f.path, f.content));
  if (docs && docs.missing.length > 0) {
    out(`site-build: warning: no source for ${docs.missing.map((s) => `${s}.md`).join(", ")} in ${docsSrc}; those pages are not built.`);
  }
  const docsLine = docs ? `${docs.pages.length} of ${DOC_PAGES.length} docs page(s) and llms.txt` : "no docs pages";

  if (args.check) {
    const outOfDate = changed || staleDocs.length > 0;
    for (const f of staleDocs) out(`out of date: ${f.path}`);
    out(`site-build --check: ${changed ? "page is out of date" : "page is up to date"}; ${results}; ${docsLine}${staleDocs.length ? `, ${staleDocs.length} file(s) out of date` : ""}.`);
    return outOfDate ? 1 : 0;
  }
  if (changed) writeFileSync(sitePath, r.html);
  for (const f of staleDocs) {
    mkdirSync(dirname(f.path), { recursive: true });
    writeFileSync(f.path, f.content);
  }
  out(
    `site-build: OK. ${r.updates.length} value(s) set, ${results}, ${changed ? "page written" : "page unchanged"}; ${docsLine} (${staleDocs.length} file(s) written, base URL ${args.baseUrl}).`,
  );
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
