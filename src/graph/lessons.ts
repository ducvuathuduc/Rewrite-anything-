// Lesson and Fix derivation. Nothing here is hand-written per function:
//
//  Lesson = every divergence of one Language_Pair that falls in the same value
//           class with the same divergence kind, across functions and runs.
//           Its root-cause dependency is the set of functions that every
//           diverging function reaches through CALLS (nearest first). With a
//           single diverging function the lesson applies to that function and
//           its direct callees (marked "single-witness", lower confidence).
//  Fix    = a failed port of a function followed (in time) by a port of the
//           same function and pair that reached parity; the changed lines of
//           the two port texts, ranked, are its fix lines. A Fix RESOLVES the
//           lessons that explained the failed run's divergences.

import { classById } from "./value-class.js";
import type { DivergenceRec, Evidence, PortRec, RunRec } from "./evidence.js";
import { sha16 } from "./evidence.js";

export interface FunctionInfo {
  key: string;
  name: string;
}

export interface CallIndex {
  /** fnKey -> direct callees. */
  callees: Map<string, string[]>;
  names: Map<string, string>;
}

export interface Example {
  fn: string;
  args: string;
  source: string;
  target: string;
}

export interface LessonRec {
  id: string;
  pair: string;
  valueClass: string;
  kind: string;
  title: string;
  rule: string;
  note: string;
  confidence: "shared-dependency" | "single-witness";
  witnesses: string[];
  witnessNames: string[];
  rootNames: string[];
  divergenceCount: number;
  caseCount: number;
  runCount: number;
  examples: Example[];
  suspectLines: string[];
  text: string;
}

export interface AppliesRec {
  lesson: string;
  fn: string;
  role: "shared-dependency" | "witness" | "candidate-dependency";
  distance: number;
}

export interface FixRec {
  id: string;
  fn: string;
  pair: string;
  fromPort: string;
  toPort: string;
  failedRun: string;
  parityRun: string;
  keyLines: string[];
  changedLines: number;
  addedLines: number;
  removedLines: number;
  resolves: string[];
}

export interface Derived {
  lessons: LessonRec[];
  applies: AppliesRec[];
  /** [lessonId, divergenceId] */
  explains: [string, string][];
  fixes: FixRec[];
}

/** Shortest CALLS distance from `start` to every function it reaches (start excluded). */
export function closure(idx: CallIndex, start: string): Map<string, number> {
  const dist = new Map<string, number>();
  let frontier = [start];
  for (let d = 1; frontier.length > 0; d++) {
    const next: string[] = [];
    for (const f of frontier)
      for (const c of idx.callees.get(f) ?? []) {
        if (c === start || dist.has(c)) continue;
        dist.set(c, d);
        next.push(c);
      }
    frontier = next;
  }
  return dist;
}

const nameOf = (idx: CallIndex, k: string) => idx.names.get(k) ?? k.split("#").pop() ?? k;

function magnitude(args: string): number {
  try {
    const a = JSON.parse(args) as { t: string; v: unknown }[];
    const x = Math.abs(Number(a[0]?.v));
    return Number.isFinite(x) ? x : Number.MAX_VALUE;
  } catch {
    return Number.MAX_VALUE;
  }
}

/** Distinct examples, nearest to the boundary first (smallest magnitude), then by text; one per (fn, args). */
function pickExamples(divs: DivergenceRec[], idx: CallIndex, n: number): Example[] {
  const seen = new Set<string>();
  const sorted = [...divs].sort((a, b) => magnitude(a.args) - magnitude(b.args) || a.args.localeCompare(b.args) || a.fn.localeCompare(b.fn));
  const out: Example[] = [];
  // Round-robin over functions so every witness shows up.
  const byFn = new Map<string, DivergenceRec[]>();
  for (const d of sorted) byFn.set(d.fn, [...(byFn.get(d.fn) ?? []), d]);
  const fns = [...byFn.keys()].sort((a, b) => nameOf(idx, a).localeCompare(nameOf(idx, b)));
  for (let i = 0; out.length < n; i++) {
    let any = false;
    for (const f of fns) {
      const d = byFn.get(f)?.[i];
      if (!d) continue;
      any = true;
      const k = `${d.fn}|${d.args}`;
      if (seen.has(k) || out.length >= n) continue;
      seen.add(k);
      out.push({ fn: nameOf(idx, d.fn), args: d.argsShow, source: d.source, target: d.target });
    }
    if (!any) break;
  }
  return out;
}

const CODE_NOISE = /^(\/\/ file:|\/\/|#|import\b|package\b|\)|\}|\{|\]|$)/;

function suspectLinesOf(ports: PortRec[], re: RegExp | undefined): string[] {
  if (!re) return [];
  const out: string[] = [];
  for (const p of ports)
    for (const l of p.code.split("\n")) {
      const t = l.trim();
      if (t && !t.startsWith("//") && re.test(t) && !out.includes(t)) out.push(t);
    }
  return out.slice(0, 3);
}

export function deriveLessons(ev: Evidence, idx: CallIndex): Derived {
  const runById = new Map(ev.runs.map((r) => [r.id, r]));
  const portById = new Map(ev.ports.map((p) => [p.id, p]));
  const groups = new Map<string, DivergenceRec[]>();
  for (const d of ev.divergences) {
    const k = `${d.pair}\u0000${d.valueClass}\u0000${d.kind}`;
    groups.set(k, [...(groups.get(k) ?? []), d]);
  }
  const lessons: LessonRec[] = [];
  const applies: AppliesRec[] = [];
  const explains: [string, string][] = [];
  for (const key of [...groups.keys()].sort()) {
    const divs = groups.get(key)!;
    const [pair, valueClass, kind] = key.split("\u0000");
    const id = `lesson:${sha16(key.split("\u0000").join("|"))}`;
    const witnesses = [...new Set(divs.map((d) => d.fn))].sort();
    const closures = witnesses.map((w) => closure(idx, w));
    const shared = witnesses.length < 2 ? [] : [...closures[0].keys()].filter((k) => closures.every((c) => c.has(k)) && !witnesses.includes(k));
    const dist = (k: string) => Math.max(...closures.map((c) => c.get(k) ?? 0));
    shared.sort((a, b) => dist(a) - dist(b) || nameOf(idx, a).localeCompare(nameOf(idx, b)));
    const confidence = shared.length > 0 ? "shared-dependency" : "single-witness";
    for (const w of witnesses) applies.push({ lesson: id, fn: w, role: "witness", distance: 0 });
    if (shared.length > 0) for (const s of shared) applies.push({ lesson: id, fn: s, role: "shared-dependency", distance: dist(s) });
    else for (const w of witnesses) for (const c of [...(idx.callees.get(w) ?? [])].sort()) if (!witnesses.includes(c)) applies.push({ lesson: id, fn: c, role: "candidate-dependency", distance: 1 });
    const rootNames = (shared.length > 0 ? shared : [...new Set(witnesses.flatMap((w) => idx.callees.get(w) ?? []))].sort()).map((k) => nameOf(idx, k));
    for (const d of divs) explains.push([id, d.id]);
    const cls = classById(valueClass);
    const runIds = [...new Set(divs.map((d) => d.run))].sort();
    const failedPorts = runIds.map((r) => portById.get(runById.get(r)?.port ?? "")).filter((p): p is PortRec => p !== undefined && p.recorded);
    const examples = pickExamples(divs, idx, 3);
    const witnessNames = witnesses.map((w) => nameOf(idx, w));
    const note = cls?.note ?? `${kind} divergence on ${valueClass} inputs`;
    const verb = kind === "unrepresentable" ? "input cannot be represented on the target" : examples[0] ? `source ${examples[0].source}, port ${examples[0].target}` : "";
    const where = shared.length > 0 ? `shared dependency ${rootNames.slice(0, 2).join(" -> ")}` : rootNames.length > 0 ? `${witnessNames[0]} or its callees ${rootNames.join(", ")}` : witnessNames.join(", ");
    const title = `${pair} ${valueClass}: ${witnessNames.join(" + ")} diverge (${verb})`;
    const rule = `${pair}: ${note}. Seen in ${witnessNames.join(", ")} (${divs.length} divergences, ${runIds.length} runs); likely root: ${where}.`;
    lessons.push({
      id,
      pair,
      valueClass,
      kind,
      title,
      rule,
      note,
      confidence,
      witnesses,
      witnessNames,
      rootNames,
      divergenceCount: divs.length,
      caseCount: new Set(divs.map((d) => `${d.fn}|${d.args}`)).size,
      runCount: runIds.length,
      examples,
      suspectLines: suspectLinesOf(failedPorts, cls?.suspect),
      text: `${rule} ${examples.map((e) => `${e.fn}(${e.args}) ${e.source} / port ${e.target}`).join("; ")}`,
    });
  }
  const fixes = deriveFixes(ev.runs, portById, explains, lessons);
  return { lessons, applies: dedupeApplies(applies), explains: explains.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])), fixes };
}

function dedupeApplies(a: AppliesRec[]): AppliesRec[] {
  const rank = { witness: 0, "shared-dependency": 1, "candidate-dependency": 2 };
  const m = new Map<string, AppliesRec>();
  for (const x of a) {
    const k = `${x.lesson}|${x.fn}`;
    const cur = m.get(k);
    if (!cur || rank[x.role] < rank[cur.role]) m.set(k, x);
  }
  return [...m.values()].sort((x, y) => `${x.lesson}|${x.fn}`.localeCompare(`${y.lesson}|${y.fn}`));
}

// ---------------------------------------------------------------------------
// Fixes

type Op = { op: "=" | "-" | "+"; line: string };

/** Line diff (LCS). Port files are small (< a few hundred lines). */
export function lineDiff(a: string[], b: string[]): Op[] {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ op: "=", line: a[i] });
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: "-", line: a[i++] });
    else out.push({ op: "+", line: b[j++] });
  }
  while (i < n) out.push({ op: "-", line: a[i++] });
  while (j < m) out.push({ op: "+", line: b[j++] });
  return out;
}

const tokens = (s: string) => new Set(s.split(/[^A-Za-z0-9_.]+/).filter(Boolean));
function similarity(a: string, b: string): number {
  const x = tokens(a);
  const y = tokens(b);
  if (x.size === 0 || y.size === 0) return 0;
  let inter = 0;
  for (const t of x) if (y.has(t)) inter++;
  return inter / (x.size + y.size - inter);
}

/** Ranked fix lines, most relevant first: changed lines ("- old" / "+ new") and boundary checks score highest. */
export function fixLines(before: string, after: string, suspect: RegExp[] = []): { keyLines: string[]; changed: number; added: number; removed: number } {
  const clean = (s: string) => s.split("\n").map((l) => l.trimEnd()).filter((l) => !l.startsWith("// file:"));
  const ops = lineDiff(clean(before), clean(after));
  const cands: { score: number; order: number; text: string }[] = [];
  let changed = 0;
  let added = 0;
  let removed = 0;
  for (let i = 0; i < ops.length; ) {
    if (ops[i].op === "=") {
      i++;
      continue;
    }
    const dels: string[] = [];
    const adds: string[] = [];
    const start = i;
    while (i < ops.length && ops[i].op !== "=") (ops[i].op === "-" ? dels : adds).push(ops[i++].line);
    added += adds.length;
    removed += dels.length;
    const used = new Set<number>();
    adds.forEach((ad, k) => {
      const t = ad.trim();
      if (CODE_NOISE.test(t)) return;
      let best = -1;
      let bestSim = 0.4;
      dels.forEach((dl, q) => {
        const s = similarity(dl.trim(), t);
        if (!used.has(q) && s >= bestSim && dl.trim() !== t) {
          best = q;
          bestSim = s;
        }
      });
      let score = 0;
      let text = `+ ${t}`;
      if (best >= 0) {
        used.add(best);
        changed++;
        score += 3;
        text = `- ${dels[best].trim()}\n+ ${t}`;
      }
      if (suspect.some((re) => re.test(t))) score += 3;
      if (/\b(if|return|case)\b|[<>]=?|==|!=/.test(t)) score += 1;
      if (/\d/.test(t)) score += 1;
      cands.push({ score, order: start + k, text });
    });
  }
  // Most relevant first (a boundary check that replaced an older line ranks highest).
  const top = cands
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, 4)
    .map((c) => c.text);
  return { keyLines: top, changed, added, removed };
}

function deriveFixes(runs: RunRec[], ports: Map<string, PortRec>, explains: [string, string][], lessons: LessonRec[]): FixRec[] {
  const out: FixRec[] = [];
  const byFnPair = new Map<string, RunRec[]>();
  for (const r of runs) byFnPair.set(`${r.fn}|${r.pair}`, [...(byFnPair.get(`${r.fn}|${r.pair}`) ?? []), r]);
  const lessonsByRun = new Map<string, Set<string>>();
  for (const [l, d] of explains) {
    const run = d.slice(0, d.lastIndexOf(":"));
    lessonsByRun.set(run, (lessonsByRun.get(run) ?? new Set()).add(l));
  }
  for (const key of [...byFnPair.keys()].sort()) {
    const rs = [...byFnPair.get(key)!].sort((a, b) => a.ts.localeCompare(b.ts) || a.id.localeCompare(b.id));
    rs.forEach((bad, i) => {
      const from = ports.get(bad.port);
      if (bad.verdict !== "failed" || !from?.recorded || bad.divergenceCount === 0) return;
      const good = rs.slice(i + 1).find((r) => r.verdict === "parity" && ports.get(r.port)?.recorded && r.port !== bad.port);
      if (!good) return;
      const to = ports.get(good.port)!;
      const resolves = [...(lessonsByRun.get(bad.id) ?? [])].sort();
      const suspect = resolves.map((l) => classById(lessons.find((x) => x.id === l)?.valueClass ?? "")?.suspect).filter((x): x is RegExp => x !== undefined);
      const f = fixLines(from.code, to.code, suspect);
      out.push({
        id: `fix:${bad.id}->${good.id}`,
        fn: bad.fn,
        pair: bad.pair,
        fromPort: from.id,
        toPort: to.id,
        failedRun: bad.id,
        parityRun: good.id,
        keyLines: f.keyLines,
        changedLines: f.changed,
        addedLines: f.added,
        removedLines: f.removed,
        resolves,
      });
    });
  }
  return out;
}
