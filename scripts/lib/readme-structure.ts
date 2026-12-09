/**
 * README structure rules (Requirements 10.1, 10.2, 10.3, 10.4, 10.8; the
 * Owner's README layout decision of 09/12/2026, modelled on the REA README).
 *
 * `checkReadmeStructure(md, opts)` returns one `{ line, rule, detail }` per
 * problem (1-based line; line 1 when the problem is a missing element). An
 * empty array means the README passes every rule below.
 *
 * Structural parsing masks fenced code blocks and HTML comments (their
 * characters become spaces, newlines are kept), so line numbers stay exact
 * and evidence anchors `<!--@id-->` never count as content.
 *
 * Rules:
 *   pre-h2      the blocks before the first H2 (blocks are separated by blank
 *               lines) appear in this order: `<div align="center">`; a logo
 *               `<img>`; `# Twinport: <tagline>`; a bold one-sentence pitch; a
 *               plain paragraph of at most 3 sentences; the badge row; the
 *               button row; an optional `<br />`; the hero `<img>`; a `<sub>`
 *               caption; `</div>`.
 *   h2          exactly the H2 list in `EXPECTED_H2`, in that order.
 *   badge-count / badge-order / badge-style
 *               four shields.io badges in the badge row, identified by label
 *               (see `badgeLabel`), each with `style=flat-square`.
 *   button      the button row holds the shields.io buttons in
 *               `EXPECTED_BUTTONS` order, each a link with `style=for-the-badge`.
 *   alt         every `![alt](...)` / `![alt][ref]` and every `<img>` has
 *               non-empty alt text.
 *   test-count  see `findTestCounts`: one value everywhere, equal to
 *               `opts.vitest.numPassedTests`; no badge says "passing" when
 *               `opts.vitest.numFailedTests > 0`.
 *   showcase    "Showcases" holds at least `MIN_SHOWCASES` H3 cards, each
 *               titled `<Subject>: <what happened>`, with a linked image and a
 *               "Read the case study" link into docs/evidence/.
 *   how-it-works "How Twinport works" holds one numbered list of exactly 4
 *               steps, each starting with a bold lead.
 *   event       no mention of the hackathon the project was first entered in
 *               (Infer-a-thon, Geek Room, hackathon, Track 2); the repository
 *               name `inferathon-migration-agent` in URLs is allowed.
 */

export interface StructureProblem {
  line: number; // 1-based
  rule: string;
  detail: string;
}

export interface VitestCounts {
  numPassedTests: number;
  numFailedTests: number;
}

export interface ReadmeStructureOptions {
  /** Counts from `dist-scripts/vitest.json` (`npm run test:json`). Omit to skip the equality and "passing" checks. */
  vitest?: VitestCounts;
}

export const EXPECTED_H2 = [
  "What Twinport does",
  "Get started",
  "Showcases",
  "How Twinport works",
  "What you can port",
  "Also in the box",
  "Questions",
  "Documentation",
  "Community",
  "Contributing",
  "License",
] as const;

/**
 * Badge identification rule: each badge is identified by its label text, read
 * from the shields.io URL as follows. If the query has `label=`, that value is
 * the label. Otherwise, for a static badge `/badge/<label>-<message>-<color>`
 * (shields escapes a literal `-` as `--` and `_` as `__`), the label is the
 * first dash-separated segment; with only `<message>-<color>` there is no
 * label and the message is used. For any other shields path (e.g.
 * `/github/stars/...`), the label is the path itself. The label is
 * URL-decoded, `_` becomes a space, and it is lowercased before matching the
 * patterns below, in order.
 */
export const EXPECTED_BADGES: ReadonlyArray<{ name: string; label: RegExp }> = [
  { name: "GitHub stars", label: /\bstars\b/ },
  { name: "npm version", label: /\bnpm\b/ },
  { name: "license", label: /\blicen[cs]e\b/ },
  { name: "tests", label: /\btests?\b/ },
];

/** Query-string style every badge must carry. */
export const BADGE_STYLE = "flat-square";
/** Query-string style every button must carry. */
export const BUTTON_STYLE = "for-the-badge";
export const EXPECTED_BUTTONS = ["get started", "docs", "benchmark"] as const;
export const MIN_SHOWCASES = 4;

/** Mentions of the hackathon; `inferathon-migration-agent` (the repository name) is not one. */
const EVENT_RE = /infer-a-thon|inferathon(?!-migration-agent)|geek\s?room|hackathon|\btrack\s+2\b/gi;

interface Block {
  start: number; // 0-based line index
  lines: string[];
  text: string; // lines joined with "\n"
}

interface Heading {
  level: number;
  text: string;
  line: number; // 0-based
}

interface ParsedBadge {
  url: string;
  label: string;
  message: string;
  params: URLSearchParams;
}

/** Replaces fenced code and HTML comment characters with spaces, keeping newlines. */
export function maskReadme(md: string): string {
  const blank = (s: string): string => s.replace(/[^\n]/g, " ");
  let out = md.replace(/<!--[\s\S]*?-->/g, blank);
  const lines = out.split("\n");
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s{0,3}(`{3,}|~{3,})/.exec(lines[i]);
    if (fence === null) {
      if (m) {
        fence = m[1][0].repeat(m[1].length);
        lines[i] = blank(lines[i]);
      }
    } else {
      const closes = m !== null && m[1][0] === fence[0] && m[1].length >= fence.length;
      lines[i] = blank(lines[i]);
      if (closes) fence = null;
    }
  }
  out = lines.join("\n");
  return out;
}

function headings(lines: string[]): Heading[] {
  const out: Heading[] = [];
  lines.forEach((l, i) => {
    const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(l);
    if (m) out.push({ level: m[1].length, text: m[2].trim(), line: i });
  });
  return out;
}

function blocksOf(lines: string[], from: number, to: number): Block[] {
  const out: Block[] = [];
  let cur: Block | null = null;
  for (let i = from; i < to; i++) {
    if (lines[i].trim() === "") {
      cur = null;
      continue;
    }
    if (!cur) {
      cur = { start: i, lines: [], text: "" };
      out.push(cur);
    }
    cur.lines.push(lines[i]);
    cur.text = cur.lines.join("\n");
  }
  return out;
}

/** Plain text of a markdown/HTML fragment: links keep their text, tags and emphasis are dropped. */
function plainText(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/`([^`]*)`/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/\*\*|__/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sentenceCount(s: string): number {
  const t = plainText(s);
  if (t === "") return 0;
  return t.split(/(?<=[.!?])\s+(?=[A-Z0-9"\u201C'(\[])/).filter((x) => x.trim() !== "").length;
}

const isShieldsRow = (b: Block, style: string): boolean => {
  const urls = imageUrls(b.text).filter((u) => /img\.shields\.io/i.test(u));
  return urls.length > 0 && urls.some((u) => parseBadge(u)?.params.get("style") === style);
};
const isSingleImg = (b: Block): boolean =>
  /^\s*<img\b[^>]*>\s*$/i.test(b.text.replace(/\n/g, " ")) && !/img\.shields\.io/i.test(b.text);

interface Step {
  name: string;
  optional?: boolean;
  test: (b: Block) => boolean;
}

const PRE_H2_STEPS: Step[] = [
  { name: '<div align="center">', test: (b) => /^\s*<div\s+align\s*=\s*["']center["']\s*>\s*$/i.test(b.text) },
  { name: "logo <img>", test: isSingleImg },
  { name: 'H1 "Twinport: <tagline>"', test: (b) => b.lines.length === 1 && /^#\s+Twinport:\s+\S/.test(b.lines[0]) },
  {
    name: "bold one-sentence pitch",
    test: (b) => /^\*\*[^*]+\*\*$/.test(b.text.replace(/\s*\n\s*/g, " ").trim()) && sentenceCount(b.text) === 1,
  },
  {
    name: "plain paragraph (at most 3 sentences)",
    test: (b) =>
      !/^\s*(>|<|#|\*\*|\[!|[-*+]\s|\d+[.)]\s|\|)/.test(b.lines[0]) && sentenceCount(b.text) >= 1 && sentenceCount(b.text) <= 3,
  },
  { name: `badge row (style=${BADGE_STYLE})`, test: (b) => isShieldsRow(b, BADGE_STYLE) },
  { name: `button row (style=${BUTTON_STYLE})`, test: (b) => isShieldsRow(b, BUTTON_STYLE) },
  { name: "<br />", optional: true, test: (b) => /^\s*<br\s*\/?>\s*$/i.test(b.text) },
  { name: "hero <img>", test: isSingleImg },
  { name: "<sub> caption", test: (b) => /^\s*<sub>[\s\S]*<\/sub>\s*$/i.test(b.text) },
  { name: "</div>", test: (b) => /^\s*<\/div>\s*$/i.test(b.text) },
];

function checkPreH2(blocks: Block[], problems: StructureProblem[]): void {
  let s = 0;
  let i = 0;
  while (i < blocks.length && s < PRE_H2_STEPS.length) {
    const b = blocks[i];
    const step = PRE_H2_STEPS[s];
    if (step.test(b)) {
      s++;
      i++;
      continue;
    }
    if (step.optional) {
      s++;
      continue;
    }
    const later = PRE_H2_STEPS.slice(s + 1).some((x) => x.test(b));
    if (later) {
      problems.push({ line: b.start + 1, rule: "pre-h2", detail: `missing or out of order: expected ${step.name}` });
      s++;
    } else {
      problems.push({ line: b.start + 1, rule: "pre-h2", detail: `unexpected element before first H2 (expected ${step.name})` });
      i++;
    }
  }
  for (; s < PRE_H2_STEPS.length; s++) {
    if (PRE_H2_STEPS[s].optional) continue;
    const at = blocks.length > 0 ? blocks[blocks.length - 1].start + 1 : 1;
    problems.push({ line: at, rule: "pre-h2", detail: `missing: ${PRE_H2_STEPS[s].name}` });
  }
  for (; i < blocks.length; i++) {
    problems.push({ line: blocks[i].start + 1, rule: "pre-h2", detail: "unexpected element after </div>, before first H2" });
  }
}

function checkH2(h2: Heading[], problems: StructureProblem[]): void {
  const expected: readonly string[] = EXPECTED_H2;
  const seen = new Set<string>();
  let last = -1;
  for (const h of h2) {
    const idx = expected.indexOf(h.text);
    if (idx < 0) {
      problems.push({ line: h.line + 1, rule: "h2", detail: `unexpected H2 "${h.text}"` });
      continue;
    }
    if (seen.has(h.text)) {
      problems.push({ line: h.line + 1, rule: "h2", detail: `duplicate H2 "${h.text}"` });
      continue;
    }
    seen.add(h.text);
    if (idx < last) {
      problems.push({ line: h.line + 1, rule: "h2", detail: `H2 "${h.text}" out of order (must come before "${expected[last]}")` });
    } else {
      last = idx;
    }
  }
  for (const name of expected) {
    if (!seen.has(name)) problems.push({ line: 1, rule: "h2", detail: `missing H2 "${name}"` });
  }
}

function decodeShields(s: string): string {
  let d = s;
  try {
    d = decodeURIComponent(s);
  } catch {
    // keep raw text when the URL has a stray '%'
  }
  return d.replace(/__/g, "\u0000").replace(/_/g, " ").replace(/\u0000/g, "_");
}

/** Parses a shields.io image URL into label, message and query (see the identification rule above). */
export function parseBadge(rawUrl: string): ParsedBadge | null {
  const url = rawUrl.replace(/&amp;/g, "&");
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/(^|\.)shields\.io$/i.test(u.hostname)) return null;
  let label = "";
  let message = "";
  const m = /^\/badge\/(.+)$/.exec(u.pathname);
  if (m) {
    const parts = m[1].replace(/--/g, "\u0001").split("-").map((p) => p.replace(/\u0001/g, "-"));
    if (parts.length >= 3) {
      label = parts[0];
      message = parts.slice(1, -1).join("-");
    } else {
      message = parts[0];
    }
  } else {
    label = u.pathname.replace(/^\//, "");
  }
  const q = u.searchParams.get("label");
  if (q !== null) label = q;
  return {
    url,
    label: decodeShields(label).toLowerCase().trim(),
    message: decodeShields(message).trim(),
    params: u.searchParams,
  };
}

function imageUrls(s: string): string[] {
  const out: string[] = [];
  for (const m of s.matchAll(/!\[[^\]]*\]\(\s*<?([^)\s>]+)>?[^)]*\)/g)) out.push(m[1]);
  for (const m of s.matchAll(/<img\b[^>]*\bsrc\s*=\s*["']([^"']+)["'][^>]*>/gi)) out.push(m[1]);
  return out;
}

function shieldsOf(b: Block): ParsedBadge[] {
  return imageUrls(b.text)
    .map(parseBadge)
    .filter((x): x is ParsedBadge => x !== null);
}

function checkBadges(blocks: Block[], problems: StructureProblem[]): ParsedBadge[] {
  const row = blocks.find((b) => isShieldsRow(b, BADGE_STYLE)) ?? blocks.find((b) => /img\.shields\.io/i.test(b.text) && !isShieldsRow(b, BUTTON_STYLE));
  if (!row) {
    problems.push({ line: 1, rule: "badge-count", detail: "no shields.io badge row before the first H2" });
    return [];
  }
  const badges = shieldsOf(row);
  const line = row.start + 1;
  if (badges.length !== EXPECTED_BADGES.length) {
    problems.push({ line, rule: "badge-count", detail: `badge row has ${badges.length} shields.io badges, expected ${EXPECTED_BADGES.length}` });
  }
  badges.forEach((b, i) => {
    const want = EXPECTED_BADGES[i];
    if (want && !want.label.test(b.label)) {
      problems.push({ line, rule: "badge-order", detail: `badge ${i + 1} label "${b.label}" is not ${want.name}` });
    }
    if (b.params.get("style") !== BADGE_STYLE) {
      problems.push({ line, rule: "badge-style", detail: `badge ${i + 1} ("${b.label}") lacks style=${BADGE_STYLE}` });
    }
  });
  return badges;
}

function checkButtons(blocks: Block[], problems: StructureProblem[]): void {
  const row = blocks.find((b) => isShieldsRow(b, BUTTON_STYLE));
  if (!row) {
    problems.push({ line: 1, rule: "button", detail: `no ${BUTTON_STYLE} button row before the first H2` });
    return;
  }
  const line = row.start + 1;
  const links = [...row.text.matchAll(/<a\s[^>]*href\s*=\s*["'][^"']+["'][^>]*>\s*(<img\b[^>]*>)\s*<\/a>/gi)].map((m) => m[1]);
  const buttons = links.map((img) => parseBadge(/\bsrc\s*=\s*["']([^"']+)["']/i.exec(img)?.[1] ?? "")).filter((x): x is ParsedBadge => x !== null);
  if (buttons.length !== shieldsOf(row).length) {
    problems.push({ line, rule: "button", detail: "every button must be an <a href> around one shields.io <img>" });
  }
  const names = buttons.map((b) => b.label || b.message.toLowerCase());
  if (names.join("|") !== EXPECTED_BUTTONS.join("|")) {
    problems.push({ line, rule: "button", detail: `buttons are "${names.join(", ")}", expected "${EXPECTED_BUTTONS.join(", ")}"` });
  }
  buttons.forEach((b, i) => {
    if (b.params.get("style") !== BUTTON_STYLE) {
      problems.push({ line, rule: "button", detail: `button ${i + 1} lacks style=${BUTTON_STYLE}` });
    }
  });
}

function checkAlt(lines: string[], problems: StructureProblem[]): void {
  lines.forEach((l, i) => {
    for (const m of l.matchAll(/!\[([^\]]*)\]\s*[(\[]/g)) {
      if (m[1].trim() === "") problems.push({ line: i + 1, rule: "alt", detail: "markdown image with empty alt text" });
    }
  });
  const text = lines.join("\n");
  for (const m of text.matchAll(/<img\b[^>]*>/gi)) {
    const alt = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(m[0]);
    const value = alt ? (alt[1] ?? alt[2] ?? "") : "";
    if (value.trim() === "") {
      const line = text.slice(0, m.index).split("\n").length;
      problems.push({ line, rule: "alt", detail: "<img> with missing or empty alt text" });
    }
  }
}

/**
 * Test-count detection. A test count is:
 *   (a) the first integer in the message of a shields.io badge whose label
 *       matches /\btests?\b/ (e.g. `tests-412%20passing` -> 412);
 *   (b) in body text (code and comments masked, badge URLs excluded), an
 *       integer followed by optional words passing|unit|vitest|automated and
 *       then "test" or "tests" (e.g. "412 tests", "412 passing tests");
 *   (c) in body text, an integer followed by optional "tests" and then
 *       "passing" or "passed" (e.g. "412 passing", "412 tests passed").
 * Thousands separators are ignored ("1,024 tests" -> 1024).
 */
export function findTestCounts(masked: string): Array<{ line: number; value: number; source: "badge" | "text" }> {
  const out: Array<{ line: number; value: number; source: "badge" | "text" }> = [];
  const lines = masked.split("\n");
  lines.forEach((l, i) => {
    for (const url of imageUrls(l)) {
      const b = parseBadge(url);
      if (b && /\btests?\b/.test(b.label)) {
        const n = /\d[\d,]*/.exec(b.message);
        if (n) out.push({ line: i + 1, value: Number(n[0].replace(/,/g, "")), source: "badge" });
      }
    }
    const body = l.replace(/https?:\/\/[^\s)"'>]+/g, " ");
    const seen = new Set<number>();
    const res = [
      /\b(\d[\d,]*)\s+(?:(?:passing|unit|vitest|automated)\s+)*tests?\b/gi,
      /\b(\d[\d,]*)\s+(?:tests?\s+)?(?:passing|passed)\b/gi,
    ];
    for (const re of res) {
      for (const m of body.matchAll(re)) {
        if (seen.has(m.index)) continue;
        seen.add(m.index);
        out.push({ line: i + 1, value: Number(m[1].replace(/,/g, "")), source: "text" });
      }
    }
  });
  return out;
}

function checkTestCount(masked: string, badges: ParsedBadge[], opts: ReadmeStructureOptions, problems: StructureProblem[]): void {
  const counts = findTestCounts(masked);
  const testsBadge = badges.find((b) => /\btests?\b/.test(b.label));
  if (testsBadge && !/\d/.test(testsBadge.message)) {
    problems.push({ line: 1, rule: "test-count", detail: "tests badge carries no count" });
  }
  if (counts.length > 0) {
    const first = counts[0].value;
    for (const c of counts) {
      if (c.value !== first) {
        problems.push({ line: c.line, rule: "test-count", detail: `test count ${c.value} differs from ${first} (line ${counts[0].line})` });
      }
    }
  }
  if (opts.vitest) {
    const want = opts.vitest.numPassedTests;
    for (const c of counts) {
      if (c.value !== want) {
        problems.push({ line: c.line, rule: "test-count", detail: `test count ${c.value} != numPassedTests ${want}` });
      }
    }
    if (opts.vitest.numFailedTests > 0) {
      for (const b of badges) {
        if (/passing/i.test(b.message) || /passing/i.test(b.label)) {
          problems.push({
            line: 1,
            rule: "test-count",
            detail: `badge "${b.label}" says passing but ${opts.vitest.numFailedTests} tests failed`,
          });
        }
      }
    }
  }
}

function sectionRange(h2: Heading[], name: string, total: number): [number, number] | null {
  const i = h2.findIndex((h) => h.text === name);
  if (i < 0) return null;
  return [h2[i].line + 1, i + 1 < h2.length ? h2[i + 1].line : total];
}

function checkShowcases(lines: string[], all: Heading[], h2: Heading[], problems: StructureProblem[]): void {
  const r = sectionRange(h2, "Showcases", lines.length);
  if (!r) return; // the h2 rule already reports the missing section
  const cards = all.filter((h) => h.level === 3 && h.line >= r[0] && h.line < r[1]);
  if (cards.length < MIN_SHOWCASES) {
    problems.push({ line: r[0], rule: "showcase", detail: `Showcases has ${cards.length} cards, expected at least ${MIN_SHOWCASES}` });
  }
  cards.forEach((card, i) => {
    const end = i + 1 < cards.length ? cards[i + 1].line : r[1];
    const text = lines.slice(card.line + 1, end).join("\n");
    const at = card.line + 1;
    if (!/^[^:]+:\s+\S/.test(card.text)) problems.push({ line: at, rule: "showcase", detail: `card title "${card.text}" is not "<Subject>: <what happened>"` });
    if (!/<a\s[^>]*href\s*=\s*["'][^"']+["'][^>]*>\s*<img\b/i.test(text)) problems.push({ line: at, rule: "showcase", detail: `card "${card.text}" has no linked image` });
    if (!/\[Read the case study\]\((?:\.\/)?docs\/evidence\/[^)]+\)/.test(text)) {
      problems.push({ line: at, rule: "showcase", detail: `card "${card.text}" has no "Read the case study" link into docs/evidence/` });
    }
  });
}

function checkHowItWorks(lines: string[], h2: Heading[], problems: StructureProblem[]): void {
  const r = sectionRange(h2, "How Twinport works", lines.length);
  if (!r) return;
  const steps: Array<{ line: number; text: string }> = [];
  for (let i = r[0]; i < r[1]; i++) {
    const m = /^(\d+)[.)]\s+(.*)$/.exec(lines[i]);
    if (m) steps.push({ line: i + 1, text: m[2] });
  }
  if (steps.length !== 4) problems.push({ line: r[0], rule: "how-it-works", detail: `found ${steps.length} numbered steps, expected 4` });
  for (const s of steps) {
    if (!/^\*\*[^*]+\*\*/.test(s.text)) problems.push({ line: s.line, rule: "how-it-works", detail: "step does not start with a bold lead" });
  }
}

function checkEvent(lines: string[], problems: StructureProblem[]): void {
  lines.forEach((l, i) => {
    for (const m of l.matchAll(EVENT_RE)) problems.push({ line: i + 1, rule: "event", detail: `mentions "${m[0]}"` });
  });
}

export function checkReadmeStructure(md: string, opts: ReadmeStructureOptions = {}): StructureProblem[] {
  const problems: StructureProblem[] = [];
  const src = md.replace(/\r\n?/g, "\n");
  const masked = maskReadme(src);
  const lines = masked.split("\n");
  const all = headings(lines);
  const h2 = all.filter((h) => h.level === 2);
  const firstH2 = h2.length > 0 ? h2[0].line : lines.length;

  const pre = blocksOf(lines, 0, firstH2);
  checkPreH2(pre, problems);
  checkH2(h2, problems);
  const badges = checkBadges(pre, problems);
  checkButtons(pre, problems);
  checkAlt(lines, problems);
  checkTestCount(masked, badges, opts, problems);
  checkShowcases(lines, all, h2, problems);
  checkHowItWorks(lines, h2, problems);
  checkEvent(src.split("\n"), problems);

  return problems.sort((a, b) => a.line - b.line);
}
