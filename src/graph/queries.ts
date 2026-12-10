// The Behaviour Graph queries behind `twinport graph order|impact|context|why|stats|query`,
// the port-prompt lesson pack and the MCP tools. Every query is anchored on a
// bound Function and ends in ORDER BY, so results are deterministic.

import { type Row, type Store } from "./store.js";
import { SCHEMA_TEXT } from "./schema.js";

const ROLE_RANK: Record<string, number> = { "shared-dependency": 0, witness: 1, "candidate-dependency": 2 };

export const CYPHER = {
  resolve: `MATCH (f:Function) WHERE f.id = $q OR f.unit = $q OR f.name = $q
RETURN f.id AS id, f.name AS name, f.repo AS repo, f.unit AS unit ORDER BY id`,

  /** Dependency closure of the target, leaves first, with what is already known about each function. */
  order: `MATCH (t:Function {id: $id})-[:CALLS]->*(d:Function)
WITH DISTINCT d
OPTIONAL MATCH p = (d)-[:CALLS]->+(:Function)
WITH d, coalesce(max(length(p)), 0) AS level
OPTIONAL MATCH (ok:Run {verdict: 'parity'})-[:CHECKED]->(:Port)-[:PORTS]->(d)
  WHERE $pair IS NULL OR ok.pair = $pair
OPTIONAL MATCH (c:Case)-[:COVERS]->(d)
OPTIONAL MATCH (l:Lesson)-[:APPLIES_TO]->(d)
  WHERE $pair IS NULL OR l.pair = $pair
RETURN level, d.name AS function, d.id AS id, d.loc AS loc, count(DISTINCT ok) > 0 AS atParity,
       count(DISTINCT c) AS recordedCases, count(DISTINCT l) AS lessons
ORDER BY level, function`,

  /** Everything that reaches the unit through CALLS (the unit itself excluded). */
  impact: `MATCH (t:Function {id: $id})<-[:CALLS]-+(f:Function)
WITH DISTINCT f
OPTIONAL MATCH (f)-[direct:CALLS]->(:Function {id: $id})
OPTIONAL MATCH (c:Case)-[:COVERS]->(f)
OPTIONAL MATCH (p:Port {recorded: true})-[:PORTS]->(f)
WITH f, count(DISTINCT direct) > 0 AS isDirect, count(DISTINCT c) AS cases, count(DISTINCT p) AS ports
RETURN f.name AS function, f.id AS id, isDirect, cases, ports
ORDER BY isDirect DESC, cases DESC, function`,

  /** Lessons that apply to the unit itself or anything it reaches, with how they are reached. */
  contextLessons: `MATCH (x:Function {id: $id})
MATCH p = (x)-[:CALLS]->*(dep:Function)
WITH x, dep, min(length(p)) AS hops
MATCH (l:Lesson)-[a:APPLIES_TO]->(dep)
WHERE $pair IS NULL OR l.pair = $pair
WITH l, collect({via: dep.name, role: a.role, hops: hops}) AS vias,
     min(CASE a.role WHEN 'shared-dependency' THEN 0 WHEN 'witness' THEN 1 ELSE 2 END) AS rank, min(hops) AS nearest
OPTIONAL MATCH (fx:Fix)-[:RESOLVES]->(l)
OPTIONAL MATCH (fx)-[:TO_PORT]->(:Port)-[:PORTS]->(ff:Function)
WITH l, vias, rank, nearest, collect(DISTINCT {fn: ff.name, keyLines: fx.keyLines, id: fx.id}) AS fixes
RETURN l.id AS id, l.pair AS pair, l.valueClass AS valueClass, l.kind AS kind, l.note AS note, l.rule AS rule,
       l.confidence AS confidence, l.witnesses AS witnesses, l.roots AS roots, l.examples AS examples,
       l.suspectLines AS suspectLines, l.divergenceCount AS divergenceCount, vias, rank, nearest,
       [f IN fixes WHERE f.id IS NOT NULL] AS fixes
ORDER BY rank, nearest, divergenceCount DESC, id`,

  /** Raw evidence an agent would otherwise read for the given lessons: reports + traces of their runs, and the ports of their fixes. */
  rawEvidence: `MATCH (l:Lesson) WHERE l.id IN $ids
MATCH (l)-[:EXPLAINS]->(:Divergence)-[:IN_RUN]->(r:Run)
WITH collect(DISTINCT r) AS runs
OPTIONAL MATCH (l2:Lesson)<-[:RESOLVES]-(:Fix)-[:FROM_PORT|TO_PORT]->(p:Port) WHERE l2.id IN $ids
WITH runs, collect(DISTINCT p) AS ports
RETURN size(runs) AS runs, reduce(s = 0, r IN runs | s + r.rawBytes) AS runBytes,
       size(ports) AS ports, reduce(s = 0, p IN ports | s + size(p.code)) AS portBytes`,

  /** Why did this unit diverge: the lessons that explain its divergences, where else they were seen, the fix. */
  why: `MATCH (f:Function {id: $id})<-[:PORTS]-(:Port)<-[:CHECKED]-(r:Run)<-[:IN_RUN]-(d:Divergence)<-[:EXPLAINS]-(l:Lesson)
WITH l, count(DISTINCT d) AS here, collect(DISTINCT r.id) AS runs
OPTIONAL MATCH (l)-[:EXPLAINS]->(:Divergence)-[:IN_RUN]->(:Run)-[:CHECKED]->(:Port)-[:PORTS]->(o:Function)
WITH l, here, runs, collect(DISTINCT o.name) AS seenIn
OPTIONAL MATCH (l)-[a:APPLIES_TO]->(root:Function) WHERE a.role <> 'witness'
WITH l, here, runs, seenIn, collect(DISTINCT {name: root.name, role: a.role, distance: a.distance}) AS roots
OPTIONAL MATCH (fx:Fix)-[:RESOLVES]->(l)
RETURN l.id AS id, l.pair AS pair, l.valueClass AS valueClass, l.note AS note, l.confidence AS confidence, here, runs, seenIn,
       [r IN roots WHERE r.name IS NOT NULL] AS roots, l.examples AS examples, l.suspectLines AS suspectLines,
       collect(DISTINCT fx.keyLines) AS fixes
ORDER BY here DESC, id`,

  /**
   * The root cause computed live from raw divergences (no derived Lesson used): functions that diverged on
   * the same value class, and the dependencies every one of them reaches.
   */
  sharedRoot: `MATCH (c:Case)<-[:ON_CASE]-(:Divergence)-[:IN_RUN]->(r:Run)-[:CHECKED]->(:Port)-[:PORTS]->(f:Function)
WITH r.pair AS pair, c.valueClass AS valueClass, collect(DISTINCT f) AS fs
WHERE size(fs) > 1
UNWIND fs AS f
MATCH (f)-[:CALLS]->+(dep:Function)
WITH pair, valueClass, size(fs) AS diverging, [x IN fs | x.name] AS functions, dep, count(DISTINCT f) AS n
WHERE n = diverging
RETURN pair, valueClass, functions, collect(DISTINCT dep.name) AS sharedDependencies
ORDER BY pair, valueClass`,

  statsNodes: "MATCH (n) RETURN labels(n)[0] AS label, count(*) AS n ORDER BY label",
  statsRels: "MATCH ()-[r]->() RETURN type(r) AS type, count(*) AS n ORDER BY type",
  statsLessons: `MATCH (l:Lesson)
OPTIONAL MATCH (l)-[:APPLIES_TO]->(f:Function)
WITH l, count(DISTINCT f) AS appliesTo
OPTIONAL MATCH (fx:Fix)-[:RESOLVES]->(l)
RETURN l.id AS id, l.pair AS pair, l.valueClass AS valueClass, l.witnesses AS witnesses, l.roots AS roots, l.confidence AS confidence,
       l.divergenceCount AS divergences, appliesTo, count(fx) AS fixes
ORDER BY divergences DESC, id`,
  statsRuns: `MATCH (r:Run) RETURN r.pair AS pair, r.verdict AS verdict, count(*) AS runs ORDER BY pair, verdict`,
  /** Vector entry point (keyless hashed embedding) -> graph hops. */
  similarLessons: `MATCH (l:Lesson)
SEARCH l IN (VECTOR INDEX lesson_emb FOR vector($q, 64, FLOAT32) LIMIT $k) SCORE AS score
RETURN l.id AS id, l.valueClass AS valueClass, l.witnesses AS witnesses, round(score, 3) AS score
ORDER BY score DESC, id`,
} as const;

export class GraphQueryError extends Error {}

export interface ResolvedFunction {
  id: string;
  name: string;
  repo: string;
  unit: string;
}

/** Resolves a name ("getDaysInYear"), a Unit id ("pkgs/core/src/x/index.ts#x") or a Function id ("date-fns:…"). */
export function resolveFunction(st: Store, q: string): ResolvedFunction {
  const rows = st.query(CYPHER.resolve, { q }) as unknown as ResolvedFunction[];
  if (rows.length === 1) return rows[0];
  if (rows.length === 0) throw new GraphQueryError(`no function "${q}" in the behaviour graph (give a name, "<file>#<symbol>" or "<repo>:<file>#<symbol>")`);
  throw new GraphQueryError(`"${q}" matches ${rows.length} functions; pass one id:\n${rows.map((r) => `  ${r.id}`).join("\n")}`);
}

export interface OrderRow {
  level: number;
  function: string;
  id: string;
  loc: number;
  atParity: boolean;
  recordedCases: number;
  lessons: number;
}

export function portOrder(st: Store, id: string, pair: string | null = null): OrderRow[] {
  return st.query(CYPHER.order, { id, pair }) as unknown as OrderRow[];
}

export interface ImpactResult {
  target: string;
  dependents: number;
  direct: number;
  withRecordings: number;
  casesToReplay: number;
  portsToRegate: number;
  recorded: { function: string; cases: number; ports: number }[];
  directSample: string[];
  /** Lessons attached to the unit or its dependencies: every dependent is warned with them before it is ported. */
  lessons: { id: string; valueClass: string; pair: string; role: string }[];
}

export function impact(st: Store, id: string): ImpactResult {
  const rows = st.query(CYPHER.impact, { id }) as unknown as { function: string; id: string; isDirect: boolean; cases: number; ports: number }[];
  const lessons = st.query(
    `MATCH (t:Function {id: $id})-[:CALLS]->*(d:Function)<-[a:APPLIES_TO]-(l:Lesson)
     RETURN DISTINCT l.id AS id, l.valueClass AS valueClass, l.pair AS pair, a.role AS role ORDER BY id, role`,
    { id },
  ) as unknown as ImpactResult["lessons"];
  const name = st.query("MATCH (f:Function {id: $id}) RETURN f.name AS n", { id })[0]?.n as string;
  return {
    target: name,
    dependents: rows.length,
    direct: rows.filter((r) => r.isDirect).length,
    withRecordings: rows.filter((r) => r.cases > 0).length,
    casesToReplay: rows.reduce((s, r) => s + r.cases, 0),
    portsToRegate: rows.reduce((s, r) => s + r.ports, 0),
    recorded: rows.filter((r) => r.cases > 0 || r.ports > 0).map((r) => ({ function: r.function, cases: r.cases, ports: r.ports })),
    directSample: rows.filter((r) => r.isDirect).slice(0, 8).map((r) => r.function),
    lessons: [...new Map(lessons.map((l) => [l.id, l])).values()],
  };
}

export interface ContextLesson {
  id: string;
  pair: string;
  valueClass: string;
  kind: string;
  note: string;
  confidence: string;
  witnesses: string[];
  roots: string[];
  examples: { fn: string; args: string; source: string; target: string }[];
  suspectLines: string[];
  divergenceCount: number;
  vias: { via: string; role: string; hops: number }[];
  fixes: { fn: string; keyLines: string[]; id: string }[];
}

export interface LessonPack {
  unit: string;
  pair: string | null;
  lessons: ContextLesson[];
  text: string;
  packChars: number;
  packTokens: number;
  raw: { runs: number; runBytes: number; ports: number; portBytes: number; bytes: number; tokens: number };
}

/** Token estimate used everywhere in the graph: 4 characters per token (no tokenizer, keyless). */
export const estimateTokens = (chars: number) => Math.ceil(chars / 4);

export function contextLessons(st: Store, id: string, pair: string | null = null): ContextLesson[] {
  const rows = st.query(CYPHER.contextLessons, { id, pair }) as unknown as (Omit<ContextLesson, "examples"> & { examples: string })[];
  return rows.map((r) => ({
    ...r,
    examples: JSON.parse(r.examples) as ContextLesson["examples"],
    vias: [...r.vias].sort((a, b) => (ROLE_RANK[a.role] ?? 9) - (ROLE_RANK[b.role] ?? 9) || a.hops - b.hops || a.via.localeCompare(b.via)),
    fixes: [...r.fixes].sort((a, b) => a.id.localeCompare(b.id)),
  }));
}

const ROLE_TEXT: Record<string, string> = { "shared-dependency": "shared dependency", witness: "seen in", "candidate-dependency": "possible root" };

/** The compact lesson pack: counterexamples + fix lines for a unit that is about to be ported. */
export function lessonPack(st: Store, id: string, pair: string | null = null, opts: { maxLessons?: number; maxFixes?: number; maxFixLines?: number } = {}): LessonPack {
  const name = (st.query("MATCH (f:Function {id: $id}) RETURN f.name AS n", { id })[0]?.n as string) ?? id;
  const lessons = contextLessons(st, id, pair).slice(0, opts.maxLessons ?? 5);
  const lines: string[] = [];
  if (lessons.length > 0) {
    lines.push(`Behaviour lessons for ${name}${pair ? ` (${pair})` : ""} from earlier Twinport gate runs. Each input below diverged in a port of a function that shares code with ${name}; make your port behave like the source on them.`);
    lessons.forEach((l, i) => {
      const via = l.vias[0];
      const how = via ? `${ROLE_TEXT[via.role] ?? via.role} ${l.roots.length > 0 && via.role === "shared-dependency" ? l.roots.slice(0, 2).join(" -> ") : via.via}` : "";
      lines.push(`${i + 1}. [${l.pair}, ${l.valueClass}, ${how}] ${l.note}.`);
      const ex = l.examples.slice(0, 2).map((e) => (e.source === e.target ? `${e.fn}(${e.args}): ${e.source}` : `${e.fn}(${e.args}): source ${e.source}, port ${e.target}`));
      if (ex.length > 0) lines.push(`   Counterexamples: ${ex.join("; ")}.`);
      const fixes = l.fixes.filter((f) => f.keyLines.length > 0).slice(0, opts.maxFixes ?? 2);
      for (const fix of fixes) {
        lines.push(`   Fix that reached parity in ${fix.fn}:`);
        for (const k of fix.keyLines.slice(0, opts.maxFixLines ?? 1)) for (const kl of k.split("\n")) lines.push(`     ${kl}`);
      }
      if (fixes.length === 0 && l.suspectLines.length > 0) lines.push(`   No fix recorded yet. Suspect line in the failed port: ${l.suspectLines[0]}`);
    });
  }
  const text = lines.join("\n");
  const ids = lessons.map((l) => l.id);
  const raw = ids.length === 0 ? { runs: 0, runBytes: 0, ports: 0, portBytes: 0 } : (st.query(CYPHER.rawEvidence, { ids })[0] as { runs: number; runBytes: number; ports: number; portBytes: number });
  const bytes = raw.runBytes + raw.portBytes;
  return { unit: name, pair, lessons, text, packChars: text.length, packTokens: estimateTokens(text.length), raw: { ...raw, bytes, tokens: estimateTokens(bytes) } };
}

export interface WhyRow {
  id: string;
  pair: string;
  valueClass: string;
  note: string;
  confidence: string;
  here: number;
  runs: string[];
  seenIn: string[];
  roots: { name: string; role: string; distance: number }[];
  examples: string;
  suspectLines: string[];
  fixes: string[][];
}

export function why(st: Store, id: string): { lessons: WhyRow[]; shared: Row[] } {
  const lessons = (st.query(CYPHER.why, { id }) as unknown as WhyRow[]).map((r) => ({ ...r, roots: [...r.roots].sort((a, b) => a.distance - b.distance || a.name.localeCompare(b.name)) }));
  const name = st.query("MATCH (f:Function {id: $id}) RETURN f.name AS n", { id })[0]?.n;
  const shared = st.query(CYPHER.sharedRoot).filter((r) => (r.functions as string[]).includes(name as string));
  return { lessons, shared };
}

export function stats(st: Store): { nodes: Row[]; relationships: Row[]; lessons: Row[]; runs: Row[]; schema: string } {
  return {
    nodes: st.query(CYPHER.statsNodes),
    relationships: st.query(CYPHER.statsRels),
    lessons: st.query(CYPHER.statsLessons),
    runs: st.query(CYPHER.statsRuns),
    schema: SCHEMA_TEXT,
  };
}

/** Times one call: median of `n` runs after the first. */
export function timed<T>(fn: () => T, n = 5): { value: T; firstMs: number; medianMs: number } {
  let s = performance.now();
  const value = fn();
  const firstMs = performance.now() - s;
  const ts: number[] = [];
  for (let i = 0; i < n; i++) {
    s = performance.now();
    fn();
    ts.push(performance.now() - s);
  }
  ts.sort((a, b) => a - b);
  const r = (x: number) => Math.round(x * 100) / 100;
  return { value, firstMs: r(firstMs), medianMs: r(ts[Math.floor(ts.length / 2)] ?? firstMs) };
}
