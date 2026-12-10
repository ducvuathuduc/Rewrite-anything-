// Relate behaviour-graph store for the benchmarks (@relate/relate 1.6.0, single .rl file).
//   (:Function {id,name,file,line,loc})-[:CALLS]->(:Function)
//   (:Lesson {id,text,args,op,origin})-[:OBSERVED_ON]->(:Function)   the unit whose gate saw the divergence
//   (:Lesson)-[:FIXED_IN]->(:Function)                                the function the fix touched (root cause)
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import type { CallGraph, Unit } from "./extract-ts.js";

const require = createRequire(import.meta.url);
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { Database } = require("@relate/relate") as { Database: any };

export interface Lesson { id: string; observedOn: string; fixedIn: string; text: string; args: string; op: string; origin: string }

export interface GraphData { units: Unit[]; edges: [number, number][] }

export class Store {
  db: any; conn: any; file: string;
  private constructor(file: string, readOnly: boolean) {
    this.file = file;
    this.db = Database.open(file, { readOnly });
    this.conn = this.db.connect();
  }
  static build(g: GraphData, lessons: Lesson[], file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "bench-graph-")), "behaviour.rl")): { store: Store; buildMs: number; bytes: number } {
    const t = performance.now();
    for (const p of [file, file + ".wal"]) fs.rmSync(p, { recursive: true, force: true });
    const w = new Store(file, false);
    const q = (c: string, p?: object) => w.conn.query(c, p);
    q("CREATE CONSTRAINT fn_id IF NOT EXISTS FOR (f:Function) REQUIRE f.id IS UNIQUE");
    q("CREATE CONSTRAINT lesson_id IF NOT EXISTS FOR (l:Lesson) REQUIRE l.id IS UNIQUE");
    const chunk = <T,>(xs: T[], n = 2000) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => xs.slice(i * n, i * n + n));
    for (const rows of chunk(g.units.map((u) => ({ id: u.id, name: u.name, file: u.file, line: u.line, loc: u.loc }))))
      q("UNWIND $rows AS r CREATE (:Function {id: r.id, name: r.name, file: r.file, line: r.line, loc: r.loc})", { rows });
    for (const rows of chunk(g.edges.map(([a, b]) => ({ a: g.units[a].id, b: g.units[b].id }))))
      q("UNWIND $rows AS r MATCH (a:Function {id: r.a}), (b:Function {id: r.b}) CREATE (a)-[:CALLS]->(b)", { rows });
    for (const rows of chunk(lessons))
      q(`UNWIND $rows AS r MATCH (o:Function {id: r.observedOn}), (f:Function {id: r.fixedIn})
         CREATE (l:Lesson {id: r.id, text: r.text, args: r.args, op: r.op, origin: r.origin})
         CREATE (l)-[:OBSERVED_ON]->(o) CREATE (l)-[:FIXED_IN]->(f)`, { rows });
    w.db.checkpoint();
    w.close();
    const buildMs = performance.now() - t;
    return { store: new Store(file, true), buildMs, bytes: fs.statSync(file).size };
  }
  static open(file: string) { return new Store(file, true); }
  query(cypher: string, params?: object): any[] {
    return this.conn.query(cypher, params).rows;
  }
  close() { try { this.conn.close(); } catch { /* */ } try { this.db.close(); } catch { /* */ } }
}

// ---- the query families under test (anchored quantified path patterns) ----
/** Lessons whose fix touched a function in the dependency closure of $id (incl. $id), seen on another unit. */
export const Q_LESSONS = `
MATCH (u:Function {id: $id})-[:CALLS]->*(d:Function)
WITH DISTINCT d
MATCH (d)<-[:FIXED_IN]-(l:Lesson)-[:OBSERVED_ON]->(o:Function)
WHERE o.id <> $id
RETURN l.id AS id, d.id AS via, o.name AS seenIn, l.text AS text, l.args AS args`;

/** Everything that (transitively) depends on $id: the re-gate set when $id's port changes. */
export const Q_IMPACT = `
MATCH (t:Function {id: $id})<-[:CALLS]-+(f:Function)
RETURN DISTINCT f.id AS id`;

/** The dependency closure of $id with its internal CALLS edges (topologically sorted by the caller). */
export const Q_CLOSURE = `
MATCH (t:Function {id: $id})-[:CALLS]->*(d:Function)
WITH collect(DISTINCT d) AS ds
UNWIND ds AS a
OPTIONAL MATCH (a)-[:CALLS]->(b:Function)
WHERE b IN ds
RETURN a.id AS a, collect(b.id) AS bs`;
