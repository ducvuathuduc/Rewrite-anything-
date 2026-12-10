// `twinport graph build`: committed call graphs + docs/evidence -> graph/behaviour.rl.
//
// Steps (each timed): read call graphs (graph/data/*.callgraph.json), read
// evidence (docs/evidence/** + graph/data/extra-evidence.json), derive
// Lessons and Fixes, then write a fresh store with batched UNWIND statements.
// Every row list is sorted and every id is content-derived, so two builds
// from the same inputs answer every query identically.

import { existsSync, mkdirSync, renameSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { type CallGraphFile, loadCallGraphs } from "./callgraph.js";
import { embed, EMBED_DIM } from "./embed.js";
import { type Evidence, loadEvidence, readExtras } from "./evidence.js";
import { type CallIndex, type Derived, deriveLessons } from "./lessons.js";
import { SCHEMA_STATEMENTS, SCHEMA_VERSION } from "./schema.js";
import { type Store, openStore, removeStore } from "./store.js";

export interface BuildOptions {
  /** Repository root (holds docs/evidence and graph/data). */
  root: string;
  /** Output store. Default `<root>/graph/behaviour.rl`. */
  store?: string;
  evidenceDir?: string;
  dataDir?: string;
}

export interface BuildResult {
  store: string;
  bytes: number;
  nodes: Record<string, number>;
  relationships: Record<string, number>;
  lessons: number;
  fixes: number;
  timingsMs: { callgraph: number; evidence: number; derive: number; write: number; total: number };
}

export interface GraphInputs {
  graphs: CallGraphFile[];
  evidence: Evidence;
  index: CallIndex;
  derived: Derived;
}

const rows = <T>(xs: T[]) => ({ rows: xs as unknown[] });

export function callIndex(graphs: readonly CallGraphFile[]): CallIndex {
  const callees = new Map<string, string[]>();
  const names = new Map<string, string>();
  for (const g of graphs) {
    for (const f of g.functions) names.set(`${g.repo}:${f.unit}`, f.name);
    for (const [a, b] of g.calls) {
      const k = `${g.repo}:${a}`;
      callees.set(k, [...(callees.get(k) ?? []), `${g.repo}:${b}`]);
    }
  }
  return { callees, names };
}

/** Reads and derives everything the store holds, without touching Relate. */
export function readInputs(opts: BuildOptions, t: Partial<BuildResult["timingsMs"]> = {}): GraphInputs {
  const dataDir = opts.dataDir ?? join(opts.root, "graph", "data");
  let s = performance.now();
  const graphs = loadCallGraphs(dataDir);
  t.callgraph = performance.now() - s;
  s = performance.now();
  const evidence = loadEvidence(opts.root, opts.evidenceDir ?? join(opts.root, "docs", "evidence"), graphs, readExtras(join(dataDir, "extra-evidence.json")));
  t.evidence = performance.now() - s;
  s = performance.now();
  const index = callIndex(graphs);
  for (const r of evidence.runs) if (!index.names.has(r.fn)) index.names.set(r.fn, r.unit.split("#").pop() ?? r.unit);
  const derived = deriveLessons(evidence, index);
  t.derive = performance.now() - s;
  return { graphs, evidence, index, derived };
}

function languageOf(file: string): string {
  if (file.endsWith(".py")) return "python";
  if (file.endsWith(".ts")) return "typescript";
  if (file.endsWith(".go")) return "go";
  return "javascript";
}

/** Writes `inputs` into an open, empty store. */
export function writeInputs(st: Store, inputs: GraphInputs): void {
  const { graphs, evidence: ev, derived } = inputs;
  const q = (c: string, p?: Record<string, unknown>) => st.query(c, p);
  for (const s of SCHEMA_STATEMENTS) q(s);

  // Code structure.
  const fns = new Map<string, { id: string; repo: string; unit: string; name: string; module: string; loc: number; exported: boolean; language: string; inCallGraph: boolean }>();
  for (const g of graphs)
    for (const f of g.functions) fns.set(`${g.repo}:${f.unit}`, { id: `${g.repo}:${f.unit}`, repo: g.repo, unit: f.unit, name: f.name, module: f.module, loc: f.loc, exported: f.exported, language: g.language, inCallGraph: true });
  for (const r of ev.runs) {
    if (fns.has(r.fn)) continue;
    const file = r.unit.split("#")[0];
    fns.set(r.fn, { id: r.fn, repo: r.repo, unit: r.unit, name: r.unit.split("#").pop() ?? r.unit, module: file, loc: 0, exported: true, language: languageOf(file), inCallGraph: false });
  }
  const fnRows = [...fns.values()].sort((a, b) => a.id.localeCompare(b.id));
  const modRows = [...new Map(fnRows.map((f) => [`${f.repo}:${f.module}`, { id: `${f.repo}:${f.module}`, repo: f.repo, path: f.module, language: f.language }])).values()].sort((a, b) => a.id.localeCompare(b.id));
  q("UNWIND $rows AS r CREATE (:Module {id: r.id, repo: r.repo, path: r.path, language: r.language})", rows(modRows));
  q(
    `UNWIND $rows AS r MATCH (m:Module {id: r.repo + ':' + r.module})
     CREATE (m)-[:DECLARES]->(:Function {id: r.id, repo: r.repo, unit: r.unit, name: r.name, module: r.module, loc: r.loc, exported: r.exported, language: r.language, inCallGraph: r.inCallGraph})`,
    rows(fnRows),
  );
  const callRows = graphs.flatMap((g) => g.calls.map(([a, b]) => ({ from: `${g.repo}:${a}`, to: `${g.repo}:${b}` })));
  q("UNWIND $rows AS r MATCH (a:Function {id: r.from}), (b:Function {id: r.to}) CREATE (a)-[:CALLS]->(b)", rows(callRows));

  // Evidence.
  q(
    `UNWIND $rows AS r MATCH (f:Function {id: r.fn})
     CREATE (:Case {id: r.id, pair: r.pair, origin: r.origin, zone: r.zone, locale: r.locale, args: r.args, argsShow: r.argsShow, valueClass: r.valueClass, observed: r.observed})-[:COVERS]->(f)`,
    rows(ev.cases),
  );
  q(
    `UNWIND $rows AS r MATCH (f:Function {id: r.fn})
     CREATE (:Port {id: r.id, pair: r.pair, lang: r.lang, path: r.path, loc: r.loc, code: r.code, recorded: r.recorded})-[:PORTS]->(f)`,
    rows(ev.ports),
  );
  q(
    `UNWIND $rows AS r MATCH (p:Port {id: r.port})
     CREATE (:Run {id: r.id, pair: r.pair, unit: r.unit, verdict: r.verdict, failingCheck: r.failingCheck, reason: r.reason, replayed: r.replayed,
                   divergenceCount: r.divergenceCount, seed: r.seed, traceDigest: r.traceDigest, context: r.context, ts: r.ts, report: r.report,
                   trace: r.trace, llmInputTokens: r.llmInputTokens, llmOutputTokens: r.llmOutputTokens, costUsd: r.costUsd, rawBytes: r.rawBytes,
                   source: r.source, origin: 'evidence'})-[:CHECKED]->(p)`,
    rows(ev.runs),
  );
  q(
    `UNWIND $rows AS r MATCH (run:Run {id: r.run}), (c:Case {id: r.case})
     CREATE (d:Divergence {id: r.id, pair: r.pair, kind: r.kind, zone: r.zone, locale: r.locale, valueClass: r.valueClass, args: r.args, argsShow: r.argsShow,
                           source: r.source, target: r.target, text: r.text, embedding: vector(r.emb, ${EMBED_DIM}, FLOAT32)})
     CREATE (d)-[:ON_CASE]->(c), (d)-[:IN_RUN]->(run)`,
    rows(ev.divergences.map((d) => ({ ...d, emb: embed(d.text) }))),
  );

  // Derived knowledge.
  q(
    `UNWIND $rows AS r
     CREATE (:Lesson {id: r.id, pair: r.pair, valueClass: r.valueClass, kind: r.kind, title: r.title, rule: r.rule, note: r.note, confidence: r.confidence,
                      witnesses: r.witnessNames, roots: r.rootNames, divergenceCount: r.divergenceCount, caseCount: r.caseCount, runCount: r.runCount,
                      examples: r.examples, suspectLines: r.suspectLines, text: r.text, embedding: vector(r.emb, ${EMBED_DIM}, FLOAT32)})`,
    rows(derived.lessons.map((l) => ({ ...l, examples: JSON.stringify(l.examples), emb: embed(l.text) }))),
  );
  q("UNWIND $rows AS r MATCH (l:Lesson {id: r.lesson}), (d:Divergence {id: r.div}) CREATE (l)-[:EXPLAINS]->(d)", rows(derived.explains.map(([lesson, div]) => ({ lesson, div }))));
  q("UNWIND $rows AS r MATCH (l:Lesson {id: r.lesson}), (f:Function {id: r.fn}) CREATE (l)-[:APPLIES_TO {role: r.role, distance: r.distance}]->(f)", rows(derived.applies));
  q(
    `UNWIND $rows AS r MATCH (a:Port {id: r.fromPort}), (b:Port {id: r.toPort})
     CREATE (fx:Fix {id: r.id, pair: r.pair, fn: r.fn, failedRun: r.failedRun, parityRun: r.parityRun, keyLines: r.keyLines,
                     changedLines: r.changedLines, addedLines: r.addedLines, removedLines: r.removedLines})
     CREATE (fx)-[:FROM_PORT]->(a), (fx)-[:TO_PORT]->(b)`,
    rows(derived.fixes),
  );
  q(
    "UNWIND $rows AS r MATCH (fx:Fix {id: r.fix}), (l:Lesson {id: r.lesson}) CREATE (fx)-[:RESOLVES]->(l)",
    rows(derived.fixes.flatMap((f) => f.resolves.map((lesson) => ({ fix: f.id, lesson })))),
  );
  q("CREATE (:GraphMeta {id: 'meta', schema: $schema, relate: '1.6.0', callgraphs: $cgs})", { schema: SCHEMA_VERSION, cgs: graphs.map((g) => `${g.repo}@${g.commit}`) });
}

export function countsOf(st: Store): { nodes: Record<string, number>; relationships: Record<string, number> } {
  const nodes: Record<string, number> = {};
  for (const r of st.query("MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n ORDER BY label")) nodes[String(r.label)] = Number(r.n);
  const relationships: Record<string, number> = {};
  for (const r of st.query("MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS n ORDER BY type")) relationships[String(r.type)] = Number(r.n);
  return { nodes, relationships };
}

/** Builds a fresh store (written to a temp file, then renamed over the target). */
export function buildGraph(opts: BuildOptions): BuildResult {
  const t0 = performance.now();
  const store = opts.store ?? join(opts.root, "graph", "behaviour.rl");
  const t: Partial<BuildResult["timingsMs"]> = {};
  const inputs = readInputs(opts, t);
  const s = performance.now();
  mkdirSync(dirname(store), { recursive: true });
  // Relate picks single-file mode from the `.rl` extension, so the temp name keeps it.
  const tmp = `${store.replace(/\.rl$/, "")}.building-${process.pid}.rl`;
  removeStore(tmp);
  const st = openStore(tmp);
  let counts: ReturnType<typeof countsOf>;
  try {
    writeInputs(st, inputs);
    counts = countsOf(st);
  } finally {
    st.close();
  }
  removeStore(store);
  renameSync(tmp, store);
  for (const side of [".wal", "-wal"]) if (existsSync(tmp + side)) renameSync(tmp + side, store + side);
  t.write = performance.now() - s;
  t.total = performance.now() - t0;
  const r1 = (x: number | undefined) => Math.round((x ?? 0) * 10) / 10;
  return {
    store,
    bytes: statSync(store).size,
    ...counts,
    lessons: inputs.derived.lessons.length,
    fixes: inputs.derived.fixes.length,
    timingsMs: { callgraph: r1(t.callgraph), evidence: r1(t.evidence), derive: r1(t.derive), write: r1(t.write), total: r1(t.total) },
  };
}
