// E2 - gate strength by mutation testing (keyless, offline, deterministic).
//
// Subject: date-fns @ a9739fb (the commit Twinport's ts->go evidence was recorded against).
// A "faulty port" of unit U = the source of U's dependency closure with ONE deterministic
// mutation (off-by-one, boundary, float-int, error-type, nan-zero) somewhere in that closure
// (a port re-implements its dependencies too: Twinport's failed isLeapYear port broke the
// date conversion it inlined). Same-language mutants stand in for wrong ports, so the whole
// experiment runs in Node without Go or an LLM.
//
// Arms (each strictly adds inputs to the previous one, except (i)):
//   (i)   tests   - U's upstream date-fns test.ts (vitest subset shim), only tests that pass on the original
//   (ii)  replay  - Twinport record/replay of Real_Inputs harvested from the tests + the Edge_Set/tuple Cases
//   (iii) +fuzz   - (ii) + Twinport's random Cases (seed 1, budget 100: the setting in the committed evidence)
//   (iv)  +graph  - (iii) + inputs from lessons the Relate graph returns for U (lessons recorded on OTHER units
//                   whose fix touched a function in U's dependency closure)
//   ablations of (iv): flat (lessons whose fix is in U's direct imports, rg-style), random (same count, random
//                   lessons), all (every lesson in the pool, no retrieval)
// Lesson pool = real Twinport evidence divergences + witnesses from a disjoint HISTORY half of the units.
// Units are split by seed into HISTORY (H) and EVALUATION (E); (iv) is scored on E only.
process.env.TZ = "UTC";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import ts from "typescript";
import { harvestFile, signatureFromProgram } from "../src/adapters/lang/node.js";
import { TS_GO_TYPE_MAP } from "../src/adapters/pairs/ts-go.js";
import { planCases } from "../src/engine/fuzzer.js";
import type { CanonicalType, UnitSignature } from "../src/engine/types.js";
import { apply, mutantsIn, rng, shuffle, type Mutant } from "../bench/graph/lib/mutate.js";
import { Runtime, loadSrcTree, obsKey, type Obs } from "../bench/graph/lib/runtime.js";
import { mcnemarExact, wilson } from "../bench/graph/lib/stats.js";
import { Q_CLOSURE, Q_LESSONS, Store, type Lesson } from "../bench/graph/lib/store.js";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const OUT = path.join(ROOT, "docs/evidence/graph-bench");
const SEED = Number(process.env.BENCH_SEED ?? 20261210);
const N_UNITS = Number(process.env.E2_UNITS_PER_HALF ?? 45); // per half
const K = Number(process.env.E2_MUTANTS_PER_UNIT ?? 10);
const LESSON_CAP = 60;
const PFX = "pkgs/core/src/";
const t0 = performance.now();
const log = (...a: unknown[]) => console.log(`[e2 ${((performance.now() - t0) / 1000).toFixed(1)}s]`, ...a);

type CG = { units: { id: string; name: string; file: string; line: number; loc: number; exported: boolean }[]; syntactic: { edges: [number, number][] }; semantic: { edges: [number, number][] } };
const cg: CG = JSON.parse(fs.readFileSync(path.join(ROOT, "bench/graph/data/date-fns/callgraph.json"), "utf8"));
const tree = loadSrcTree(path.join(ROOT, "bench/graph/data/date-fns/e2-src.json.gz"));
const rt = new Runtime(tree);

// --- semantic closure (ground truth deps) ---
const idx = new Map(cg.units.map((u, i) => [u.id, i] as const));
const out = cg.units.map(() => [] as number[]);
for (const [a, b] of cg.semantic.edges) out[a].push(b);
function closure(i: number): number[] {
  const seen = new Set([i]), st = [i];
  while (st.length) for (const j of out[st.pop()!]) if (!seen.has(j)) { seen.add(j); st.push(j); }
  return [...seen];
}

// --- TypeScript program for Twinport's signature reader ---
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "e2-dfn-"));
for (const [f, text] of Object.entries(tree.files)) {
  const p = path.join(tmp, f);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, text);
}
const rootFiles = cg.units.map((u) => path.join(tmp, PFX + u.file)).filter((f, i, a) => a.indexOf(f) === i);
const program = ts.createProgram(rootFiles, { noEmit: true, target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, allowImportingTsExtensions: true, skipLibCheck: true, strict: true, types: [] });
log(`program over ${rootFiles.length} files`);

interface Subject {
  i: number; id: string; name: string; file: string; testFile: string; sig: UnitSignature;
  real: unknown[][]; edge: unknown[][]; random: unknown[][]; base: unknown[];
  srcObs: Obs[]; // for real+edge+random in that order
  passing: Set<string>;
}
const subjects: Subject[] = [];
const skipped: Record<string, number> = {};
const skip = (why: string) => { skipped[why] = (skipped[why] ?? 0) + 1; };
for (const [i, u] of cg.units.entries()) {
  const dir = u.file.replace(/\/index\.ts$/, "");
  if (!u.exported || u.name !== dir || dir.startsWith("_lib")) continue;
  const testFile = `${PFX}${dir}/test.ts`;
  if (!rt.has(testFile)) { skip("no test.ts"); continue; }
  let sig: UnitSignature;
  try { sig = signatureFromProgram(program, path.join(tmp, PFX + u.file), { file: PFX + u.file, symbol: u.name }); } catch { skip("no Twinport signature"); continue; }
  if (sig.params.length === 0) { skip("no parameters"); continue; }
  let plan;
  try { plan = planCases(sig, { seed: 1, caseBudget: 100, typeMap: TS_GO_TYPE_MAP }); } catch { skip("fuzzer refused"); continue; }
  const edge = plan.planned.filter((p) => p.kind !== "random" && !p.unrepresentable).map((p) => p.case.args);
  const random = plan.planned.filter((p) => p.kind === "random" && !p.unrepresentable).map((p) => p.case.args);
  const harvested = harvestFile(path.join(tmp, testFile), tree.files[testFile], path.join(tmp, PFX + u.file), sig);
  const real = harvested.cases.map((c) => c.args);
  const tr = rt.runTests(testFile);
  if (!Array.isArray(tr)) { skip("tests do not load in shim"); continue; }
  const passing = new Set(tr.filter((t) => t.ok).map((t) => t.name));
  if (passing.size === 0) { skip("no test passes in shim"); continue; }
  const srcObs = rt.runCases(PFX + u.file, u.name, [...real, ...edge, ...random]);
  if (!Array.isArray(srcObs)) { skip("source run failed"); continue; }
  const recordable = srcObs.filter((o) => o.kind === "return" || o.kind === "throw").length;
  if (recordable < 5) { skip("<5 recordable cases"); continue; }
  subjects.push({ i, id: u.id, name: u.name, file: PFX + u.file, testFile, sig, real, edge, random, base: random[0] ?? edge[0], srcObs, passing });
}
log(`eligible units: ${subjects.length}; skipped ${JSON.stringify(skipped)}`);

const r = rng(SEED);
const order = shuffle(subjects, r);
const H = order.slice(0, N_UNITS), E = order.slice(N_UNITS, 2 * N_UNITS);

// --- mutants per unit: K sampled (seeded) from all sites in the unit's dependency closure ---
const siteCache = new Map<number, Mutant[]>();
function sites(i: number): Mutant[] {
  if (!siteCache.has(i)) {
    const u = cg.units[i];
    const f = PFX + u.file;
    siteCache.set(i, rt.has(f) ? mutantsIn(f, tree.files[f], u.id, u.line, u.loc) : []);
  }
  return siteCache.get(i)!;
}
interface Eval { unit: string; half: "H" | "E"; mutant: string; op: string; mutatedFn: string; inOwnBody: boolean; tests: boolean; replay: boolean; fuzz: boolean; witness?: { args: unknown[]; src: Obs; mut: Obs }; graph?: boolean; flat?: boolean; random?: boolean; all?: boolean; graphLessons?: number; flatLessons?: number; allLessons?: number; seenInHistory?: boolean; casesUsed: { tests: number; replay: number; fuzz: number; graph?: number } }
const evals: Eval[] = [];

function diverges(src: Obs[], mut: Obs[] | "timeout" | { error: string }, from: number, to: number): number | "timeout" | "error" | -1 {
  if (mut === "timeout") return "timeout";
  if (!Array.isArray(mut)) return "error";
  for (let k = from; k < to; k++) {
    const s = src[k];
    if (s.kind !== "return" && s.kind !== "throw") continue; // unrecordable on the source: Twinport does not replay it
    if (obsKey(s) !== obsKey(mut[k])) return k;
  }
  return -1;
}

function evaluate(s: Subject, m: Mutant, half: "H" | "E"): Eval {
  const ov = { [m.file]: apply(tree.files[m.file], m) };
  const tr = rt.runTests(s.testFile, ov);
  const testsKill = !Array.isArray(tr) || tr.some((t) => s.passing.has(t.name) && !t.ok) || [...s.passing].some((n) => !tr.find((t) => t.name === n));
  const nRE = s.real.length + s.edge.length;
  const all = [...s.real, ...s.edge, ...s.random];
  const mo = rt.runCases(s.file, s.name, all, ov);
  let replayKill: boolean, fuzzKill: boolean, witness: Eval["witness"];
  if (mo === "timeout") {
    // attribute the hang: replay subset alone
    const m2 = rt.runCases(s.file, s.name, all.slice(0, nRE), ov);
    replayKill = !Array.isArray(m2) || diverges(s.srcObs, m2, 0, nRE) !== -1;
    fuzzKill = true;
  } else {
    const d1 = diverges(s.srcObs, mo, 0, nRE);
    replayKill = d1 !== -1;
    const d2 = replayKill ? d1 : diverges(s.srcObs, mo, nRE, all.length);
    fuzzKill = d2 !== -1;
    if (typeof d2 === "number" && d2 >= 0 && Array.isArray(mo)) witness = { args: all[d2], src: s.srcObs[d2], mut: mo[d2] };
  }
  return { unit: s.id, half, mutant: m.id, op: m.op, mutatedFn: m.unit, inOwnBody: m.unit === s.id, tests: testsKill, replay: replayKill, fuzz: fuzzKill, witness, casesUsed: { tests: s.passing.size, replay: nRE, fuzz: all.length } };
}

const sampled = new Map<string, Mutant[]>();
for (const [half, set] of [["H", H], ["E", E]] as const) {
  for (const s of set) {
    const pool = closure(s.i).flatMap((j) => sites(j));
    const pick = shuffle(pool, r).slice(0, K);
    sampled.set(s.id, pick);
    for (const m of pick) evals.push(evaluate(s, m, half));
  }
  log(`${half}: ${set.length} units, ${evals.filter((e) => e.half === half).length} mutants evaluated`);
}

// --- lesson pool: real Twinport evidence + HISTORY witnesses ---
const short = (o: Obs) => (o.kind === "return" ? `returns ${JSON.stringify((o.value as { v?: unknown })?.v ?? o.value)}` : o.kind === "throw" ? `throws ${o.error}` : o.kind);
const argText = (a: unknown[]) => a.map((x) => { const c = x as { t: string; v: unknown }; return `${c.t}:${typeof c.v === "object" ? JSON.stringify(c.v) : String(c.v)}`; }).join(", ");
const lessons: Lesson[] = [];
const evidenceDir = path.join(ROOT, "docs/evidence/pairs/ts-go");
const walkJson = (d: string): string[] => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walkJson(path.join(d, e.name)) : e.name.endsWith(".parity.json") ? [path.join(d, e.name)] : []);
for (const f of walkJson(evidenceDir)) {
  const rep = JSON.parse(fs.readFileSync(f, "utf8"));
  const unitId = String(rep.unit).replace(PFX, "");
  if (!idx.has(unitId)) continue;
  for (const [k, d] of (rep.divergences ?? []).entries()) {
    lessons.push({
      id: `evidence:${path.relative(evidenceDir, f)}#${k}`, observedOn: unitId, fixedIn: "toDate/index.ts#toDate",
      text: `${unitId.split("#")[1]} typescript->go diverged on ${argText(d.case)}: source ${short(d.source)}, port ${short(d.target)}`,
      args: JSON.stringify(d.case), op: "real-port-divergence", origin: "twinport-evidence (fixedIn inferred from the attempt-2 fix: guard added to the inlined date conversion)",
    });
  }
}
const nEvidence = lessons.length;
for (const e of evals.filter((x) => x.half === "H" && x.witness)) {
  const name = e.unit.split("#")[1];
  lessons.push({ id: `history:${e.mutant}->${e.unit}`, observedOn: e.unit, fixedIn: e.mutatedFn, text: `${name} port diverged on ${argText(e.witness!.args)}: source ${short(e.witness!.src)}, port ${short(e.witness!.mut)}`, args: JSON.stringify(e.witness!.args), op: e.op, origin: "mutation-history (H half)" });
}
log(`lesson pool: ${lessons.length} (${nEvidence} from committed Twinport evidence, ${lessons.length - nEvidence} from H-half history)`);

// --- Relate store (syntactic call graph + lessons) ---
const { store, buildMs, bytes } = Store.build({ units: cg.units, edges: cg.syntactic.edges }, lessons);
log(`relate store: ${bytes} bytes in ${buildMs.toFixed(0)} ms`);

function accepts(t: CanonicalType, tag: string): boolean {
  return t.t === "union" ? t.of.some((m) => accepts(m, tag)) : t.t === tag;
}
function lessonCases(s: Subject, ls: Lesson[]): unknown[][] {
  const out: unknown[][] = [], seen = new Set<string>();
  for (const l of ls) {
    const args = JSON.parse(l.args) as { t: string }[];
    for (const a of args) {
      s.sig.params.forEach((p, i) => {
        if (!accepts(p.type, a.t)) return;
        const c = [...s.base];
        c[i] = a;
        const k = JSON.stringify(c);
        if (!seen.has(k)) { seen.add(k); out.push(c); }
      });
    }
  }
  return out;
}
function graphLessons(s: Subject): Lesson[] {
  const rows = store.query(Q_LESSONS, { id: s.id }) as { id: string; via: string }[];
  // rank by BFS depth of the via-function from U over the closure edges the graph returns
  const cl = store.query(Q_CLOSURE, { id: s.id }) as { a: string; bs: string[] }[];
  const adj = new Map(cl.map((x) => [x.a, x.bs] as const));
  const depth = new Map([[s.id, 0]]), q = [s.id];
  while (q.length) { const a = q.shift()!; for (const b of adj.get(a) ?? []) if (!depth.has(b)) { depth.set(b, depth.get(a)! + 1); q.push(b); } }
  const byId = new Map(lessons.map((l) => [l.id, l] as const));
  return rows.sort((x, y) => (depth.get(x.via) ?? 99) - (depth.get(y.via) ?? 99) || (x.id < y.id ? -1 : 1)).map((x) => byId.get(x.id)!);
}
// flat: names imported by U's file (what `rg '^import' <file>` shows) + U itself; lessons whose fixedIn is one of them
function flatLessons(s: Subject): Lesson[] {
  const text = tree.files[s.file];
  const names = new Set([s.name]);
  for (const m of text.matchAll(/^import\s+(?!type)\{([^}]*)\}\s+from\s+"\.\.\/([^"]+)\/index\.ts"/gm)) for (const n of m[1].split(",")) names.add(n.trim().replace(/^type\s+/, "").split(/\s+as\s+/)[0]);
  return lessons.filter((l) => l.observedOn !== s.id && names.has(l.fixedIn.split("#")[1]));
}

const cap = <T,>(xs: T[], n: number) => xs.slice(0, n);
const srcCache = new Map<string, Obs[]>();
function killByExtra(s: Subject, m: Mutant, cases: unknown[][]): boolean {
  if (cases.length === 0) return false;
  const key = s.id + "\u0000" + JSON.stringify(cases);
  let src = srcCache.get(key);
  if (!src) { const r0 = rt.runCases(s.file, s.name, cases); src = Array.isArray(r0) ? r0 : []; srcCache.set(key, src); }
  if (src.length === 0) return false;
  const mo = rt.runCases(s.file, s.name, cases, { [m.file]: apply(tree.files[m.file], m) });
  const d = diverges(src, mo, 0, cases.length);
  return d !== -1;
}
const historySites = new Set(evals.filter((e) => e.half === "H" && e.witness).map((e) => e.mutant.replace(/^[^@]*@/, e.mutatedFn + "@")));
const rr = rng(SEED + 1);
for (const e of evals.filter((x) => x.half === "E")) {
  const s = E.find((x) => x.id === e.unit)!;
  const m = sampled.get(s.id)!.find((x) => x.id === e.mutant)!;
  const gl = cap(graphLessons(s), LESSON_CAP);
  const fl = cap(flatLessons(s), LESSON_CAP);
  const pool = lessons.filter((l) => l.observedOn !== s.id);
  const rl = shuffle(pool, rr).slice(0, gl.length);
  const gc = lessonCases(s, gl), fc = lessonCases(s, fl), rc = lessonCases(s, rl), ac = lessonCases(s, pool);
  e.graphLessons = gl.length; e.flatLessons = fl.length; e.allLessons = pool.length;
  e.casesUsed.graph = e.casesUsed.fuzz + gc.length;
  e.seenInHistory = historySites.has(e.mutant.replace(/^[^@]*@/, e.mutatedFn + "@"));
  e.graph = e.fuzz || killByExtra(s, m, gc);
  e.flat = e.fuzz || killByExtra(s, m, fc);
  e.random = e.fuzz || killByExtra(s, m, rc);
  e.all = e.fuzz || killByExtra(s, m, ac);
  (e as any).extraCases = { graph: gc.length, flat: fc.length, random: rc.length, all: ac.length };
}
store.close();
log("E arms done");

// --- summary ---
const rate = (xs: Eval[], f: (e: Eval) => boolean | undefined) => { const k = xs.filter((e) => f(e)).length; const [lo, hi] = wilson(k, xs.length); return { k, n: xs.length, rate: k / xs.length, lo, hi }; };
const paired = (xs: Eval[], a: (e: Eval) => boolean | undefined, b: (e: Eval) => boolean | undefined) => { const onlyB = xs.filter((e) => b(e) && !a(e)).length, onlyA = xs.filter((e) => a(e) && !b(e)).length; return { onlyA, onlyB, p: mcnemarExact(onlyA, onlyB) }; };
const Ev = evals.filter((e) => e.half === "E"), All = evals;
const anyKill = (e: Eval) => e.tests || e.fuzz || e.all;
const summary = {
  seed: SEED, unitsPerHalf: N_UNITS, mutantsPerUnit: K, lessonCap: LESSON_CAP,
  eligibleUnits: subjects.length, skipped, units: { H: H.map((s) => s.id), E: E.map((s) => s.id) },
  lessonPool: { total: lessons.length, evidence: nEvidence, history: lessons.length - nEvidence },
  store: { bytes, buildMs: Math.round(buildMs) },
  all_i_to_iii: { n: All.length, tests: rate(All, (e) => e.tests), replay: rate(All, (e) => e.replay), fuzz: rate(All, (e) => e.fuzz), testsOrFuzz: rate(All, (e) => e.tests || e.fuzz) },
  E: {
    n: Ev.length,
    tests: rate(Ev, (e) => e.tests), replay: rate(Ev, (e) => e.replay), fuzz: rate(Ev, (e) => e.fuzz), graph: rate(Ev, (e) => e.graph),
    flat: rate(Ev, (e) => e.flat), random: rate(Ev, (e) => e.random), all: rate(Ev, (e) => e.all), killedByAnyArm: rate(Ev, anyKill),
    paired: {
      replay_vs_tests: paired(Ev, (e) => e.tests, (e) => e.replay),
      fuzz_vs_tests: paired(Ev, (e) => e.tests, (e) => e.fuzz),
      fuzz_vs_replay: paired(Ev, (e) => e.replay, (e) => e.fuzz),
      graph_vs_fuzz: paired(Ev, (e) => e.fuzz, (e) => e.graph),
      graph_vs_flat: paired(Ev, (e) => e.flat, (e) => e.graph),
      graph_vs_random: paired(Ev, (e) => e.random, (e) => e.graph),
      all_vs_graph: paired(Ev, (e) => e.graph, (e) => e.all),
    },
    byLocation: {
      ownBody: { n: Ev.filter((e) => e.inOwnBody).length, tests: rate(Ev.filter((e) => e.inOwnBody), (e) => e.tests), fuzz: rate(Ev.filter((e) => e.inOwnBody), (e) => e.fuzz), graph: rate(Ev.filter((e) => e.inOwnBody), (e) => e.graph) },
      dependency: { n: Ev.filter((e) => !e.inOwnBody).length, tests: rate(Ev.filter((e) => !e.inOwnBody), (e) => e.tests), fuzz: rate(Ev.filter((e) => !e.inOwnBody), (e) => e.fuzz), graph: rate(Ev.filter((e) => !e.inOwnBody), (e) => e.graph) },
    },
    seenInHistory: Ev.filter((e) => e.seenInHistory).length,
    graphGainSeenInHistory: Ev.filter((e) => e.graph && !e.fuzz && e.seenInHistory).length,
    graphGainNotSeenInHistory: Ev.filter((e) => e.graph && !e.fuzz && !e.seenInHistory).length,
    meanCases: {
      tests: Ev.reduce((a, e) => a + e.casesUsed.tests, 0) / Ev.length,
      replay: Ev.reduce((a, e) => a + e.casesUsed.replay, 0) / Ev.length,
      fuzz: Ev.reduce((a, e) => a + e.casesUsed.fuzz, 0) / Ev.length,
      graphExtra: Ev.reduce((a, e) => a + (e as any).extraCases.graph, 0) / Ev.length,
      flatExtra: Ev.reduce((a, e) => a + (e as any).extraCases.flat, 0) / Ev.length,
      randomExtra: Ev.reduce((a, e) => a + (e as any).extraCases.random, 0) / Ev.length,
      allExtra: Ev.reduce((a, e) => a + (e as any).extraCases.all, 0) / Ev.length,
    },
  },
  byOp: Object.fromEntries([...new Set(All.map((e) => e.op))].sort().map((op) => { const xs = All.filter((e) => e.op === op); return [op, { n: xs.length, tests: rate(xs, (e) => e.tests), replay: rate(xs, (e) => e.replay), fuzz: rate(xs, (e) => e.fuzz) }]; })),
  runtimeSec: (performance.now() - t0) / 1000,
};
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, "e2-summary.json"), JSON.stringify(summary, null, 2));
fs.writeFileSync(path.join(OUT, "e2-mutants.jsonl"), evals.map((e) => JSON.stringify({ ...e, witness: e.witness ? { args: e.witness.args } : undefined })).join("\n") + "\n");
fs.writeFileSync(path.join(OUT, "e2-lessons.jsonl"), lessons.map((l) => JSON.stringify(l)).join("\n") + "\n");
fs.rmSync(tmp, { recursive: true, force: true });
log(`E: n=${Ev.length} tests ${summary.E.tests.k} replay ${summary.E.replay.k} fuzz ${summary.E.fuzz.k} graph ${summary.E.graph.k} flat ${summary.E.flat.k} random ${summary.E.random.k} all ${summary.E.all.k}`);
