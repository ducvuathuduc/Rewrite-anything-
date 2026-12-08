/**
 * Small dependency-free markdown to HTML renderer for the Docs_Site (task 27.4,
 * Requirements 26.1 to 26.3).
 *
 * Supported: front matter (`key: value` lines between `---` fences), ATX headings,
 * paragraphs, bullet and ordered lists (nested by indentation, tight or loose),
 * fenced code blocks (``` or ~~~) with a language chip and a copy button, inline
 * code, links, images, autolinks, bold and italic, GFM tables with alignment,
 * blockquotes, GitHub callouts (`> [!NOTE]`, TIP, IMPORTANT, WARNING, CAUTION),
 * horizontal rules and raw HTML blocks or inline tags (the sources are repository
 * files, so raw HTML is passed through as written). HTML comments such as the
 * Evidence_Index anchors `<!--@id-->` are kept verbatim.
 *
 * Every heading gets a GitHub-style id, de-duplicated within the page; H2 and H3
 * headings are returned in document order for the tables of contents.
 */

export interface Heading {
  level: number;
  /** Anchor id, unique within the page. */
  id: string;
  /** Heading text as escaped HTML with tags removed (safe to put inside a link). */
  text: string;
}

export interface RenderResult {
  html: string;
  /** Every heading of level 2 or 3, in document order. */
  toc: Heading[];
  /** Plain text of every level-1 heading, in document order. */
  h1: string[];
}

export interface FrontMatter {
  data: Record<string, string>;
  body: string;
}

const RESERVED_IDS = ["main", "top", "copy-status"];

// ---------------------------------------------------------------------------
// Escaping and text helpers
// ---------------------------------------------------------------------------

export function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Removes tags and comments from rendered inline HTML; entities stay escaped. */
export function stripTags(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, "").replace(/<[^>]*>/g, "");
}

function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, d: string) => String.fromCodePoint(Number(d)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h: string) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&");
}

/** GitHub heading slug: lower case, punctuation removed, each space becomes `-`. */
export function githubSlug(text: string): string {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc}\- ]/gu, "")
    .replace(/ /g, "-");
}

/** De-duplicates slugs the way GitHub does: `a`, `a-1`, `a-2`. */
export class Slugger {
  private readonly seen = new Map<string, number>();

  constructor(reserved: readonly string[] = []) {
    for (const r of reserved) this.seen.set(r, 0);
  }

  slug(text: string): string {
    const original = githubSlug(text) || "section";
    let slug = original;
    while (this.seen.has(slug)) {
      const n = (this.seen.get(original) ?? 0) + 1;
      this.seen.set(original, n);
      slug = `${original}-${n}`;
    }
    this.seen.set(slug, 0);
    return slug;
  }
}

// ---------------------------------------------------------------------------
// Front matter
// ---------------------------------------------------------------------------

/** Splits `---` front matter from the body. Throws when the opening fence is never closed. */
export function parseFrontMatter(src: string): FrontMatter {
  const text = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src;
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return { data: {}, body: text };
  const end = lines.findIndex((l, i) => i > 0 && l.trim() === "---");
  if (end < 0) throw new Error("front matter opened with --- is never closed");
  const data: Record<string, string> = {};
  for (const raw of lines.slice(1, end)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const m = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line);
    if (!m) throw new Error(`front matter line is not "key: value": ${line}`);
    let v = m[2]!.trim();
    if (v.length >= 2 && ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'")))) {
      v = v.slice(1, -1);
    }
    data[m[1]!] = v;
  }
  // Blank lines keep the body's line numbers equal to the source's.
  const body = [...lines.slice(0, end + 1).map(() => ""), ...lines.slice(end + 1)].join("\n");
  return { data, body };
}

// ---------------------------------------------------------------------------
// Inline rendering
// ---------------------------------------------------------------------------

const PUNCT = /[!"#$%&'()*+,\-./:;<=>?@[\\\]^_`{|}~]/;
const HTML_TAG = /^<\/?[A-Za-z][A-Za-z0-9-]*(?:\s+[A-Za-z_:][A-Za-z0-9_.:-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'=<>`]+))?)*\s*\/?>/;
const AUTOLINK = /^<((?:https?:\/\/|mailto:)[^\s<>]+)>/i;
const ENTITY = /^&(?:#\d{1,7}|#x[0-9a-f]{1,6}|[a-z][a-z0-9]{1,31});/i;

/** Allows relative URLs, fragments, http(s) and mailto; anything else returns null. */
function safeUrl(url: string): string | null {
  const u = url.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u);
  if (scheme && !/^(https?|mailto)$/i.test(scheme[1]!)) return null;
  return u;
}

/** Index of the backtick run of exactly `n` backticks starting at or after `from`, or -1. */
function closingTicks(s: string, from: number, n: number): number {
  let i = from;
  while (i < s.length) {
    const j = s.indexOf("`", i);
    if (j < 0) return -1;
    let k = j;
    while (s[k] === "`") k++;
    if (k - j === n) return j;
    i = k;
  }
  return -1;
}

/** Index of the `close` bracket that matches the opener just before `from`, skipping code and escapes. */
function matchBracket(s: string, from: number, open: string, close: string): number {
  let depth = 1;
  for (let i = from; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      let k = i;
      while (s[k] === "`") k++;
      const end = closingTicks(s, k, k - i);
      if (end >= 0) i = end + (k - i) - 1;
      else i = k - 1;
      continue;
    }
    if (c === open) depth++;
    else if (c === close && --depth === 0) return i;
  }
  return -1;
}

/** Parses `(dest "title")` at `s[at] === "("`. */
function linkTail(s: string, at: number): { dest: string; title: string | null; end: number } | null {
  if (s[at] !== "(") return null;
  const close = matchBracket(s, at + 1, "(", ")");
  if (close < 0) return null;
  const inner = s.slice(at + 1, close).trim();
  const m = /^(<[^<>]*>|[^\s]*)(?:\s+(?:"([^"]*)"|'([^']*)'))?$/.exec(inner);
  if (!m) return null;
  let dest = m[1]!;
  if (dest.startsWith("<") && dest.endsWith(">")) dest = dest.slice(1, -1);
  return { dest: dest.replace(/\\([^\w\s])/g, "$1"), title: m[2] ?? m[3] ?? null, end: close + 1 };
}

/** Finds a closing emphasis run of `delim` repeated `n` times, skipping code spans and escapes. */
function closingEmphasis(s: string, from: number, delim: string, n: number): number {
  const run = delim.repeat(n);
  for (let i = from; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === "`") {
      let k = i;
      while (s[k] === "`") k++;
      const end = closingTicks(s, k, k - i);
      i = end >= 0 ? end + (k - i) - 1 : k - 1;
      continue;
    }
    if (!s.startsWith(run, i)) continue;
    let k = i;
    while (s[k] === delim) k++;
    if (k - i < n) continue;
    // A run longer than n closes with its last n characters, so `***a***` works.
    const at = k - n;
    if (at === from || /\s/.test(s[at - 1]!)) {
      i = k - 1;
      continue;
    }
    if (delim === "_" && /[\p{L}\p{N}]/u.test(s[k] ?? "")) {
      i = k - 1;
      continue;
    }
    return at;
  }
  return -1;
}

export function renderInline(s: string): string {
  let out = "";
  let i = 0;
  while (i < s.length) {
    const c = s[i]!;
    const rest = s.slice(i);

    if (c === "\\" && i + 1 < s.length && PUNCT.test(s[i + 1]!)) {
      out += escHtml(s[i + 1]!);
      i += 2;
      continue;
    }

    if (c === "`") {
      let k = i;
      while (s[k] === "`") k++;
      const n = k - i;
      const end = closingTicks(s, k, n);
      if (end < 0) {
        out += s.slice(i, k);
        i = k;
        continue;
      }
      let code = s.slice(k, end).replace(/\n/g, " ");
      if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim() !== "") code = code.slice(1, -1);
      out += `<code>${escHtml(code)}</code>`;
      i = end + n;
      continue;
    }

    if (rest.startsWith("<!--")) {
      const end = s.indexOf("-->", i + 4);
      if (end >= 0) {
        out += s.slice(i, end + 3);
        i = end + 3;
        continue;
      }
    }

    if (c === "<") {
      const auto = AUTOLINK.exec(rest);
      if (auto) {
        const url = auto[1]!;
        out += `<a href="${escHtml(url)}">${escHtml(url.replace(/^mailto:/i, ""))}</a>`;
        i += auto[0].length;
        continue;
      }
      const tag = HTML_TAG.exec(rest);
      if (tag) {
        out += tag[0];
        i += tag[0].length;
        continue;
      }
      out += "&lt;";
      i++;
      continue;
    }

    if (c === "[" || (c === "!" && s[i + 1] === "[")) {
      const image = c === "!";
      const open = image ? i + 1 : i;
      const close = matchBracket(s, open + 1, "[", "]");
      const tail = close >= 0 ? linkTail(s, close + 1) : null;
      if (tail) {
        const label = s.slice(open + 1, close);
        const url = safeUrl(tail.dest);
        const title = tail.title !== null ? ` title="${escHtml(tail.title)}"` : "";
        if (image) {
          const alt = escHtml(decodeEntities(stripTags(renderInline(label))));
          out += url === null ? alt : `<img src="${escHtml(url)}" alt="${alt}"${title}>`;
        } else {
          const inner = renderInline(label);
          out += url === null ? inner : `<a href="${escHtml(url)}"${title}>${inner}</a>`;
        }
        i = tail.end;
        continue;
      }
      out += escHtml(c);
      i++;
      continue;
    }

    if (c === "*" || c === "_") {
      let k = i;
      while (s[k] === c) k++;
      const n = Math.min(k - i, 3);
      const prev = i > 0 ? s[i - 1]! : " ";
      const next = s[k] ?? " ";
      const canOpen = !/\s/.test(next) && !(c === "_" && /[\p{L}\p{N}]/u.test(prev));
      if (canOpen) {
        const end = closingEmphasis(s, k, c, n);
        if (end >= 0) {
          const inner = renderInline(s.slice(k - (k - i - n), end));
          out += n === 3 ? `<strong><em>${inner}</em></strong>` : n === 2 ? `<strong>${inner}</strong>` : `<em>${inner}</em>`;
          i = end + n;
          continue;
        }
      }
      out += s.slice(i, k);
      i = k;
      continue;
    }

    if (c === "&") {
      const ent = ENTITY.exec(rest);
      if (ent) {
        out += ent[0];
        i += ent[0].length;
        continue;
      }
      out += "&amp;";
      i++;
      continue;
    }

    out += escHtml(c);
    i++;
  }
  return out;
}

// ---------------------------------------------------------------------------
// Block rendering
// ---------------------------------------------------------------------------

interface State {
  slugger: Slugger;
  toc: Heading[];
  h1: string[];
  code: number;
}

const FENCE_OPEN = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/;
const HTML_BLOCK = /^ {0,3}<(?:[A-Za-z][A-Za-z0-9-]*(?:[\s/>]|$)|\/[A-Za-z]|!--)/;
const TABLE_DELIM = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;
const CALLOUT = /^\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*$/i;

const CALLOUTS: Record<string, { title: string; cls: string }> = {
  NOTE: { title: "Note", cls: "" },
  IMPORTANT: { title: "Important", cls: "" },
  TIP: { title: "Tip", cls: " callout-ok" },
  WARNING: { title: "Warning", cls: " callout-warn" },
  CAUTION: { title: "Caution", cls: " callout-warn" },
};

function isBlank(l: string | undefined): boolean {
  return l === undefined || l.trim() === "";
}

function indentOf(l: string): number {
  return /^ */.exec(l)![0].length;
}

function isTableStart(lines: string[], i: number): boolean {
  const head = lines[i];
  const delim = lines[i + 1];
  if (head === undefined || delim === undefined || !head.includes("|")) return false;
  if (!TABLE_DELIM.test(delim) || !delim.includes("-")) return false;
  // `---` alone is a rule or setext marker, not a one-column table.
  return delim.includes("|") || head.trim().startsWith("|");
}

/** True when the line starts a block that ends a paragraph. */
function interrupts(lines: string[], i: number): boolean {
  const l = lines[i]!;
  if (FENCE_OPEN.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || HTML_BLOCK.test(l)) return true;
  const li = LIST_ITEM.exec(l);
  if (li && li[4] !== undefined && li[4].trim() !== "" && (/^[-*+]$/.test(li[2]!) || /^1[.)]$/.test(li[2]!))) return true;
  return isTableStart(lines, i);
}

function splitCells(line: string): string[] {
  let body = line.trim();
  if (body.startsWith("|")) body = body.slice(1);
  if (body.endsWith("|") && !body.endsWith("\\|")) body = body.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    if (c === "\\" && body[i + 1] === "|") {
      cur += "|";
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

function renderTable(rows: string[]): string {
  const head = splitCells(rows[0]!);
  const align = splitCells(rows[1]!).map((d) => {
    const l = d.startsWith(":");
    const r = d.endsWith(":");
    return l && r ? "center" : r ? "right" : l ? "left" : "";
  });
  const attr = (k: number): string =>
    align[k] === "right" ? ' class="num"' : align[k] === "center" ? ' style="text-align:center"' : "";
  const th = head.map((h, k) => `<th scope="col"${attr(k)}>${renderInline(h)}</th>`).join("");
  const body = rows.slice(2).map((r) => {
    const cells = splitCells(r);
    const tds = head.map((_, k) => `<td${attr(k)}>${renderInline(cells[k] ?? "")}</td>`).join("");
    return `<tr>${tds}</tr>`;
  });
  return [
    '<div class="table-wrap">',
    "<table>",
    `<thead><tr>${th}</tr></thead>`,
    `<tbody>${body.length ? "\n" + body.join("\n") + "\n" : ""}</tbody>`,
    "</table>",
    "</div>",
  ].join("\n");
}

function renderCode(lang: string, code: string[], st: State): string {
  st.code++;
  const id = `docs-code-${st.code}`;
  const chip = /^[A-Za-z0-9_+#.-]+$/.test(lang) ? lang : "text";
  const cls = chip === "text" ? "" : ` class="language-${escHtml(chip)}"`;
  return (
    `<div class="code-block"><div class="code-head"><span class="code-lang">${escHtml(chip)}</span>` +
    `<button class="copy" type="button" data-copy="${id}" hidden>Copy</button></div>` +
    `<pre><code id="${id}"${cls}>${escHtml(code.join("\n"))}</code></pre></div>`
  );
}

function renderHeading(level: number, raw: string, st: State): string {
  const text = raw.replace(/(?:^|[ \t]+)#+[ \t]*$/, "").trim();
  const html = renderInline(text);
  const plain = stripTags(html);
  if (level === 1) {
    st.h1.push(decodeEntities(plain).trim());
    return `<h1>${html}</h1>`;
  }
  const id = st.slugger.slug(decodeEntities(plain));
  if (level === 2 || level === 3) st.toc.push({ level, id, text: plain.trim() });
  return `<h${level} id="${id}">${html}</h${level}>`;
}

/** Collects one list starting at `start`; returns its HTML and the next line index. */
function renderList(lines: string[], start: number, st: State): { html: string; next: number } {
  const first = LIST_ITEM.exec(lines[start]!)!;
  const ordered = /\d/.test(first[2]!);
  const markerChar = ordered ? first[2]!.slice(-1) : first[2]!;
  const startNum = ordered ? parseInt(first[2]!, 10) : 1;
  const items: string[][] = [];
  let loose = false;
  let i = start;

  const itemAt = (l: string): { content: string; indent: number } | null => {
    const m = LIST_ITEM.exec(l);
    if (!m) return null;
    const isOrdered = /\d/.test(m[2]!);
    if (isOrdered !== ordered) return null;
    if ((isOrdered ? m[2]!.slice(-1) : m[2]!) !== markerChar) return null;
    if (HR.test(l)) return null;
    const spaces = m[3] ?? "";
    const content = m[4] ?? "";
    const pad = content.trim() === "" || spaces.length > 4 ? 1 : spaces.length;
    return { content: spaces.length > 4 ? spaces.slice(1) + content : content, indent: m[1]!.length + m[2]!.length + pad };
  };

  while (i < lines.length) {
    const it = itemAt(lines[i]!);
    if (!it) break;
    const cur: string[] = [it.content];
    const contentIndent = it.indent;
    i++;
    while (i < lines.length) {
      const l = lines[i]!;
      if (isBlank(l)) {
        let k = i;
        while (k < lines.length && isBlank(lines[k])) k++;
        if (k < lines.length && indentOf(lines[k]!) >= contentIndent) {
          for (; i < k; i++) cur.push("");
          continue;
        }
        break;
      }
      if (indentOf(l) >= contentIndent) {
        cur.push(l.slice(contentIndent));
        i++;
        continue;
      }
      if (itemAt(l) || LIST_ITEM.test(l)) break;
      // Lazy continuation of a paragraph.
      const last = cur[cur.length - 1];
      if (!isBlank(last) && !interrupts(lines, i)) {
        cur.push(l.trim());
        i++;
        continue;
      }
      break;
    }
    while (cur.length > 1 && isBlank(cur[cur.length - 1])) cur.pop();
    if (cur.some((l, k) => k > 0 && isBlank(l) && !insideFence(cur, k))) loose = true;
    items.push(cur);
    // Blank lines between this item and a following sibling make the list loose.
    let k = i;
    while (k < lines.length && isBlank(lines[k])) k++;
    if (k > i && k < lines.length && itemAt(lines[k]!)) {
      loose = true;
      i = k;
    } else if (k > i) {
      break;
    }
  }

  const tag = ordered ? "ol" : "ul";
  const startAttr = ordered && startNum !== 1 ? ` start="${startNum}"` : "";
  const lis = items.map((item) => `<li>${renderBlocks(item, st, !loose).join("\n")}</li>`);
  return { html: `<${tag}${startAttr}>\n${lis.join("\n")}\n</${tag}>`, next: i };
}

/** True when line `k` of `lines` sits inside a fenced code block. */
function insideFence(lines: string[], k: number): boolean {
  let fence: string | null = null;
  for (let i = 0; i < k; i++) {
    const m = FENCE_OPEN.exec(lines[i]!);
    const closeM = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]!);
    if (fence === null && m) fence = m[2]!;
    else if (fence !== null && closeM && closeM[1]![0] === fence[0] && closeM[1]!.length >= fence.length) fence = null;
  }
  return fence !== null;
}

function renderBlocks(lines: string[], st: State, tight = false): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }

    const fence = FENCE_OPEN.exec(line);
    if (fence) {
      const indent = fence[1]!.length;
      const mark = fence[2]!;
      const code: string[] = [];
      i++;
      while (i < lines.length) {
        const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(lines[i]!);
        if (close && close[1]![0] === mark[0] && close[1]!.length >= mark.length) {
          i++;
          break;
        }
        const l = lines[i]!;
        code.push(l.slice(Math.min(indent, indentOf(l))));
        i++;
      }
      out.push(renderCode(fence[3] ?? "", code, st));
      continue;
    }

    const heading = HEADING.exec(line);
    if (heading) {
      out.push(renderHeading(heading[1]!.length, heading[2] ?? "", st));
      i++;
      continue;
    }

    if (HR.test(line)) {
      out.push("<hr>");
      i++;
      continue;
    }

    if (QUOTE.test(line)) {
      const inner: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i]!)) {
        inner.push(lines[i]!.replace(QUOTE, ""));
        i++;
      }
      const callout = CALLOUT.exec(inner[0]!.trim());
      if (callout) {
        const kind = CALLOUTS[callout[1]!.toUpperCase()]!;
        const body = renderBlocks(inner.slice(1), st).join("\n");
        out.push(`<div class="callout${kind.cls}" role="note">\n<p class="callout-title">${kind.title}</p>\n${body}\n</div>`);
      } else {
        out.push(`<blockquote>\n${renderBlocks(inner, st).join("\n")}\n</blockquote>`);
      }
      continue;
    }

    if (isTableStart(lines, i)) {
      const rows: string[] = [line, lines[i + 1]!];
      i += 2;
      while (i < lines.length && !isBlank(lines[i]) && lines[i]!.includes("|")) {
        rows.push(lines[i]!);
        i++;
      }
      out.push(renderTable(rows));
      continue;
    }

    if (LIST_ITEM.test(line)) {
      const list = renderList(lines, i, st);
      out.push(list.html);
      i = list.next;
      continue;
    }

    if (HTML_BLOCK.test(line)) {
      const block: string[] = [];
      while (i < lines.length && !isBlank(lines[i])) {
        block.push(lines[i]!);
        i++;
      }
      out.push(block.join("\n"));
      continue;
    }

    const para: string[] = [line.trim()];
    i++;
    while (i < lines.length && !isBlank(lines[i]) && !interrupts(lines, i)) {
      para.push(lines[i]!.trim());
      i++;
    }
    const html = renderInline(para.join("\n"));
    out.push(tight ? html : `<p>${html}</p>`);
  }
  return out;
}

/** Renders a markdown body (front matter already removed) to HTML. */
export function renderMarkdown(markdown: string): RenderResult {
  const st: State = { slugger: new Slugger(RESERVED_IDS), toc: [], h1: [], code: 0 };
  const lines = markdown.replace(/\t/g, "    ").split(/\r?\n/);
  const html = renderBlocks(lines, st).join("\n");
  return { html, toc: st.toc, h1: st.h1 };
}
