// Node adapter for TypeScript and JavaScript (task 12.1; Requirements 2.1, 3.3, 3.4;
// design "Adapter registry", "Runner harness protocol and pinned-environment injection").
//
// Source side (TypeScript and JavaScript):
// - discoverUnits: exported functions of every source file, read with the
//   TypeScript compiler API (the planner's date-fns directory layout does not
//   fit an arbitrary project, so only its approach is shared: AST, never regex).
// - readSignature: parameter and return types from the type checker; in a
//   JavaScript file the checker reads the JSDoc tags (`@param {number} x`,
//   `@returns {string}`). A type with no Canonical_Value form (any, an object
//   literal, a tuple, a class instance other than Date, Map, Set, Uint8Array)
//   stops with SignatureError naming the parameter.
// - harvestRealInputs: calls to the Unit in test files (`*.test.*`, `*.spec.*`,
//   `test.ts`, files under `test/`, `tests/`, `__tests__/`) whose arguments are
//   all literals; any other call is counted as skipped.
// - runCase: the Unit's import closure is transpiled with the `typescript`
//   package to `.mjs` files in a temporary directory (relative specifiers are
//   rewritten to the emitted files), then harness/node/runner.mjs runs the Case
//   through runCaseInChild. The source checkout is never written.
//
// Target side (TypeScript): build runs `tsc --noEmit` on the port directory
// (its own tsconfig.json when present); runCase transpiles the port the same way.
//
// Number tags: the runner sends a JS number as int when it is a safe integer
// and not -0, else as float (task 4.4). This adapter retags by the
// Unit_Signature: a value declared float (TS `number`) that arrived as int
// becomes float; a value declared int only (TS `bigint`, or an int parameter of
// another source language) that arrived as an integral float becomes int.

import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";
import { CANONICAL_TAGS, type Canonical, type CanonicalTag, floatText, parseFloatText } from "../../engine/canonical.js";
import { childEnv, runCaseInChild, runChild } from "../../engine/child-runner.js";
import type { Case, CanonicalType, ObservationView, ParamSignature, UnitRef, UnitSignature } from "../../engine/types.js";
import type { BuildResult, CaseEnv, CaseResult, HarvestResult, SourceAdapter, TargetAdapter, ToolchainReq } from "../types.js";

/** The Node runner harness, from `src/adapters/lang` or `dist/adapters/lang`. */
export const NODE_RUNNER_PATH: string = fileURLToPath(new URL("../../../harness/node/runner.mjs", import.meta.url));

/** Parent variables a Node child needs (Requirement 6.9). */
export const NODE_TOOLCHAIN_VARS: readonly string[] = ["SYSTEMROOT", "PATH"];

/** Wall-clock limit of one `tsc --noEmit` run. */
export const TSC_TIMEOUT_MS = 300_000;

const SOURCE_EXTS = [".ts", ".tsx", ".mts", ".js", ".mjs", ".jsx"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "coverage"]);
const TEST_DIRS = new Set(["test", "tests", "__tests__"]);
const TEST_FILE = /\.(test|spec)\.[cm]?[jt]sx?$/;

/** A Unit_Signature that has no Canonical_Value form. */
export class SignatureError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SignatureError";
  }
}

// ---------------------------------------------------------------------------
// Toolchains

/** Path of the `tsc` entry script of the installed `typescript` package, or undefined. */
export function tscScriptPath(): string | undefined {
  try {
    const pkg = createRequire(import.meta.url).resolve("typescript/package.json");
    const p = join(dirname(pkg), "bin", "tsc");
    return existsSync(p) ? p : undefined;
  } catch {
    return undefined;
  }
}

/** The `node` toolchain, queried through the running Node executable (no shell, no `.cmd` shim). */
export function nodeToolchain(adapter: "source" | "target"): ToolchainReq {
  return {
    adapter,
    name: "node",
    versionQuery: { command: process.execPath, args: ["--version"] },
    installHint: "Install Node.js 20 or later from https://nodejs.org and put node on PATH",
    envVars: [...NODE_TOOLCHAIN_VARS],
  };
}

/** The `tsc` toolchain, run as `node <typescript>/bin/tsc` because a `.cmd` shim needs a shell. */
export function tscToolchain(adapter: "source" | "target"): ToolchainReq {
  const script = tscScriptPath();
  return {
    adapter,
    name: "tsc",
    versionQuery: script === undefined ? { command: "tsc", args: ["--version"] } : { command: process.execPath, args: [script, "--version"] },
    installHint: "Run npm install in the twinport package (it depends on typescript 5.9)",
    envVars: [...NODE_TOOLCHAIN_VARS],
  };
}

// ---------------------------------------------------------------------------
// Files

const toPosix = (p: string): string => p.split(sep).join("/");

function isSourceFile(name: string): boolean {
  return SOURCE_EXTS.includes(extname(name)) && !name.endsWith(".d.ts") && !name.endsWith(".d.mts");
}

/** True for a test file: `*.test.*`, `*.spec.*`, `test.ts|js`, or a file under test/, tests/, __tests__/. */
export function isTestPath(relPath: string): boolean {
  const parts = toPosix(relPath).split("/");
  const name = parts[parts.length - 1];
  if (TEST_FILE.test(name) || /^test\.[cm]?[jt]sx?$/.test(name)) return true;
  return parts.slice(0, -1).some((d) => TEST_DIRS.has(d));
}

/** Source files under `root`, sorted, skipping node_modules, build output and dot directories. */
function walk(root: string): string[] {
  const out: string[] = [];
  const visit = (dir: string): void => {
    let names: string[];
    try {
      names = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith(".")) continue;
      const full = join(dir, n);
      let st;
      try {
        st = statSync(full);
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(n)) visit(full);
      } else if (isSourceFile(n)) out.push(full);
    }
  };
  visit(root);
  return out;
}

function isFile(p: string): boolean {
  try {
    return statSync(p).isFile();
  } catch {
    return false;
  }
}

const JS_TO_TS: Record<string, string[]> = { ".js": [".ts", ".tsx"], ".mjs": [".mts"], ".jsx": [".tsx"] };

/** Resolves a relative import specifier to a file, the way TypeScript sources write them. */
export function resolveRelative(fromFile: string, spec: string): string | undefined {
  if (!spec.startsWith(".")) return undefined;
  const base = resolve(dirname(fromFile), spec);
  const ext = extname(base);
  const candidates: string[] = [];
  for (const swap of JS_TO_TS[ext] ?? []) candidates.push(base.slice(0, -ext.length) + swap);
  candidates.push(base);
  for (const e of SOURCE_EXTS) candidates.push(base + e);
  for (const e of SOURCE_EXTS) candidates.push(join(base, `index${e}`));
  return candidates.find(isFile);
}

// ---------------------------------------------------------------------------
// Types: TypeScript -> CanonicalType

const PROGRAM_OPTIONS: ts.CompilerOptions = {
  allowJs: true,
  strict: true,
  noEmit: true,
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  allowImportingTsExtensions: true,
  skipLibCheck: true,
};

function typeKey(t: CanonicalType): string {
  return JSON.stringify(t);
}

function unionOf(members: CanonicalType[]): CanonicalType {
  const flat: CanonicalType[] = [];
  const seen = new Set<string>();
  for (const m of members.flatMap((x) => (x.t === "union" ? x.of : [x]))) {
    const k = typeKey(m);
    if (!seen.has(k)) {
      seen.add(k);
      flat.push(m);
    }
  }
  // Checker member order follows internal type ids; sort so a signature reads the same in every program.
  flat.sort((a, b) => CANONICAL_TAGS.indexOf(a.t as CanonicalTag) - CANONICAL_TAGS.indexOf(b.t as CanonicalTag) || (typeKey(a) < typeKey(b) ? -1 : typeKey(a) > typeKey(b) ? 1 : 0));
  return flat.length === 1 ? flat[0] : { t: "union", of: flat };
}

/** The Canonical_Value type of a checker type; throws SignatureError naming `where` when there is none. */
export function canonicalTypeOf(checker: ts.TypeChecker, type: ts.Type, where: string, depth = 0): CanonicalType {
  const fail = (why: string): never => {
    throw new SignatureError(`${where}: type ${checker.typeToString(type)} ${why}`);
  };
  if (depth > 32) fail("nests too deeply");
  const f = type.flags;
  if (f & ts.TypeFlags.TypeParameter) {
    const c = checker.getBaseConstraintOfType(type);
    if (c === undefined || c === type || c.flags & (ts.TypeFlags.Unknown | ts.TypeFlags.Any)) fail("is an unconstrained type parameter");
    return canonicalTypeOf(checker, c!, where, depth + 1);
  }
  if (f & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) fail("has no Canonical_Value form (declare a type or a JSDoc @param type)");
  if (f & ts.TypeFlags.EnumLike) fail("is an enum, which has no Canonical_Value form");
  if (f & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) return { t: "bool" };
  if (type.isUnion()) return unionOf(type.types.map((m) => canonicalTypeOf(checker, m, where, depth + 1)));
  if (f & (ts.TypeFlags.Number | ts.TypeFlags.NumberLiteral)) return { t: "float" };
  if (f & (ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral)) return { t: "int" };
  if (f & (ts.TypeFlags.String | ts.TypeFlags.StringLiteral | ts.TypeFlags.TemplateLiteral | ts.TypeFlags.StringMapping)) return { t: "str" };
  if (f & ts.TypeFlags.Null) return { t: "null" };
  if (f & (ts.TypeFlags.Undefined | ts.TypeFlags.Void | ts.TypeFlags.Never)) return { t: "undefined" };
  if (f & ts.TypeFlags.Object) {
    if (checker.isTupleType(type)) fail("is a tuple, which has no Canonical_Value form");
    const args = (): readonly ts.Type[] => checker.getTypeArguments(type as ts.TypeReference);
    if (checker.isArrayType(type)) return { t: "list", of: canonicalTypeOf(checker, args()[0], where, depth + 1) };
    const name = type.getSymbol()?.getName();
    switch (name) {
      case "Date":
        return { t: "datetime" };
      case "Uint8Array":
      case "Buffer":
        return { t: "bytes" };
      case "Set":
      case "ReadonlySet":
        return { t: "set", of: canonicalTypeOf(checker, args()[0], where, depth + 1) };
      case "Map":
      case "ReadonlyMap":
        return {
          t: "map",
          key: canonicalTypeOf(checker, args()[0], where, depth + 1),
          value: canonicalTypeOf(checker, args()[1], where, depth + 1),
        };
    }
  }
  return fail("has no Canonical_Value form");
}

/** The function-typed export named `symbol` of a source file, or undefined. */
function exportedFunction(checker: ts.TypeChecker, sf: ts.SourceFile, symbol: string): { sym: ts.Symbol; decl: ts.Declaration } | undefined {
  const mod = checker.getSymbolAtLocation(sf);
  if (mod === undefined) return undefined;
  const exp = checker.getExportsOfModule(mod).find((s) => s.getName() === symbol);
  if (exp === undefined) return undefined;
  const sym = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
  const decl = sym.valueDeclaration ?? sym.declarations?.[0];
  if (decl === undefined) return undefined;
  return { sym, decl };
}

function callSignatures(checker: ts.TypeChecker, sym: ts.Symbol, decl: ts.Declaration): readonly ts.Signature[] {
  return checker.getTypeOfSymbolAtLocation(sym, decl).getCallSignatures();
}

/** Reads a Unit_Signature from a program; `absFile` must be one of its root files. */
export function signatureFromProgram(program: ts.Program, absFile: string, unit: UnitRef): UnitSignature {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(absFile);
  if (sf === undefined) throw new SignatureError(`${unit.file}: file not found`);
  const found = exportedFunction(checker, sf, unit.symbol);
  if (found === undefined) throw new SignatureError(`${unit.file} exports no function ${unit.symbol}`);
  const sigs = callSignatures(checker, found.sym, found.decl);
  if (sigs.length === 0) throw new SignatureError(`${unit.file}#${unit.symbol} is not a function`);
  if (sigs.length > 1) throw new SignatureError(`${unit.file}#${unit.symbol} has ${sigs.length} overloads; one call signature is needed`);
  const sig = sigs[0];
  const where = `${unit.file}#${unit.symbol}`;
  const params: ParamSignature[] = sig.getParameters().map((p) => {
    const decl = p.valueDeclaration;
    if (decl !== undefined && ts.isParameter(decl) && decl.dotDotDotToken !== undefined) {
      throw new SignatureError(`${where} parameter ${p.getName()}: a rest parameter has no fixed arity`);
    }
    const t = checker.getTypeOfSymbolAtLocation(p, decl ?? found.decl);
    let ct = canonicalTypeOf(checker, t, `${where} parameter ${p.getName()}`);
    if (decl !== undefined && ts.isParameter(decl) && checker.isOptionalParameter(decl)) ct = unionOf([ct, { t: "undefined" }]);
    return { name: p.getName(), type: ct };
  });
  const ret = sig.getReturnType();
  const returns = canonicalTypeOf(checker, checker.getAwaitedType(ret) ?? ret, `${where} return`);
  return { unit: { file: unit.file, symbol: unit.symbol }, params, returns };
}

// ---------------------------------------------------------------------------
// Number retagging

/** Top-level tags a type accepts. */
function acceptedTags(t: CanonicalType): Set<string> {
  return new Set(t.t === "union" ? t.of.flatMap((m) => [...acceptedTags(m)]) : [t.t]);
}

function memberWithTag(t: CanonicalType, tag: string): CanonicalType | undefined {
  if (t.t === "union") {
    for (const m of t.of) {
      const hit = memberWithTag(m, tag);
      if (hit !== undefined) return hit;
    }
    return undefined;
  }
  return t.t === tag ? t : undefined;
}

/**
 * Retags int and float at every depth by the declared type: an int where only
 * float is declared becomes float; an integral finite float where only int is
 * declared becomes int. Everything else is returned unchanged.
 */
export function retag(value: Canonical, type: CanonicalType): Canonical {
  const tags = acceptedTags(type);
  if (value.t === "int" && !tags.has("int") && tags.has("float")) return { t: "float", v: floatText(Number(BigInt(value.v))) };
  if (value.t === "float" && !tags.has("float") && tags.has("int")) {
    const n = parseFloatText(value.v);
    if (n !== undefined && Number.isFinite(n) && Number.isInteger(n)) return { t: "int", v: BigInt(n).toString() };
    return value;
  }
  const member = memberWithTag(type, value.t);
  if (member === undefined) return value;
  if (value.t === "list" && member.t === "list") return { t: "list", v: value.v.map((m) => retag(m, member.of)) };
  if (value.t === "set" && member.t === "set") return { t: "set", v: value.v.map((m) => retag(m, member.of)) };
  if (value.t === "map" && member.t === "map") return { t: "map", v: value.v.map(([k, x]) => [retag(k, member.key), retag(x, member.value)]) };
  return value;
}

/** Retags a Case outcome: the return value by `returns`, each mutated argument by its parameter type. */
export function retagObservation(obs: ObservationView, signature: UnitSignature): ObservationView {
  if (obs.kind === "missing") return obs;
  const mutated = obs.mutated.map((m) => {
    const p = signature.params[m.position];
    return p === undefined ? m : { ...m, value: retag(m.value, p.type) };
  });
  return obs.kind === "return" ? { ...obs, value: retag(obs.value, signature.returns), mutated } : { ...obs, mutated };
}

// ---------------------------------------------------------------------------
// Literal harvesting

const ISO_INSTANT = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2}))?$/;
const MAX_DATE_MS = 8.64e15;

function unwrap(e: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression(e)) {
    e = e.expression;
  }
  return e;
}

function numberLiteral(e: ts.Expression): number | bigint | undefined {
  e = unwrap(e);
  if (ts.isNumericLiteral(e)) return Number(e.text.replace(/_/g, ""));
  if (ts.isBigIntLiteral(e)) return BigInt(e.text.slice(0, -1).replace(/_/g, ""));
  if (ts.isIdentifier(e) && (e.text === "NaN" || e.text === "Infinity")) return e.text === "NaN" ? NaN : Infinity;
  if (ts.isPrefixUnaryExpression(e) && (e.operator === ts.SyntaxKind.MinusToken || e.operator === ts.SyntaxKind.PlusToken)) {
    const n = numberLiteral(e.operand);
    if (n === undefined) return undefined;
    if (e.operator === ts.SyntaxKind.PlusToken) return typeof n === "bigint" ? undefined : n;
    return -n;
  }
  return undefined;
}

function numberCanonical(n: number | bigint, expected: CanonicalType | undefined): Canonical {
  if (typeof n === "bigint") return { t: "int", v: n.toString() };
  const tags = expected === undefined ? new Set<string>() : acceptedTags(expected);
  if (!tags.has("float") && tags.has("int") && Number.isSafeInteger(n)) return { t: "int", v: String(n === 0 ? 0 : n) };
  return { t: "float", v: floatText(n) };
}

/** The Canonical_Value of a literal expression, or undefined when it is not all literal. */
export function literalCanonical(expr: ts.Expression, expected?: CanonicalType): Canonical | undefined {
  const e = unwrap(expr);
  const n = numberLiteral(e);
  if (n !== undefined) return numberCanonical(n, expected);
  if (ts.isStringLiteral(e) || ts.isNoSubstitutionTemplateLiteral(e)) return { t: "str", v: e.text };
  if (e.kind === ts.SyntaxKind.TrueKeyword) return { t: "bool", v: true };
  if (e.kind === ts.SyntaxKind.FalseKeyword) return { t: "bool", v: false };
  if (e.kind === ts.SyntaxKind.NullKeyword) return { t: "null" };
  if (ts.isIdentifier(e) && e.text === "undefined") return { t: "undefined" };
  if (ts.isVoidExpression(e) && ts.isNumericLiteral(unwrap(e.expression))) return { t: "undefined" };
  const sub = (tag: "list" | "set"): CanonicalType | undefined => {
    const m = expected === undefined ? undefined : memberWithTag(expected, tag);
    return m !== undefined && (m.t === "list" || m.t === "set") ? m.of : undefined;
  };
  const elements = (arr: ts.ArrayLiteralExpression, of: CanonicalType | undefined): Canonical[] | undefined => {
    const out: Canonical[] = [];
    for (const el of arr.elements) {
      if (ts.isSpreadElement(el) || ts.isOmittedExpression(el)) return undefined;
      const c = literalCanonical(el, of);
      if (c === undefined) return undefined;
      out.push(c);
    }
    return out;
  };
  if (ts.isArrayLiteralExpression(e)) {
    const v = elements(e, sub("list"));
    return v === undefined ? undefined : { t: "list", v };
  }
  if (ts.isNewExpression(e) && ts.isIdentifier(e.expression)) {
    const args = e.arguments ?? ts.factory.createNodeArray<ts.Expression>();
    const ctor = e.expression.text;
    if (ctor === "Set") {
      if (args.length === 0) return { t: "set", v: [] };
      const a = unwrap(args[0]);
      if (args.length !== 1 || !ts.isArrayLiteralExpression(a)) return undefined;
      const v = elements(a, sub("set"));
      return v === undefined ? undefined : { t: "set", v };
    }
    if (ctor === "Map") {
      const m = expected === undefined ? undefined : memberWithTag(expected, "map");
      const kt = m?.t === "map" ? m.key : undefined;
      const vt = m?.t === "map" ? m.value : undefined;
      if (args.length === 0) return { t: "map", v: [] };
      const a = unwrap(args[0]);
      if (args.length !== 1 || !ts.isArrayLiteralExpression(a)) return undefined;
      const v: [Canonical, Canonical][] = [];
      for (const el of a.elements) {
        const pair = unwrap(el as ts.Expression);
        if (!ts.isArrayLiteralExpression(pair) || pair.elements.length !== 2) return undefined;
        const k = literalCanonical(pair.elements[0], kt);
        const x = literalCanonical(pair.elements[1], vt);
        if (k === undefined || x === undefined) return undefined;
        v.push([k, x]);
      }
      return { t: "map", v };
    }
    if (ctor === "Date" && args.length === 1) {
      const a = unwrap(args[0]);
      const ms = numberLiteral(a);
      if (typeof ms === "number") {
        return Number.isInteger(ms) && Math.abs(ms) <= MAX_DATE_MS ? { t: "datetime", v: { ms: String(ms === 0 ? 0 : ms) } } : undefined;
      }
      if ((ts.isStringLiteral(a) || ts.isNoSubstitutionTemplateLiteral(a)) && ISO_INSTANT.test(a.text)) {
        const t = Date.parse(a.text);
        return Number.isNaN(t) ? undefined : { t: "datetime", v: { ms: String(t) } };
      }
      return undefined;
    }
    if (ctor === "Uint8Array" && args.length === 1) {
      const a = unwrap(args[0]);
      if (!ts.isArrayLiteralExpression(a)) return undefined;
      const bytes: number[] = [];
      for (const el of a.elements) {
        const b = ts.isSpreadElement(el) || ts.isOmittedExpression(el) ? undefined : numberLiteral(el);
        if (typeof b !== "number" || !Number.isInteger(b) || b < 0 || b > 255) return undefined;
        bytes.push(b);
      }
      return { t: "bytes", v: Buffer.from(bytes).toString("base64") };
    }
  }
  return undefined;
}

/** Real_Inputs from the calls to the Unit in one test file. */
export function harvestFile(testFile: string, text: string, unitAbsFile: string, signature: UnitSignature): HarvestResult {
  const sf = ts.createSourceFile(testFile, text, ts.ScriptTarget.Latest, true);
  const symbol = signature.unit.symbol;
  const direct = new Set<string>();
  const namespaces = new Set<string>();
  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const target = resolveRelative(testFile, stmt.moduleSpecifier.text);
    if (target === undefined || resolve(target) !== resolve(unitAbsFile)) continue;
    const clause = stmt.importClause;
    if (clause === undefined || clause.isTypeOnly) continue;
    if (clause.name !== undefined && symbol === "default") direct.add(clause.name.text);
    const nb = clause.namedBindings;
    if (nb !== undefined && ts.isNamespaceImport(nb)) namespaces.add(nb.name.text);
    else if (nb !== undefined) {
      for (const el of nb.elements) if (!el.isTypeOnly && (el.propertyName ?? el.name).text === symbol) direct.add(el.name.text);
    }
  }
  const cases: Case[] = [];
  let skipped = 0;
  if (direct.size === 0 && namespaces.size === 0) return { cases, skipped };
  const params = signature.params;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      const callee = unwrap(node.expression);
      const hit =
        (ts.isIdentifier(callee) && direct.has(callee.text)) ||
        (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && namespaces.has(callee.expression.text) && callee.name.text === symbol);
      if (hit) {
        const args: Canonical[] = [];
        let ok = node.arguments.length <= params.length;
        for (let i = 0; ok && i < params.length; i++) {
          const a = node.arguments[i];
          if (a === undefined) {
            // A missing trailing argument is `undefined` in JavaScript; keep the Case only when the type allows it.
            if (acceptedTags(params[i].type).has("undefined")) args.push({ t: "undefined" });
            else ok = false;
            continue;
          }
          const c = ts.isSpreadElement(a) ? undefined : literalCanonical(a, params[i].type);
          if (c === undefined) ok = false;
          else args.push(c);
        }
        if (ok) cases.push({ origin: "real", args });
        else skipped++;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { cases, skipped };
}

// ---------------------------------------------------------------------------
// Transpiling a module closure to .mjs

interface EmitTree {
  root: string;
  outDir: string;
  /** Absolute source file -> emitted path relative to outDir, "/" separated. */
  emitted: Map<string, string>;
}

function emittedRel(tree: EmitTree, abs: string): string {
  return `${toPosix(relative(tree.root, abs))}.mjs`;
}

function relSpec(fromRel: string, toRel: string): string {
  const r = toPosix(relative(dirname(fromRel), toRel));
  return r.startsWith(".") ? r : `./${r}`;
}

/** Transpiles `abs` and every relative import it reaches into the tree; returns its emitted path. */
function emitClosure(tree: EmitTree, abs: string): string {
  const done = tree.emitted.get(abs);
  if (done !== undefined) return done;
  const rel = emittedRel(tree, abs);
  tree.emitted.set(abs, rel);
  const text = readFileSync(abs, "utf-8");
  const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const visit = (node: ts.Node): void => {
    let spec: ts.Expression | undefined;
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) spec = node.moduleSpecifier;
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) spec = node.arguments[0];
    if (spec !== undefined && ts.isStringLiteral(spec) && spec.text.startsWith(".")) {
      const target = resolveRelative(abs, spec.text);
      if (target !== undefined && isSourceFile(target)) {
        const targetRel = emitClosure(tree, target);
        edits.push({ start: spec.getStart(sf), end: spec.getEnd(), text: JSON.stringify(relSpec(rel, targetRel)) });
      } else {
        // A data file (JSON and the like): copy it next to the emitted module under its own name.
        const dataFile = resolve(dirname(abs), spec.text);
        if (isFile(dataFile) && !relative(tree.root, dataFile).startsWith("..")) {
          const dst = join(tree.outDir, relative(tree.root, dataFile));
          mkdirSync(dirname(dst), { recursive: true });
          copyFileSync(dataFile, dst);
          const dstRel = toPosix(relative(tree.root, dataFile));
          edits.push({ start: spec.getStart(sf), end: spec.getEnd(), text: JSON.stringify(relSpec(rel, dstRel)) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  let rewritten = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) rewritten = rewritten.slice(0, e.start) + e.text + rewritten.slice(e.end);
  const out = ts.transpileModule(rewritten, {
    fileName: abs,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
      esModuleInterop: true,
      sourceMap: false,
    },
  });
  const dst = join(tree.outDir, ...rel.split("/"));
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, out.outputText, "utf-8");
  return rel;
}

/** Temporary transpile trees, one per checkout root. */
class EmitCache {
  private readonly trees = new Map<string, EmitTree>();
  constructor(private readonly workDir: string | undefined) {}

  tree(root: string): EmitTree {
    const key = resolve(root);
    let t = this.trees.get(key);
    if (t === undefined) {
      const base = this.workDir ?? tmpdir();
      mkdirSync(base, { recursive: true });
      const outDir = mkdtempSync(join(base, "twinport-node-"));
      // Bare imports resolve from the emitted files upward: point node_modules at the checkout's.
      const nm = join(key, "node_modules");
      if (existsSync(nm)) {
        try {
          symlinkSync(nm, join(outDir, "node_modules"), process.platform === "win32" ? "junction" : "dir");
        } catch {
          // Without the link only relative imports resolve.
        }
      }
      t = { root: key, outDir, emitted: new Map() };
      this.trees.set(key, t);
    }
    return t;
  }

  drop(root: string): void {
    const key = resolve(root);
    const t = this.trees.get(key);
    if (t === undefined) return;
    this.trees.delete(key);
    rmSync(t.outDir, { recursive: true, force: true });
  }

  dispose(): void {
    for (const k of [...this.trees.keys()]) this.drop(k);
  }
}

// ---------------------------------------------------------------------------
// Running a Case

export interface NodeAdapterOptions {
  /** Parent variables passed to the child; defaults to NODE_TOOLCHAIN_VARS. */
  toolchainVars?: readonly string[];
  /** Per-Case wall limit; defaults to the engine's 10 s. */
  timeoutMs?: number;
  /** Runner script; defaults to harness/node/runner.mjs. */
  runnerPath?: string;
  /** Where transpile trees go; defaults to the OS temp directory. */
  workDir?: string;
  /** Parent environment for the child; defaults to `process.env`. */
  parentEnv?: NodeJS.ProcessEnv;
}

/** Unit_Signatures read from the files that run, keyed by absolute file and symbol; null when unreadable. */
class SignatureCache {
  private readonly programs = new Map<string, ts.Program>();
  private readonly sigs = new Map<string, UnitSignature | null>();

  program(abs: string): ts.Program {
    let p = this.programs.get(abs);
    if (p === undefined) {
      p = ts.createProgram([abs], PROGRAM_OPTIONS);
      this.programs.set(abs, p);
    }
    return p;
  }

  read(abs: string, unit: UnitRef): UnitSignature {
    return signatureFromProgram(this.program(abs), abs, unit);
  }

  /** The signature as the file itself declares it, or null when it has no Canonical form. */
  tryRead(abs: string, symbol: string): UnitSignature | null {
    const key = `${abs}#${symbol}`;
    if (!this.sigs.has(key)) {
      let s: UnitSignature | null;
      try {
        s = this.read(abs, { file: toPosix(abs), symbol });
      } catch {
        s = null;
      }
      this.sigs.set(key, s);
    }
    return this.sigs.get(key)!;
  }

  clear(): void {
    this.programs.clear();
    this.sigs.clear();
  }
}

/**
 * Body of a call shim. The runner decodes an int as a number when it is a safe
 * integer and as a bigint otherwise; the shim converts each argument to the
 * number kind the Unit declares (number -> bigint where only bigint is declared,
 * bigint -> number where only number is declared) and returns collections
 * unchanged when nothing in them needs converting, so mutations stay visible.
 */
function shimSource(spec: string, symbol: string, params: CanonicalType[]): string {
  return `import * as m from ${JSON.stringify(spec)};
const PLAN = ${JSON.stringify(params)};
function tags(t) { return t.t === "union" ? t.of.flatMap(tags) : [t.t]; }
function member(t, tag) {
  if (t.t === "union") { for (const x of t.of) { const h = member(x, tag); if (h) return h; } return undefined; }
  return t.t === tag ? t : undefined;
}
function conv(v, t) {
  const ts = tags(t);
  const int = ts.includes("int"), flt = ts.includes("float");
  if (typeof v === "number" && int && !flt && Number.isInteger(v)) return BigInt(v);
  if (typeof v === "bigint" && flt && !int) return Number(v);
  if (Array.isArray(v)) {
    const l = member(t, "list");
    if (!l) return v;
    const out = v.map((x) => conv(x, l.of));
    return out.some((x, i) => x !== v[i]) ? out : v;
  }
  if (v instanceof Set) {
    const s = member(t, "set");
    if (!s) return v;
    const xs = [...v], out = xs.map((x) => conv(x, s.of));
    return out.some((x, i) => x !== xs[i]) ? new Set(out) : v;
  }
  if (v instanceof Map) {
    const mp = member(t, "map");
    if (!mp) return v;
    const es = [...v], out = es.map(([k, x]) => [conv(k, mp.key), conv(x, mp.value)]);
    return out.some((e, i) => e[0] !== es[i][0] || e[1] !== es[i][1]) ? new Map(out) : v;
  }
  return v;
}
export function call(...args) {
  return m[${JSON.stringify(symbol)}](...args.map((a, i) => (i < PLAN.length ? conv(a, PLAN[i]) : a)));
}
`;
}

/** Writes the call shim for a Unit next to the tree root; returns its path relative to the tree. */
function emitShim(tree: EmitTree, unitRel: string, symbol: string, params: CanonicalType[]): string {
  const name = `__twinport_shim_${createHash("sha256").update(`${unitRel}\0${symbol}\0${JSON.stringify(params)}`).digest("hex").slice(0, 16)}.mjs`;
  const dst = join(tree.outDir, name);
  if (!existsSync(dst)) writeFileSync(dst, shimSource(relSpec(name, unitRel), symbol, params), "utf-8");
  return name;
}

async function runInTree(
  cache: EmitCache,
  sigs: SignatureCache,
  opts: NodeAdapterOptions,
  root: string,
  absFile: string,
  signature: UnitSignature,
  cs: Case,
  env: CaseEnv,
): Promise<CaseResult> {
  let tree: EmitTree;
  let rel: string;
  let symbol = signature.unit.symbol;
  try {
    tree = cache.tree(root);
    rel = emitClosure(tree, absFile);
    // Convert number kinds to what the file being run declares, when it declares a Canonical signature.
    const own = symbol.includes(".") ? null : sigs.tryRead(absFile, symbol);
    if (own !== null) {
      rel = emitShim(tree, rel, symbol, own.params.map((p) => p.type));
      symbol = "call";
    }
  } catch (e) {
    return { kind: "missing", reason: `cannot transpile ${signature.unit.file}: ${e instanceof Error ? e.message : String(e)}` };
  }
  const runSig: UnitSignature = { ...signature, unit: { file: rel, symbol } };
  const obs = await runCaseInChild(
    { command: process.execPath, args: [opts.runnerPath ?? NODE_RUNNER_PATH, tree.outDir], cwd: tree.outDir },
    runSig,
    cs,
    env,
    { toolchainVars: opts.toolchainVars ?? NODE_TOOLCHAIN_VARS, timeoutMs: opts.timeoutMs, parentEnv: opts.parentEnv },
  );
  return retagObservation(obs, signature);
}

function absUnitFile(root: string, file: string): string {
  return isAbsolute(file) ? file : join(root, ...file.split("/"));
}

// ---------------------------------------------------------------------------
// Source adapter

export class NodeSourceAdapter implements SourceAdapter {
  private readonly cache: EmitCache;
  private readonly sigs = new SignatureCache();

  constructor(private readonly opts: NodeAdapterOptions = {}) {
    this.cache = new EmitCache(opts.workDir);
  }

  async discoverUnits(repoRoot: string): Promise<UnitRef[]> {
    const root = resolve(repoRoot);
    const files = walk(root).filter((f) => !isTestPath(relative(root, f)));
    const program = ts.createProgram(files, PROGRAM_OPTIONS);
    const checker = program.getTypeChecker();
    const units: UnitRef[] = [];
    for (const file of files) {
      const sf = program.getSourceFile(file);
      if (sf === undefined) continue;
      const mod = checker.getSymbolAtLocation(sf);
      if (mod === undefined) continue;
      const rel = toPosix(relative(root, file));
      const names: string[] = [];
      for (const exp of checker.getExportsOfModule(mod)) {
        const sym = exp.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(exp) : exp;
        const decl = sym.valueDeclaration ?? sym.declarations?.[0];
        // Only functions declared in this file: a barrel's re-exports belong to their own file.
        if (decl === undefined || decl.getSourceFile() !== sf) continue;
        if (sym.flags & ts.SymbolFlags.Class) continue;
        if (callSignatures(checker, sym, decl).length === 0) continue;
        names.push(exp.getName());
      }
      for (const n of names.sort()) units.push({ file: rel, symbol: n });
    }
    return units;
  }

  async readSignature(repoRoot: string, unit: UnitRef): Promise<UnitSignature> {
    return this.sigs.read(absUnitFile(resolve(repoRoot), unit.file), unit);
  }

  async harvestRealInputs(repoRoot: string, signature: UnitSignature): Promise<HarvestResult> {
    const root = resolve(repoRoot);
    const unitAbs = absUnitFile(root, signature.unit.file);
    const cases: Case[] = [];
    let skipped = 0;
    for (const file of walk(root)) {
      if (!isTestPath(relative(root, file)) || resolve(file) === resolve(unitAbs)) continue;
      const r = harvestFile(file, readFileSync(file, "utf-8"), unitAbs, signature);
      cases.push(...r.cases);
      skipped += r.skipped;
    }
    return { cases, skipped };
  }

  runCase(repoRoot: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
    return runInTree(this.cache, this.sigs, this.opts, repoRoot, absUnitFile(resolve(repoRoot), signature.unit.file), signature, cs, env);
  }

  /** Removes the temporary transpile trees. */
  dispose(): void {
    this.cache.dispose();
    this.sigs.clear();
  }
}

// ---------------------------------------------------------------------------
// Target adapter

const TS_EXTS = [".ts", ".mts", ".tsx"];

/**
 * The port file for a Unit: the Unit's path with a TypeScript extension, then
 * its base name at the port root, then `index.ts`.
 */
export function portFileFor(portDir: string, unit: UnitRef): string | undefined {
  const file = unit.file.split("/").join(sep);
  const ext = extname(file);
  const stem = ext === "" ? file : file.slice(0, -ext.length);
  const base = stem.split(sep).pop()!;
  const candidates = [
    ...TS_EXTS.map((e) => join(portDir, stem + e)),
    ...TS_EXTS.map((e) => join(portDir, base + e)),
    ...TS_EXTS.map((e) => join(portDir, `index${e}`)),
  ];
  return candidates.find(isFile);
}

export class NodeTargetAdapter implements TargetAdapter {
  private readonly cache: EmitCache;
  private sigs = new SignatureCache();

  constructor(private readonly opts: NodeAdapterOptions = {}) {
    this.cache = new EmitCache(opts.workDir);
  }

  async build(portDir: string): Promise<BuildResult> {
    const dir = resolve(portDir);
    // A new build invalidates the transpile tree of an earlier one.
    this.cache.drop(dir);
    this.sigs = new SignatureCache();
    const tsc = tscScriptPath();
    if (tsc === undefined) return { exitCode: 127, output: "tsc not found: the typescript package is not installed" };
    let args: string[];
    if (isFile(join(dir, "tsconfig.json"))) args = [tsc, "--noEmit", "-p", join(dir, "tsconfig.json")];
    else {
      const files = walk(dir).filter((f) => TS_EXTS.includes(extname(f)));
      if (files.length === 0) return { exitCode: 1, output: `no TypeScript files in ${dir}` };
      args = [
        tsc,
        "--noEmit",
        "--strict",
        "--target",
        "ES2022",
        "--module",
        "ESNext",
        "--moduleResolution",
        "Bundler",
        "--allowImportingTsExtensions",
        "--skipLibCheck",
        "--lib",
        "ES2022,DOM",
        ...files,
      ];
    }
    const run = await runChild(
      { command: process.execPath, args, cwd: dir },
      {
        stdin: "",
        env: childEnv({ toolchainVars: this.opts.toolchainVars ?? NODE_TOOLCHAIN_VARS, vars: {}, parentEnv: this.opts.parentEnv }),
        timeoutMs: TSC_TIMEOUT_MS,
      },
    );
    switch (run.kind) {
      case "exited":
        return { exitCode: run.code ?? 1, output: `${run.stdout.toString("utf-8")}${run.stderr}` };
      case "timeout":
        return { exitCode: 124, output: `${run.stderr}tsc did not finish within ${TSC_TIMEOUT_MS / 1000} s` };
      case "stdout limit":
        return { exitCode: 1, output: `${run.stderr}tsc output exceeded the limit` };
      case "spawn error":
        return { exitCode: 127, output: `tsc did not start: ${run.message}` };
    }
  }

  async runCase(portDir: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
    const dir = resolve(portDir);
    const file = portFileFor(dir, signature.unit);
    if (file === undefined) return { kind: "missing", reason: `no port file for ${signature.unit.file} in ${dir}` };
    return runInTree(this.cache, this.sigs, this.opts, dir, file, signature, cs, env);
  }

  /** Removes the temporary transpile trees. */
  dispose(): void {
    this.cache.dispose();
    this.sigs.clear();
  }
}
