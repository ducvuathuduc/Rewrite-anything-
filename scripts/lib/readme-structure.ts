/**
 * README structure rules (Requirements 10.1, 10.2, 10.3, 10.4, 10.8, 10.11,
 * 10.12, 10.13, 18.1, 18.2, 18.3).
 *
 * `checkReadmeStructure(md, opts)` returns one `{ line, rule, detail }` per
 * problem (1-based line; line 1 when the problem is a missing element). An
 * empty array means the README passes every rule below.
 *
 * Structural parsing masks fenced code blocks and HTML comments (their
 * characters become spaces, newlines are kept), so line numbers stay exact
 * and the skeleton comments `<!-- ... -->` or evidence anchors `<!--@id-->`
 * never count as content. The Roadmap rule reads the raw text, because a
 * `<!--@` anchor inside a Roadmap entry is itself a problem (18.3).
 *
 * Rules:
 *   pre-h2      the blocks before the first H2 (blocks are separated by blank
 *               lines) appear in this order: centered `<picture>` header;
 *               centered badge row; optional language-switch line (a block
 *               linking to a `README.<lang>.md` file); `# H1`; a one-line
 *               blockquote; a bold one-sentence description; a paragraph of
 *               at most 3 sentences; a bold "Use it with ..." paragraph that
 *               links to `#results`; a nav link row (links and separators
 *               only); a status blockquote; a centered results chart image.
 *               "Centered" means the block carries `align="center"`.
 *   h2          exactly the H2 list in `EXPECTED_H2`, in that order.
 *   badge-count / badge-order / badge-style
 *               six shields.io badges in the badge row, identified by label
 *               (see `badgeLabel`), each with `style=for-the-badge` and
 *               `labelColor=0B0B0C` in the query string.
 *   picture     the `<picture>` has a `<source>` whose media is
 *               `(prefers-color-scheme: dark)` and one for `light`.
 *   alt         every `![alt](...)` / `![alt][ref]` and every `<img>` has
 *               non-empty alt text.
 *   test-count  see `findTestCounts`: one value everywhere, equal to
 *               `opts.vitest.numPassedTests`; no badge says "passing" when
 *               `opts.vitest.numFailedTests > 0`.
 *   idea-table  "The idea" holds a table with header
 *               `Decision | Typical migration agent | This agent` and >= 3 rows.
 *   roadmap     exactly one `### Roadmap`, inside Results, after the
 *               "Where the numbers stop" list; required roadmap entries,
 *               at most 30 words each, and no number with a
 *               unit, percentage, run id, `<!--@` anchor or date.
 *   agent-install  each surface's fenced commands match the Docs Install page.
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
  /** Docs Site Install source for the Twinport README. An empty source fails the install check. */
  installDocs?: string;
}

export const EXPECTED_H2 = [
  "News",
  "Install",
  "Quick start",
  "Demo",
  "The idea",
  "Results",
  "Compared with other tools",
  "Models and providers",
  "Security",
  "Development",
  "Infer-a-thon",
  "Contributing",
  "Trademarks",
  "License",
] as const;

/**
 * Badge identification rule: each badge is identified by its label text, read
 * from the shields.io URL as follows. If the query has `label=`, that value is
 * the label. Otherwise, for a static badge `/badge/<label>-<message>-<color>`
 * (shields escapes a literal `-` as `--` and `_` as `__`), the label is the
 * first dash-separated segment; with only `<message>-<color>` there is no
 * label. For any other shields path (e.g. `/node/v/...`), the label is the
 * path itself. The label is URL-decoded, `_` becomes a space, and it is
 * lowercased before matching the patterns below, in order.
 */
export const EXPECTED_BADGES: ReadonlyArray<{ name: string; label: RegExp }> = [
  { name: "demo video", label: /\bdemo\b/ },
  { name: "Infer-a-thon entry", label: /infer-?a-?thon/ },
  { name: "Node version", label: /\bnode(\.?js)?\b/ },
  { name: "Go version", label: /\bgo(lang)?\b/ },
  { name: "tests", label: /\btests?\b/ },
  { name: "license", label: /\blicen[cs]e\b/ },
];

const MONTHS =
  "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";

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
  return t.split(/(?<=[.!?])\s+(?=[A-Z0-9"“'(\[])/).filter((x) => x.trim() !== "").length;
}

const isCentered = (b: Block): boolean => /\balign\s*=\s*["']?center\b/i.test(b.text);
const isBlockquote = (b: Block): boolean => b.lines.every((l) => /^\s*>/.test(l));
const linkCount = (s: string): number =>
  (s.match(/\[[^\]]*\]\([^)]*\)/g)?.length ?? 0) + (s.match(/<a\s[^>]*href=/gi)?.length ?? 0);

interface Step {
  name: string;
  optional?: boolean;
  test: (b: Block) => boolean;
}

const PRE_H2_STEPS: Step[] = [
  { name: "centered <picture> header", test: (b) => isCentered(b) && /<picture\b/i.test(b.text) },
  { name: "centered badge row", test: (b) => isCentered(b) && /img\.shields\.io/i.test(b.text) },
  { name: "language-switch line", optional: true, test: (b) => /README\.[A-Za-z-]+\.md/.test(b.text) },
  { name: "H1 title", test: (b) => b.lines.length === 1 && (/^#\s+\S/.test(b.lines[0]) || /^\s*<h1\b/i.test(b.lines[0])) },
  { name: "one-line blockquote", test: (b) => b.lines.length === 1 && isBlockquote(b) },
  {
    name: "bold one-sentence description",
    test: (b) => /^\*\*[^*]+\*\*[.!]?$/.test(b.text.replace(/\s*\n\s*/g, " ").trim()) && sentenceCount(b.text) === 1,
  },
  {
    name: "headline paragraph (at most 3 sentences)",
    test: (b) =>
      !/^\s*(>|<|#|\*\*|[-*+]\s|\d+[.)]\s|\|)/.test(b.lines[0]) && sentenceCount(b.text) >= 1 && sentenceCount(b.text) <= 3,
  },
  {
    name: 'bold "Use it with ..." paragraph linking to #results',
    test: (b) => /^\s*\*\*Use it with\b/.test(b.text) && /(\]\(#results\)|href=["']#results["'])/i.test(b.text),
  },
  {
    name: "nav link row",
    test: (b) => {
      if (isBlockquote(b) || linkCount(b.text) < 2) return false;
      const rest = b.text
        .replace(/<a\s[^>]*>[\s\S]*?<\/a>/gi, "")
        .replace(/\[[^\]]*\]\([^)]*\)/g, "")
        .replace(/<[^>]+>/g, "")
        .replace(/[\s·•|\-–—/]+/g, "");
      return rest === "";
    },
  },
  { name: "status blockquote", test: (b) => isBlockquote(b) },
  {
    name: "centered results chart",
    test: (b) =>
      isCentered(b) && /(<img\b|!\[)/i.test(b.text) && !/img\.shields\.io/i.test(b.text) && !/<picture\b/i.test(b.text),
  },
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
    problems.push({ line: blocks[i].start + 1, rule: "pre-h2", detail: "unexpected element after the results chart, before first H2" });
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

function checkBadges(blocks: Block[], problems: StructureProblem[]): ParsedBadge[] {
  const row = blocks.find((b) => isCentered(b) && /img\.shields\.io/i.test(b.text));
  if (!row) {
    problems.push({ line: 1, rule: "badge-count", detail: "no centered shields.io badge row before the first H2" });
    return [];
  }
  const badges = imageUrls(row.text)
    .map(parseBadge)
    .filter((b): b is ParsedBadge => b !== null);
  const line = row.start + 1;
  if (badges.length !== EXPECTED_BADGES.length) {
    problems.push({ line, rule: "badge-count", detail: `badge row has ${badges.length} shields.io badges, expected ${EXPECTED_BADGES.length}` });
  }
  badges.forEach((b, i) => {
    const want = EXPECTED_BADGES[i];
    if (want && !want.label.test(b.label)) {
      problems.push({ line, rule: "badge-order", detail: `badge ${i + 1} label "${b.label}" is not ${want.name}` });
    }
    if (b.params.get("style") !== "for-the-badge") {
      problems.push({ line, rule: "badge-style", detail: `badge ${i + 1} ("${b.label}") lacks style=for-the-badge` });
    }
    if ((b.params.get("labelColor") ?? "").toUpperCase() !== "0B0B0C") {
      problems.push({ line, rule: "badge-style", detail: `badge ${i + 1} ("${b.label}") lacks labelColor=0B0B0C` });
    }
  });
  return badges;
}

function checkPicture(masked: string, lineOf: (idx: number) => number, problems: StructureProblem[]): void {
  const m = /<picture\b[\s\S]*?<\/picture>/i.exec(masked);
  if (!m) {
    problems.push({ line: 1, rule: "picture", detail: "no <picture> header element" });
    return;
  }
  const sources = [...m[0].matchAll(/<source\b[^>]*>/gi)].map((s) => s[0]);
  const has = (scheme: string): boolean =>
    sources.some((s) => new RegExp(`media\\s*=\\s*["'][^"']*prefers-color-scheme\\s*:\\s*${scheme}\\b`, "i").test(s));
  const line = lineOf(m.index);
  if (!has("dark")) problems.push({ line, rule: "picture", detail: "<picture> has no (prefers-color-scheme: dark) source" });
  if (!has("light")) problems.push({ line, rule: "picture", detail: "<picture> has no (prefers-color-scheme: light) source" });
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

function cells(l: string): string[] {
  return l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim());
}

function checkIdea(lines: string[], h2: Heading[], problems: StructureProblem[]): void {
  const r = sectionRange(h2, "The idea", lines.length);
  if (!r) return; // the h2 rule already reports the missing section
  for (let i = r[0]; i < r[1]; i++) {
    const c = cells(lines[i]);
    if (c.join("|") !== "Decision|Typical migration agent|This agent") continue;
    if (i + 1 >= r[1] || !/^\s*\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/.test(lines[i + 1])) {
      problems.push({ line: i + 1, rule: "idea-table", detail: "decision table header has no separator row" });
      return;
    }
    let rows = 0;
    for (let j = i + 2; j < r[1] && /\|/.test(lines[j]) && lines[j].trim() !== ""; j++) rows++;
    if (rows < 3) problems.push({ line: i + 1, rule: "idea-table", detail: `decision table has ${rows} rows, expected at least 3` });
    return;
  }
  problems.push({ line: h2.find((h) => h.text === "The idea")!.line + 1, rule: "idea-table", detail: 'no "Decision | Typical migration agent | This agent" table' });
}

function roadmapEntryProblems(raw: string, publicAttempt: boolean): string[] {
  const out: string[] = [];
  const text = plainText(raw.replace(/<!--[\s\S]*?-->/g, " "));
  if (!publicAttempt && !/\bplanned\b/i.test(raw)) out.push('lacks the word "planned"');
  const words = text.split(/\s+/).filter((w) => w !== "").length;
  if (words > 30) out.push(`${words} words, more than 30`);
  if (/<!--\s*@/.test(raw)) out.push("contains an evidence anchor <!--@");
  if (/\d\s*%|\bper\s?cent\b/i.test(raw)) out.push("contains a percentage");
  if (/\brun-[a-z0-9-]*\d[a-z0-9-]*/i.test(raw)) out.push("contains a run id");
  if (
    /\b\d+(?:[.,]\d+)?\s*(?:ms|s|secs?|seconds?|mins?|minutes?|h|hrs?|hours?|days?|weeks?|months?|years?|x|×|kb|mb|gb|tb|tokens?|requests?|calls?|usd|dollars?|functions?|repos?|repositories|tests?|languages?|lines?|loc|cases?)\b/i.test(text) ||
    /\$\s?\d/.test(text)
  ) {
    out.push("contains a number with a unit");
  }
  const date = new RegExp(
    [
      String.raw`\b\d{4}-\d{2}(?:-\d{2})?\b`,
      String.raw`\b\d{1,2}[/.]\d{1,2}[/.]\d{2,4}\b`,
      String.raw`\b\d{1,2}(?:st|nd|rd|th)?\s+(?:${MONTHS})\b`,
      String.raw`\b(?:${MONTHS})\.?\s+\d{1,4}\b`,
      String.raw`\b(?:19|20)\d{2}\b`,
      String.raw`\bQ[1-4]\b`,
    ].join("|"),
    "i",
  );
  if (date.test(text)) out.push("contains a date");
  return out;
}

const PUBLIC_ATTEMPT = /\bP1 attempted\b/i;
const PUBLIC_BENCHMARK = /\b(?:RepoTransBench|RustRepoTrans)\b/i;
const PLANNED = /\bplanned\b/i;
const ROADMAP_ITEMS: ReadonlyArray<{ name: string; matches: (raw: string) => boolean }> = [
  {
    name: "concurrency parity and its Refuse_Path (planned)",
    matches: (raw) => PLANNED.test(raw) && /\bconcurrency parity\b/i.test(raw) &&
      /\bNondeterminism[_ ]Signal\b/i.test(raw) && /\bRefuse[_ ]Path\b/i.test(raw),
  },
  { name: "shadow-mode traffic replay (planned)", matches: (raw) => PLANNED.test(raw) && /\bshadow[- ]mode traffic replay\b/i.test(raw) },
  { name: "drift detection after release (planned)", matches: (raw) => PLANNED.test(raw) && /\bdrift detection after release\b/i.test(raw) },
  { name: "I/O and database side-effect recording (planned)", matches: (raw) => PLANNED.test(raw) && /\bI\/O and database side[- ]effect recording\b/i.test(raw) },
  {
    name: "public-benchmark runs with outcome (P1 attempted)",
    matches: (raw) => PUBLIC_ATTEMPT.test(raw) && PUBLIC_BENCHMARK.test(raw) &&
      (/\[[^\]]+\]\([^)]+\)/.test(raw) || /\bbecause\s+\S/i.test(raw)),
  },
];

function checkRoadmap(
  rawLines: string[], lines: string[], all: Heading[], h2: Heading[], twinport: boolean, problems: StructureProblem[],
): void {
  const roadmaps = all.filter((h) => h.text === "Roadmap");
  const rm = roadmaps.find((h) => h.level === 3);
  if (roadmaps.length !== 1 || !rm) {
    problems.push({
      line: roadmaps[1]?.line ?? 0,
      rule: "roadmap",
      detail: `found ${roadmaps.length} "Roadmap" headings, expected one at H3`,
    });
  }
  if (!rm) return;
  const r = sectionRange(h2, "Results", lines.length);
  if (!r || rm.line < r[0] || rm.line >= r[1]) {
    problems.push({ line: rm.line + 1, rule: "roadmap", detail: "### Roadmap is not inside the Results section" });
  } else {
    let where = -1;
    for (let i = r[0]; i < rm.line; i++) if (/Where the numbers stop/i.test(lines[i])) where = i;
    const listAfter = where >= 0 && lines.slice(where + 1, rm.line).some((l) => /^\s*(?:[-*+]|\d+[.)])\s+/.test(l));
    if (!listAfter) {
      problems.push({ line: rm.line + 1, rule: "roadmap", detail: '### Roadmap does not follow the "Where the numbers stop" list' });
    }
  }
  const next = all.find((h) => h.line > rm.line && h.level <= 3);
  const end = next ? next.line : lines.length;
  const entries: Array<{ line: number; raw: string }> = [];
  for (let i = rm.line + 1; i < end; i++) {
    if (/^(?:[-*+]|\d+[.)])\s+/.test(lines[i])) {
      entries.push({ line: i, raw: rawLines[i].replace(/^(?:[-*+]|\d+[.)])\s+/, "") });
    } else if (entries.length > 0 && /^\s+\S/.test(lines[i])) {
      entries[entries.length - 1].raw += " " + rawLines[i].trim();
    }
  }
  if (twinport) {
    const used = new Set<number>();
    for (const item of ROADMAP_ITEMS) {
      const i = entries.findIndex((entry, index) => !used.has(index) && item.matches(entry.raw));
      if (i === -1) problems.push({ line: rm.line + 1, rule: "roadmap", detail: `missing Roadmap item: ${item.name}` });
      else used.add(i);
    }
  } else if (entries.length !== 5) {
    problems.push({ line: rm.line + 1, rule: "roadmap", detail: `Roadmap has ${entries.length} entries, expected 5` });
  }
  for (const e of entries) {
    const publicAttempt = twinport && PUBLIC_ATTEMPT.test(e.raw) && PUBLIC_BENCHMARK.test(e.raw);
    for (const d of roadmapEntryProblems(e.raw, publicAttempt)) {
      problems.push({ line: e.line + 1, rule: "roadmap", detail: `entry ${d}` });
    }
  }
}

const AGENT_SURFACES = ["Claude Code", "Codex", "Cursor", "MCP", "CLI"];

function fencedCommands(lines: string[], heads: Heading[], start: Heading, end: number): string[] {
  const stop = heads.find((h) => h.line > start.line && h.level <= start.level)?.line ?? end;
  const text = lines.slice(start.line + 1, Math.min(end, stop)).join("\n");
  return [...text.matchAll(/^ {0,3}(`{3,}|~{3,})[^\n]*\n([\s\S]*?)^ {0,3}\1[ \t]*$/gm)].map((m) => m[2]);
}

function checkAgentInstall(raw: string[], all: Heading[], end: number, docs: string, problems: StructureProblem[]): void {
  const report = (line: number, detail: string) => problems.push({ line: line + 1, rule: "agent-install", detail });
  const install = all.find((h) => h.level === 2 && h.text === "Install");
  if (!install) return;
  const endInstall = all.find((h) => h.line > install.line && h.level <= 2)?.line ?? end;
  const groups = all.filter((h) => h.level === 3 && h.text === "Install in your agent" && h.line > install.line && h.line < endInstall);
  if (groups.length !== 1) {
    report(install.line, 'expected one "### Install in your agent" inside Install');
    return;
  }
  const [group] = groups;
  const stop = all.find((h) => h.line > group.line && h.level <= group.level)?.line ?? endInstall;
  const docsText = docs.replace(/\r\n?/g, "\n");
  const docsLines = docsText.split("\n");
  const docsHeads = headings(maskReadme(docsText).split("\n"));
  for (const name of AGENT_SURFACES) {
    const readmeHead = all.filter((h) => h.text === name && h.level === 4 && h.line > group.line && h.line < stop);
    const docsHead = docsHeads.filter((h) => h.text === name && h.level === 2);
    if (readmeHead.length !== 1) {
      report(group.line, readmeHead.length === 0 ? `missing subsection: ${name}` : `duplicate subsection: ${name}`);
      continue;
    }
    const [head] = readmeHead;
    const actual = fencedCommands(raw, all, head, stop);
    const expected = docsHead.length === 1 ? fencedCommands(docsLines, docsHeads, docsHead[0], docsLines.length) : [];
    if (expected.length === 0) report(head.line, `Docs Install page is missing commands for ${name}`);
    else if (actual.length !== expected.length || actual.some((block, i) => block !== expected[i])) {
      report(head.line, `${name} commands differ from the Docs Install page`);
    }
  }
}

export function checkReadmeStructure(md: string, opts: ReadmeStructureOptions = {}): StructureProblem[] {
  const problems: StructureProblem[] = [];
  const src = md.replace(/\r\n?/g, "\n");
  const masked = maskReadme(src);
  const rawLines = src.split("\n");
  const lines = masked.split("\n");
  const all = headings(lines);
  const h2 = all.filter((h) => h.level === 2);
  const firstH2 = h2.length > 0 ? h2[0].line : lines.length;
  const lineOf = (idx: number): number => masked.slice(0, idx).split("\n").length;

  const pre = blocksOf(lines, 0, firstH2);
  checkPreH2(pre, problems);
  checkH2(h2, problems);
  const badges = checkBadges(pre, problems);
  checkPicture(masked, lineOf, problems);
  checkAlt(lines, problems);
  checkTestCount(masked, badges, opts, problems);
  checkIdea(lines, h2, problems);
  checkRoadmap(rawLines, lines, all, h2, opts.installDocs !== undefined, problems);
  if (opts.installDocs !== undefined) checkAgentInstall(rawLines, all, lines.length, opts.installDocs, problems);

  return problems.sort((a, b) => a.line - b.line);
}
