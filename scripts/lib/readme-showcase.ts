/**
 * README logo, hero and showcase images (docs/assets/readme/*.png).
 *
 * `buildShowcaseData(root)` reads every number, code line, case and run id
 * printed in the images from committed files under docs/evidence/ and throws
 * ShowcaseError when one is missing or does not match its expected shape.
 * `showcaseJobs(root, data)` turns that data into HTML pages that
 * scripts/readme-figures.ts renders with Playwright at device scale factor 2.
 *
 * Nothing here invents a value: the chat text in the "Your coding agent"
 * windows is a request and a summary written around the evidence values, and
 * every value in it comes from the data object.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export class ShowcaseError extends Error {}

const EVIDENCE = "docs/evidence";
export const README_ASSETS = "docs/assets/readme";
export const SHOWCASE_DATA_FILE = `${README_ASSETS}/figures.json`;

export interface CaseRow {
  input: string;
  output: string;
}

export interface PairCase {
  key: string;
  pairLabel: string;
  unit: string;
  library: string;
  runId: string;
  model: string;
  context: string;
  verdict: string;
  replayed: number;
  real: number;
  generated: number;
  divergences: number;
  code: string[];
  codeFile: string;
  cases: CaseRow[];
  sources: string[];
}

export interface ShowcaseData {
  caught: {
    runId: string;
    command: string;
    pair: string;
    unit: string;
    exitCode: number;
    verdict: string;
    reason: string;
    replayed: number;
    divergences: number;
    inputs: string[];
    example: { input: string; source: string; target: string };
    testsPassed: number;
    testsTotal: number;
    testLog: string[];
    code: string[];
    sources: string[];
  };
  isValid: PairCase & { reason: string; inputTokens: number; outputTokens: number; llmCalls: number; portRunId: string; portReplayed: number };
  pairs: PairCase[];
  bench: {
    iteration: number;
    n: number;
    toolkitParity: number;
    baselineParity: number;
    toolkitEscaped: number;
    baselineEscaped: number;
    agent: string;
    sources: string[];
  };
}

// ---------------------------------------------------------------------------
// Reading evidence

function readText(root: string, rel: string): string {
  const abs = resolve(root, rel);
  if (!existsSync(abs)) throw new ShowcaseError(`missing ${rel}`);
  const t = readFileSync(abs, "utf8");
  return t.charCodeAt(0) === 0xfeff ? t.slice(1) : t;
}

function readJson(root: string, rel: string): any {
  try {
    return JSON.parse(readText(root, rel));
  } catch (e) {
    if (e instanceof ShowcaseError) throw e;
    throw new ShowcaseError(`${rel} is not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

function num(v: unknown, what: string): number {
  const n = typeof v === "string" && /^-?\d+(\.\d+)?$/.test(v) ? Number(v) : v;
  if (typeof n !== "number" || !Number.isFinite(n)) throw new ShowcaseError(`${what} is not a number`);
  return n;
}

function one(dir: string, root: string, suffix: string): string {
  const abs = resolve(root, dir);
  const hits = existsSync(abs) ? readdirSync(abs).filter((n) => n.endsWith(suffix)).sort() : [];
  if (hits.length !== 1) throw new ShowcaseError(`expected one *${suffix} in ${dir}, found ${hits.length}`);
  return `${dir}/${hits[0]}`;
}

function auditEvents(root: string, rel: string): Array<{ runId: string; type: string; detail: any }> {
  return readText(root, rel)
    .split("\n")
    .filter((l) => l.trim() !== "")
    .map((l, i) => {
      try {
        return JSON.parse(l);
      } catch {
        throw new ShowcaseError(`${rel} line ${i + 1} is not JSON`);
      }
    });
}

/** Canonical_Value shown as source code: strings quoted, everything else as its text. */
function showValue(v: { t: string; v?: unknown }): string {
  if (v.t === "str") return JSON.stringify(v.v);
  if (v.t === "null" || v.t === "undefined") return v.t;
  return String(v.v);
}

/** A case value as shown in a figure: long strings are cut and their length is printed. */
function shown(s: string): string {
  const chars = [...s];
  return chars.length > 22 ? `${JSON.stringify(chars.slice(0, 6).join(""))}... (${chars.length} chars)` : JSON.stringify(s);
}

/** The first recorded string cases of a trace, in trace order (combining marks and control characters skipped). */
function pickCases(root: string, trace: string, count: number, origin?: string): CaseRow[] {
  const lines = readText(root, trace).split("\n").slice(1).filter((l) => l.trim() !== "");
  const out: CaseRow[] = [];
  const seen = new Set<string>();
  for (const l of lines) {
    const c = JSON.parse(l) as { origin: string; args: Array<{ t: string; v?: unknown }>; obs: { kind: string; value?: { t: string; v?: unknown } } };
    if (origin && c.origin !== origin) continue;
    if (c.args.length !== 1 || c.args[0].t !== "str" || c.obs.kind !== "return" || c.obs.value?.t !== "str") continue;
    const input = String(c.args[0].v);
    const output = String(c.obs.value.v);
    if (/[\p{M}\p{Cc}]/u.test(input + output) || seen.has(input)) continue;
    seen.add(input);
    out.push({ input: shown(input), output: shown(output) });
    if (out.length === count) break;
  }
  if (out.length < count) throw new ShowcaseError(`${trace}: found ${out.length} string cases, need ${count}`);
  return out;
}

function codeLines(root: string, rel: string, from: RegExp, count: number): string[] {
  const lines = readText(root, rel).replace(/\r\n/g, "\n").split("\n");
  const i = lines.findIndex((l) => from.test(l));
  if (i < 0) throw new ShowcaseError(`${rel} has no line matching ${from}`);
  return lines.slice(i, i + count).map((l) => l.replace(/\t/g, "    "));
}

function pairCase(
  root: string,
  o: { key: string; pairLabel: string; unit: string; library: string; dir: string; codeFile: string; codeFrom: RegExp; codeCount: number; origin?: string },
): PairCase {
  const attempts = readdirSync(resolve(root, o.dir)).filter((n) => /^attempt-/.test(n));
  if (attempts.length !== 1 || attempts[0] !== "attempt-1") throw new ShowcaseError(`${o.dir}: expected only attempt-1, found ${attempts.join(", ")}`);
  const report = one(`${o.dir}/attempt-1`, root, ".parity.json");
  const trace = one(`${o.dir}/attempt-1`, root, ".trace");
  const audit = `${o.dir}/attempt-1/audit.jsonl`;
  const p = readJson(root, report);
  const llm = auditEvents(root, audit).filter((e) => e.type === "llm_call");
  if (llm.length < 1 || typeof llm[0].detail?.model !== "string") throw new ShowcaseError(`${audit} has no llm_call with a model`);
  return {
    key: o.key,
    pairLabel: o.pairLabel,
    unit: o.unit,
    library: o.library,
    runId: llm[0].runId,
    model: llm[0].detail.model,
    context: String(p.context),
    verdict: String(p.verdict),
    replayed: num(p.counts?.replayed, `${report} counts.replayed`),
    real: num(p.counts?.real, `${report} counts.real`),
    generated: num(p.counts?.generated, `${report} counts.generated`),
    divergences: num(p.divergenceCount, `${report} divergenceCount`),
    code: codeLines(root, o.codeFile, o.codeFrom, o.codeCount),
    codeFile: o.codeFile,
    cases: pickCases(root, trace, 5, o.origin),
    sources: [report, trace, audit, o.codeFile],
  };
}

export function buildShowcaseData(root: string): ShowcaseData {
  const ev = (p: string): string => `${EVIDENCE}/${p}`;

  // The legacy Go port of isValid that passed its own tests.
  const caughtDir = ev("pairs/ts-go/isValid/legacy-port-caught");
  const caughtReport = one(caughtDir, root, ".parity.json");
  const caughtAudit = `${caughtDir}/gate-run/audit.jsonl`;
  const legacy = ev("run-mxendsfx-d594f5/results.json");
  const legacyCode = `${caughtDir}/port/isValid.go`;
  const cr = readJson(root, caughtReport);
  const events = auditEvents(root, caughtAudit);
  const start = events.find((e) => e.type === "run_start");
  const done = events.find((e) => e.type === "run_done");
  if (!start || !done) throw new ShowcaseError(`${caughtAudit} has no run_start or run_done`);
  if (cr.verdict !== "failed") throw new ShowcaseError(`${caughtReport} verdict is ${cr.verdict}, not failed`);
  const divs = (cr.divergences ?? []) as Array<{ case: Array<{ t: string; v?: unknown }>; source: any; target: any }>;
  const inputs = divs.map((d) => showValue(d.case[0]));
  const ex = divs.find((d) => d.case[0]?.v === "1e21");
  if (!ex) throw new ShowcaseError(`${caughtReport} has no Divergence for input 1e21`);
  const lr = readJson(root, legacy);
  const testLog = String(lr.verdict?.testLog ?? "")
    .split("\n")
    .filter((l) => /^\s*--- PASS|^PASS$|^ok\s/.test(l))
    .map((l) => l.replace(/\t/g, "  "));
  if (testLog.length === 0) throw new ShowcaseError(`${legacy} verdict.testLog has no PASS lines`);

  // The step-5 port of isValid that reached parity.
  const isDir = ev("pairs/ts-go/isValid");
  const gateReport = one(`${isDir}/gate-run`, root, ".parity.json");
  const portReport = one(`${isDir}/port-run`, root, ".parity.json");
  const gateAudit = `${isDir}/gate-run/audit.jsonl`;
  const portAudit = `${isDir}/port-run/audit.jsonl`;
  const gr = readJson(root, gateReport);
  const pr = readJson(root, portReport);
  const portLlm = auditEvents(root, portAudit).filter((e) => e.type === "llm_call");
  if (portLlm.length < 1) throw new ShowcaseError(`${portAudit} has no llm_call`);
  const gateRun = auditEvents(root, gateAudit).find((e) => e.type === "run_start");
  if (!gateRun) throw new ShowcaseError(`${gateAudit} has no run_start`);
  const isCode = `${isDir}/port/isvalid.go`;
  const isValid = {
    key: "ts-go",
    pairLabel: "TypeScript to Go",
    unit: "isValid",
    library: "date-fns",
    runId: gateRun.runId,
    model: String(portLlm[0].detail.model),
    context: String(pr.context),
    verdict: String(gr.verdict),
    reason: String(gr.reason),
    replayed: num(gr.counts?.replayed, `${gateReport} counts.replayed`),
    real: num(gr.counts?.real, `${gateReport} counts.real`),
    generated: num(gr.counts?.generated, `${gateReport} counts.generated`),
    divergences: num(gr.divergenceCount, `${gateReport} divergenceCount`),
    code: codeLines(root, isCode, /case float64:/, 2),
    codeFile: isCode,
    cases: [],
    sources: [gateReport, portReport, gateAudit, portAudit, isCode],
    inputTokens: num(portLlm[0].detail.inputTokens, `${portAudit} inputTokens`),
    outputTokens: num(portLlm[0].detail.outputTokens, `${portAudit} outputTokens`),
    llmCalls: portLlm.length,
    portRunId: portLlm[0].runId,
    portReplayed: num(pr.counts?.replayed, `${portReport} counts.replayed`),
  };

  const pairs = [
    pairCase(root, {
      key: "py-go", pairLabel: "Python to Go", unit: "dasherize", library: "inflection",
      dir: ev("pairs/py-go/dasherize"), codeFile: ev("pairs/py-go/dasherize/port/dasherize.go"), codeFrom: /^\/\/ Dasherize/, codeCount: 4,
    }),
    pairCase(root, {
      key: "js-ts", pairLabel: "JavaScript to TypeScript", unit: "escapeHtml", library: "escape-html",
      dir: ev("pairs/js-ts/escapeHtml"), codeFile: ev("pairs/js-ts/escapeHtml/port/index.ts"), codeFrom: /switch \(str\.charCodeAt/, codeCount: 7, origin: "real",
    }),
    pairCase(root, {
      key: "py-ts", pairLabel: "Python to TypeScript", unit: "humanize", library: "inflection",
      dir: ev("pairs/py-ts/humanize"), codeFile: ev("pairs/py-ts/humanize/port/inflection/__init__.ts"), codeFrom: /^export function humanize/, codeCount: 7,
    }),
  ];

  const tn = ev("bench/table-numbers.json");
  const tableMd = ev("bench/benchmark-table.md");
  const t = readJson(root, tn).numbers ?? {};
  const b = (id: string): number => num(t[id.replace(/\./g, "_")]?.value, `${tn} ${id}`);
  const agent = /Agent (codex \d+(?:\.\d+)*)/i.exec(readText(root, tableMd))?.[1];
  if (!agent) throw new ShowcaseError(`${tableMd} names no Codex version`);
  const bench = {
    iteration: b("benchmark.both.total.iteration"),
    n: b("benchmark.toolkit.total.n"),
    toolkitParity: b("benchmark.toolkit.total.parity-count"),
    baselineParity: b("benchmark.baseline.total.parity-count"),
    toolkitEscaped: b("benchmark.toolkit.total.escaped-divergences"),
    baselineEscaped: b("benchmark.baseline.total.escaped-divergences"),
    agent: agent.replace(/^codex/i, "Codex"),
    sources: [tn, tableMd],
  };
  if (b("benchmark.baseline.total.n") !== bench.n) throw new ShowcaseError(`${tn}: the two arms have different N`);

  return {
    caught: {
      runId: start.runId,
      command: String(start.detail?.command),
      pair: String(start.detail?.pair),
      unit: String(start.detail?.unit),
      exitCode: num(done.detail?.exitCode, `${caughtAudit} run_done exitCode`),
      verdict: String(cr.verdict),
      reason: String(cr.reason),
      replayed: num(cr.counts?.replayed, `${caughtReport} counts.replayed`),
      divergences: num(cr.divergenceCount, `${caughtReport} divergenceCount`),
      inputs,
      example: { input: showValue(ex.case[0]), source: showValue(ex.source.value), target: showValue(ex.target.value) },
      testsPassed: num(lr.verdict?.testsPassed, `${legacy} verdict.testsPassed`),
      testsTotal: num(lr.verdict?.testsTotal, `${legacy} verdict.testsTotal`),
      testLog,
      code: codeLines(root, legacyCode, /case float64:/, 2),
      sources: [caughtReport, caughtAudit, legacy, legacyCode],
    },
    isValid,
    pairs,
    bench,
  };
}

// ---------------------------------------------------------------------------
// HTML

const esc = (s: string): string => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function fontCss(root: string): string {
  const url = (f: string): string => pathToFileURL(join(resolve(root), "site", "fonts", f)).href;
  return `
  @font-face { font-family: "Inter"; src: url("${url("inter-latin-var.woff2")}") format("woff2"); font-weight: 100 900; }
  @font-face { font-family: "JetBrains Mono"; src: url("${url("jetbrains-mono-latin-var.woff2")}") format("woff2"); font-weight: 100 800; }`;
}

/** Soft wallpaper gradients in the Twinport palette (pink #ff80d9, purple #bb9cff, calm blues). */
const WALLPAPERS: Record<string, string> = {
  hero: "radial-gradient(60% 80% at 8% 10%, #ffb3e9 0%, rgba(255,179,233,0) 70%), radial-gradient(55% 70% at 92% 18%, #c9b5ff 0%, rgba(201,181,255,0) 70%), radial-gradient(70% 80% at 60% 100%, #a9cfff 0%, rgba(169,207,255,0) 70%), linear-gradient(135deg, #ffd9f3 0%, #e6dcff 50%, #d4e7ff 100%)",
  caught: "radial-gradient(60% 90% at 0% 0%, #ff9fe0 0%, rgba(255,159,224,0) 70%), radial-gradient(60% 80% at 100% 100%, #bb9cff 0%, rgba(187,156,255,0) 70%), linear-gradient(135deg, #ffd3ef 0%, #f1dcff 60%, #e4dcff 100%)",
  isValid: "radial-gradient(60% 90% at 100% 0%, #bb9cff 0%, rgba(187,156,255,0) 70%), radial-gradient(70% 80% at 0% 100%, #9cc8ff 0%, rgba(156,200,255,0) 70%), linear-gradient(135deg, #e7dcff 0%, #dbe6ff 55%, #d2ecff 100%)",
  "py-go": "radial-gradient(60% 90% at 0% 100%, #8fd3ff 0%, rgba(143,211,255,0) 70%), radial-gradient(60% 80% at 100% 0%, #c4b0ff 0%, rgba(196,176,255,0) 70%), linear-gradient(135deg, #d6f0ff 0%, #dfe5ff 60%, #e9ddff 100%)",
  "js-ts": "radial-gradient(60% 90% at 100% 100%, #ff9fe0 0%, rgba(255,159,224,0) 70%), radial-gradient(60% 80% at 0% 0%, #a8c8ff 0%, rgba(168,200,255,0) 70%), linear-gradient(135deg, #dde8ff 0%, #ecdfff 55%, #ffdcf2 100%)",
  "py-ts": "radial-gradient(60% 90% at 0% 0%, #c0aaff 0%, rgba(192,170,255,0) 70%), radial-gradient(60% 80% at 100% 100%, #8fd0ff 0%, rgba(143,208,255,0) 70%), linear-gradient(135deg, #eadfff 0%, #dde6ff 55%, #d3efff 100%)",
  bench: "radial-gradient(60% 90% at 0% 0%, #ffb0e6 0%, rgba(255,176,230,0) 70%), radial-gradient(60% 90% at 100% 100%, #9cc4ff 0%, rgba(156,196,255,0) 70%), linear-gradient(135deg, #ffdcf2 0%, #e8deff 50%, #d6e8ff 100%)",
};

function pageCss(root: string, wallpaper: string): string {
  return `${fontCss(root)}
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 100%; height: 100%; }
  body { background: ${wallpaper}; font-family: "Inter", system-ui, sans-serif; color: #ecebf3; -webkit-font-smoothing: antialiased; overflow: hidden; }
  .stage { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; gap: 22px; padding: 26px 30px; }
  .win { flex: none; background: #16151c; border-radius: 14px; border: 1px solid rgba(255,255,255,0.09); box-shadow: 0 24px 60px rgba(40,24,70,0.30), 0 4px 14px rgba(40,24,70,0.18); overflow: hidden; display: flex; flex-direction: column; }
  .bar { height: 34px; flex: none; display: flex; align-items: center; padding: 0 14px; background: #1e1c26; border-bottom: 1px solid rgba(255,255,255,0.06); position: relative; }
  .dots { display: flex; gap: 7px; }
  .dots i { width: 11px; height: 11px; border-radius: 50%; display: block; }
  .dots i:nth-child(1) { background: #ff5f57; } .dots i:nth-child(2) { background: #febc2e; } .dots i:nth-child(3) { background: #28c840; }
  .bar .title { position: absolute; left: 70px; right: 70px; text-align: center; font-size: 12.5px; font-weight: 600; color: #a9a6b8; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .body { padding: 16px 18px; display: flex; flex-direction: column; gap: 11px; }
  .user { align-self: flex-end; max-width: 90%; background: #2b2836; border: 1px solid rgba(255,255,255,0.06); color: #f3f1fa; padding: 9px 12px; border-radius: 12px 12px 4px 12px; font-size: 13.5px; line-height: 1.45; }
  .who { font-size: 11px; font-weight: 700; color: #8d8a9c; letter-spacing: 0.04em; text-transform: uppercase; display: flex; align-items: center; gap: 8px; }
  .agent { font-size: 13.5px; line-height: 1.5; color: #dedce8; }
  .agent p + p { margin-top: 7px; }
  code, .mono { font-family: "JetBrains Mono", ui-monospace, monospace; }
  .agent code { font-size: 12px; background: #24222e; border-radius: 5px; padding: 1px 5px; color: #ffc2ee; }
  pre.code { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; line-height: 1.55; background: #0f0e14; border: 1px solid rgba(255,255,255,0.07); border-radius: 9px; padding: 10px 12px; color: #d7d4e4; white-space: pre-wrap; word-break: break-word; }
  .pills { display: flex; flex-wrap: wrap; gap: 7px; align-items: center; }
  .pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 9px; border-radius: 999px; font-size: 10.5px; font-weight: 700; letter-spacing: 0.07em; text-transform: uppercase; line-height: 1; white-space: nowrap; }
  .pill.tw { background: linear-gradient(90deg, #ff80d9, #bb9cff); color: #16151c; }
  .pill.ok { background: rgba(61,220,151,0.16); color: #5ff0ad; border: 1px solid rgba(61,220,151,0.35); }
  .pill.ev { background: rgba(120,170,255,0.14); color: #9cc2ff; border: 1px solid rgba(120,170,255,0.32); }
  .pill.bad { background: rgba(255,107,139,0.15); color: #ff8fab; border: 1px solid rgba(255,107,139,0.38); }
  .pill .dot { width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
  .note { font-size: 11px; color: #8d8a9c; }
  .term { font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11.5px; line-height: 1.6; color: #d7d4e4; white-space: pre-wrap; word-break: break-word; }
  .term .p { color: #ff80d9; } .term .dim { color: #7d7a8e; } .term .k { color: #9cc2ff; }
  .term .bad { color: #ff8fab; font-weight: 700; } .term .ok { color: #5ff0ad; font-weight: 700; } .term .v { color: #ffd27a; }
  table.cases { width: 100%; border-collapse: collapse; font-family: "JetBrains Mono", ui-monospace, monospace; font-size: 11px; table-layout: fixed; }
  table.cases th { text-align: left; font-family: "Inter", sans-serif; font-size: 10px; font-weight: 700; letter-spacing: 0.06em; text-transform: uppercase; color: #8d8a9c; padding: 0 8px 5px 0; }
  table.cases td { padding: 3px 8px 3px 0; border-top: 1px solid rgba(255,255,255,0.06); color: #d7d4e4; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  table.cases td.good { color: #5ff0ad; } table.cases td.bad { color: #ff8fab; }
  .stat { display: flex; gap: 10px; }
  .stat div { flex: 1; background: #1f1d28; border: 1px solid rgba(255,255,255,0.06); border-radius: 10px; padding: 8px 11px; }
  .stat b { display: block; font-size: 21px; font-weight: 750; color: #f6f4ff; letter-spacing: -0.01em; }
  .stat span { font-size: 11px; color: #9a97aa; }
  .stat b.good { color: #5ff0ad; } .stat b.badn { color: #ff8fab; }
  `;
}

const win = (title: string, body: string, width: number, extra = ""): string =>
  `<div class="win" style="width: ${width}px;${extra}"><div class="bar"><div class="dots"><i></i><i></i><i></i></div><div class="title">${esc(title)}</div></div><div class="body">${body}</div></div>`;

const page = (root: string, wallpaper: string, inner: string): string =>
  `<!doctype html><html><head><meta charset="utf-8"><style>${pageCss(root, WALLPAPERS[wallpaper] ?? WALLPAPERS.hero)}</style></head><body><div class="stage">${inner}</div></body></html>`;

const pill = (cls: string, text: string, dot = false): string => `<span class="pill ${cls}">${dot ? '<span class="dot"></span>' : ""}${esc(text)}</span>`;
const code = (s: string): string => `<code>${esc(s)}</code>`;

function chat(user: string, answer: string[], extra: string, pills: string): string {
  return [
    `<div class="user">${esc(user)}</div>`,
    `<div class="who">${pill("tw", "Twinport")}<span>Agent</span></div>`,
    `<div class="agent">${answer.map((p) => `<p>${p}</p>`).join("")}</div>`,
    extra,
    `<div class="pills">${pills}</div>`,
  ].join("");
}

function gateLines(cmd: string, lines: Array<[string, string, string?]>): string {
  const rows = lines.map(([k, v, cls]) => (k === "" ? v : `<span class="k">${esc(k)}:</span> <span class="${cls ?? ""}">${esc(v)}</span>`));
  return `<div class="term"><span class="p">$</span> ${esc(cmd)}\n\n${rows.join("\n")}</div>`;
}

export function logoHtml(root: string): string {
  const svg = readText(root, "site/assets/logo-dark.svg")
    .replace(/width="40" height="40"/, 'width="132" height="132"')
    .replace(/<title[^>]*>[\s\S]*?<\/title>/, "");
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html, body { background: transparent; width: 240px; height: 240px; overflow: hidden; }
  .tile { position: absolute; inset: 8px; border-radius: 52px; display: flex; align-items: center; justify-content: center;
    background: radial-gradient(70% 70% at 22% 18%, rgba(255,128,217,0.34) 0%, rgba(255,128,217,0) 70%),
                radial-gradient(70% 70% at 82% 86%, rgba(187,156,255,0.36) 0%, rgba(187,156,255,0) 70%), #16151c;
    box-shadow: inset 0 0 0 1.5px rgba(255,255,255,0.10); }
  </style></head><body><div class="tile">${svg}</div></body></html>`;
}

export function heroHtml(root: string, d: ShowcaseData): string {
  const c = d.caught;
  const answer = [
    `Twinport blocked this port. It passes ${c.testsPassed} of ${c.testsTotal} of its own Go tests, but ${c.divergences} of the ${c.replayed} replayed cases give a different answer.`,
    `For ${code(c.example.input)} the TypeScript original returns ${code(c.example.source)} and the Go port returns ${code(c.example.target)}. For floats, the port only rejects NaN and infinity:`,
  ];
  const left = win(
    "Your coding agent",
    chat(
      "Port isValid from date-fns to Go, and check the port with Twinport.",
      answer,
      `<pre class="code">${esc(c.code.join("\n"))}</pre>`,
      `${pill("bad", "Caught", true)}${pill("ok", "Evidence", true)}<span class="note">parity report, ${c.replayed} cases</span>`,
    ),
    452,
  );
  const right = win(
    "Twinport",
    gateLines(`twinport ${c.command} --pair "${c.pair}" --unit "${c.unit}" --port-dir port --approve`, [
      ["", '<span class="dim">Replaying recorded and fuzzed cases...</span>'],
      ["", ""],
      ["unit", c.unit],
      ["verdict", c.verdict, "bad"],
      ["reason", c.reason],
      ["divergences", String(c.divergences), "bad"],
      ["", ""],
      ["", `<span class="dim">first divergence with input</span> <span class="v">${esc(c.example.input)}</span>`],
      ["source", `return ${c.example.source}`, "ok"],
      ["target", `return ${c.example.target}`, "bad"],
      ["", ""],
      ["", `<span class="dim">exit code ${c.exitCode}: the port does not land</span>`],
    ]),
    470,
    " margin-top: 36px;",
  );
  return page(root, "hero", left + right);
}

export function caughtHtml(root: string, d: ShowcaseData): string {
  const c = d.caught;
  if (c.inputs.length === 0) throw new ShowcaseError("caught: no diverging inputs");
  const report = JSON.parse(readText(root, c.sources[0])) as { divergences: Array<{ source: any; target: any }> };
  const pairs = report.divergences.map((x) => [showValue(x.source.value), showValue(x.target.value)]);
  const short = (l: string): string => l.replace(/^(\s*)--- PASS: TestIsValid\//, "$1PASS ").replace(/ \(0\.00s\)$/, "");
  const left = win(
    "go test",
    `<div class="term">${c.testLog.map((l) => esc(short(l)).replace(/^(\s*)(PASS|ok)\b/, '$1<span class="ok">$2</span>').replace(/--- PASS/, '--- <span class="ok">PASS</span>')).join("\n")}</div>
     <div class="stat"><div><b class="good">${c.testsPassed}/${c.testsTotal}</b><span>of its own Go tests passed</span></div></div>
     <div class="pills">${pill("ok", "Checked", true)}<span class="note">the tests written with the port</span></div>`,
    330,
  );
  const rows = c.inputs.map((input, i) => `<tr><td>${esc(input)}</td><td class="good">${esc(pairs[i][0])}</td><td class="bad">${esc(pairs[i][1])}</td></tr>`).join("");
  const right = win(
    "Twinport gate",
    `<div class="stat"><div><b>${c.replayed}</b><span>cases replayed</span></div><div><b class="badn">${c.divergences}</b><span>divergences</span></div></div>
     <table class="cases"><colgroup><col style="width:62%"><col style="width:19%"><col style="width:19%"></colgroup><tr><th>input</th><th>original</th><th>port</th></tr>${rows}</table>
     <div class="pills">${pill("bad", "Caught", true)}${pill("ev", "Evidence", true)}<span class="note">run ${esc(c.runId)}</span></div>`,
    384,
  );
  return page(root, "caught", left + right);
}

export function isValidHtml(root: string, d: ShowcaseData): string {
  const v = d.isValid;
  const left = win(
    "Your coding agent",
    chat(
      `Port isValid to Go with Twinport, using ${v.model}.`,
      [
        `Done in ${v.llmCalls} LLM call. Twinport replayed ${v.replayed} cases against the new port and found ${v.divergences} divergences, so the verdict is ${code(v.verdict)}.`,
        "This port rejects timestamps outside the JavaScript date range, like the original:",
      ],
      `<pre class="code">${esc(v.code.join("\n"))}</pre>`,
      `${pill("ok", "Checked", true)}${pill("ev", "Evidence", true)}`,
    ),
    400,
  );
  const right = win(
    "Twinport",
    gateLines(`twinport gate --pair "typescript->go" --unit isValid --port-dir port --approve`, [
      ["", '<span class="dim">Replaying recorded and fuzzed cases...</span>'],
      ["", ""],
      ["verdict", v.verdict, "ok"],
      ["reason", v.reason],
      ["divergences", String(v.divergences), "ok"],
      ["", ""],
      ["", `<span class="dim">${v.real} real inputs, ${v.generated} generated</span>`],
      ["", `<span class="dim">port by ${esc(v.model)}: ${v.llmCalls} LLM call, ${v.inputTokens} input and ${v.outputTokens} output tokens</span>`],
      ["", `<span class="dim">run ${esc(v.runId)}</span>`],
    ]),
    318,
  );
  return page(root, "isValid", left + right);
}

export function pairHtml(root: string, p: PairCase): string {
  const target = p.pairLabel.split(" to ")[1];
  const left = win(
    "Your coding agent",
    chat(
      `Port ${p.unit} from ${p.library} to ${target} with Twinport.`,
      [`Twinport replayed ${p.replayed} cases against the ${target} port: ${p.divergences} divergences, verdict ${code(p.verdict)}. The first attempt passed, with no hand edits.`],
      `<div class="stat"><div><b>${p.replayed}</b><span>cases replayed</span></div><div><b class="good">${p.divergences}</b><span>divergences</span></div></div>`,
      `${pill("ok", "Checked", true)}${pill("ev", "Evidence", true)}`,
    ),
    300,
  );
  const rows = p.cases.map((c) => `<tr><td>${esc(c.input)}</td><td>${esc(c.output)}</td></tr>`).join("");
  const file = p.codeFile.split("/").slice(-2).join("/");
  const right = win(
    `Twinport: ${p.pairLabel}`,
    `<div class="note mono">${esc(file)}</div>
     <pre class="code">${esc(p.code.join("\n"))}</pre>
     <table class="cases"><colgroup><col style="width:50%"><col style="width:50%"></colgroup><tr><th>recorded input</th><th>original answer</th></tr>${rows}</table>
     <div class="pills">${pill("tw", "Twinport")}<span class="note">the port gave the same answer in all ${p.replayed} cases${p.real > 0 ? `, ${p.real} of them from the library's tests` : ""}</span></div>`,
    430,
  );
  return page(root, p.key, left + right);
}

export function benchHtml(root: string, d: ShowcaseData): string {
  const b = d.bench;
  const max = Math.max(b.toolkitEscaped, b.baselineEscaped);
  const bar = (label: string, value: number, of: number, text: string, color: string): string =>
    `<div><div style="display:flex;justify-content:space-between;font-size:12.5px;color:#cfcbe0;margin-bottom:5px"><span>${esc(label)}</span><span class="mono" style="color:#f6f4ff;font-weight:700">${esc(text)}</span></div>
     <div style="height:14px;border-radius:7px;background:#25232f;overflow:hidden"><div style="height:100%;width:${((value / of) * 100).toFixed(2)}%;background:${color};border-radius:7px"></div></div></div>`;
  const pink = "linear-gradient(90deg,#ff80d9,#bb9cff)";
  const grey = "#6f6b82";
  const h = (t: string): string => `<div style="margin-top:4px;font-size:14px;font-weight:700;color:#f3f1fa">${esc(t)}</div>`;
  const body = `
    <div class="who">${pill("tw", "Benchmark")}<span>Iteration ${b.iteration}, ${b.n} held-out tasks, one run per task in each arm</span></div>
    ${h("Runs that reached parity (higher is better)")}
    ${bar(`${b.agent} with Twinport`, b.toolkitParity, b.n, `${b.toolkitParity}/${b.n}`, pink)}
    ${bar(`${b.agent} alone`, b.baselineParity, b.n, `${b.baselineParity}/${b.n}`, grey)}
    ${h("Held-out cases the final ports still got wrong (lower is better)")}
    ${bar(`${b.agent} with Twinport`, b.toolkitEscaped, max, String(b.toolkitEscaped), pink)}
    ${bar(`${b.agent} alone`, b.baselineEscaped, max, String(b.baselineEscaped), grey)}
    <div class="pills" style="margin-top:4px">${pill("ok", "Checked", true)}${pill("ev", "Evidence", true)}<span class="note">scored on held-out cases that neither run saw</span></div>`;
  return page(root, "bench", win("Twinport benchmark", body, 620));
}

export interface ShowcaseJob {
  html: string;
  out: string;
  width: number;
  height: number;
  transparent?: boolean;
}

export function showcaseJobs(root: string, d: ShowcaseData): ShowcaseJob[] {
  const a = (name: string): string => `${README_ASSETS}/${name}.png`;
  return [
    { html: logoHtml(root), out: a("logo"), width: 240, height: 240, transparent: true },
    { html: heroHtml(root, d), out: a("hero"), width: 1000, height: 470 },
    { html: caughtHtml(root, d), out: a("caught"), width: 800, height: 480 },
    { html: isValidHtml(root, d), out: a("isvalid-parity"), width: 800, height: 480 },
    ...d.pairs.map((p) => ({ html: pairHtml(root, p), out: a(`${p.key}-${p.unit.toLowerCase()}`), width: 800, height: 480 })),
    { html: benchHtml(root, d), out: a("benchmark"), width: 800, height: 480 },
  ];
}
