/**
 * chart-gen: renders the Results_Chart (`docs/assets/results-chart.svg`)
 * from the committed AB_Table (`docs/evidence/ab-table.md`), Requirement
 * 11.3, 11.4, 11.5, 11.6 and 11.9.
 *
 * Three panels: tests passed (passed of total), total tokens (input plus
 * output) and verify time in seconds. Each AB_Table row is one bar in each
 * panel, grouped by function in order of first appearance, with-SIE rows
 * before without-SIE rows. With one run per arm that is one bar pair per
 * function. No value is averaged or merged, so every bar equals one table
 * cell (round trip, 11.5). With-SIE bars use the indigo-to-teal fill of the
 * header SVGs; without-SIE bars are grey. Every bar carries its arm and
 * value as text. N is printed under each function name.
 *
 * Rows the chart does not draw as a bar:
 * - a row whose compile cell is "failed" shows the text "failed" in every
 *   panel and no bar (11.4);
 * - a non-failed row whose input or output tokens are "not reported" shows
 *   the text "not reported" in the tokens panel and no bar. This is a
 *   deliberate choice over exiting 1: the provider did not report the
 *   count, the run itself is valid, and the text states exactly that;
 * - a function with no row for one arm shows "no run" for that arm.
 *
 * The chart exits 1, names the table or the row, and writes nothing when
 * the table cannot be read or parsed, has no rows, or a non-failed row has
 * no function, no tests passed or total, no verify time, a negative value,
 * or more tests passed than total (11.6). The SVG is written to a temp
 * file beside the target and renamed over it only after it renders, so a
 * failed run leaves an existing chart byte-identical.
 *
 * When any row's model is the offline fixture ("mock-fixture"), the image
 * shows "mock LLM" in a badge and in the footnote (11.9).
 *
 * The source data is embedded as JSON in `<metadata id="chart-data">`
 * (`readChartData` parses it back). `<title>` and `<desc>` give the
 * accessible name and a text listing of every bar.
 *
 * One settings group only (Requirement 2.10: rows run under different
 * shared settings are never mixed). `--requested-model <id>` keeps the rows
 * of the AB_Table settings group with that requested model and the
 * footnote names the group. Without it, a table with more than one
 * requested model exits 1 and names the groups to pick from. `npm run
 * chart-gen` passes `--requested-model stepfun/step-5`, the pinned-model
 * group (the `fireworks/nexus-auto` rows returned a different model per arm).
 *
 * Usage: chart-gen [--table <path>] [--out <path>] [--requested-model <id>]
 *   defaults: docs/evidence/ab-table.md, docs/assets/results-chart.svg
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type ABRow, MODEL_MISMATCH, parseAbTable } from "../src/ab.js";

type Arm = ABRow["arm"];

export const DEFAULT_TABLE = "docs/evidence/ab-table.md";
export const DEFAULT_OUT = "docs/assets/results-chart.svg";
export const MOCK_MODEL = "mock-fixture";
export const MOCK_TEXT = "mock LLM";
export const MAX_BYTES = 1024 * 1024;

export type Metric = "tests" | "tokens" | "verify-time";
export const METRICS: readonly Metric[] = ["tests", "tokens", "verify-time"];

/** One bar slot: one AB_Table row in one panel. */
export interface ChartBar {
  functionName: string;
  arm: Arm;
  runId: string;
  metric: Metric;
  /** "ok" draws a bar; "failed" and "not reported" draw that text instead. */
  status: "ok" | "failed" | "not reported";
  /** tests: tests passed; tokens: input + output; verify-time: seconds. Null unless status is "ok". */
  value: number | null;
  /** tests only: tests total. */
  total?: number;
  /** The value text drawn next to the bar (or in its place). */
  label: string;
}

/** The AB_Table cells the chart reads, per row, in table order. */
export interface ChartRow {
  functionName: string;
  arm: Arm;
  runId: string;
  model: string;
  compile: ABRow["compile"];
  testsPassed: number | null;
  testsTotal: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  timeMs: number | null;
  n: number;
}

export interface ChartData {
  version: 1;
  /** sha256 of the AB_Table text the chart was generated from. */
  tableSha256: string;
  mock: boolean;
  /** The settings group drawn: its requested model, or null when the table
   *  rows carry none (one unnamed group). */
  requestedModel: string | null;
  rows: ChartRow[];
  bars: ChartBar[];
}

export interface ChartGenOptions {
  table: string;
  out: string;
  /** Path text printed in the chart footnote. */
  sourceLabel: string;
  /** Keep only the AB_Table settings group with this requested model. */
  requestedModel?: string;
}

export interface ChartGenResult {
  ok: boolean;
  problems: string[];
  info: string[];
}

// ---------------------------------------------------------------------------
// Validation and data
// ---------------------------------------------------------------------------

const ARM_TEXT: Record<Arm, string> = { "with-sie": "with SIE", "without-sie": "without SIE" };

function rowName(r: ABRow, i: number): string {
  const fn = r.functionName.trim() === "" ? "<no function>" : r.functionName;
  return `row ${i + 1} (${fn}, ${r.arm}, run ${r.runId === "" ? "<no run id>" : r.runId})`;
}

/** Problems that stop the chart (Requirement 11.6). Empty when it can render. */
export function chartProblems(rows: ABRow[], table: string): string[] {
  if (rows.length === 0) return [`AB table ${table} has no rows`];
  const problems: string[] = [];
  rows.forEach((r, i) => {
    const name = rowName(r, i);
    if (r.functionName.trim() === "") problems.push(`${name}: no function`);
    if (r.compile === "failed") return;
    if (r.testsPassed === null) problems.push(`${name}: no tests passed value`);
    if (r.testsTotal === null) problems.push(`${name}: no tests total value`);
    if (r.timeMs === null) problems.push(`${name}: no verify time`);
    const fields: [string, number | null][] = [
      ["tests passed", r.testsPassed],
      ["tests total", r.testsTotal],
      ["input tokens", r.inputTokens],
      ["output tokens", r.outputTokens],
      ["verify time", r.timeMs],
    ];
    for (const [f, v] of fields) if (v !== null && v < 0) problems.push(`${name}: negative ${f} ${v}`);
    if (r.testsPassed !== null && r.testsTotal !== null && r.testsPassed > r.testsTotal) {
      problems.push(`${name}: tests passed ${r.testsPassed} is more than tests total ${r.testsTotal}`);
    }
  });
  return problems;
}

export function isMockRow(r: Pick<ABRow, "model">): boolean {
  return r.model === MOCK_MODEL;
}

export function formatInt(n: number): string {
  const [int, frac] = String(n).split(".");
  const grouped = int!.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return frac === undefined ? grouped : `${grouped}.${frac}`;
}

/** Verify time in seconds, exact to the millisecond cell (no rounding away of digits). */
export function seconds(ms: number): number {
  return Number((ms / 1000).toPrecision(12));
}

function barFor(r: ABRow, metric: Metric): ChartBar {
  const base = { functionName: r.functionName, arm: r.arm, runId: r.runId, metric };
  if (r.compile === "failed") return { ...base, status: "failed", value: null, label: "failed" };
  if (metric === "tests") {
    return { ...base, status: "ok", value: r.testsPassed!, total: r.testsTotal!, label: `${r.testsPassed}/${r.testsTotal}` };
  }
  if (metric === "tokens") {
    if (r.inputTokens === null || r.outputTokens === null) {
      return { ...base, status: "not reported", value: null, label: "not reported" };
    }
    const v = r.inputTokens + r.outputTokens;
    return { ...base, status: "ok", value: v, label: formatInt(v) };
  }
  const s = seconds(r.timeMs!);
  return { ...base, status: "ok", value: s, label: `${s} s` };
}

/** Rows grouped by function (first appearance), with-SIE rows first. */
function groupRows(rows: ABRow[]): { functionName: string; byArm: Record<Arm, ABRow[]> }[] {
  const groups = new Map<string, Record<Arm, ABRow[]>>();
  for (const r of rows) {
    const g = groups.get(r.functionName) ?? { "with-sie": [], "without-sie": [] };
    g[r.arm].push(r);
    groups.set(r.functionName, g);
  }
  return [...groups].map(([functionName, byArm]) => ({ functionName, byArm }));
}

/** Distinct requested models in table order (undefined: a group with none). */
export function requestedModels(rows: ABRow[]): (string | undefined)[] {
  return [...new Set(rows.map((r) => r.requestedModel))];
}

/** The rows of one settings group (Requirement 2.10). With `requestedModel`
 *  set, the rows of that group, or a problem when it has none. Without it,
 *  all rows when they share one requested model, else a problem naming the
 *  groups. */
export function selectGroup(rows: ABRow[], requestedModel: string | undefined, table: string): { rows: ABRow[]; problems: string[] } {
  const models = requestedModels(rows);
  const names = models.map((m) => m ?? "<none>").join(", ");
  if (requestedModel !== undefined) {
    const kept = rows.filter((r) => r.requestedModel === requestedModel);
    if (kept.length === 0) {
      return { rows: [], problems: [`AB table ${table} has no rows with requested model ${requestedModel} (groups: ${names})`] };
    }
    return { rows: kept, problems: [] };
  }
  if (models.length > 1) {
    return {
      rows: [],
      problems: [`AB table ${table} has ${models.length} settings groups (requested models: ${names}); pick one with --requested-model, groups are never mixed`],
    };
  }
  return { rows, problems: [] };
}

/** Chart data in drawing order. Call `chartProblems` first. */
export function chartData(rows: ABRow[], tableText: string): ChartData {
  const ordered = groupRows(rows).flatMap((g) => [...g.byArm["with-sie"], ...g.byArm["without-sie"]]);
  return {
    version: 1,
    tableSha256: createHash("sha256").update(tableText).digest("hex"),
    mock: rows.some(isMockRow),
    requestedModel: rows[0]?.requestedModel ?? null,
    rows: ordered.map((r) => ({
      functionName: r.functionName,
      arm: r.arm,
      runId: r.runId,
      model: r.model,
      compile: r.compile,
      testsPassed: r.testsPassed,
      testsTotal: r.testsTotal,
      inputTokens: r.inputTokens,
      outputTokens: r.outputTokens,
      timeMs: r.timeMs,
      n: r.n,
    })),
    bars: METRICS.flatMap((m) => ordered.map((r) => barFor(r, m))),
  };
}

/** Parses the `<metadata id="chart-data">` JSON out of a chart SVG. */
export function readChartData(svg: string): ChartData {
  const m = /<metadata id="chart-data">([\s\S]*?)<\/metadata>/.exec(svg);
  if (!m) throw new Error('chart has no <metadata id="chart-data">');
  return JSON.parse(m[1]!.trim()) as ChartData;
}

// ---------------------------------------------------------------------------
// SVG rendering
// ---------------------------------------------------------------------------

const FONT = "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans', Helvetica, Arial, sans-serif";
const INK = "#1F2328";
const MUTED = "#57606A";
const GREY_BAR = "#7D8590";
const TRACK = "#E4E8EC";
const PANEL_BG = "#F6F8FA";
const BORDER = "#D0D7DE";
const SIE_VALUE = "#4338CA";
const FAILED = "#CF222E";

const W = 1260;
const PAD = 28;
const GAP = 26;
const PW = (W - 2 * PAD - 2 * GAP) / 3; // 384
const PIN = 20; // panel inner padding
const ARM_COL = 100; // arm label column
const BAR_MAX = 140;
const BAR_H = 24;
const BAR_STEP = 34;
const PANELS_TOP = 140;
const PANEL_HEAD = 92;

const PANEL_TEXT: Record<Metric, { title: string; unit: string }> = {
  tests: { title: "Tests passed", unit: "tests, passed of total" },
  tokens: { title: "Total tokens", unit: "tokens, input + output" },
  "verify-time": { title: "Verify time", unit: "seconds, go build + go test" },
};

function esc(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function n2(v: number): string {
  return String(Math.round(v * 100) / 100);
}

/** Rough text width for system sans fonts; used only to fit long names. */
function textWidth(text: string, size: number, bold = false): number {
  return text.length * size * (bold ? 0.6 : 0.55);
}

function fitted(text: string, size: number, bold: boolean, max: number): string {
  return textWidth(text, size, bold) > max ? ` textLength="${n2(max)}" lengthAdjust="spacingAndGlyphs"` : "";
}

interface Slot {
  row: ABRow | null; // null: no run for this arm
  arm: Arm;
  armLabel: string;
}

interface Block {
  functionName: string;
  nText: string;
  slots: Slot[];
}

function nText(byArm: Record<Arm, ABRow[]>): string {
  const ns = (arm: Arm) => [...new Set(byArm[arm].map((r) => r.n))].join(", ");
  const w = ns("with-sie");
  const wo = ns("without-sie");
  const part = (arm: Arm, v: string) => (v === "" ? `no ${ARM_TEXT[arm]} run` : `${v} ${ARM_TEXT[arm]}`);
  const text = w !== "" && w === wo ? `N = ${w} per arm` : `N = ${part("with-sie", w)}, ${part("without-sie", wo)}`;
  // Same rule as the AB_Table Pair column: models other than "not reported" differ.
  const models = new Set([...byArm["with-sie"], ...byArm["without-sie"]].map((r) => r.model).filter((m) => m !== "not reported"));
  const paired = byArm["with-sie"].length > 0 && byArm["without-sie"].length > 0;
  return paired && models.size > 1 ? `${text}; ${MODEL_MISMATCH}` : text;
}

function blocks(rows: ABRow[]): Block[] {
  return groupRows(rows).map(({ functionName, byArm }) => {
    const slots: Slot[] = [];
    for (const arm of ["with-sie", "without-sie"] as const) {
      const rs = byArm[arm];
      if (rs.length === 0) slots.push({ row: null, arm, armLabel: ARM_TEXT[arm] });
      rs.forEach((r, k) => slots.push({ row: r, arm, armLabel: rs.length > 1 ? `${ARM_TEXT[arm]} run ${k + 1}` : ARM_TEXT[arm] }));
    }
    return { functionName, nText: nText(byArm), slots };
  });
}

function blockHeight(b: Block): number {
  return 46 + b.slots.length * BAR_STEP + 14;
}

function renderPanel(metric: Metric, x: number, y: number, h: number, bs: Block[]): string {
  const out: string[] = [];
  const t = PANEL_TEXT[metric];
  out.push(`  <g id="panel-${metric}">`);
  out.push(`    <rect x="${n2(x)}" y="${y}" width="${n2(PW)}" height="${h}" rx="12" fill="${PANEL_BG}" stroke="${BORDER}"/>`);
  out.push(`    <text x="${n2(x + PIN)}" y="${y + 40}" font-size="24" font-weight="700" fill="${INK}">${esc(t.title)}</text>`);
  out.push(`    <text x="${n2(x + PIN)}" y="${y + 64}" font-size="15" fill="${MUTED}">${esc(t.unit)}</text>`);

  const bars = bs.flatMap((b) => b.slots.filter((s) => s.row !== null).map((s) => barFor(s.row!, metric)));
  const max = Math.max(0, ...bars.filter((b) => b.status === "ok").map((b) => b.value!));
  const inner = PW - 2 * PIN;
  const barX = x + PIN + ARM_COL;

  let by = y + PANEL_HEAD;
  bs.forEach((b, bi) => {
    if (bi > 0) out.push(`    <line x1="${n2(x + PIN)}" y1="${by - 8}" x2="${n2(x + PW - PIN)}" y2="${by - 8}" stroke="${BORDER}"/>`);
    out.push(
      `    <text x="${n2(x + PIN)}" y="${by + 16}" font-size="17" font-weight="700" fill="${INK}"${fitted(b.functionName, 17, true, inner)}>${esc(b.functionName)}</text>`,
    );
    out.push(`    <text x="${n2(x + PIN)}" y="${by + 36}" font-size="14" fill="${MUTED}"${fitted(b.nText, 14, false, inner)}>${esc(b.nText)}</text>`);
    b.slots.forEach((s, k) => {
      const top = by + 46 + k * BAR_STEP;
      const mid = top + BAR_H / 2;
      out.push(`    <text x="${n2(x + PIN)}" y="${top + 17}" font-size="15" fill="${INK}">${esc(s.armLabel)}</text>`);
      if (s.row === null) {
        out.push(`    <text x="${n2(barX)}" y="${top + 17}" font-size="15" font-style="italic" fill="${MUTED}">no run</text>`);
        return;
      }
      const bar = barFor(s.row, metric);
      if (bar.status === "failed") {
        out.push(`    <text x="${n2(barX)}" y="${top + 18}" font-size="18" font-weight="700" font-style="italic" fill="${FAILED}">failed</text>`);
        return;
      }
      if (bar.status === "not reported") {
        out.push(`    <text x="${n2(barX)}" y="${top + 17}" font-size="15" font-style="italic" fill="${MUTED}">not reported</text>`);
        return;
      }
      const frac = metric === "tests" ? (bar.total! > 0 ? bar.value! / bar.total! : 0) : max > 0 ? bar.value! / max : 0;
      const len = bar.value! > 0 ? Math.max(3, frac * BAR_MAX) : 2;
      const fill = s.arm === "with-sie" ? "url(#sie-fill)" : GREY_BAR;
      if (metric === "tests") {
        out.push(`    <rect x="${n2(barX)}" y="${top}" width="${BAR_MAX}" height="${BAR_H}" rx="5" fill="${TRACK}"/>`);
      }
      out.push(`    <rect x="${n2(barX)}" y="${top}" width="${n2(len)}" height="${BAR_H}" rx="5" fill="${fill}"/>`);
      const labelX = barX + (metric === "tests" ? BAR_MAX : len) + 10;
      const color = s.arm === "with-sie" ? SIE_VALUE : INK;
      out.push(
        `    <text x="${n2(labelX)}" y="${n2(mid + 7)}" font-size="21" font-weight="700" fill="${color}">${esc(bar.label)}</text>`,
      );
    });
    by += blockHeight(b);
  });
  out.push("  </g>");
  return out.join("\n");
}

function descText(data: ChartData, bs: Block[]): string {
  const parts: string[] = [
    "Results chart with three panels, tests passed (passed of total), total tokens (input plus output) and verify time in seconds, comparing the with-SIE arm against the without-SIE arm.",
  ];
  if (data.mock) parts.push(`Data comes from ${MOCK_TEXT} fixture runs.`);
  for (const b of bs) {
    parts.push(`${b.functionName}, ${b.nText}.`);
    for (const s of b.slots) {
      if (s.row === null) {
        parts.push(`${b.functionName}, ${s.armLabel}: no run.`);
        continue;
      }
      const cells = METRICS.map((m) => {
        const bar = barFor(s.row!, m);
        return `${PANEL_TEXT[m].title.toLowerCase()} ${bar.label}`;
      });
      parts.push(`${b.functionName}, ${s.armLabel}: ${cells.join("; ")}.`);
    }
  }
  return parts.join(" ");
}

function metadataJson(data: ChartData): string {
  return JSON.stringify(data, null, 2)
    .replace(/&/g, "\\u0026")
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e");
}

/** Renders the chart SVG. `rows` must have no `chartProblems`. */
export function renderChart(rows: ABRow[], tableText: string, sourceLabel: string): string {
  const data = chartData(rows, tableText);
  const bs = blocks(rows);
  const panelH = PANEL_HEAD + bs.reduce((s, b) => s + blockHeight(b), 0);
  const notes = [
    `Each bar is one run from ${sourceLabel}. N is the number of runs per function and arm; N below 5 means single observations.`,
    "Tests passed bars show passed of total. Token and time bars are scaled to the largest value in their panel.",
    '"failed" marks a run with a provider error or no Go code: it has no bar. "not reported" means the provider sent no token count.',
  ];
  if (data.requestedModel !== null) {
    notes.unshift(`Settings group drawn: requested model ${data.requestedModel} in both arms (same template, temperature, token limit). Other groups are not shown.`);
  }
  if (data.mock) notes.push(`${MOCK_TEXT}: these values come from the offline fixture generator, not from a live model.`);
  const footTop = PANELS_TOP + panelH + 34;
  const H = footTop + (notes.length - 1) * 24 + PAD + 8;

  const out: string[] = [];
  out.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" role="img" aria-labelledby="chart-title chart-desc">`);
  out.push("  <!-- Generated by scripts/chart-gen.ts from the AB table. Do not edit by hand: run npm run chart-gen. -->");
  out.push(`  <title id="chart-title">Results: with SIE vs without SIE${data.mock ? ` (${MOCK_TEXT})` : ""}</title>`);
  out.push(`  <desc id="chart-desc">${esc(descText(data, bs))}</desc>`);
  out.push(`  <metadata id="chart-data">\n${metadataJson(data)}\n  </metadata>`);
  out.push("  <defs>");
  out.push('    <linearGradient id="sie-fill" x1="0" y1="0" x2="1" y2="0">');
  out.push('      <stop offset="0" stop-color="#4F46E5"/>');
  out.push('      <stop offset="1" stop-color="#0D9488"/>');
  out.push("    </linearGradient>");
  out.push("  </defs>");
  out.push(`  <g font-family="${FONT}">`);
  out.push(`  <rect x="1" y="1" width="${W - 2}" height="${H - 2}" rx="18" fill="#FFFFFF" stroke="${BORDER}" stroke-width="2"/>`);
  out.push(`  <text x="${PAD}" y="62" font-size="30" font-weight="700" fill="${INK}">Results: with SIE vs without SIE</text>`);
  out.push(`  <text x="${PAD}" y="92" font-size="16" fill="${MUTED}">Both arms get the same prompt template, TypeScript source and tests. Only the with-SIE arm gets the SIE context block.</text>`);
  // Legend
  out.push(`  <rect x="${PAD}" y="106" width="28" height="16" rx="4" fill="url(#sie-fill)"/>`);
  out.push(`  <text x="${PAD + 36}" y="120" font-size="16" fill="${INK}">with SIE</text>`);
  out.push(`  <rect x="${PAD + 132}" y="106" width="28" height="16" rx="4" fill="${GREY_BAR}"/>`);
  out.push(`  <text x="${PAD + 168}" y="120" font-size="16" fill="${INK}">without SIE</text>`);
  if (data.mock) {
    const bw = 170;
    out.push(`  <g id="mock-badge">`);
    out.push(`    <rect x="${W - PAD - bw}" y="34" width="${bw}" height="40" rx="20" fill="#FFF8C5" stroke="#9A6700" stroke-width="2"/>`);
    out.push(
      `    <text x="${W - PAD - bw / 2}" y="61" font-size="21" font-weight="700" fill="#7D4E00" text-anchor="middle">${MOCK_TEXT}</text>`,
    );
    out.push("  </g>");
  }
  METRICS.forEach((m, i) => out.push(renderPanel(m, PAD + i * (PW + GAP), PANELS_TOP, panelH, bs)));
  notes.forEach((t, i) =>
    out.push(`  <text x="${PAD}" y="${footTop + i * 24}" font-size="16" fill="${MUTED}"${fitted(t, 16, false, W - 2 * PAD)}>${esc(t)}</text>`),
  );
  out.push("  </g>");
  out.push("</svg>");
  return out.join("\n") + "\n";
}

// ---------------------------------------------------------------------------
// Script
// ---------------------------------------------------------------------------

function slash(p: string): string {
  return p.replace(/\\/g, "/");
}

export function runChartGen(opts: ChartGenOptions): ChartGenResult {
  const info: string[] = [];
  let text: string;
  try {
    text = readFileSync(opts.table, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code ?? (e as Error).message;
    return { ok: false, problems: [`cannot read AB table ${opts.sourceLabel}: ${code}`], info };
  }
  let rows: ABRow[];
  try {
    rows = parseAbTable(text);
  } catch (e) {
    return { ok: false, problems: [`cannot parse AB table ${opts.sourceLabel}: ${(e as Error).message}`], info };
  }
  if (rows.length > 0) {
    const group = selectGroup(rows, opts.requestedModel, opts.sourceLabel);
    if (group.problems.length > 0) return { ok: false, problems: group.problems, info };
    rows = group.rows;
  }
  const problems = chartProblems(rows, opts.sourceLabel);
  if (problems.length > 0) return { ok: false, problems, info };

  const svg = renderChart(rows, text, opts.sourceLabel);
  const bytes = Buffer.byteLength(svg, "utf8");
  if (bytes > MAX_BYTES) return { ok: false, problems: [`chart would be ${bytes} bytes, over the 1 MB limit`], info };

  const tmp = `${opts.out}.tmp-${process.pid}-${Date.now()}`;
  try {
    mkdirSync(dirname(opts.out), { recursive: true });
    writeFileSync(tmp, svg);
    renameSync(tmp, opts.out);
  } catch (e) {
    if (existsSync(tmp)) rmSync(tmp, { force: true });
    return { ok: false, problems: [`cannot write ${opts.out}: ${(e as Error).message}`], info };
  }
  const data = chartData(rows, text);
  info.push(
    `wrote ${opts.out} (${rows.length} rows${data.requestedModel !== null ? ` of requested model ${data.requestedModel}` : ""}, ${data.bars.length} bar slots, ${bytes} bytes${data.mock ? `, ${MOCK_TEXT}` : ""})`,
  );
  return { ok: true, problems: [], info };
}

export function parseArgs(argv: string[], cwd: string = process.cwd()): ChartGenOptions {
  let table: string | undefined;
  let out: string | undefined;
  let requestedModel: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${t} needs a value`);
      i++;
      return v;
    };
    if (t === "--table") table = next();
    else if (t === "--out") out = next();
    else if (t === "--requested-model") requestedModel = next();
    else throw new Error(`unknown argument: ${t}`);
  }
  const tablePath = resolve(cwd, table ?? DEFAULT_TABLE);
  const rel = relative(cwd, tablePath);
  const sourceLabel = rel !== "" && !rel.startsWith("..") && !isAbsolute(rel) ? slash(rel) : basename(tablePath);
  return { table: tablePath, out: resolve(cwd, out ?? DEFAULT_OUT), sourceLabel, ...(requestedModel !== undefined ? { requestedModel } : {}) };
}

export function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
  cwd: string = process.cwd(),
): number {
  let opts: ChartGenOptions;
  try {
    opts = parseArgs(argv, cwd);
  } catch (e) {
    err(`chart-gen: ${(e as Error).message}`);
    err("usage: chart-gen [--table <path>] [--out <path>] [--requested-model <id>]");
    return 1;
  }
  const r = runChartGen(opts);
  for (const line of r.info) out(line);
  if (!r.ok) {
    for (const p of r.problems) err(`chart-gen: ${p}`);
    err(`chart-gen: FAILED with ${r.problems.length} problem(s); nothing written.`);
    return 1;
  }
  out("chart-gen: OK.");
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
