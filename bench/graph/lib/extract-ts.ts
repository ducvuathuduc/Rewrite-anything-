// Two independent call-graph extractors for a TypeScript/JavaScript library.
//
//  - syntacticGraph(): what the Relate behaviour graph is built from. Per file, no type
//    checker: an edge A->B when A's body references an identifier bound to B by a
//    named/default import or by a top-level declaration in the same file.
//  - semanticGraph(): the GROUND TRUTH used to score every method. One ts.Program over
//    all files; every identifier in A's body is resolved with the TypeChecker
//    (following import aliases and re-exports) to its declaration; an edge A->B when
//    that declaration is unit B. Value references count (a function passed as a
//    callback must be ported too), type-only references do not.
//
// Units are top-level function declarations, `const x = <function|arrow|object|call>`
// and `export default function`. Unit id: "<relative file>#<name>".
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

export interface Unit { id: string; name: string; file: string; line: number; loc: number; exported: boolean }
export interface CallGraph {
  lib: string;
  lang: "typescript" | "javascript" | "python";
  source: string;
  extractor: string;
  units: Unit[];
  /** [fromIndex, toIndex] into units */
  edges: [number, number][];
}

interface Decl { name: string; node: ts.Node; body: ts.Node; exported: boolean }

function topDecls(sf: ts.SourceFile): Decl[] {
  const out: Decl[] = [];
  const isExported = (n: ts.Node) =>
    !!(ts.canHaveModifiers(n) && ts.getModifiers(n)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword));
  for (const st of sf.statements) {
    if (ts.isFunctionDeclaration(st) && st.body) {
      const name = st.name?.text ?? "default";
      out.push({ name, node: st, body: st.body, exported: isExported(st) });
    } else if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations) {
        if (!ts.isIdentifier(d.name) || !d.initializer) continue;
        const init = d.initializer;
        if (ts.isArrowFunction(init) || ts.isFunctionExpression(init) || ts.isObjectLiteralExpression(init) || ts.isCallExpression(init))
          out.push({ name: d.name.text, node: st, body: init, exported: isExported(st) });
      }
    }
  }
  return out;
}

function listFiles(root: string, include: (rel: string) => boolean): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (include(path.relative(root, p).split(path.sep).join("/"))) out.push(p);
    }
  };
  walk(root);
  return out.sort();
}

function locOf(sf: ts.SourceFile, n: ts.Node): number {
  return sf.text.slice(n.getStart(sf), n.end).split("\n").length;
}

/** Resolve a relative module specifier the way a bundler would (.ts/.js/index). */
function resolveSpec(fromAbs: string, spec: string, known: Set<string>): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = path.resolve(path.dirname(fromAbs), spec);
  const cands = [base, base.replace(/\.js$/, ".ts"), base + ".ts", base + ".js", path.join(base, "index.ts"), path.join(base, "index.js")];
  return cands.find((c) => known.has(c));
}

export function syntacticGraph(lib: string, lang: CallGraph["lang"], source: string, root: string, include: (rel: string) => boolean): CallGraph {
  const files = listFiles(root, include);
  const known = new Set(files);
  const rel = (f: string) => path.relative(root, f).split(path.sep).join("/");
  const units: Unit[] = [];
  const index = new Map<string, number>();
  const perFile: { file: string; sf: ts.SourceFile; decls: Decl[] }[] = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, fs.readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true);
    const decls = topDecls(sf);
    for (const d of decls) {
      const id = `${rel(f)}#${d.name}`;
      if (index.has(id)) continue;
      index.set(id, units.length);
      units.push({ id, name: d.name, file: rel(f), line: sf.getLineAndCharacterOfPosition(d.node.getStart(sf)).line + 1, loc: locOf(sf, d.node), exported: d.exported });
    }
    perFile.push({ file: f, sf, decls });
  }
  const edges = new Set<string>();
  for (const { file, sf, decls } of perFile) {
    const bind = new Map<string, string>();
    for (const st of sf.statements) {
      if (!ts.isImportDeclaration(st) || !st.importClause || st.importClause.isTypeOnly) continue;
      const target = resolveSpec(file, (st.moduleSpecifier as ts.StringLiteral).text, known);
      if (!target) continue;
      const tr = rel(target);
      if (st.importClause.name) bind.set(st.importClause.name.text, `${tr}#default`);
      const nb = st.importClause.namedBindings;
      if (nb && ts.isNamedImports(nb))
        for (const el of nb.elements) if (!el.isTypeOnly) bind.set(el.name.text, `${tr}#${(el.propertyName ?? el.name).text}`);
    }
    for (const d of decls) bind.set(d.name, `${rel(file)}#${d.name}`);
    // default export of a named function: `export default foo` -> alias
    for (const st of sf.statements)
      if (ts.isExportAssignment(st) && ts.isIdentifier(st.expression)) {
        const target = bind.get(st.expression.text);
        if (target && !index.has(`${rel(file)}#default`)) aliasDefault.set(`${rel(file)}#default`, target);
      }
    for (const d of decls) {
      const from = `${rel(file)}#${d.name}`;
      const visit = (n: ts.Node) => {
        if (ts.isIdentifier(n) && !(n.parent && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) && !(n.parent && ts.isPropertyAssignment(n.parent) && n.parent.name === n)) {
          const t = bind.get(n.text);
          if (t && t !== from) edges.add(`${from}\u0000${t}`);
        }
        if (ts.isTypeNode(n)) return; // skip type positions
        ts.forEachChild(n, visit);
      };
      visit(d.body);
    }
  }
  const out: [number, number][] = [];
  for (const e of edges) {
    const [a, b0] = e.split("\u0000");
    const b = aliasDefault.get(b0) ?? b0;
    const ia = index.get(a), ib = index.get(b);
    if (ia !== undefined && ib !== undefined && ia !== ib) out.push([ia, ib]);
  }
  aliasDefault.clear();
  return { lib, lang, source, extractor: "syntactic: per-file imports + identifier references (no type checker)", units, edges: dedupe(out) };
}
const aliasDefault = new Map<string, string>();

function dedupe(e: [number, number][]): [number, number][] {
  const s = new Set(e.map(([a, b]) => `${a},${b}`));
  return [...s].map((x) => x.split(",").map(Number) as [number, number]).sort((x, y) => x[0] - y[0] || x[1] - y[1]);
}

export function semanticGraph(lib: string, lang: CallGraph["lang"], source: string, root: string, include: (rel: string) => boolean, unitsFrom: CallGraph): CallGraph {
  const files = listFiles(root, include);
  const program = ts.createProgram(files, {
    allowJs: true, checkJs: false, noEmit: true, target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true, skipLibCheck: true, types: [],
  });
  const checker = program.getTypeChecker();
  const rel = (f: string) => path.relative(root, f).split(path.sep).join("/");
  // map declaration node -> unit id
  const units = unitsFrom.units;
  const index = new Map(units.map((u, i) => [u.id, i] as const));
  const declToUnit = new Map<ts.Node, number>();
  const bodies: { from: number; body: ts.Node }[] = [];
  for (const f of files) {
    const sf = program.getSourceFile(f);
    if (!sf) continue;
    for (const d of topDecls(sf)) {
      const i = index.get(`${rel(f)}#${d.name}`);
      if (i === undefined) continue;
      declToUnit.set(d.node, i);
      if (ts.isVariableStatement(d.node)) for (const v of d.node.declarationList.declarations) declToUnit.set(v, i);
      bodies.push({ from: i, body: d.body });
    }
  }
  const unitOfSymbol = (sym: ts.Symbol | undefined): number | undefined => {
    if (!sym) return undefined;
    let s = sym;
    for (let k = 0; k < 8 && s.flags & ts.SymbolFlags.Alias; k++) {
      try { s = checker.getAliasedSymbol(s); } catch { break; }
    }
    for (const d of s.declarations ?? []) {
      const u = declToUnit.get(d);
      if (u !== undefined) return u;
      // `export default foo;` where foo is a unit
      if (ts.isExportAssignment(d) && ts.isIdentifier(d.expression)) return unitOfSymbol(checker.getSymbolAtLocation(d.expression));
    }
    return undefined;
  };
  const edges: [number, number][] = [];
  for (const { from, body } of bodies) {
    const visit = (n: ts.Node) => {
      if (ts.isTypeNode(n)) return;
      if (ts.isIdentifier(n)) {
        const p = n.parent;
        const isPropName = p && (ts.isPropertyAccessExpression(p) && p.name === n);
        if (!isPropName) {
          let sym = checker.getSymbolAtLocation(n);
          if (p && ts.isShorthandPropertyAssignment(p)) sym = checker.getShorthandAssignmentValueSymbol(p) ?? sym;
          const u = unitOfSymbol(sym);
          if (u !== undefined && u !== from) edges.push([from, u]);
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(body);
  }
  return { lib, lang, source, extractor: "semantic: one ts.Program, TypeChecker symbol resolution through aliases/re-exports, value references", units, edges: dedupe(edges) };
}
