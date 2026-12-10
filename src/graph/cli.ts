// `twinport graph …`: the Behaviour Graph CLI.
//
//   graph build                    rebuild graph/behaviour.rl from graph/data + docs/evidence
//   graph order <unit>             port order for the unit's dependency closure, leaves first
//   graph impact <unit>            everything that depends on the unit: cases to replay, ports to re-gate, lessons warned
//   graph context <unit>           compact lesson pack for porting the unit (+ token size vs raw evidence)
//   graph why <unit>               why the unit diverged: lessons, shared root dependency, fix
//   graph stats                    node/relationship counts, lessons, runs
//   graph query "<cypher>"         read-only Cypher against the store
//   graph similar "<text>"         keyless vector entry point: lessons similar to a divergence text
//   graph extract …                regenerate a committed call-graph JSON from a source checkout
//
// Every subcommand takes --json and --store <file>. All reads open the store
// read-only. No network, no API key.

import { existsSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { type CallGraphFile, extractPyCallGraph, extractTsCallGraph, listTsModules, serializeCallGraph } from "./callgraph.js";
import { embed } from "./embed.js";
import { buildGraph } from "./ingest.js";
import * as Q from "./queries.js";
import { SCHEMA_TEXT } from "./schema.js";
import { defaultStorePath, withStore } from "./store.js";

export interface GraphIo {
  out: (text: string) => void;
  err: (text: string) => void;
}

export interface GraphCliContext {
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export const GRAPH_USAGE = `usage: twinport graph <build|order|impact|context|why|stats|query|similar|extract> [args] [--json] [--store <file>]

  graph build [--root <dir>]                 rebuild the store from graph/data + docs/evidence
  graph order <unit> [--pair <p>]            port order for the unit's dependency closure, leaves first
  graph impact <unit>                        dependents, recorded cases to replay, ports to re-gate, lessons warned
  graph context <unit> [--pair <p>]          lesson pack for porting <unit> (token size vs raw evidence)
  graph why <unit>                           lessons that explain the unit's divergences, shared root, fix
  graph stats [--schema]                     counts, lessons, runs
  graph query "<cypher>" [--params <json>]   read-only Cypher
  graph similar "<text>" [--k <n>]           lessons similar to a divergence text (keyless hashed embedding)
  graph extract --lang ts|py --root <dir> (--dirs a,b | --file f) --repo <name> --url <url> --commit <sha> --out <file>

<unit> is a function name (getDaysInYear), a Unit id (pkgs/core/src/x/index.ts#x) or a graph id (date-fns:…).
Store: --store, else $TWINPORT_GRAPH, else ./graph/behaviour.rl. Relate MCP (read-only, tool arg "statement"):
  relate serve --mcp stdio --database graph/behaviour.rl --read-only
`;

const BOOL = new Set(["json", "schema", "help"]);

interface Parsed {
  pos: string[];
  flags: Record<string, string | true>;
}

export function parseGraphArgs(argv: readonly string[]): Parsed | { error: string } {
  const pos: string[] = [];
  const flags: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "-h") flags.help = true;
    else if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      const name = a.slice(2, eq < 0 ? undefined : eq);
      if (BOOL.has(name)) flags[name] = true;
      else if (eq >= 0) flags[name] = a.slice(eq + 1);
      else {
        const v = argv[i + 1];
        if (v === undefined) return { error: `missing value for --${name}` };
        flags[name] = v;
        i++;
      }
    } else pos.push(a);
  }
  return { pos, flags };
}

const ms = (x: number) => `${x < 10 ? x.toFixed(1) : Math.round(x)} ms`;
const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;

export async function runGraphCli(argv: readonly string[], io: GraphIo, ctx: GraphCliContext): Promise<number> {
  const p = parseGraphArgs(argv);
  if ("error" in p) {
    io.err(`twinport graph: ${p.error}\n${GRAPH_USAGE}`);
    return 2;
  }
  const [sub, ...rest] = p.pos;
  if (sub === undefined || p.flags.help === true || sub === "help") {
    (sub === undefined && p.flags.help !== true ? io.err : io.out)(GRAPH_USAGE);
    return sub === undefined && p.flags.help !== true ? 2 : 0;
  }
  const asJson = p.flags.json === true;
  const str = (k: string) => (typeof p.flags[k] === "string" ? (p.flags[k] as string) : undefined);
  const root = resolve(ctx.cwd, str("root") ?? ".");
  const storeFlag = str("store");
  const store = storeFlag ? resolve(ctx.cwd, storeFlag) : defaultStorePath(root, ctx.env);
  if (store === undefined && sub !== "extract") {
    io.err("twinport graph: the behaviour graph is disabled (TWINPORT_GRAPH=off)\n");
    return 1;
  }
  const pair = str("pair") ?? null;
  const needUnit = () => {
    if (rest[0] === undefined) throw new UsageError(`graph ${sub}: missing <unit>`);
    return rest[0];
  };
  const read = <T>(fn: (st: import("./store.js").Store) => T): T => {
    if (!existsSync(store!)) throw new Error(`behaviour graph not found: ${store} (run: twinport graph build)`);
    return withStore(store!, { readOnly: true }, fn);
  };

  try {
    switch (sub) {
      case "build": {
        const r = buildGraph({ root, store: store! });
        if (asJson) io.out(json(r));
        else {
          const n = r.nodes;
          io.out(
            [
              `built ${r.store} (${(r.bytes / 1024).toFixed(0)} KB, single-file Relate store)`,
              `nodes: ${Object.entries(n).map(([k, v]) => `${k} ${v}`).join(", ")}`,
              `relationships: ${Object.entries(r.relationships).map(([k, v]) => `${k} ${v}`).join(", ")}`,
              `derived: ${r.lessons} lessons, ${r.fixes} fixes`,
              `time: call graphs ${ms(r.timingsMs.callgraph)}, evidence ${ms(r.timingsMs.evidence)}, derive ${ms(r.timingsMs.derive)}, write ${ms(r.timingsMs.write)}, total ${ms(r.timingsMs.total)}`,
              "",
            ].join("\n"),
          );
        }
        return 0;
      }
      case "order":
        return read((st) => {
          const f = Q.resolveFunction(st, needUnit());
          const t = Q.timed(() => Q.portOrder(st, f.id, pair));
          if (asJson) io.out(json({ unit: f, pair, order: t.value, queryMs: t.medianMs }));
          else {
            const lines = [`port order for ${f.name} (${t.value.length} functions, leaves first${pair ? `, ${pair}` : ""}):`];
            for (const r of t.value)
              lines.push(`  ${String(r.level).padStart(2)}  ${r.function.padEnd(28)} ${r.atParity ? "at parity  " : "to port    "} ${String(r.recordedCases).padStart(4)} cases  ${r.lessons > 0 ? `${r.lessons} lesson(s)` : ""}`.trimEnd());
            lines.push(`query ${ms(t.medianMs)} (median of 5)`, "");
            io.out(lines.join("\n"));
          }
          return 0;
        });
      case "impact":
        return read((st) => {
          const f = Q.resolveFunction(st, needUnit());
          const t = Q.timed(() => Q.impact(st, f.id));
          const r = t.value;
          if (asJson) io.out(json({ unit: f, ...r, queryMs: t.medianMs }));
          else {
            const lines = [
              `impact of changing ${f.name}: ${r.dependents} functions depend on it (${r.direct} call it directly)`,
              `  recorded behaviour to replay: ${r.casesToReplay} cases in ${r.withRecordings} functions; ports to re-gate: ${r.portsToRegate}`,
              ...r.recorded.map((x) => `    ${x.function.padEnd(24)} ${String(x.cases).padStart(4)} cases  ${x.ports} port(s)`),
              `  coverage gap: ${r.dependents - r.withRecordings} dependents have no recordings yet`,
              ...(r.lessons.length > 0
                ? [`  lessons warned to all ${r.dependents} dependents before they are ported:`, ...r.lessons.map((l) => `    ${l.id}  ${l.pair}  ${l.valueClass}  (${l.role})`)]
                : []),
              `  direct callers (first 8): ${r.directSample.join(", ")}`,
              `query ${ms(t.medianMs)} (median of 5)`,
              "",
            ];
            io.out(lines.join("\n"));
          }
          return 0;
        });
      case "context":
        return read((st) => {
          const f = Q.resolveFunction(st, needUnit());
          const t = Q.timed(() => Q.lessonPack(st, f.id, pair));
          const r = t.value;
          if (asJson) io.out(json({ unit: f, ...r, queryMs: t.medianMs }));
          else {
            const lines = [
              r.lessons.length === 0 ? `no lessons reach ${f.name}${pair ? ` for ${pair}` : ""}.` : r.text,
              "",
              `lesson pack: ${r.packChars} chars ~ ${r.packTokens} tokens; raw evidence behind it: ${r.raw.runs} runs (reports + traces) + ${r.raw.ports} ports = ${r.raw.bytes} bytes ~ ${r.raw.tokens} tokens${r.raw.tokens > 0 ? ` (${(r.raw.tokens / Math.max(1, r.packTokens)).toFixed(0)}x smaller)` : ""}`,
              `tokens estimated at 4 chars/token; query ${ms(t.medianMs)} (median of 5)`,
              "",
            ];
            io.out(lines.join("\n"));
          }
          return 0;
        });
      case "why":
        return read((st) => {
          const f = Q.resolveFunction(st, needUnit());
          const t = Q.timed(() => Q.why(st, f.id));
          const r = t.value;
          if (asJson) io.out(json({ unit: f, ...r, queryMs: t.medianMs }));
          else {
            const lines: string[] = [];
            if (r.lessons.length === 0) lines.push(`${f.name} has no recorded divergences.`);
            for (const l of r.lessons) {
              const ex = (JSON.parse(l.examples) as { fn: string; args: string; source: string; target: string }[]).slice(0, 2);
              lines.push(`${f.name}: ${l.here} divergence(s) on ${l.valueClass} (${l.pair}) in ${l.runs.length} run(s)`);
              lines.push(`  ${l.note}`);
              lines.push(`  same lesson seen in: ${l.seenIn.join(", ")}`);
              if (l.roots.length > 0) lines.push(`  ${l.confidence === "shared-dependency" ? "shared root dependency" : "possible root (single witness)"}: ${l.roots.map((x) => `${x.name} (${x.distance} hop${x.distance === 1 ? "" : "s"})`).join(" -> ")}`);
              for (const e of ex) lines.push(`  e.g. ${e.fn}(${e.args}): source ${e.source}, port ${e.target}`);
              const fx = l.fixes.find((x) => x.length > 0);
              if (fx) lines.push("  fix that reached parity:", ...fx[0].split("\n").map((x) => `    ${x}`));
              else if (l.suspectLines.length > 0) lines.push(`  no fix recorded; suspect line: ${l.suspectLines[0]}`);
              lines.push("");
            }
            for (const s of r.shared) lines.push(`live check (raw divergences, no derived lesson): ${(s.functions as string[]).join(" + ")} diverged on ${s.valueClass}; every one reaches ${(s.sharedDependencies as string[]).join(", ")}`);
            lines.push(`query ${ms(t.medianMs)} (median of 5)`, "");
            io.out(lines.join("\n"));
          }
          return 0;
        });
      case "stats":
        return read((st) => {
          const t = Q.timed(() => Q.stats(st), 1);
          const r = t.value;
          if (asJson) io.out(json({ store, ...r }));
          else {
            const lines = [
              `store: ${store}`,
              `nodes: ${r.nodes.map((x) => `${x.label} ${x.n}`).join(", ")}`,
              `relationships: ${r.relationships.map((x) => `${x.type} ${x.n}`).join(", ")}`,
              `runs: ${r.runs.map((x) => `${x.pair} ${x.verdict} ${x.runs}`).join(", ")}`,
              "lessons:",
              ...r.lessons.map((l) => `  ${l.id}  ${l.pair}  ${l.valueClass}  witnesses ${(l.witnesses as string[]).join("+")}  root ${(l.roots as string[]).join(" -> ") || "-"}  ${l.divergences} divergences, applies to ${l.appliesTo}, ${l.fixes} fix(es)`),
              ...(p.flags.schema === true ? ["schema:", ...SCHEMA_TEXT.split("\n").map((x) => `  ${x}`)] : []),
              "",
            ];
            io.out(lines.join("\n"));
          }
          return 0;
        });
      case "query":
        return read((st) => {
          if (rest[0] === undefined) throw new UsageError('graph query: missing "<cypher>"');
          const params = str("params") ? (JSON.parse(str("params")!) as Record<string, unknown>) : {};
          const t = Q.timed(() => st.query(rest[0], params), 0);
          if (asJson) io.out(json({ rows: t.value, queryMs: t.firstMs }));
          else io.out(`${t.value.map((r) => JSON.stringify(r)).join("\n")}\n(${t.value.length} rows, ${ms(t.firstMs)})\n`);
          return 0;
        });
      case "similar":
        return read((st) => {
          if (rest[0] === undefined) throw new UsageError('graph similar: missing "<text>"');
          const k = Number(str("k") ?? 3);
          const t = Q.timed(() => st.query(Q.CYPHER.similarLessons, { q: embed(rest[0]), k }), 0);
          if (asJson) io.out(json({ rows: t.value, embedding: "keyless 64-d hashed char-trigram (not a language model)" }));
          else io.out(`${t.value.map((r) => `${r.score}  ${r.id}  ${r.valueClass}  ${(r.witnesses as string[]).join("+")}`).join("\n")}\n(keyless hashed embedding, ${ms(t.firstMs)})\n`);
          return 0;
        });
      case "extract": {
        const lang = str("lang");
        const sroot = str("root");
        const out = str("out");
        if ((lang !== "ts" && lang !== "py") || !sroot || !out || !str("repo") || !str("commit")) throw new UsageError("graph extract: needs --lang ts|py --root --repo --commit --out (and --dirs for ts, --file for py)");
        const r = resolve(ctx.cwd, sroot);
        const g =
          lang === "ts"
            ? extractTsCallGraph(r, listTsModules(r, (str("dirs") ?? "src").split(",")))
            : extractPyCallGraph(r, str("file") ?? "__init__.py");
        const doc: CallGraphFile = {
          schema: "twinport.callgraph/v1",
          repo: str("repo")!,
          url: str("url") ?? "",
          commit: str("commit")!,
          license: str("license") ?? "MIT",
          language: lang === "ts" ? "typescript" : "python",
          extractor: lang === "ts" ? "twinport graph extract --lang ts (TypeScript compiler API, syntactic: named imports + identifier calls)" : "twinport graph extract --lang py (top-level defs + identifier calls)",
          ...g,
        };
        writeFileSync(resolve(ctx.cwd, out), serializeCallGraph(doc));
        io.out(asJson ? json({ out, functions: g.functions.length, calls: g.calls.length }) : `wrote ${out}: ${g.functions.length} functions, ${g.calls.length} calls\n`);
        return 0;
      }
      default:
        io.err(`twinport graph: unknown subcommand: ${sub}\n${GRAPH_USAGE}`);
        return 2;
    }
  } catch (e) {
    if (e instanceof UsageError) {
      io.err(`twinport ${e.message}\n${GRAPH_USAGE}`);
      return 2;
    }
    io.err(`twinport graph ${sub}: ${(e as Error).message}\n`);
    return 1;
  }
}

class UsageError extends Error {}
