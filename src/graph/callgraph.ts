// Call-graph extraction for the Behaviour Graph.
//
// Two syntactic extractors (no type checker, no network):
//  - TypeScript/JavaScript: the TypeScript compiler API over `<dir>/index.ts`
//    style modules. Named imports + identifier calls (`f(x)`, `new F(x)`) are
//    resolved to `module#symbol`. Method calls, re-exports, aliasing through
//    objects and dynamic dispatch are NOT seen; say so wherever a number from
//    this graph is quoted.
//  - Python: top-level `def` blocks of one module and identifier calls to
//    other top-level defs of that module.
//
// The result is a compact, sorted JSON document (`CallGraphFile`) committed
// under `graph/data/`, so a fresh clone builds the graph without cloning the
// source repository. `twinport graph extract` regenerates it from a checkout.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve, dirname, sep } from "node:path";
import ts from "typescript";

export interface CallGraphFunction {
  /** `<file>#<symbol>`, the Twinport Unit id spelling (file relative to the repo root, "/" separators). */
  unit: string;
  name: string;
  module: string;
  loc: number;
  exported: boolean;
}

export interface CallGraphFile {
  schema: "twinport.callgraph/v1";
  /** Short repository key used in Function ids, e.g. "date-fns". */
  repo: string;
  url: string;
  commit: string;
  license: string;
  language: "typescript" | "javascript" | "python";
  extractor: string;
  /** Sorted by unit. */
  functions: CallGraphFunction[];
  /** `[fromUnit, toUnit]`, sorted. */
  calls: [string, string][];
}

const posix = (p: string) => p.split(sep).join("/");

/** Every `index.ts` one directory below each of `moduleDirs` (date-fns layout), or every `*.ts` file directly inside them. */
export function listTsModules(root: string, moduleDirs: readonly string[]): string[] {
  const files: string[] = [];
  for (const d of moduleDirs) {
    const abs = join(root, d);
    if (!existsSync(abs)) continue;
    for (const e of readdirSync(abs).sort()) {
      const p = join(abs, e);
      if (statSync(p).isDirectory()) {
        const idx = join(p, "index.ts");
        if (existsSync(idx)) files.push(idx);
      }
    }
  }
  return files;
}

/** Syntactic TypeScript call graph over `files` (absolute paths under `root`). */
export function extractTsCallGraph(root: string, files: readonly string[]): Pick<CallGraphFile, "functions" | "calls"> {
  const fns = new Map<string, CallGraphFunction>();
  const calls = new Set<string>();
  const rel = (f: string) => posix(relative(root, f));
  const resolveMod = (from: string, spec: string) => {
    const base = rel(resolve(dirname(from), spec));
    return base.endsWith(".ts") ? base : `${base}/index.ts`;
  };
  for (const f of files) {
    const text = readFileSync(f, "utf8");
    const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true);
    const mod = rel(f);
    const imports = new Map<string, string>();
    const locals = new Map<string, { id: string; body: ts.Node }>();
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.moduleSpecifier.text.startsWith(".")) {
        const nb = st.importClause?.namedBindings;
        if (st.importClause && !st.importClause.isTypeOnly && nb && ts.isNamedImports(nb)) {
          const target = resolveMod(f, st.moduleSpecifier.text);
          for (const el of nb.elements) if (!el.isTypeOnly) imports.set(el.name.text, `${target}#${(el.propertyName ?? el.name).text}`);
        }
      }
      const add = (name: string, node: ts.Node, body: ts.Node) => {
        const id = `${mod}#${name}`;
        const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined;
        const exported = !!mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
        const loc = text.slice(node.getStart(sf), node.end).split("\n").length;
        if (!fns.has(id)) fns.set(id, { unit: id, name, module: mod, loc, exported });
        locals.set(name, { id, body });
      };
      if (ts.isFunctionDeclaration(st) && st.name && st.body) add(st.name.text, st, st.body);
      if (ts.isVariableStatement(st))
        for (const d of st.declarationList.declarations)
          if (ts.isIdentifier(d.name) && d.initializer && (ts.isArrowFunction(d.initializer) || ts.isFunctionExpression(d.initializer)))
            add(d.name.text, st, d.initializer);
    }
    for (const { id, body } of locals.values()) {
      const visit = (n: ts.Node): void => {
        if ((ts.isCallExpression(n) || ts.isNewExpression(n)) && ts.isIdentifier(n.expression)) {
          const tgt = imports.get(n.expression.text) ?? locals.get(n.expression.text)?.id;
          if (tgt && tgt !== id) calls.add(`${id}\u0000${tgt}`);
        }
        ts.forEachChild(n, visit);
      };
      visit(body);
    }
  }
  const edges = [...calls].map((s) => s.split("\u0000") as [string, string]).filter(([, to]) => fns.has(to));
  return { functions: [...fns.values()].sort((a, b) => a.unit.localeCompare(b.unit)), calls: edges.sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])) };
}

/** Python: top-level defs of one module and identifier calls between them. `file` is relative to `root`. */
export function extractPyCallGraph(root: string, file: string): Pick<CallGraphFile, "functions" | "calls"> {
  const text = readFileSync(join(root, file), "utf8");
  const lines = text.split("\n");
  const defs: { name: string; start: number; end: number }[] = [];
  lines.forEach((l, i) => {
    const m = /^def\s+([A-Za-z_]\w*)\s*\(/.exec(l);
    if (m) defs.push({ name: m[1], start: i, end: lines.length });
  });
  for (let k = 0; k < defs.length; k++) {
    let end = k + 1 < defs.length ? defs[k + 1].start : lines.length;
    // A top-level statement (not a decorator/comment/blank) ends the def earlier.
    for (let i = defs[k].start + 1; i < end; i++) if (/^[A-Za-z_]/.test(lines[i])) { end = i; break; }
    while (end > defs[k].start + 1 && lines[end - 1].trim() === "") end--;
    defs[k].end = end;
  }
  const names = new Set(defs.map((d) => d.name));
  const functions: CallGraphFunction[] = defs.map((d) => ({ unit: `${file}#${d.name}`, name: d.name, module: file, loc: d.end - d.start, exported: !d.name.startsWith("_") }));
  const calls = new Set<string>();
  for (const d of defs) {
    const body = lines
      .slice(d.start + 1, d.end)
      .join("\n")
      .replace(/("""|''')[\s\S]*?\1/g, '""')
      .split("\n")
      .map((l) => l.replace(/(["'])(?:\\.|(?!\1).)*\1/g, '""').replace(/#.*$/, ""))
      .join("\n");
    for (const m of body.matchAll(/(?<![\w.])([A-Za-z_]\w*)\s*\(/g)) if (names.has(m[1]) && m[1] !== d.name) calls.add(`${file}#${d.name}\u0000${file}#${m[1]}`);
  }
  return {
    functions: functions.sort((a, b) => a.unit.localeCompare(b.unit)),
    calls: [...calls].map((s) => s.split("\u0000") as [string, string]).sort((a, b) => (a[0] + a[1]).localeCompare(b[0] + b[1])),
  };
}

export function readCallGraph(path: string): CallGraphFile {
  const g = JSON.parse(readFileSync(path, "utf8")) as CallGraphFile;
  if (g.schema !== "twinport.callgraph/v1") throw new Error(`${path}: not a twinport.callgraph/v1 document`);
  return g;
}

/** Every call-graph JSON in `dir`, sorted by file name. */
export function loadCallGraphs(dir: string): CallGraphFile[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith(".callgraph.json"))
    .sort()
    .map((f) => readCallGraph(join(dir, f)));
}

/** Compact JSON: one function / one edge per line, so the committed file diffs well. */
export function serializeCallGraph(g: CallGraphFile): string {
  const head = { schema: g.schema, repo: g.repo, url: g.url, commit: g.commit, license: g.license, language: g.language, extractor: g.extractor };
  const h = JSON.stringify(head, null, 2).slice(0, -2);
  const fl = g.functions.map((f) => `    ${JSON.stringify(f)}`).join(",\n");
  const cl = g.calls.map((c) => `    ${JSON.stringify(c)}`).join(",\n");
  return `${h},\n  "functions": [\n${fl}\n  ],\n  "calls": [\n${cl}\n  ]\n}\n`;
}
