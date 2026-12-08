/**
 * README style rules (Requirements 2.7, 12.4, 12.5, 12.7, 13.8).
 *
 * Every check is a pure function of the markdown text and returns problems
 * as `{ line, rule, match }`, with 1-based line numbers. Nothing here reads
 * files; `runStyleChecks(md, path)` only uses `path` to pick the rule set and
 * to label the problems.
 *
 * Markdown model (deliberately small, line based, GitHub-flavoured):
 * - Lines are split on `\n` or `\r\n`; a leading BOM is ignored.
 * - Fenced code runs from a ``` or ~~~ fence (any indent) to a closing fence
 *   of the same character and at least the same length, or to end of file.
 *   Indented (4-space) code blocks are not recognised; such lines are text.
 * - An ATX heading is `#`..`######` followed by a space or end of line.
 *   H1 and H2 headings open a new section; H3+ stay in the current section.
 *   Setext headings are not recognised (`---` under text is a thematic break).
 * - An HTML block starts with a tag or `<!--` at the start of a line that does
 *   not continue a paragraph, list item or blockquote. A comment block ends at
 *   the line holding `-->`; any other HTML block ends at the next blank line.
 * - A table is a line holding `|` directly followed by a delimiter row
 *   (`| --- | :-: |`); it continues while lines are non-blank and hold `|`.
 * - Body text (Requirement 12.5) is paragraphs, list items and blockquotes.
 *   A paragraph is a run of text lines between blank lines (or between a
 *   blank line and a heading, fence, HTML block, table or thematic break).
 *   Each list item, nested or not, is its own unit; unmarked lines directly
 *   after it are lazy continuation lines of that item. A blockquote is a run
 *   of `>` lines; a bare `>` line splits it into two units.
 */

export interface StyleProblem {
  line: number; // 1-based
  rule: StyleRule;
  match: string;
}

export type StyleRule =
  | "em-dash"
  | "emoji"
  | "emoji-news-count"
  | "emoji-news-position"
  | "line-count"
  | "superlative"
  | "n-small-word";

export type BodyKind = "paragraph" | "list-item" | "blockquote";

export interface BodyLine {
  line: number; // 1-based
  text: string; // content with list marker or `>` prefix removed
}

export interface BodyParagraph {
  kind: BodyKind;
  startLine: number;
  endLine: number;
  lines: BodyLine[];
  /** Line contents joined with `\n`. */
  text: string;
  /** Text of the enclosing H2 heading, or null before the first H2 / after an H1. */
  section: string | null;
}

export const MAX_README_LINES = 400;
export const EM_DASH = "\u2014";

// ---------------------------------------------------------------------------
// Line scanner
// ---------------------------------------------------------------------------

type LineKind =
  | "blank"
  | "fence"
  | "code"
  | "heading"
  | "html"
  | "rule"
  | "table"
  | "quote"
  | "list"
  | "text";

interface LineInfo {
  line: number;
  raw: string;
  kind: LineKind;
  section: string | null;
  headingLevel?: number;
  headingText?: string;
}

const FENCE_RE = /^\s*(`{3,}|~{3,})/;
const HEADING_RE = /^\s{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const HTML_COMMENT_RE = /^\s{0,3}<!--/;
const HTML_TAG_RE = /^\s{0,3}<\/?[A-Za-z][A-Za-z0-9-]*(?=[\s>/]|$)/;
const THEMATIC_RE = /^\s{0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const DELIMITER_RE = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const QUOTE_RE = /^\s{0,3}>/;
const LIST_RE = /^\s*(?:[-*+]|\d{1,9}[.)])(?:[ \t]+|$)/;
const BLANK_RE = /^\s*$/;

function splitLines(md: string): string[] {
  const body = md.charCodeAt(0) === 0xfeff ? md.slice(1) : md;
  return body.split(/\r?\n/);
}

function headingText(m: RegExpExecArray): string {
  return (m[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "").replace(/^#+$/, "").trim();
}

function scanLines(md: string): LineInfo[] {
  const lines = splitLines(md);
  const out: LineInfo[] = [];
  let fence: { char: string; len: number } | null = null;
  let html: "comment" | "block" | null = null;
  let inTable = false;
  let section: string | null = null;

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i]!;
    const push = (kind: LineKind, extra: Partial<LineInfo> = {}): void => {
      out.push({ line: i + 1, raw, kind, section, ...extra });
    };
    const blank = BLANK_RE.test(raw);

    if (fence) {
      const m = /^\s*(`{3,}|~{3,})\s*$/.exec(raw);
      if (m && m[1]![0] === fence.char && m[1]!.length >= fence.len) {
        fence = null;
        push("fence");
      } else {
        push("code");
      }
      continue;
    }
    if (html === "comment") {
      push("html");
      if (raw.includes("-->")) html = null;
      continue;
    }
    if (html === "block") {
      if (blank) {
        html = null;
        push("blank");
      } else {
        push("html");
      }
      continue;
    }
    if (inTable) {
      if (!blank && raw.includes("|")) {
        push("table");
        continue;
      }
      inTable = false;
    }
    if (blank) {
      push("blank");
      continue;
    }

    const fm = FENCE_RE.exec(raw);
    if (fm) {
      fence = { char: fm[1]![0]!, len: fm[1]!.length };
      push("fence");
      continue;
    }
    const hm = HEADING_RE.exec(raw);
    if (hm) {
      const level = hm[1]!.length;
      const text = headingText(hm);
      if (level === 1) section = null;
      else if (level === 2) section = text;
      push("heading", { headingLevel: level, headingText: text });
      continue;
    }
    const prev = out[out.length - 1];
    const continuesBody = prev !== undefined && (prev.kind === "text" || prev.kind === "list" || prev.kind === "quote");
    if (!continuesBody && HTML_COMMENT_RE.test(raw)) {
      const after = raw.slice(raw.indexOf("<!--") + 4);
      if (!after.includes("-->")) html = "comment";
      push("html");
      continue;
    }
    if (!continuesBody && HTML_TAG_RE.test(raw)) {
      html = "block";
      push("html");
      continue;
    }
    if (THEMATIC_RE.test(raw)) {
      push("rule");
      continue;
    }
    const next = lines[i + 1];
    if (raw.includes("|") && next !== undefined && next.includes("-") && DELIMITER_RE.test(next)) {
      inTable = true;
      push("table");
      continue;
    }
    if (QUOTE_RE.test(raw)) {
      push("quote");
      continue;
    }
    if (LIST_RE.test(raw)) {
      push("list");
      continue;
    }
    push("text");
  }
  return out;
}

// ---------------------------------------------------------------------------
// Body paragraph splitter
// ---------------------------------------------------------------------------

function buildUnits(infos: readonly LineInfo[]): BodyParagraph[] {
  const units: BodyParagraph[] = [];
  const finish = (u: BodyParagraph | null): null => {
    if (u) {
      u.text = u.lines.map((l) => l.text).join("\n");
      units.push(u);
    }
    return null;
  };
  const start = (kind: BodyKind, info: LineInfo, text: string): BodyParagraph => ({
    kind,
    startLine: info.line,
    endLine: info.line,
    lines: [{ line: info.line, text }],
    text: "",
    section: info.section,
  });
  const extend = (u: BodyParagraph, info: LineInfo, text: string): BodyParagraph => {
    u.lines.push({ line: info.line, text });
    u.endLine = info.line;
    return u;
  };

  let cur: BodyParagraph | null = null;
  for (const info of infos) {
    if (info.kind === "quote") {
      const content = info.raw.replace(/^\s{0,3}>[ \t]?/, "");
      if (BLANK_RE.test(content)) cur = finish(cur);
      else if (cur && cur.kind === "blockquote") cur = extend(cur, info, content);
      else {
        finish(cur);
        cur = start("blockquote", info, content);
      }
    } else if (info.kind === "list") {
      finish(cur);
      cur = start("list-item", info, info.raw.replace(LIST_RE, ""));
    } else if (info.kind === "text") {
      cur = cur ? extend(cur, info, info.raw.trim()) : start("paragraph", info, info.raw.trim());
    } else {
      cur = finish(cur);
    }
  }
  finish(cur);
  return units;
}

/** Paragraphs, list items and blockquotes of `md`, in file order. */
export function splitBodyParagraphs(md: string): BodyParagraph[] {
  return buildUnits(scanLines(md));
}

// ---------------------------------------------------------------------------
// Text segments with offset -> line mapping
// ---------------------------------------------------------------------------

interface Segment {
  text: string;
  starts: number[]; // offset in `text` where each line starts
  lineNos: number[];
}

function segmentOf(lines: readonly BodyLine[]): Segment {
  const starts: number[] = [];
  const lineNos: number[] = [];
  let off = 0;
  for (const l of lines) {
    starts.push(off);
    lineNos.push(l.line);
    off += l.text.length + 1;
  }
  return { text: lines.map((l) => l.text).join("\n"), starts, lineNos };
}

function lineAt(seg: Segment, offset: number): number {
  let k = 0;
  while (k + 1 < seg.starts.length && seg.starts[k + 1]! <= offset) k++;
  return seg.lineNos[k]!;
}

/** Body units of the lines matching `inRegion`, plus every other non-code,
 *  non-blank line there (headings, tables, HTML) as a one-line segment. */
function regionSegments(infos: readonly LineInfo[], units: readonly BodyParagraph[], inRegion: (i: LineInfo) => boolean): Segment[] {
  const unitByStart = new Map<number, BodyParagraph>();
  const inUnit = new Set<number>();
  for (const u of units) {
    unitByStart.set(u.startLine, u);
    for (const l of u.lines) inUnit.add(l.line);
  }
  const segs: Segment[] = [];
  for (const info of infos) {
    if (!inRegion(info)) continue;
    const u = unitByStart.get(info.line);
    if (u) segs.push(segmentOf(u.lines));
    else if (!inUnit.has(info.line) && info.kind !== "blank" && info.kind !== "code" && info.kind !== "fence") {
      segs.push(segmentOf([{ line: info.line, text: info.raw }]));
    }
  }
  return segs;
}

const sameSection = (name: string) => (i: LineInfo): boolean =>
  i.section !== null && i.section.trim().toLowerCase() === name.toLowerCase() && !(i.kind === "heading" && i.headingLevel === 2);

// ---------------------------------------------------------------------------
// Rule: at most one em-dash per body paragraph (Requirement 12.5)
// ---------------------------------------------------------------------------

/** One problem per body unit holding more than one em-dash, at the line of
 *  its second em-dash. `match` gives the count. */
export function checkEmDash(md: string): StyleProblem[] {
  const out: StyleProblem[] = [];
  for (const u of splitBodyParagraphs(md)) {
    const seg = segmentOf(u.lines);
    const offsets = [...seg.text.matchAll(/\u2014/g)].map((m) => m.index ?? 0);
    if (offsets.length > 1) {
      out.push({ line: lineAt(seg, offsets[1]!), rule: "em-dash", match: `${offsets.length} em-dashes in one paragraph` });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Rule: emoji only in News, at most one per entry, before its date (12.4)
// ---------------------------------------------------------------------------

/**
 * One emoji = an Extended_Pictographic code point with optional skin-tone
 * modifier and VS16, joined by ZWJ into one sequence, or a regional-indicator
 * pair (a flag), or a keycap sequence (`#`, `*` or a digit, optional VS16,
 * U+20E3). Unicode properties decide what counts; there is no list.
 *
 * Exception: (c), (R) and TM signs are Extended_Pictographic but render as
 * plain text unless followed by VS16 (U+FE0F), and the Trademarks and License
 * sections need them, so they count only when written with VS16.
 */
const EMOJI_RE =
  /[#*0-9]\uFE0F?\u20E3|\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?(?:\u200D\p{Extended_Pictographic}\p{Emoji_Modifier}?\uFE0F?)*/gu;
const TEXT_DEFAULT_SYMBOLS = new Set(["\u00A9", "\u00AE", "\u2122"]);

export interface EmojiHit {
  index: number;
  emoji: string;
}

/** Every emoji in `text`, in order. */
export function findEmoji(text: string): EmojiHit[] {
  const hits: EmojiHit[] = [];
  for (const m of text.matchAll(EMOJI_RE)) {
    if (TEXT_DEFAULT_SYMBOLS.has(m[0])) continue;
    hits.push({ index: m.index ?? 0, emoji: m[0] });
  }
  return hits;
}

const MONTH = "(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\\.?";
/** Dates a News entry may carry: 2026-12-09, 2026/12/09, 09/12/2026,
 *  9 Dec 2026, Dec 9, 2026, December 2026. */
const DATE_RE = new RegExp(
  [
    "(?<!\\d)\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}(?!\\d)",
    "(?<!\\d)\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{4}(?!\\d)",
    `(?<!\\d)\\d{1,2}\\s+${MONTH}\\s+\\d{4}(?!\\d)`,
    `\\b${MONTH}\\s+\\d{1,2},?\\s+\\d{4}(?!\\d)`,
    `\\b${MONTH}\\s+\\d{4}(?!\\d)`,
  ].join("|"),
  "i",
);

/**
 * Zero emoji anywhere in the file (headings, tables, code and HTML included)
 * except inside News entries. A News entry is a body unit (list item or
 * paragraph) in the `## News` section; the `## News` heading line itself and
 * non-body lines in that section are outside any entry. An entry may hold one
 * emoji, and it must come before the entry's first date; an emoji in an entry
 * with no recognisable date is reported as misplaced.
 */
export function checkEmoji(md: string): StyleProblem[] {
  const infos = scanLines(md);
  const units = buildUnits(infos);
  const isNews = sameSection("News");
  const newsUnitLines = new Set<number>();
  const out: StyleProblem[] = [];

  for (const u of units) {
    if (u.section === null || u.section.trim().toLowerCase() !== "news") continue;
    for (const l of u.lines) newsUnitLines.add(l.line);
    const seg = segmentOf(u.lines);
    const hits = findEmoji(seg.text);
    if (hits.length === 0) continue;
    hits.slice(1).forEach((h) => out.push({ line: lineAt(seg, h.index), rule: "emoji-news-count", match: h.emoji }));
    const date = DATE_RE.exec(seg.text);
    const first = hits[0]!;
    if (!date || first.index > date.index) {
      out.push({ line: lineAt(seg, first.index), rule: "emoji-news-position", match: first.emoji });
    }
  }

  for (const info of infos) {
    if (newsUnitLines.has(info.line) && isNews(info)) continue;
    for (const h of findEmoji(info.raw)) out.push({ line: info.line, rule: "emoji", match: h.emoji });
  }
  return sortProblems(out);
}

// ---------------------------------------------------------------------------
// Rule: README is 400 lines or fewer (Requirement 12.7)
// ---------------------------------------------------------------------------

/** Newline-separated lines including blank ones; a final newline ends the
 *  last line and does not start another. "" has 0 lines, "a" and "a\n" 1. */
export function countLines(md: string): number {
  if (md === "") return 0;
  const n = md.split("\n").length;
  return md.endsWith("\n") ? n - 1 : n;
}

export function checkLineCount(md: string, max: number = MAX_README_LINES): StyleProblem[] {
  const n = countLines(md);
  return n > max ? [{ line: max + 1, rule: "line-count", match: `${n} lines (limit ${max})` }] : [];
}

// ---------------------------------------------------------------------------
// Sentences
// ---------------------------------------------------------------------------

/** Sentence spans of `text`: a sentence ends at `.`, `!` or `?` (plus any
 *  closing quote, bracket or `*`/`_`/backtick) followed by whitespace or end
 *  of text. Dots inside URLs, versions and numbers are not followed by
 *  whitespace, so they do not split. Abbreviations such as "e.g." do split,
 *  which can only make the superlative check stricter. */
function sentenceSpans(text: string): Array<{ start: number; end: number }> {
  const spans: Array<{ start: number; end: number }> = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?]+[)"'\u201D\u2019\]*_`]*(?=\s|$)/g)) {
    const end = (m.index ?? 0) + m[0].length;
    spans.push({ start, end });
    start = end;
  }
  if (start < text.length) spans.push({ start, end: text.length });
  return spans;
}

const URL_RE = /https?:\/\/[^\s)>\]]+/i;

// ---------------------------------------------------------------------------
// Rule: superlatives need a source URL in the same sentence (Requirement 13.8)
// ---------------------------------------------------------------------------

const SUPERLATIVE_RE = /(?<![\p{L}\p{N}_])(?:first|only|best|unique|novel)(?![\p{L}\p{N}_])/giu;
const WHOLE_BOLD_RE = /^(\*\*|__)(?:(?!\1).)+\1$/;

/**
 * Locating the checked text:
 * - Bold one-sentence description: the first body unit after the first H1
 *   (or from the top if there is no H1) and before the first H2 whose first
 *   line is bold from start to end (`**...**` or `__...__` with no inner
 *   closing marker). A line such as `**Use it with ...** rest` is not it.
 * - Headline paragraph: if the description unit has further lines (no blank
 *   line after the bold line), those lines; otherwise the first later unit of
 *   kind paragraph before the first H2 that does not start with `**`/`__`
 *   (so the `**Use it with ...**` caveat paragraph is skipped).
 * - "Compared with other tools": every body unit in that H2 section, plus its
 *   H3+ headings, table rows and HTML lines, each row or line on its own.
 * If the description or headline is not found nothing is reported for it;
 * README structure is the structure check's job.
 */
export function checkSuperlatives(md: string): StyleProblem[] {
  const infos = scanLines(md);
  const units = buildUnits(infos);
  const segs: Segment[] = [];

  const h1 = infos.find((i) => i.kind === "heading" && i.headingLevel === 1)?.line ?? 0;
  const firstH2 = infos.find((i) => i.kind === "heading" && i.headingLevel === 2)?.line ?? Number.POSITIVE_INFINITY;
  const preamble = units.filter((u) => u.startLine > h1 && u.startLine < firstH2);
  const descIdx = preamble.findIndex((u) => WHOLE_BOLD_RE.test(u.lines[0]!.text.trim()));
  if (descIdx >= 0) {
    const desc = preamble[descIdx]!;
    segs.push(segmentOf(desc.lines.slice(0, 1)));
    if (desc.lines.length > 1) {
      segs.push(segmentOf(desc.lines.slice(1)));
    } else {
      const headline = preamble.slice(descIdx + 1).find((u) => u.kind === "paragraph" && !/^(\*\*|__)/.test(u.text.trim()));
      if (headline) segs.push(segmentOf(headline.lines));
    }
  }
  segs.push(...regionSegments(infos, units, sameSection("Compared with other tools")));

  const out: StyleProblem[] = [];
  for (const seg of segs) {
    for (const { start, end } of sentenceSpans(seg.text)) {
      const sentence = seg.text.slice(start, end);
      if (URL_RE.test(sentence)) continue;
      for (const m of sentence.matchAll(SUPERLATIVE_RE)) {
        out.push({ line: lineAt(seg, start + (m.index ?? 0)), rule: "superlative", match: m[0] });
      }
    }
  }
  return sortProblems(out);
}

// ---------------------------------------------------------------------------
// Rule: no strength-of-evidence words while N < 5 (Requirement 2.7)
// ---------------------------------------------------------------------------

const N_SMALL_RE =
  /(?<![\p{L}\p{N}_])(?:significant|consistent|consistently|on\s+average|reliably|proves)(?![\p{L}\p{N}_])/giu;

/** True for a table header row naming both an `Arm` and an `N` column, the
 *  shape `abTable()` in src/ab.ts prints. */
function isAbHeader(raw: string): boolean {
  const cells = raw.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim().toLowerCase());
  return cells.includes("arm") && cells.includes("n");
}

/**
 * Every AB_Table row currently has N < 5, so the words are forbidden
 * outright (no per-row N parsing) in:
 * - the whole `## Results` section (its H3s, tables, HTML and body text, but
 *   not fenced code);
 * - AB_Table captions anywhere in the file: for each table whose header has
 *   `Arm` and `N` columns, the paragraphs, blockquotes and HTML blocks
 *   stacked directly above it (only blank lines between, stopping at any
 *   heading, list, code, table or thematic break) and the first such block
 *   directly below it.
 */
export function checkNSmallWords(md: string): StyleProblem[] {
  const infos = scanLines(md);
  const units = buildUnits(infos);
  const segs = regionSegments(infos, units, sameSection("Results"));

  const unitAt = new Map<number, BodyParagraph>();
  for (const u of units) for (const l of u.lines) unitAt.set(l.line, u);
  const byLine = (n: number): LineInfo | undefined => infos[n - 1];

  /** The caption block holding line `n`, as [first, last] line, or null. */
  const blockAt = (n: number): { first: number; last: number; seg: Segment } | null => {
    const info = byLine(n);
    if (!info) return null;
    const u = unitAt.get(n);
    if (u && (u.kind === "paragraph" || u.kind === "blockquote")) return { first: u.startLine, last: u.endLine, seg: segmentOf(u.lines) };
    if (info.kind === "html") {
      let first = n;
      let last = n;
      while (byLine(first - 1)?.kind === "html") first--;
      while (byLine(last + 1)?.kind === "html") last++;
      const lines: BodyLine[] = [];
      for (let k = first; k <= last; k++) lines.push({ line: k, text: byLine(k)!.raw });
      return { first, last, seg: segmentOf(lines) };
    }
    return null;
  };

  for (let k = 0; k < infos.length; k++) {
    const info = infos[k]!;
    if (info.kind !== "table" || byLine(info.line - 1)?.kind === "table" || !isAbHeader(info.raw)) continue;
    let end = info.line;
    while (byLine(end + 1)?.kind === "table") end++;

    let n = info.line - 1;
    for (;;) {
      while (byLine(n)?.kind === "blank") n--;
      const b = blockAt(n);
      if (!b) break;
      segs.push(b.seg);
      n = b.first - 1;
    }
    n = end + 1;
    while (byLine(n)?.kind === "blank") n++;
    const below = blockAt(n);
    if (below) segs.push(below.seg);
  }

  const seen = new Set<string>();
  const out: StyleProblem[] = [];
  for (const seg of segs) {
    for (const m of seg.text.matchAll(N_SMALL_RE)) {
      const line = lineAt(seg, m.index ?? 0);
      const col = (m.index ?? 0) - seg.starts[seg.lineNos.indexOf(line)]!;
      const key = `${line}:${col}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ line, rule: "n-small-word", match: m[0] });
    }
  }
  return sortProblems(out);
}

// ---------------------------------------------------------------------------
// Runner
// ---------------------------------------------------------------------------

function sortProblems<T extends StyleProblem>(ps: T[]): T[] {
  return ps.sort((a, b) => a.line - b.line);
}

const isReadmePath = (path: string): boolean => /(^|[\\/])readme\.md$/i.test(path);

/**
 * All style problems of one file. A file named README.md gets every rule;
 * any other markdown file (for example a standalone AB_Table file) gets only
 * the N < 5 word rule, which also covers AB_Table captions outside the README.
 * Problems are ordered by line; the sort is stable, so rules on one line keep
 * the order em-dash, emoji, line count, superlative, N < 5 word.
 */
export function runStyleChecks(md: string, path: string): Array<StyleProblem & { path: string }> {
  const problems = isReadmePath(path)
    ? [...checkEmDash(md), ...checkEmoji(md), ...checkLineCount(md), ...checkSuperlatives(md), ...checkNSmallWords(md)]
    : checkNSmallWords(md);
  return sortProblems(problems).map((p) => ({ path, ...p }));
}
