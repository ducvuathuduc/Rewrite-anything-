// Evidence loader for the Behaviour Graph: every Parity_Report under
// docs/evidence (all pairs: ts->go, py->go, js->ts, py->ts), the Trace_File,
// Audit_Log, Cost_Ledger and generated port next to it, plus the extra
// reports listed in graph/data/extra-evidence.json (the year-0001
// counterexample from docs/rewe-research). Pure file reading; no network.
//
// Layouts handled:
//   pairs/<pair>/<unit>/<attempt>/{*.parity.json, *.trace, audit.jsonl | gate-run/audit.jsonl, port/, changes.patch, cost-ledger.json}
//   demo-video/<runId>/{audit.jsonl, output/{reports,traces,port,patches/*/changes.patch,cost-ledger.json}}
//   <runId>/{audit.jsonl, *.parity.json, cost-ledger.json}

import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import type { CallGraphFile } from "./callgraph.js";
import { type WireValue, caseClass, showObservation } from "./value-class.js";

export const sha16 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex").slice(0, 16);
const posix = (p: string) => p.split(sep).join("/");

export interface RunRec {
  id: string;
  /** Function key `<repo>:<unit>`. */
  fn: string;
  unit: string;
  repo: string;
  pair: string;
  verdict: string;
  failingCheck: string;
  reason: string;
  replayed: number;
  divergenceCount: number;
  seed: number;
  traceDigest: string;
  context: string;
  /** ISO-8601 UTC, "" when unknown. */
  ts: string;
  /** Report path relative to the repository root. */
  report: string;
  trace: string;
  port: string;
  llmInputTokens: number;
  llmOutputTokens: number;
  costUsd: string;
  /** Bytes of the raw evidence an agent would otherwise read for this run (report JSON + trace). */
  rawBytes: number;
  source: string;
}

export interface PortRec {
  id: string;
  fn: string;
  pair: string;
  lang: string;
  /** Where the code was read, relative to the repository root ("" when not recorded). */
  path: string;
  loc: number;
  code: string;
  recorded: boolean;
}

export interface CaseRec {
  id: string;
  fn: string;
  pair: string;
  origin: string;
  zone: string;
  locale: string;
  args: string;
  argsShow: string;
  valueClass: string;
  observed: string;
}

export interface DivergenceRec {
  id: string;
  run: string;
  case: string;
  fn: string;
  pair: string;
  kind: string;
  zone: string;
  locale: string;
  valueClass: string;
  args: string;
  argsShow: string;
  source: string;
  target: string;
  text: string;
}

export interface Evidence {
  runs: RunRec[];
  ports: PortRec[];
  cases: CaseRec[];
  divergences: DivergenceRec[];
}

export interface ExtraEvidence {
  report: string;
  runId: string;
  ts?: string;
  port?: string;
  source: string;
  note?: string;
}

interface ParityReportLike {
  unit: string;
  pair: string;
  verdict: string;
  failingCheck?: string;
  reason?: string;
  counts?: { replayed?: number };
  divergenceCount?: number;
  seed?: number;
  traceDigest?: string;
  context?: string;
  divergences?: { case: WireValue[]; origin?: string; zone?: string; locale?: string; kind: string; source?: never; target?: never }[];
}

const TARGET_LANG: Record<string, string> = { go: "go", typescript: "typescript", python: "python", javascript: "javascript" };
const EXT: Record<string, string[]> = { go: [".go"], typescript: [".ts"], python: [".py"], javascript: [".js"] };

export function targetLang(pair: string): string {
  return TARGET_LANG[pair.split("->")[1] ?? ""] ?? pair.split("->")[1] ?? "unknown";
}

/** `cli-20261209-103525-9968ae` -> 2026-12-09T10:35:25Z (run ids are stamped in UTC). */
function tsFromRunId(id: string): string {
  const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})/.exec(id);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : "";
}

function readJson<T>(p: string): T | undefined {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return undefined;
  }
}

function firstAudit(dir: string): { runId?: string; ts?: string } {
  for (const p of [join(dir, "audit.jsonl"), join(dir, "gate-run", "audit.jsonl")]) {
    if (!existsSync(p)) continue;
    const line = readFileSync(p, "utf8").split("\n")[0];
    try {
      return JSON.parse(line) as { runId?: string };
    } catch {
      /* ignore */
    }
  }
  return {};
}

function filesWithExt(dir: string, exts: string[]): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir)
    .filter((f) => exts.some((e) => f.endsWith(e)))
    .sort()
    .map((f) => join(dir, f));
}

/** New-file contents from a unified diff, by path, for files with one of `exts`. */
export function patchFiles(patch: string, exts: string[]): Record<string, string> {
  const out: Record<string, string> = {};
  let cur: string | undefined;
  for (const line of patch.split("\n")) {
    const m = /^\+\+\+ b\/(.+)$/.exec(line);
    if (m) {
      cur = exts.some((e) => m[1].endsWith(e)) ? m[1] : undefined;
      if (cur) out[cur] = "";
      continue;
    }
    if (line.startsWith("diff --git")) cur = undefined;
    if (cur && line.startsWith("+")) out[cur] += `${line.slice(1)}\n`;
  }
  return out;
}

/** The port code of a run: `<dir>/port/*`, else the new files of `changes.patch`. */
function portCode(runDir: string, lang: string): { code: string; path: string } | undefined {
  const exts = EXT[lang] ?? [`.${lang}`];
  for (const pd of [join(runDir, "port"), join(runDir, "output", "port")]) {
    const files = filesWithExt(pd, exts);
    if (files.length > 0) return { code: files.map((f) => `// file: ${basename(f)}\n${readFileSync(f, "utf8")}`).join("\n"), path: pd };
  }
  const patches = [join(runDir, "changes.patch")];
  const pdir = join(runDir, "output", "patches");
  if (existsSync(pdir)) for (const d of readdirSync(pdir).sort()) patches.push(join(pdir, d, "changes.patch"));
  for (const p of patches) {
    if (!existsSync(p)) continue;
    const files = patchFiles(readFileSync(p, "utf8"), exts);
    const names = Object.keys(files).sort();
    if (names.length > 0) return { code: names.map((n) => `// file: ${n}\n${files[n]}`).join("\n"), path: p };
  }
  return undefined;
}

function findParityReports(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else if (e.endsWith(".parity.json")) out.push(p);
    }
  };
  if (existsSync(dir)) walk(dir);
  return out;
}

/** `Repository: https://github.com/<owner>/<name> at commit `<sha>`` lines of the evidence READMEs: commit -> repo name. */
export function readmeRepos(evidenceDir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (d: string, depth: number) => {
    if (depth > 4 || !existsSync(d)) return;
    for (const e of readdirSync(d).sort()) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p, depth + 1);
      else if (e === "README.md") {
        for (const m of readFileSync(p, "utf8").matchAll(/Repository: https:\/\/github\.com\/[^/\s]+\/([^\s/]+?) at commit `([0-9a-f]{40})`/g)) out.set(m[2], m[1].replace(/\.js$/, ""));
      }
    }
  };
  walk(evidenceDir, 0);
  return out;
}

/** Maps a Unit id to its repository: the trace commit (call graphs, then evidence READMEs), then a unique unit match. */
export function repoResolver(graphs: readonly CallGraphFile[], readmes: ReadonlyMap<string, string> = new Map()): (unit: string, commit?: string) => string | undefined {
  return (unit, commit) => {
    if (commit) {
      const g = graphs.find((x) => x.commit === commit);
      if (g) return g.repo;
      const r = readmes.get(commit);
      if (r) return r;
    }
    const hits = graphs.filter((g) => g.functions.some((f) => f.unit === unit));
    if (hits.length === 1) return hits[0].repo;
    return commit ? `commit-${commit.slice(0, 7)}` : undefined;
  };
}

/** Loads all evidence under `evidenceDir` plus `extras` (paths relative to `repoRoot`). Deterministic order. */
export function loadEvidence(repoRoot: string, evidenceDir: string, graphs: readonly CallGraphFile[], extras: readonly ExtraEvidence[] = []): Evidence {
  const repoOf = repoResolver(graphs, readmeRepos(evidenceDir));
  const pendingRepo: string[] = [];
  const runs = new Map<string, RunRec>();
  const ports = new Map<string, PortRec>();
  const cases = new Map<string, CaseRec>();
  const divergences = new Map<string, DivergenceRec>();
  const rel = (p: string) => posix(relative(repoRoot, p));

  const ingestReport = (reportPath: string, opts: { runId?: string; ts?: string; portDir?: string; source: string }) => {
    const rep = readJson<ParityReportLike>(reportPath);
    if (!rep || typeof rep.unit !== "string" || typeof rep.pair !== "string") return;
    let runDir = dirname(reportPath);
    if (basename(runDir) === "reports" && basename(dirname(runDir)) === "output") runDir = dirname(dirname(runDir));
    const audit = firstAudit(runDir);
    const ledger = readJson<{ runId?: string; run?: { llmInputTokens?: number; llmOutputTokens?: number; costUsd?: string }; units?: { llmInputTokens?: number; llmOutputTokens?: number; costUsd?: string }[] }>(
      [join(runDir, "cost-ledger.json"), join(runDir, "output", "cost-ledger.json")].find(existsSync) ?? "",
    );
    const dirId = /^cli-\d{8}-\d{6}-[0-9a-f]+$/.test(basename(runDir)) ? basename(runDir) : undefined;
    const runId = opts.runId ?? audit.runId ?? dirId ?? ledger?.runId ?? `run-${sha16(rel(reportPath))}`;
    if (runs.has(runId)) return;
    // Trace next to the report (pairs layout) or under output/traces (demo-video layout).
    const stem = basename(reportPath).replace(/\.parity\.json$/, "");
    const tracePath = [join(dirname(reportPath), `${stem}.trace`), join(runDir, "output", "traces", `${stem}.trace`), join(runDir, `${stem}.trace`)].find(existsSync);
    const traceText = tracePath ? readFileSync(tracePath, "utf8") : "";
    const header = traceText ? readJson0<{ commit?: string }>(traceText.split("\n")[0]) : undefined;
    const resolved = repoOf(rep.unit, header?.commit);
    const repo = resolved ?? "unknown";
    if (resolved === undefined) pendingRepo.push(runId);
    const fn = `${repo}:${rep.unit}`;
    const lang = targetLang(rep.pair);
    const pc = portCode(opts.portDir ?? runDir, lang);
    let portId: string;
    if (pc) {
      portId = `${lang}:${sha16(pc.code)}`;
      if (!ports.has(portId)) ports.set(portId, { id: portId, fn, pair: rep.pair, lang, path: rel(pc.path), loc: pc.code.split("\n").length, code: pc.code, recorded: true });
    } else {
      portId = `${lang}:unrecorded:${runId}`;
      ports.set(portId, { id: portId, fn, pair: rep.pair, lang, path: "", loc: 0, code: "", recorded: false });
    }
    const unitTotal = ledger?.units?.[0] ?? ledger?.run;
    runs.set(runId, {
      id: runId,
      fn,
      unit: rep.unit,
      repo,
      pair: rep.pair,
      verdict: rep.verdict,
      failingCheck: rep.failingCheck ?? "",
      reason: rep.reason ?? "",
      replayed: rep.counts?.replayed ?? 0,
      divergenceCount: rep.divergenceCount ?? rep.divergences?.length ?? 0,
      seed: rep.seed ?? 0,
      traceDigest: rep.traceDigest ?? "",
      context: rep.context ?? "",
      ts: opts.ts ?? tsFromRunId(runId),
      report: rel(reportPath),
      trace: tracePath ? rel(tracePath) : "",
      port: portId,
      llmInputTokens: unitTotal?.llmInputTokens ?? 0,
      llmOutputTokens: unitTotal?.llmOutputTokens ?? 0,
      costUsd: unitTotal?.costUsd ?? "",
      rawBytes: statSync(reportPath).size + (tracePath ? statSync(tracePath).size : 0),
      source: opts.source,
    });
    const addCase = (args: WireValue[], c: { origin?: string; zone?: string; locale?: string; obs?: unknown }): CaseRec => {
      const argsJson = JSON.stringify(args);
      const id = sha16(`${fn}|${argsJson}|${c.zone ?? ""}|${c.locale ?? ""}`);
      let rec = cases.get(id);
      if (!rec) {
        rec = {
          id,
          fn,
          pair: rep.pair,
          origin: c.origin ?? "",
          zone: c.zone ?? "",
          locale: c.locale ?? "",
          args: argsJson,
          argsShow: args.map((a) => showArg(a)).join(", "),
          valueClass: caseClass(args).id,
          observed: c.obs === undefined ? "" : showObservation(c.obs as never),
        };
        cases.set(id, rec);
      } else if (rec.observed === "" && c.obs !== undefined) rec.observed = showObservation(c.obs as never);
      return rec;
    };
    for (const line of traceText.split("\n").slice(1)) {
      const c = readJson0<{ args: WireValue[]; origin?: string; zone?: string; locale?: string; obs?: unknown }>(line);
      if (c && Array.isArray(c.args)) addCase(c.args, c);
    }
    for (const d of rep.divergences ?? []) {
      const dd = d as unknown as { case: WireValue[]; origin?: string; zone?: string; locale?: string; kind: string; source?: unknown; target?: unknown };
      const c = addCase(dd.case, { origin: dd.origin, zone: dd.zone, locale: dd.locale, obs: dd.source });
      const source = showObservation(dd.source as never);
      const target = showObservation(dd.target as never);
      const id = `${runId}:${c.id}`;
      const name = rep.unit.split("#")[1] ?? rep.unit;
      divergences.set(id, {
        id,
        run: runId,
        case: c.id,
        fn,
        pair: rep.pair,
        kind: dd.kind,
        zone: dd.zone ?? "",
        locale: dd.locale ?? "",
        valueClass: c.valueClass,
        args: c.args,
        argsShow: c.argsShow,
        source,
        target,
        text: `${name} ${rep.pair} ${dd.kind} divergence on ${c.valueClass} input ${c.argsShow}: source ${source}, port ${target}`,
      });
    }
  };

  for (const p of findParityReports(evidenceDir)) ingestReport(p, { source: "docs/evidence" });
  for (const x of extras) {
    const abs = join(repoRoot, x.report);
    if (!existsSync(abs)) continue;
    ingestReport(abs, { runId: x.runId, ...(x.ts ? { ts: x.ts } : {}), ...(x.port ? { portDir: join(repoRoot, x.port) } : {}), source: x.source });
  }
  // A run with no trace (no commit): take the repo of the other runs of the same Unit when they agree on one.
  for (const id of pendingRepo) {
    const r = runs.get(id);
    if (!r) continue;
    const known = new Set([...runs.values()].filter((x) => x.unit === r.unit && x.repo !== "unknown").map((x) => x.repo));
    if (known.size !== 1) continue;
    const repo = [...known][0];
    const oldFn = r.fn;
    r.repo = repo;
    r.fn = `${repo}:${r.unit}`;
    for (const m of [ports, cases, divergences] as Map<string, { fn: string }>[]) for (const v of m.values()) if (v.fn === oldFn) v.fn = r.fn;
  }
  const byId = <T extends { id: string }>(m: Map<string, T>) => [...m.values()].sort((a, b) => a.id.localeCompare(b.id));
  return { runs: byId(runs), ports: byId(ports), cases: byId(cases), divergences: byId(divergences) };
}

function readJson0<T>(line: string): T | undefined {
  if (!line || line.trim() === "") return undefined;
  try {
    return JSON.parse(line) as T;
  } catch {
    return undefined;
  }
}

function showArg(a: WireValue): string {
  if (a.t === "datetime") {
    const ms = Number((a.v as { ms?: string } | undefined)?.ms);
    return Number.isFinite(ms) ? `Date(${new Date(ms).toISOString()})` : "Invalid Date";
  }
  if (a.t === "str") return JSON.stringify(a.v);
  if (a.v === undefined || a.v === null) return a.t;
  return typeof a.v === "object" ? JSON.stringify(a.v) : String(a.v);
}

export function readExtras(path: string): ExtraEvidence[] {
  return existsSync(path) ? (readJson<{ reports: ExtraEvidence[] }>(path)?.reports ?? []) : [];
}
