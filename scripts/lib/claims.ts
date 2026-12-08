/**
 * Claim check core (task 28.1; Requirements 22.1, 22.2, 22.6, 22.8, 22.10, 22.11, 26.10).
 *
 * Text extraction (every extractor keeps the source line of each character):
 *   HTML      visible text with comments, scripts and styles removed, each tag
 *             replaced by its alt, title and aria-label values, and `content` of
 *             <meta> description and og:/twitter: title/description tags; entities
 *             decoded. Block tags and attribute values end a sentence.
 *   markdown  raw text with comments removed, `[text](url)` reduced to `text` (and
 *             the link title), reference definitions blanked, inline HTML handled
 *             as above. Code is kept: code shown to a reader is visible text.
 *   .cast     asciicast v2: the header title and the data of every "o" and "i"
 *             event, ANSI escapes removed, concatenated in order (typed text that
 *             arrives one key per event still forms whole words; a switch between
 *             "i" and "o" events ends a sentence).
 *   .json     every string value (keys skipped), e.g. scenario steps and captions.
 *   other     plain text (llms.txt).
 * Every `<!--@id-->` Evidence_Index anchor becomes an internal sentinel
 * (\u0001id\u0002) that is never matched as text.
 *
 * Matching: Restricted_Claims and Banned_Word_List entries, case-insensitive,
 * whole word or whole phrase (letters, digits and `_` are word characters; a
 * phrase's spaces match any run of whitespace, line breaks included).
 *
 * Accepted matches:
 *   - "100%" whose sentence (or table cell) also holds a fraction n/n with equal
 *     numerator and denominator where at least one of the two numbers is followed
 *     by an anchor whose id has an Evidence_Index entry (criterion 8).
 *   - a Restricted_Claim whose file and exact sentence (whitespace collapsed, as
 *     printed in the failure line) name a claim allowlist entry, except on the
 *     Homepage (criterion 10). Banned_Word_List words that are not also
 *     Restricted_Claims are never accepted.
 * Criterion 2 (a beaten public benchmark) has no committed run yet, so no
 * exception for it exists here; such a claim fails.
 *
 * Homepage numbers (criterion 11): every number in the Homepage text outside
 * <pre>, <code>, <kbd> and <samp> must be followed by an anchor with an
 * Evidence_Index entry (an optional unit such as %, ms, s or tokens may sit
 * between them). Skipped: dates (2026-12-08, 08/12/2026, month-name dates,
 * a year after ©), versions (x.y.z, v1, @1.2, "Node 22"), URLs, and digits that
 * are part of an identifier (SHA-256, step-5, run-mx3k, h1, 1x).
 */
import { decodeEntities } from "../readme-check.js";

export const RESTRICTED_CLAIMS: readonly string[] = [
  "SOTA",
  "state of the art",
  "state-of-the-art",
  "best",
  "#1",
  "zero bugs",
  "bug-free",
  "no bugs",
  "100%",
  "guaranteed",
  "guarantee",
  "never fails",
  "always correct",
  "perfect",
];

export const HOMEPAGE = "site/index.html";

export type FileKind = "html" | "markdown" | "cast" | "json" | "text";

export interface AllowlistEntry {
  file: string;
  sentence: string;
  reason: string;
}

export interface ClaimProblem {
  path: string;
  line: number;
  /** Matched text as it appears in the file (or the number). */
  match: string;
  /** Violated criterion, e.g. "Req 22.1 restricted claim". */
  criterion: string;
  /** The sentence holding the match, whitespace collapsed (empty for numbers). */
  sentence: string;
}

export interface AcceptedMatch {
  path: string;
  line: number;
  match: string;
  how: "measured-fraction" | "allowlist";
}

export interface ScanContext {
  bannedWords: readonly string[];
  evidenceIds: ReadonlySet<string>;
  allowlist: readonly AllowlistEntry[];
}

export interface ScanResult {
  problems: ClaimProblem[];
  accepted: AcceptedMatch[];
  /** Indexes into ctx.allowlist of the entries that accepted a match. */
  usedEntries: number[];
}

export const CRITERION = {
  claim: "Req 22.1 restricted claim",
  banned: "Req 22.6 banned word",
  fraction: "Req 22.8 100% without an anchored n/n count",
  homepageAllowlist: "Req 22.10 allowlist entry for the Homepage",
  number: "Req 22.11 Homepage number without an Evidence_Index anchor",
} as const;

// ---------------------------------------------------------------------------
// Extracted text

const S_OPEN = "\u0001";
const S_CLOSE = "\u0002";
/** Sentence boundary inserted by extractors. */
const BREAK = "\u0003";

export interface Extracted {
  /** Text with anchors as sentinels. */
  text: string;
  /** The text with code bodies blanked (HTML only); used for the number check. */
  numberText: string;
  /** 1-based source line of the character at `offset` of text. */
  lineAt: (offset: number) => number;
  /** Same for numberText, when it differs from text. */
  numberLineAt?: (offset: number) => number;
}

const blank = (s: string): string => s.replace(/[^\n]/g, " ");
const ANCHOR_RE = /<!--@([^\s>]+?)\s*-->/g;
const COMMENT_RE = /<!--[\s\S]*?-->/g;

function newlineLineAt(text: string): (offset: number) => number {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") starts.push(i + 1);
  return (offset) => upperBound(starts, offset);
}

/** Number of items in sorted `arr` that are <= x. */
function upperBound(arr: readonly number[], x: number): number {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid]! <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Anchors to sentinels, other comments to their newlines only. */
function commentsOut(src: string): string {
  return src
    .replace(ANCHOR_RE, (_m, id: string) => `${S_OPEN}${id}${S_CLOSE}`)
    .replace(COMMENT_RE, (m) => "\n".repeat(m.match(/\n/g)?.length ?? 0));
}

const BLOCK_TAGS = new Set([
  "address", "article", "aside", "blockquote", "br", "button", "caption", "dd", "details", "div", "dl", "dt",
  "figcaption", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "label", "li",
  "main", "nav", "ol", "option", "p", "pre", "section", "summary", "table", "tbody", "td", "tfoot", "th",
  "thead", "title", "tr", "ul", "head", "body", "html", "svg", "text", "desc",
]);
const META_KEYS = new Set(["description", "og:title", "og:description", "twitter:title", "twitter:description"]);

function attrs(tag: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of tag.matchAll(/\s([A-Za-z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) {
    const name = m[1]!.toLowerCase();
    if (!out.has(name)) out.set(name, m[2] ?? m[3] ?? m[4] ?? "");
  }
  return out;
}

/** Replaces each tag with its readable attribute values; block tags and values end a sentence. Keeps newlines. */
function stripTags(src: string): string {
  return src
    .replace(/<![^>]*>/g, blank)
    .replace(/<\/?([A-Za-z][\w:-]*)\b[^>]*>/g, (tag, name: string) => {
      const lower = name.toLowerCase();
      const a = attrs(tag);
      const values: string[] = [];
      for (const k of ["alt", "title", "aria-label"]) {
        const v = a.get(k);
        if (v !== undefined && v.trim() !== "") values.push(v);
      }
      if (lower === "meta") {
        const key = (a.get("name") ?? a.get("property") ?? "").toLowerCase();
        const content = a.get("content");
        if (META_KEYS.has(key) && content !== undefined) values.push(content);
      }
      const newlines = "\n".repeat(tag.match(/\n/g)?.length ?? 0);
      const sep = BLOCK_TAGS.has(lower) ? ` ${BREAK} ` : " ";
      if (values.length === 0) return `${sep}${newlines}`;
      return ` ${BREAK} ${values.map((v) => v.replace(/\s+/g, " ")).join(` ${BREAK} `)} ${BREAK} ${newlines}`;
    });
}

const decodeLines = (s: string): string => s.split("\n").map((l) => decodeEntities(l)).join("\n");

const SCRIPT_STYLE_RE = /(<(script|style|template)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi;
const CODE_RE = /(<(pre|code|kbd|samp)\b[^>]*>)([\s\S]*?)(<\/\2\s*>)/gi;

function htmlView(src: string, maskCode: boolean): string {
  let s = commentsOut(src).replace(SCRIPT_STYLE_RE, (_m, open: string, _t, body: string, close: string) => open + blank(body) + close);
  if (maskCode) s = s.replace(CODE_RE, (_m, open: string, _t, body: string, close: string) => open + blank(body) + close);
  return decodeLines(stripTags(s));
}

export function extractHtml(src: string): Extracted {
  const text = htmlView(src, false);
  const numberText = htmlView(src, true);
  return { text, numberText, lineAt: newlineLineAt(text), numberLineAt: newlineLineAt(numberText) };
}

export function extractMarkdown(src: string): Extracted {
  let s = commentsOut(src);
  s = s.replace(/^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*\S+.*$/gm, blank);
  s = s.replace(/!?\[([^\]\n]*)\]\(\s*<?[^)\s>]*>?(?:\s+(?:"([^"\n]*)"|'([^'\n]*)'))?\s*\)/g, (_m, t: string, t1?: string, t2?: string) => {
    const title = t1 ?? t2;
    return title ? `${t} ${BREAK} ${title} ${BREAK}` : t;
  });
  const text = decodeLines(stripTags(s));
  return { text, numberText: text, lineAt: newlineLineAt(text) };
}

export function extractText(src: string): Extracted {
  const text = commentsOut(src);
  return { text, numberText: text, lineAt: newlineLineAt(text) };
}

const ANSI_RE = /\x1b\[[0-9;?]*[ -/]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[@-_]/g;

export class ClaimInputError extends Error {}

export function extractCast(src: string): Extracted {
  const lines = src.split(/\r?\n/);
  let text = "";
  const offsets: number[] = [];
  const lineNos: number[] = [];
  let lastCode: unknown = null;
  const push = (piece: string, line: number): void => {
    if (piece === "") return;
    offsets.push(text.length);
    lineNos.push(line);
    text += piece;
  };
  lines.forEach((raw, i) => {
    if (raw.trim() === "") return;
    let v: unknown;
    try {
      v = JSON.parse(raw);
    } catch {
      throw new ClaimInputError(`line ${i + 1} is not valid JSON`);
    }
    if (i === 0 && v !== null && typeof v === "object" && !Array.isArray(v)) {
      const title = (v as { title?: unknown }).title;
      if (typeof title === "string") push(`${title} ${BREAK}`, 1);
      return;
    }
    if (Array.isArray(v) && (v[1] === "o" || v[1] === "i") && typeof v[2] === "string") {
      // Input and output are separate streams: a switch between them ends a sentence.
      if (lastCode !== null && lastCode !== v[1]) push(` ${BREAK} `, i + 1);
      lastCode = v[1];
      const clean = v[2]
        .replace(ANSI_RE, "")
        .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ")
        .replace(/\r\n|\r|\n/g, BREAK);
      push(clean, i + 1);
    }
  });
  return {
    text,
    numberText: text,
    lineAt: (offset) => {
      const k = upperBound(offsets, offset) - 1;
      return k >= 0 ? lineNos[k]! : 1;
    },
  };
}

export function extractJson(src: string): Extracted {
  try {
    JSON.parse(src.charCodeAt(0) === 0xfeff ? src.slice(1) : src);
  } catch (e) {
    throw new ClaimInputError(`not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const out = src.split(/\r?\n/).map((line) => {
    const values: string[] = [];
    for (const m of line.matchAll(/"(?:[^"\\]|\\.)*"/g)) {
      const after = line.slice((m.index ?? 0) + m[0].length);
      if (/^\s*:/.test(after)) continue;
      try {
        const s = JSON.parse(m[0]) as string;
        values.push(commentsOut(s).replace(/\s+/g, " "));
      } catch {
        // not a complete literal on this line; skip
      }
    }
    return values.join(` ${BREAK} `);
  });
  const text = out.join("\n");
  return { text, numberText: text, lineAt: newlineLineAt(text) };
}

export function kindOf(path: string): FileKind {
  const p = path.toLowerCase();
  if (/\.html?$/.test(p)) return "html";
  if (/\.(md|markdown)$/.test(p)) return "markdown";
  if (p.endsWith(".cast")) return "cast";
  if (p.endsWith(".json")) return "json";
  return "text";
}

export function extract(kind: FileKind, src: string): Extracted {
  const body = src.charCodeAt(0) === 0xfeff ? src.slice(1) : src;
  switch (kind) {
    case "html":
      return extractHtml(body);
    case "markdown":
      return extractMarkdown(body);
    case "cast":
      return extractCast(body);
    case "json":
      return extractJson(body);
    default:
      return extractText(body);
  }
}

// ---------------------------------------------------------------------------
// Matching

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export function phraseRegExp(entry: string): RegExp {
  const body = entry
    .trim()
    .split(/\s+/)
    .map((w) => escapeRegExp(w))
    .join("[^\\S\\u0003]+");
  return new RegExp(`(?<![\\p{L}\\p{N}_])${body}(?![\\p{L}\\p{N}_])`, "giu");
}

/** [start, end) ranges of the sentinels in text. */
function sentinelRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const m of text.matchAll(/\u0001[^\u0002]*\u0002/g)) out.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
  return out;
}

const inRanges = (ranges: ReadonlyArray<[number, number]>, i: number): boolean => ranges.some(([a, b]) => i >= a && i < b);

export interface RawMatch {
  start: number;
  end: number;
  text: string;
  restricted: boolean;
}

/** Restricted_Claim and banned-word matches; a span on both lists is reported once, as a restricted claim. */
export function findMatches(text: string, bannedWords: readonly string[]): RawMatch[] {
  const sentinels = sentinelRanges(text);
  const seen = new Map<string, RawMatch>();
  const scan = (entries: readonly string[], restricted: boolean): void => {
    for (const entry of new Set(entries.map((e) => e.trim().toLowerCase()).filter((e) => e !== ""))) {
      for (const m of text.matchAll(phraseRegExp(entry))) {
        const start = m.index ?? 0;
        if (inRanges(sentinels, start)) continue;
        const key = `${start}:${m[0].length}`;
        if (!seen.has(key)) seen.set(key, { start, end: start + m[0].length, text: m[0], restricted });
      }
    }
  };
  scan(RESTRICTED_CLAIMS, true);
  scan(bannedWords, false);
  return [...seen.values()].sort((a, b) => a.start - b.start || b.end - a.end);
}

// ---------------------------------------------------------------------------
// Sentences

/** Sorted cut offsets: a sentence runs from one cut to the next. */
export function sentenceCuts(text: string): number[] {
  const cuts = new Set<number>([0, text.length]);
  const add = (re: RegExp, after: boolean): void => {
    for (const m of text.matchAll(re)) cuts.add((m.index ?? 0) + (after ? m[0].length : 0));
  };
  add(/[\u0003|]/g, true);
  add(/[\u0003|]/g, false);
  add(/\n[ \t]*\n/g, false);
  add(/\n(?=[ \t]*(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>))/g, false);
  add(/[.!?]+["'\u201d\u2019)\]]*(?=\s|$|\u0003)/g, true);
  return [...cuts].sort((a, b) => a - b);
}

export function sentenceBounds(cuts: readonly number[], offset: number): [number, number] {
  const k = upperBound(cuts, offset);
  const start = cuts[k - 1] ?? 0;
  const end = cuts[k] ?? cuts[cuts.length - 1] ?? 0;
  return [start, end];
}

/** A sentence as printed and as compared with allowlist entries. */
export function normalizeSentence(s: string): string {
  return s
    .replace(/\u0001[^\u0002]*\u0002/g, "")
    .replace(/[\u0003|]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:#{1,6}\s+|[-*+]\s+|\d+[.)]\s+|>\s*)+/, "")
    .trim();
}

const FRACTION_RE = /(?<![\p{L}\p{N}_.,])(\d[\d,]*)\s*(?:\u0001([^\u0002]*)\u0002)?\s*\/\s*(\d[\d,]*)(?![\p{L}_.]|,\d)\s*(?:\u0001([^\u0002]*)\u0002)?/gu;

/** True when the segment holds n/n with equal parts and an anchored part that has an Evidence_Index entry. */
export function hasMeasuredFraction(segment: string, ids: ReadonlySet<string>): boolean {
  for (const m of segment.matchAll(FRACTION_RE)) {
    const num = Number(m[1]!.replace(/,/g, ""));
    const den = Number(m[3]!.replace(/,/g, ""));
    if (!(den > 0) || num !== den) continue;
    if ((m[2] !== undefined && ids.has(m[2])) || (m[4] !== undefined && ids.has(m[4]))) return true;
  }
  return false;
}

// ---------------------------------------------------------------------------
// Homepage numbers

const MONTH = "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?";
const EXEMPT_RES: RegExp[] = [
  /https?:\/\/[^\s\u0001\u0003]+/gi,
  /(?<!\d)\d{4}-\d{2}-\d{2}(?:T[\d:.]+Z?)?(?!\d)/g,
  /(?<!\d)\d{1,2}[/.]\d{1,2}[/.]\d{4}(?!\d)/g,
  new RegExp(`(?<![\\p{L}])${MONTH}\\s+\\d{1,2}(?:st|nd|rd|th)?,?\\s+\\d{4}(?!\\d)`, "giu"),
  new RegExp(`(?<!\\d)\\d{1,2}(?:st|nd|rd|th)?\\s+${MONTH}\\s+\\d{4}(?!\\d)`, "giu"),
  new RegExp(`(?<![\\p{L}])${MONTH}\\s+\\d{4}(?!\\d)`, "giu"),
  /(?:©|\(c\)|copyright)\s*\d{4}(?:\s*[-\u2013]\s*\d{4})?/gi,
  /(?<![\p{L}\p{N}])(?:node(?:\.js)?|go|golang|typescript|python|rust|npm|java|version|release)\s+v?\d+(?:\.\d+)*\+?/giu,
  /(?<!\d)\d+\.\d+\.\d+(?:[.-][0-9A-Za-z]+)*/g,
];

/** numberText with dates, versions and URLs blanked (same length). */
export function blankExempt(numberText: string): string {
  let s = numberText;
  for (const re of EXEMPT_RES) s = s.replace(re, (m) => m.replace(/[^\n\u0001\u0002]/g, " "));
  return s;
}

const NUM_RE = /(?<![\p{L}\p{N}_@.,\\-])[$€£]?\d+(?:,\d{3})*(?:\.\d+)?/gu;
const UNIT_RE = /^(?:\s?(?:%|(?:ms|s|sec|min|h|tokens|k|K|M)(?![\p{L}\p{N}_])))?/u;
const BACKED_RE = /^\s*\u0001([^\u0002]*)\u0002/;

export interface NumberHit {
  start: number;
  text: string;
  /** Anchor id after the number, if any. */
  anchor?: string;
}

/** Numbers in numberText that count under criterion 11, with the anchor that follows each. */
export function findNumbers(numberText: string): NumberHit[] {
  const s = blankExempt(numberText);
  const sentinels = sentinelRanges(s);
  const out: NumberHit[] = [];
  for (const m of s.matchAll(NUM_RE)) {
    const start = m.index ?? 0;
    if (inRanges(sentinels, start)) continue;
    const rest = s.slice(start + m[0].length);
    if (/^\.\d/.test(rest)) continue; // version tail
    if (/^-[\p{L}\p{N}]/u.test(rest)) continue; // 3-way, 1-2-3
    const unit = UNIT_RE.exec(rest)![0];
    const afterUnit = rest.slice(unit.length);
    if (/^[\p{L}\p{N}_]/u.test(afterUnit)) continue; // identifier: 1x, h1, 730b55
    const backed = BACKED_RE.exec(afterUnit);
    out.push({ start, text: (m[0] + unit).trim(), anchor: backed ? backed[1] : undefined });
  }
  return out;
}

// ---------------------------------------------------------------------------
// One file

export function scanFile(path: string, src: string, ctx: ScanContext, kind: FileKind = kindOf(path)): ScanResult {
  const homepage = path === HOMEPAGE;
  const ex = extract(kind, src);
  const cuts = sentenceCuts(ex.text);
  const problems: ClaimProblem[] = [];
  const accepted: AcceptedMatch[] = [];
  const used = new Set<number>();

  for (const m of findMatches(ex.text, ctx.bannedWords)) {
    const line = ex.lineAt(m.start);
    const [a, b] = sentenceBounds(cuts, m.start);
    const segment = ex.text.slice(a, b);
    const sentence = normalizeSentence(segment);
    if (m.restricted && m.text === "100%" && hasMeasuredFraction(segment, ctx.evidenceIds)) {
      accepted.push({ path, line, match: m.text, how: "measured-fraction" });
      continue;
    }
    if (m.restricted && !homepage) {
      const idx = ctx.allowlist.findIndex((e) => e.file === path && normalizeSentence(e.sentence) === sentence);
      if (idx >= 0) {
        used.add(idx);
        accepted.push({ path, line, match: m.text, how: "allowlist" });
        continue;
      }
    }
    const criterion = !m.restricted ? CRITERION.banned : m.text === "100%" ? CRITERION.fraction : CRITERION.claim;
    problems.push({ path, line, match: m.text, criterion, sentence });
  }

  if (homepage) {
    const numberLine = ex.numberLineAt ?? ex.lineAt;
    for (const n of findNumbers(ex.numberText)) {
      if (n.anchor !== undefined && ctx.evidenceIds.has(n.anchor)) continue;
      problems.push({ path, line: numberLine(n.start), match: n.text, criterion: CRITERION.number, sentence: "" });
    }
  }

  problems.sort((x, y) => x.line - y.line);
  return { problems, accepted, usedEntries: [...used].sort((x, y) => x - y) };
}

// ---------------------------------------------------------------------------
// Allowlist

export function parseAllowlist(raw: string): AllowlistEntry[] {
  let data: unknown;
  try {
    data = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch (e) {
    throw new ClaimInputError(`not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const entries = (data as { entries?: unknown })?.entries;
  if (!Array.isArray(entries)) throw new ClaimInputError('expected {"entries": [...]}');
  return entries.map((e, i) => {
    const r = e as Partial<Record<keyof AllowlistEntry, unknown>>;
    for (const k of ["file", "sentence", "reason"] as const) {
      if (typeof r?.[k] !== "string" || (r[k] as string).trim() === "") {
        throw new ClaimInputError(`entries[${i}].${k} must be a non-empty string`);
      }
    }
    return { file: (r.file as string).replace(/\\/g, "/").replace(/^\.\//, ""), sentence: r.sentence as string, reason: r.reason as string };
  });
}

export function formatProblem(p: ClaimProblem): string {
  const where = p.sentence !== "" ? ` in sentence: "${p.sentence}"` : "";
  return `${p.path}:${p.line}: ${p.criterion}: "${p.match}"${where}`;
}
