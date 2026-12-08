/**
 * site-build: puts Evidence_Index values into the homepage (Requirement 19.5, 19.11).
 *
 * Edits `site/index.html` in place and writes no other file.
 *
 * 1. Results region. When `docs/evidence/ab-table.md` exists, the text between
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
 * Options:
 *   --root <dir>   repository root (default: process.cwd())
 *   --site <path>  page to edit (default: <root>/site/index.html)
 *   --check        report only; exit 1 when the page would change
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { abCaption, parseAbTable } from "../src/ab.js";
import { type EvidenceEntry, extractAnchors, numbersEqual } from "./lib/numbers.js";

export const RESULTS_START = "<!--site:results:start-->";
export const RESULTS_END = "<!--site:results:end-->";
const ANCHOR_RE = /<!--@([^\s>]+?)\s*-->/g;
const SPAN_RE = /<span data-ev="([^"]+)">([^<]*)<\/span><!--@([^\s>]+?)\s*-->/g;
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

function escHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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
  if (starts !== 1 || ends !== 1 || html.indexOf(RESULTS_START) > html.indexOf(RESULTS_END)) {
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
  for (const a of extractAnchors(out)) {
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

interface Args {
  root: string;
  site?: string;
  check: boolean;
}

function parseArgs(argv: string[]): Args {
  const a: Args = { root: ".", check: false };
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
    else throw new Error(`unknown argument: ${t}`);
  }
  return a;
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
    err("usage: site-build [--root <dir>] [--site <path>] [--check]");
    return 1;
  }
  const root = resolve(args.root);
  const sitePath = resolve(root, args.site ?? join("site", "index.html"));
  const indexPath = join(root, "docs", "evidence", "evidence-index.json");
  const abPath = join(root, "docs", "evidence", "ab-table.md");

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
  if (!r.ok) {
    for (const p of r.problems) err(`site-build: ${p}`);
    err(`site-build: FAILED with ${r.problems.length} problem(s); ${sitePath} not changed.`);
    return 1;
  }
  for (const u of r.updates) out(`set ${u}`);
  const changed = r.html !== before;
  const results = r.resultsBuilt ? "results table rebuilt from docs/evidence/ab-table.md" : "no ab-table.md, results region left as is";
  if (args.check) {
    out(`site-build --check: ${changed ? "page is out of date" : "page is up to date"}; ${results}.`);
    return changed ? 1 : 0;
  }
  if (changed) writeFileSync(sitePath, r.html);
  out(`site-build: OK. ${r.updates.length} value(s) set, ${results}, ${changed ? "page written" : "page unchanged"}.`);
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
