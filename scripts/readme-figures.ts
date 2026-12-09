/**
 * readme-figures: render the README figures from committed evidence (task 32.4).
 *
 * Usage: node dist-scripts/scripts/readme-figures.js [--root <dir>] [--data-only] [--check]
 *   --root <dir>   repository root (default: the current directory)
 *   --data-only    write docs/assets/readme-figures.json only (no browser)
 *   --check        rebuild the data and exit 1 if it differs from the committed
 *                  docs/assets/readme-figures.json (no browser, nothing written)
 *
 * Inputs, all under docs/evidence/:
 *   pairs/verdict-counts.json                      Units at parity per Language_Pair
 *   pairs/ts-go/isValid/legacy-port-caught/*.parity.json   the legacy Go port's gate verdict
 *   run-mxendsfx-d594f5/results.json               the same port's own go test result
 *   pairs/** /audit.jsonl                           model names of the live port calls
 *   evidence-index.json                            the entry id of every printed number
 *
 * Every number printed in a figure must equal an Evidence_Index entry that cites
 * the same file and field; the script stops with exit 1 otherwise. The numbers,
 * their entry ids and their sources are written to docs/assets/readme-figures.json.
 *
 * Output: docs/assets/readme-header-results.png and docs/assets/how-it-works.png,
 * plus the README logo, hero and showcase images in docs/assets/readme/ (see
 * scripts/lib/readme-showcase.ts; their values and sources are written to
 * docs/assets/readme/figures.json), all rendered from HTML by Playwright
 * (Chromium) at device scale factor 2 with fixed viewports. Playwright is not a project dependency: install it for one run with
 * `npm i --no-save playwright` (browsers from the local Playwright cache).
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildShowcaseData, SHOWCASE_DATA_FILE, showcaseJobs, ShowcaseError } from "./lib/readme-showcase.js";

const EVIDENCE = "docs/evidence";
const ASSETS = "docs/assets";
const DATA_FILE = `${ASSETS}/readme-figures.json`;
const HEADER_PNG = `${ASSETS}/readme-header-results.png`;
const HOW_PNG = `${ASSETS}/how-it-works.png`;
const CAUGHT_DIR = "pairs/ts-go/isValid/legacy-port-caught";
const LEGACY_RUN = "run-mxendsfx-d594f5/results.json";

const PAIRS: ReadonlyArray<{ key: string; label: string }> = [
  { key: "ts-go", label: "TypeScript → Go" },
  { key: "py-go", label: "Python → Go" },
  { key: "js-ts", label: "JavaScript → TypeScript" },
  { key: "py-ts", label: "Python → TypeScript" },
];

export class FigureError extends Error {}

export interface Figure {
  value: number;
  entry: string;
  file: string;
  field: string;
}

export interface FigureData {
  generatedBy: string;
  models: string[];
  pairs: Array<{ key: string; label: string; parity: Figure; attempted: Figure; failed: Figure }>;
  total: { parity: Figure; attempted: Figure };
  caught: { testsPassed: Figure; testsTotal: Figure; divergences: Figure; replayed: Figure; verdict: string };
  /** Totals rows of the published benchmark table (docs/evidence/bench/table-numbers.json); absent before publication. */
  benchmark?: {
    iteration: Figure;
    n: Figure;
    toolkit: { parity: Figure; escaped: Figure };
    baseline: { parity: Figure; escaped: Figure };
  };
}

interface IndexEntry {
  id: string;
  number: string;
  file: string;
  field: string;
}

const toPosix = (p: string): string => p.split(sep).join("/");

function readJson(abs: string, shown: string): unknown {
  try {
    const t = readFileSync(abs, "utf8");
    return JSON.parse(t.charCodeAt(0) === 0xfeff ? t.slice(1) : t);
  } catch (e) {
    throw new FigureError(`cannot read ${shown}: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function field(obj: unknown, path: string, shown: string): unknown {
  let cur: unknown = obj;
  for (const part of path.split(".")) {
    if (cur === null || typeof cur !== "object" || !(part in (cur as Record<string, unknown>))) {
      throw new FigureError(`${shown} has no field ${path}`);
    }
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function walk(dir: string, name: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir).sort()) {
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p, name));
    else if (e === name) out.push(p);
  }
  return out;
}

/** Reads every figure number from evidence and pairs it with its Evidence_Index entry. */
export function buildData(root: string): FigureData {
  const ev = resolve(root, EVIDENCE);
  const index = readJson(join(ev, "evidence-index.json"), `${EVIDENCE}/evidence-index.json`) as { entries?: IndexEntry[] };
  const entries = index.entries ?? [];
  const cache = new Map<string, unknown>();

  const figure = (file: string, path: string, numeric = false): Figure => {
    const shown = `${EVIDENCE}/${file}`;
    if (!cache.has(file)) cache.set(file, readJson(join(ev, file), shown));
    let raw = field(cache.get(file), path, shown);
    // table-numbers.json stores each printed number as its printed string.
    if (numeric && typeof raw === "string" && /^-?\d+(\.\d+)?$/.test(raw)) raw = Number(raw);
    if (typeof raw !== "number" || !Number.isFinite(raw)) throw new FigureError(`${shown} field ${path} is not a number`);
    const entry = entries.find((e) => e.file === file && e.field === path);
    if (!entry) throw new FigureError(`no Evidence_Index entry cites ${file} field ${path}`);
    if (Number(entry.number.replace(/,/g, "")) !== raw) {
      throw new FigureError(`Evidence_Index entry ${entry.id} says ${entry.number}, ${shown} field ${path} says ${raw}`);
    }
    return { value: raw, entry: entry.id, file: shown, field: path };
  };

  const caughtReports = readdirSync(join(ev, CAUGHT_DIR)).filter((n) => n.endsWith(".parity.json")).sort();
  if (caughtReports.length !== 1) throw new FigureError(`expected one Parity_Report in ${EVIDENCE}/${CAUGHT_DIR}, found ${caughtReports.length}`);
  const caughtFile = `${CAUGHT_DIR}/${caughtReports[0]}`;
  const verdict = field(readJson(join(ev, caughtFile), `${EVIDENCE}/${caughtFile}`), "verdict", caughtFile);
  if (verdict !== "failed") throw new FigureError(`${EVIDENCE}/${caughtFile} verdict is ${String(verdict)}, not failed`);

  const models = new Set<string>();
  for (const f of walk(join(ev, "pairs"), "audit.jsonl")) {
    for (const line of readFileSync(f, "utf8").split("\n")) {
      if (!line.includes('"llm_call"')) continue;
      try {
        const e = JSON.parse(line) as { type?: string; detail?: { model?: unknown } };
        if (e.type === "llm_call" && typeof e.detail?.model === "string") models.add(e.detail.model);
      } catch {
        throw new FigureError(`${toPosix(relative(root, f))} has a line that is not JSON`);
      }
    }
  }

  const tableNumbers = "bench/table-numbers.json";
  const bench = (id: string): Figure => figure(tableNumbers, `numbers.${id.replace(/\./g, "_")}.value`, true);
  const benchmark = existsSync(join(ev, tableNumbers))
    ? {
      iteration: bench("benchmark.both.total.iteration"),
      n: bench("benchmark.toolkit.total.n"),
      toolkit: { parity: bench("benchmark.toolkit.total.parity-count"), escaped: bench("benchmark.toolkit.total.escaped-divergences") },
      baseline: { parity: bench("benchmark.baseline.total.parity-count"), escaped: bench("benchmark.baseline.total.escaped-divergences") },
    }
    : undefined;
  if (benchmark && bench("benchmark.baseline.total.n").value !== benchmark.n.value) {
    throw new FigureError(`${EVIDENCE}/${tableNumbers}: the two arms have different N`);
  }

  return {
    generatedBy: "scripts/readme-figures.ts",
    models: [...models].sort(),
    pairs: PAIRS.map((p) => ({
      key: p.key,
      label: p.label,
      parity: figure("pairs/verdict-counts.json", `pairs.${p.key}.parity`),
      attempted: figure("pairs/verdict-counts.json", `pairs.${p.key}.attempted`),
      failed: figure("pairs/verdict-counts.json", `pairs.${p.key}.failed`),
    })),
    total: {
      parity: figure("pairs/verdict-counts.json", "totals.parity"),
      attempted: figure("pairs/verdict-counts.json", "totals.attempted"),
    },
    caught: {
      testsPassed: figure(LEGACY_RUN, "verdict.testsPassed"),
      testsTotal: figure(LEGACY_RUN, "verdict.testsTotal"),
      divergences: figure(caughtFile, "divergenceCount"),
      replayed: figure(caughtFile, "counts.replayed"),
      verdict: "failed",
    },
    ...(benchmark ? { benchmark } : {}),
  };
}

// ---------------------------------------------------------------------------
// HTML

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const BASE_CSS = `
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { background: #ffffff; }
  body { font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif; color: #17151c; -webkit-font-smoothing: antialiased; }
  .mono { font-family: "Cascadia Mono", Consolas, "SFMono-Regular", Menlo, monospace; }
  .muted { color: #5d5868; }
`;

export function headerHtml(d: FigureData): string {
  const rows = d.pairs
    .map((p) => {
      const ok = (p.parity.value / p.attempted.value) * 100;
      const bad = (p.failed.value / p.attempted.value) * 100;
      return `
      <div class="row">
        <div class="pair">${esc(p.label)}</div>
        <div class="track">
          <div class="ok" style="width:${ok.toFixed(3)}%"></div>
          ${bad > 0 ? `<div class="bad" style="width:${bad.toFixed(3)}%"><span>${p.failed.value} failed</span></div>` : ""}
        </div>
        <div class="count"><b>${p.parity.value}</b><span class="muted">/${p.attempted.value}</span></div>
      </div>`;
    })
    .join("");
  const model = d.models.map((m) => (/^(stepfun\/)?step-/.test(m) ? `StepFun ${m.replace(/^stepfun\//, "")}` : m)).join(", ");
  const b = d.benchmark;
  const bar = (label: string, value: number, max: number, text: string, own: boolean) => `
        <div class="brow">
          <div class="barm">${esc(label)}</div>
          <div class="track"><div class="${own ? "ok" : "base"}" style="width:${((value / max) * 100).toFixed(3)}%"></div></div>
          <div class="bval">${text}</div>
        </div>`;
  const benchPanel = !b ? "" : `
  <div class="panel bench">
    <div class="kicker">Benchmark · Iteration ${b.iteration.value} · ${b.n.value} held-out tasks · one run per task in each arm</div>
    <div class="bgrid">
      <div>
        <h3>Runs that reached parity on held-out cases</h3>
        ${bar("Codex with Twinport", b.toolkit.parity.value, b.n.value, `<b>${b.toolkit.parity.value}</b><span class="muted">/${b.n.value}</span>`, true)}
        ${bar("Codex alone", b.baseline.parity.value, b.n.value, `<b>${b.baseline.parity.value}</b><span class="muted">/${b.n.value}</span>`, false)}
      </div>
      <div>
        <h3>Held-out cases the final ports still get wrong</h3>
        ${bar("Codex with Twinport", b.toolkit.escaped.value, Math.max(b.toolkit.escaped.value, b.baseline.escaped.value), `<b>${b.toolkit.escaped.value}</b>`, true)}
        ${bar("Codex alone", b.baseline.escaped.value, Math.max(b.toolkit.escaped.value, b.baseline.escaped.value), `<b>${b.baseline.escaped.value}</b>`, false)}
      </div>
    </div>
  </div>`;
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
  .wrap { width: 1600px; height: ${headerHeight(d)}px; padding: 44px 56px 36px; display: flex; flex-direction: column; }
  .panels { display: grid; grid-template-columns: 1.35fr 1fr; gap: 40px; flex: 1; }
  .panel.bench { margin-top: 28px; padding: 26px 40px 28px; flex: none; }
  .bgrid { display: grid; grid-template-columns: 1fr 1fr; gap: 56px; margin-top: 10px; }
  .bench h3 { font-size: 22px; font-weight: 700; margin: 8px 0 14px; }
  .brow { display: grid; grid-template-columns: 210px 1fr 80px; align-items: center; gap: 16px; margin-top: 12px; }
  .barm { font-size: 19px; font-weight: 600; }
  .base { background: #cfc8da; }
  .bval { font-size: 24px; text-align: right; }
  .panel { border: 1px solid #ebe6f2; border-radius: 22px; padding: 34px 40px; background: #fcfbfe; display: flex; flex-direction: column; }
  .kicker { font-size: 17px; font-weight: 600; letter-spacing: .08em; text-transform: uppercase; color: #8a5fe0; }
  h2 { font-size: 30px; font-weight: 700; margin-top: 8px; letter-spacing: -.01em; }
  .big { display: flex; align-items: baseline; gap: 14px; margin-top: 14px; }
  .big b { font-size: 76px; line-height: 1; font-weight: 800; letter-spacing: -.03em; }
  .big .of { font-size: 40px; font-weight: 700; color: #9a94a6; }
  .big .what { font-size: 21px; color: #5d5868; margin-left: 6px; }
  .rows { margin-top: 22px; display: flex; flex-direction: column; gap: 16px; }
  .row { display: grid; grid-template-columns: 270px 1fr 74px; align-items: center; gap: 18px; }
  .pair { font-size: 21px; font-weight: 600; }
  .track { height: 30px; border-radius: 9px; background: #f0edf5; display: flex; overflow: hidden; }
  .ok { background: linear-gradient(90deg, #ff80d9, #bb9cff); }
  .bad { background: repeating-linear-gradient(135deg, #e3dfe9 0 8px, #d6d1de 8px 16px); display: flex; align-items: center; justify-content: center; }
  .bad span { font-size: 14px; font-weight: 600; color: #4a4554; }
  .count { font-size: 24px; text-align: right; }
  .steps { margin-top: 26px; display: flex; flex-direction: column; gap: 18px; }
  .step { display: grid; grid-template-columns: 56px 1fr; gap: 18px; align-items: center; border-radius: 16px; padding: 18px 22px; }
  .step.pass { background: #f4f2f7; }
  .step.fail { background: #fff0fa; border: 2px solid #ff80d9; }
  .dot { width: 56px; height: 56px; border-radius: 50%; display: flex; align-items: center; justify-content: center; }
  .pass .dot { background: #e4dcf7; }
  .fail .dot { background: #ff80d9; }
  .step .t { font-size: 17px; color: #5d5868; font-weight: 600; }
  .step .v { font-size: 27px; font-weight: 750; margin-top: 2px; }
  .arrow { text-align: center; font-size: 15px; color: #8a5fe0; font-weight: 600; margin: -6px 0; }
  .why { font-size: 17px; line-height: 1.45; color: #5d5868; padding: 0 6px; }
  .foot { margin-top: 18px; font-size: 14px; color: #6f6a7a; }
  </style></head><body><div class="wrap">
  <div class="panels">
    <div class="panel">
      <div class="kicker">Live LLM ports · ${esc(model)} · zero hand edits</div>
      <h2>Ports that reached verdict "parity"</h2>
      <div class="big"><b>${d.total.parity.value}</b><span class="of">/ ${d.total.attempted.value}</span><span class="what">units across 4 language pairs</span></div>
      <div class="rows">${rows}</div>
    </div>
    <div class="panel">
      <div class="kicker">TypeScript → Go · date-fns isValid</div>
      <h2>A Go port that passed its own tests</h2>
      <div class="steps">
        <div class="step pass">
          <div class="dot"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#6b45c9" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></div>
          <div><div class="t">go test, the port's own suite</div><div class="v">${d.caught.testsPassed.value}/${d.caught.testsTotal.value} tests passed</div></div>
        </div>
        <div class="arrow">then the same port, replayed against the TypeScript original</div>
        <div class="step fail">
          <div class="dot"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round"><path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/></svg></div>
          <div><div class="t">Twinport parity gate, ${d.caught.replayed.value} cases replayed</div><div class="v">${d.caught.divergences.value} divergences · blocked</div></div>
        </div>
        <div class="why">The Go port accepts timestamps that JavaScript dates reject. None of its own tests used one.</div>
      </div>
    </div>
  </div>${benchPanel}
  <div class="foot mono">Sources: docs/evidence/pairs/verdict-counts.json · docs/evidence/${esc(CAUGHT_DIR)}/ · docs/evidence/${esc(LEGACY_RUN)}${b ? " · docs/evidence/bench/table-numbers.json" : ""}</div>
  </div></body></html>`;
}

/** Header image height: 600 px, plus the benchmark strip once a table is published. */
export function headerHeight(d: FigureData): number {
  return d.benchmark ? 860 : 600;
}

const ICONS: Record<string, string> = {
  record: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.2" fill="currentColor" stroke="none"/>',
  port: '<path d="M4 8h13l-3.5-3.5M20 16H7l3.5 3.5"/>',
  replay: '<path d="M4.5 12a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4.5 4.5v4h4"/>',
  fuzz: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><circle cx="9" cy="9" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="15" r="1.3" fill="currentColor" stroke="none"/><circle cx="15" cy="9" r="1.3" fill="currentColor" stroke="none"/><circle cx="9" cy="15" r="1.3" fill="currentColor" stroke="none"/>',
  gate: '<path d="M12 3l7.5 3v5.5c0 4.6-3.2 8.2-7.5 9.5-4.3-1.3-7.5-4.9-7.5-9.5V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
};

export function howHtml(): string {
  const steps: Array<{ icon: string; name: string; text: string; tag: string }> = [
    { icon: "record", name: "Record", text: "Run the original on real inputs and Edge_Set values. Save what it returns, throws and prints.", tag: "Trace_File" },
    { icon: "port", name: "Port", text: "The LLM writes the target. With an SIE key, SIE reranks the source and extracts the signature first.", tag: "port + Guard" },
    { icon: "replay", name: "Replay", text: "Run every recorded Case against the port and diff each value, error kind and output.", tag: "Divergences" },
    { icon: "fuzz", name: "Fuzz", text: "Send fresh seeded inputs through both programs. Shrink each difference to a small Case.", tag: "shrunk Cases" },
    { icon: "gate", name: "Gate", text: "Verdict \"parity\" only when nothing differs. Any Divergence blocks the port.", tag: "Parity_Report" },
  ];
  const boxes = steps
    .map(
      (s, i) => `
    <div class="box${s.icon === "gate" ? " gate" : ""}">
      <div class="head"><div class="ic"><svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[s.icon]}</svg></div><div class="n">${i + 1}</div></div>
      <div class="name">${esc(s.name)}</div>
      <div class="text">${esc(s.text)}</div>
      <div class="tag mono">${esc(s.tag)}</div>
    </div>${i < steps.length - 1 ? '<div class="arr"><svg width="34" height="20" viewBox="0 0 34 20"><path d="M2 10h26M21 3l8 7-8 7" fill="none" stroke="#bb9cff" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg></div>' : ""}`,
    )
    .join("");
  return `<!doctype html><html><head><meta charset="utf-8"><style>${BASE_CSS}
  .wrap { width: 1600px; height: 516px; padding: 32px 48px; display: flex; flex-direction: column; gap: 26px; }
  .flow { display: flex; align-items: stretch; }
  .box { flex: 1; border: 1px solid #ebe6f2; border-radius: 20px; background: #fcfbfe; padding: 24px 22px 20px; display: flex; flex-direction: column; }
  .box.gate { border: 2px solid #ff80d9; background: #fff6fc; }
  .head { display: flex; justify-content: space-between; align-items: center; }
  .ic { width: 52px; height: 52px; border-radius: 14px; background: #efe8fd; color: #6b45c9; display: flex; align-items: center; justify-content: center; }
  .gate .ic { background: #ff80d9; color: #ffffff; }
  .n { font-size: 15px; font-weight: 700; color: #9a94a6; }
  .name { font-size: 28px; font-weight: 750; margin-top: 16px; }
  .text { font-size: 17.5px; line-height: 1.42; color: #4a4554; margin-top: 8px; flex: 1; }
  .tag { margin-top: 14px; align-self: flex-start; font-size: 14px; background: #f1edf7; color: #5b4a86; padding: 4px 10px; border-radius: 7px; }
  .arr { width: 46px; display: flex; align-items: center; justify-content: center; }
  .out { display: grid; grid-template-columns: 1fr 1fr; gap: 20px; }
  .o { border-radius: 16px; padding: 18px 24px; font-size: 19px; display: flex; gap: 14px; align-items: center; }
  .o b { font-weight: 700; }
  .o.yes { background: #f4f0fd; }
  .o.no { background: #fff0fa; }
  .pill { font-size: 14px; font-weight: 700; padding: 5px 11px; border-radius: 99px; white-space: nowrap; }
  .yes .pill { background: #bb9cff; color: #1c1230; }
  .no .pill { background: #ff80d9; color: #2b0b22; }
  .rail { border-top: 1px dashed #d9d2e6; padding-top: 18px; font-size: 16.5px; color: #5d5868; display: flex; gap: 34px; }
  .rail span b { color: #17151c; }
  </style></head><body><div class="wrap">
  <div class="flow">${boxes}</div>
  <div class="out">
    <div class="o yes"><span class="pill">parity</span><span><b>The port lands.</b> <span class="mono">twinport gate</span> exits 0 and writes the Parity_Report.</span></div>
    <div class="o no"><span class="pill">failed</span><span><b>The port is blocked.</b> The report names each Case with both outputs.</span></div>
  </div>
  <div class="rail"><span><b>Refuse_Path</b> stops units with a nondeterminism signal before the port step.</span><span><b>Audit_Log</b> records every step in a SHA-256 hash chain.</span></div>
  </div></body></html>`;
}

// ---------------------------------------------------------------------------
// Rendering and CLI

async function render(root: string, jobs: Array<{ html: string; out: string; width: number; height: number; transparent?: boolean }>): Promise<void> {
  const name = "playwright";
  let pw: { chromium: { launch: () => Promise<any> } };
  try {
    pw = (await import(name)) as typeof pw;
  } catch {
    throw new FigureError("playwright is not installed; run `npm i --no-save playwright` first");
  }
  const dir = mkdtempSync(join(tmpdir(), "readme-figures-"));
  const browser = await pw.chromium.launch();
  try {
    for (const j of jobs) {
      const htmlPath = join(dir, `${j.out.replace(/[\\/]/g, "_")}.html`);
      writeFileSync(htmlPath, j.html);
      const page = await browser.newPage({ viewport: { width: j.width, height: j.height }, deviceScaleFactor: 2 });
      await page.goto(pathToFileURL(htmlPath).href);
      await page.evaluate("document.fonts.ready");
      mkdirSync(dirname(resolve(root, j.out)), { recursive: true });
      await page.screenshot({
        path: resolve(root, j.out),
        clip: { x: 0, y: 0, width: j.width, height: j.height },
        animations: "disabled",
        omitBackground: j.transparent === true,
      });
      await page.close();
    }
  } finally {
    await browser.close();
    rmSync(dir, { recursive: true, force: true });
  }
}

export function dataJson(d: FigureData): string {
  return `${JSON.stringify(d, null, 2)}\n`;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  let root = process.cwd();
  let dataOnly = false;
  let check = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root" && argv[i + 1] !== undefined) root = resolve(argv[++i]);
    else if (a === "--data-only") dataOnly = true;
    else if (a === "--check") check = true;
    else {
      process.stderr.write(`readme-figures: unknown argument ${a}\nusage: readme-figures [--root <dir>] [--data-only] [--check]\n`);
      return 2;
    }
  }
  try {
    const data = buildData(root);
    const showcase = buildShowcaseData(root);
    const outputs: Array<[string, string]> = [
      [DATA_FILE, dataJson(data)],
      [SHOWCASE_DATA_FILE, `${JSON.stringify(showcase, null, 2)}\n`],
    ];
    if (check) {
      let stale = 0;
      for (const [file, json] of outputs) {
        const abs = resolve(root, file);
        const committed = existsSync(abs) ? readFileSync(abs, "utf8").replace(/\r\n/g, "\n") : "";
        if (committed !== json) {
          process.stdout.write(`readme-figures: ${file} is out of date; run node dist-scripts/scripts/readme-figures.js\n`);
          stale++;
        }
      }
      if (stale > 0) return 1;
      process.stdout.write(`readme-figures: ${outputs.map(([f]) => f).join(" and ")} match the evidence\n`);
      return 0;
    }
    for (const [file, json] of outputs) {
      mkdirSync(dirname(resolve(root, file)), { recursive: true });
      writeFileSync(resolve(root, file), json);
    }
    const jobs = [
      { html: headerHtml(data), out: HEADER_PNG, width: 1600, height: headerHeight(data) },
      { html: howHtml(), out: HOW_PNG, width: 1600, height: 516 },
      ...showcaseJobs(root, showcase),
    ];
    if (!dataOnly) await render(root, jobs);
    process.stdout.write(`readme-figures: wrote ${outputs.map(([f]) => f).join(", ")}${dataOnly ? "" : `, ${jobs.map((j) => j.out).join(", ")}`}\n`);
    return 0;
  } catch (e) {
    process.stderr.write(`readme-figures: ${e instanceof FigureError || e instanceof ShowcaseError ? "" : "unexpected: "}${e instanceof Error ? e.message : String(e)}\n`);
    return 1;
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
