// Node adapter for TypeScript and JavaScript (task 12.1; Requirements 2.1, 3.3, 3.4;
// design "Adapter registry", "Runner harness protocol and pinned-environment injection").
//
// Source side (TypeScript and JavaScript):
// - discoverUnits: exported functions of every source file, read with the
//   TypeScript compiler API (the planner's date-fns directory layout does not
//   fit an arbitrary project, so only its approach is shared: AST, never regex).
// - readSignature: parameter and return types from the type checker; in a
//   JavaScript file the checker reads the JSDoc tags (`@param {number} x`,
//   `@returns {string}`). A type with no Canonical_Value form (an object
//   literal, a tuple, a class instance other than Date, Map, Set, Uint8Array)
//   stops with SignatureError naming the parameter, with two exceptions:
//   * a parameter typed `any`/`unknown` (an untyped JavaScript parameter, JSDoc
//     `{*}`, TS `unknown`) gets the union of the value types its Real_Inputs
//     show (literal test calls plus the `evidence` Cases, a fixture file; a
//     `new Date(...)` test-call argument counts as datetime evidence) and
//     is listed in `inferred`;
//   * the longest trailing run of optional parameters with no Canonical form
//     (an `options?` object) is omitted: never passed, listed in `omitted`.
//   The Unit may be a named export (ESM or CommonJS `exports.x =`), a default
//   export named after it (or an anonymous one), the target of CommonJS
//   `module.exports = name`, or a top-level function the file does not export
//   (only when the Unit names it; the run exposes it from the emitted copy).
// - harvestRealInputs: calls to the Unit in test files (`*.test.*`, `*.spec.*`,
//   `test.ts`, files under `test/`, `tests/`, `__tests__/`) whose arguments are
//   all literals; any other call is counted as skipped. Calls through
//   `require(...)` bindings and default imports are read too.
// - runCase: the Unit's import closure is emitted to a temporary directory
//   (relative specifiers are rewritten to the emitted files), then
//   harness/node/runner.mjs runs the Case through runCaseInChild. ESM files
//   are transpiled to `.mjs`; a JavaScript file with CommonJS markers is
//   emitted as `.cjs` with its text unchanged except the `require` paths. The
//   source checkout is never written.
//
// Target side (TypeScript): build runs `tsc --noEmit` on the port directory
// (its own tsconfig.json when present); runCase transpiles the port the same way.
//
// Number tags: the runner sends a JS number as int when it is a safe integer
// and not -0, else as float (task 4.4). This adapter retags by the
// Unit_Signature: a value declared float (TS `number`) that arrived as int
// becomes float; a value declared int only (TS `bigint`, or an int parameter of
// another source language) that arrived as an integral float becomes int.

import { appendFileSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import * as ts from "typescript";
import type { PortParam } from "../../engine/contract.js";
import { readTsPortParams } from "../port-signature.js";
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

/**
 * Compiler host whose parsed source files are shared by every Program of the
 * process, keyed by path, language version, size and modification time. The
 * lib files and shared imports are parsed once instead of once per Unit file.
 */
function sharedHost(): ts.CompilerHost {
  const host = ts.createCompilerHost(PROGRAM_OPTIONS, true);
  const base = host.getSourceFile.bind(host);
  host.getSourceFile = (fileName, languageVersion, onError, shouldCreate) => {
    let stamp = "";
    try {
      const st = statSync(fileName);
      stamp = `${st.size}:${st.mtimeMs}`;
    } catch {
      return base(fileName, languageVersion, onError, shouldCreate);
    }
    const version = typeof languageVersion === "object" ? languageVersion.languageVersion : languageVersion;
    const key = `${fileName}\u0000${version}\u0000${stamp}`;
    let sf = SOURCE_FILES.get(key);
    if (sf === undefined) {
      sf = base(fileName, languageVersion, onError, shouldCreate);
      if (sf !== undefined) {
        if (SOURCE_FILES.size >= SOURCE_FILE_CACHE_SIZE) SOURCE_FILES.delete(SOURCE_FILES.keys().next().value!);
        SOURCE_FILES.set(key, sf);
      }
    }
    return sf;
  };
  return host;
}
const SOURCE_FILES = new Map<string, ts.SourceFile>();
const SOURCE_FILE_CACHE_SIZE = 4000;
let HOST: ts.CompilerHost | undefined;
const programHost = (): ts.CompilerHost => (HOST ??= sharedHost());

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

/** How a Unit is reached from its file (the export the call shim must read). */
export type UnitAccess = { kind: "named"; name: string } | { kind: "default" } | { kind: "module" } | { kind: "hidden"; name: string };

interface ResolvedUnit {
  decl: ts.SignatureDeclaration;
  access: UnitAccess;
}

/** The function declaration a symbol names, when it has one. */
function signatureDeclOf(decl: ts.Declaration | undefined): ts.SignatureDeclaration | undefined {
  if (decl === undefined) return undefined;
  // CommonJS `exports.x = function ...`: the export's declaration is the assignment target.
  if ((ts.isPropertyAccessExpression(decl) || ts.isElementAccessExpression(decl)) && ts.isBinaryExpression(decl.parent) && decl.parent.left === decl) {
    return signatureDeclOf(decl.parent);
  }
  if (ts.isFunctionDeclaration(decl) || ts.isFunctionExpression(decl) || ts.isArrowFunction(decl) || ts.isMethodDeclaration(decl)) return decl;
  if (ts.isVariableDeclaration(decl) && decl.initializer !== undefined) {
    const init = unwrap(decl.initializer);
    if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return init;
  }
  if (ts.isBinaryExpression(decl) && decl.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
    const init = unwrap(decl.right);
    if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return init;
  }
  return undefined;
}

/** True for `module.exports` on the left of `=`. */
function isModuleExports(e: ts.Expression): boolean {
  return ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "module" && e.name.text === "exports";
}

/** True for an assignment target `module.exports`, `module.exports.x` or `exports.x`. */
function isCjsAssignTarget(e: ts.Expression): boolean {
  if (!ts.isPropertyAccessExpression(e)) return false;
  if (ts.isIdentifier(e.expression) && (e.expression.text === "exports" || (e.expression.text === "module" && e.name.text === "exports"))) return true;
  return isCjsAssignTarget(e.expression);
}

/** The `<identifier>` of a top-level `module.exports = <identifier>` or `export = <identifier>`, or undefined. */
function moduleExportsIdentifier(sf: ts.SourceFile): string | undefined {
  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt) && stmt.isExportEquals) {
      const e = unwrap(stmt.expression);
      if (ts.isIdentifier(e)) return e.text;
      continue;
    }
    if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression) && stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken && isModuleExports(stmt.expression.left)) {
      const e = unwrap(stmt.expression.right);
      if (ts.isIdentifier(e)) return e.text;
    }
  }
  return undefined;
}

/** A top-level `function name` declaration of the file. */
function topLevelFunctionDeclaration(sf: ts.SourceFile, name: string): ts.FunctionDeclaration | undefined {
  for (const stmt of sf.statements) if (ts.isFunctionDeclaration(stmt) && stmt.name?.text === name) return stmt;
  return undefined;
}

/** A top-level function declaration, or `const/let/var name = function/arrow`, of the file. */
function topLevelFunction(sf: ts.SourceFile, name: string): ts.SignatureDeclaration | undefined {
  const decl = topLevelFunctionDeclaration(sf, name);
  if (decl !== undefined) return decl;
  for (const stmt of sf.statements) {
    if (!ts.isVariableStatement(stmt)) continue;
    for (const d of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || d.name.text !== name || d.initializer === undefined) continue;
      const init = unwrap(d.initializer);
      if (ts.isFunctionExpression(init) || ts.isArrowFunction(init)) return init;
    }
  }
  return undefined;
}

/**
 * The declaration a Unit names and how it is reached: a named export, a default
 * export named `symbol`, a CommonJS/`export =` module target, a hidden
 * top-level function, or an anonymous default export.
 */
function resolveUnit(checker: ts.TypeChecker, sf: ts.SourceFile, symbol: string): ResolvedUnit | undefined {
  const mod = checker.getSymbolAtLocation(sf);
  const exports = mod === undefined ? [] : checker.getExportsOfModule(mod);
  const alias = (s: ts.Symbol): ts.Symbol => (s.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(s) : s);
  const valueDecl = (s: ts.Symbol): ts.Declaration | undefined => s.valueDeclaration ?? s.declarations?.[0];
  const def = exports.find((s) => s.getName() === "default");

  // 1. A named export with a call signature.
  const named = exports.find((s) => s.getName() === symbol);
  if (named !== undefined) {
    const sym = alias(named);
    const vd = valueDecl(sym);
    const decl = signatureDeclOf(vd);
    if (vd !== undefined && decl !== undefined && callSignatures(checker, sym, vd).length > 0) {
      return { decl, access: { kind: "named", name: symbol } };
    }
  }

  // 1b. CommonJS `exports.symbol = function ...` / `module.exports.symbol = ...` (also when the checker does not bind the file as a module).
  for (const stmt of sf.statements) {
    if (!ts.isExpressionStatement(stmt) || !ts.isBinaryExpression(stmt.expression) || stmt.expression.operatorToken.kind !== ts.SyntaxKind.EqualsToken) continue;
    const left = stmt.expression.left;
    if (!ts.isPropertyAccessExpression(left) || left.name.text !== symbol) continue;
    const owner = left.expression;
    const isExportsObject = (ts.isIdentifier(owner) && owner.text === "exports") || isModuleExports(owner);
    if (!isExportsObject) continue;
    const right = unwrap(stmt.expression.right);
    if (ts.isFunctionExpression(right) || ts.isArrowFunction(right)) return { decl: right, access: { kind: "named", name: symbol } };
    if (ts.isIdentifier(right)) {
      const target = topLevelFunction(sf, right.text);
      if (target !== undefined) return { decl: target, access: { kind: "named", name: symbol } };
    }
  }

  // 2. The default export is a function named `symbol`.
  if (def !== undefined) {
    const sym = alias(def);
    const vd = valueDecl(sym);
    const decl = signatureDeclOf(vd);
    if (decl !== undefined && (ts.isFunctionDeclaration(decl) || ts.isFunctionExpression(decl)) && decl.name?.text === symbol) {
      return { decl, access: { kind: "default" } };
    }
    if (vd !== undefined && decl !== undefined && ts.isVariableDeclaration(vd) && ts.isIdentifier(vd.name) && vd.name.text === symbol) {
      return { decl, access: { kind: "default" } };
    }
  }
  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const e = unwrap(stmt.expression);
      if (ts.isFunctionExpression(e) && e.name?.text === symbol) return { decl: e, access: { kind: "default" } };
    }
  }

  // 3. CommonJS `module.exports = symbol` (or TS `export = symbol`).
  if (moduleExportsIdentifier(sf) === symbol) {
    const decl = topLevelFunction(sf, symbol);
    if (decl !== undefined) return { decl, access: { kind: "module" } };
  }

  // 4. A top-level function the file does not export.
  const hidden = topLevelFunctionDeclaration(sf, symbol);
  if (hidden !== undefined) return { decl: hidden, access: { kind: "hidden", name: symbol } };

  // 5. An anonymous default export.
  if (def !== undefined) {
    const sym = alias(def);
    const vd = valueDecl(sym);
    if (vd !== undefined && (ts.isFunctionDeclaration(vd) || ts.isFunctionExpression(vd)) && vd.name === undefined) {
      return { decl: vd, access: { kind: "default" } };
    }
  }
  for (const stmt of sf.statements) {
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      const e = unwrap(stmt.expression);
      if (ts.isFunctionExpression(e) || ts.isArrowFunction(e)) return { decl: e, access: { kind: "default" } };
    }
    if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression) && stmt.expression.operatorToken.kind === ts.SyntaxKind.EqualsToken && isModuleExports(stmt.expression.left)) {
      const e = unwrap(stmt.expression.right);
      if (ts.isFunctionExpression(e) || ts.isArrowFunction(e)) return { decl: e, access: { kind: "default" } };
    }
  }
  return undefined;
}

/** Extra inputs to `signatureFromProgram`: the checkout root (for test calls) and fixture Cases. */
export interface SignatureContext {
  repoRoot?: string;
  evidence?: readonly Case[];
}

/** The Canonical types the evidence shows at each parameter position, when any value was seen. */
function evidenceTypes(absFile: string, unit: UnitRef, access: UnitAccess, ctx: SignatureContext): Array<CanonicalType | undefined> {
  const positions: Array<Array<{ t: CanonicalTag }>> = [];
  const add = (args: readonly ({ t: CanonicalTag } | undefined)[]): void => {
    args.forEach((v, i) => {
      if (v !== undefined) (positions[i] ??= []).push(v);
    });
  };
  for (const c of ctx.evidence ?? []) add(c.args);
  if (ctx.repoRoot !== undefined) {
    const root = resolve(ctx.repoRoot);
    for (const file of walk(root)) {
      if (!isTestPath(relative(root, file)) || resolve(file) === resolve(absFile)) continue;
      for (const args of callArguments(file, readFileSync(file, "utf-8"), absFile, access)) add(args);
    }
  }
  return positions.map((values) => {
    const types: CanonicalType[] = [];
    for (const v of values) {
      if (v.t === "list" || v.t === "set" || v.t === "map") continue;
      types.push({ t: v.t });
    }
    return types.length === 0 ? undefined : unionOf(types);
  });
}

/** Reads a Unit_Signature from a program; `absFile` must be one of its root files. */
export function signatureFromProgram(program: ts.Program, absFile: string, unit: UnitRef, ctx: SignatureContext = {}): UnitSignature {
  const checker = program.getTypeChecker();
  const sf = program.getSourceFile(absFile);
  if (sf === undefined) throw new SignatureError(`${unit.file}: file not found`);
  const where = `${unit.file}#${unit.symbol}`;
  let sig: ts.Signature;
  let location: ts.Node = sf;
  let access: UnitAccess | undefined;
  if (unit.symbol.includes(".")) {
    const found = exportedFunction(checker, sf, unit.symbol);
    if (found === undefined) throw new SignatureError(`${unit.file} exports no function ${unit.symbol}`);
    const sigs = callSignatures(checker, found.sym, found.decl);
    if (sigs.length === 0) throw new SignatureError(`${where} is not a function`);
    if (sigs.length > 1) throw new SignatureError(`${where} has ${sigs.length} overloads; one call signature is needed`);
    sig = sigs[0];
    location = found.decl;
  } else {
    const resolved = resolveUnit(checker, sf, unit.symbol);
    if (resolved === undefined) throw new SignatureError(`${unit.file} exports no function ${unit.symbol} (no named, default, module.exports or top-level function of that name)`);
    access = resolved.access;
    location = resolved.decl;
    const sigs = checker.getTypeAtLocation(resolved.decl).getCallSignatures();
    if (sigs.length === 0) throw new SignatureError(`${where} is not a function`);
    if (sigs.length > 1) throw new SignatureError(`${where} has ${sigs.length} overloads; one call signature is needed`);
    sig = checker.getSignatureFromDeclaration(resolved.decl) ?? sigs[0];
  }

  const infos = sig.getParameters().map((p) => {
    const decl = p.valueDeclaration;
    if (decl !== undefined && ts.isParameter(decl) && decl.dotDotDotToken !== undefined) {
      throw new SignatureError(`${where} parameter ${p.getName()}: a rest parameter has no fixed arity`);
    }
    const type = checker.getTypeOfSymbolAtLocation(p, decl ?? location);
    // In a JavaScript file a call may leave out any argument the JSDoc does not type, so such a parameter is optional too.
    const untypedJs = decl !== undefined && ts.isParameter(decl) && /\.[cm]?jsx?$/i.test(decl.getSourceFile().fileName) && decl.type === undefined && ts.getJSDocType(decl) === undefined;
    const optional =
      decl !== undefined && ts.isParameter(decl) && (untypedJs || checker.isOptionalParameter(decl) || decl.questionToken !== undefined || decl.initializer !== undefined);
    const anyUnknown: "any" | "unknown" | undefined = type.flags & ts.TypeFlags.Any ? "any" : type.flags & ts.TypeFlags.Unknown ? "unknown" : undefined;
    return { name: p.getName(), type, optional, anyUnknown };
  });
  const evidence = infos.some((i) => i.anyUnknown !== undefined) ? evidenceTypes(absFile, unit, access ?? { kind: "named", name: unit.symbol }, ctx) : [];

  const computed = infos.map((p, i) => {
    let canonical: CanonicalType | undefined;
    let failure: SignatureError | undefined;
    if (p.anyUnknown !== undefined) {
      const shown = evidence[i];
      if (shown !== undefined) canonical = shown;
      else failure = new SignatureError(`${where} parameter ${p.name}: type ${p.anyUnknown} has no Canonical_Value form (declare a type or a JSDoc @param type) and no Real_Input value shows one`);
    } else {
      try {
        canonical = canonicalTypeOf(checker, p.type, `${where} parameter ${p.name}`);
      } catch (e) {
        if (!(e instanceof SignatureError)) throw e;
        failure = e;
      }
    }
    // A declared optional parameter also takes `undefined`; an inferred type is what the values show
    // (an untyped JavaScript parameter counts as optional to the checker, which says nothing about its values).
    if (canonical !== undefined && p.optional && p.anyUnknown === undefined) canonical = unionOf([canonical, { t: "undefined" }]);
    return { ...p, canonical, failure };
  });

  // The longest trailing run of optional parameters with no Canonical form is omitted.
  let trailing = computed.length;
  while (trailing > 0 && computed[trailing - 1].optional && computed[trailing - 1].failure !== undefined) trailing--;

  const params: ParamSignature[] = [];
  const omitted: string[] = [];
  const inferred: string[] = [];
  for (let i = 0; i < computed.length; i++) {
    const p = computed[i];
    if (i >= trailing) {
      omitted.push(p.name);
      continue;
    }
    if (p.failure !== undefined) throw p.failure;
    if (p.anyUnknown !== undefined) inferred.push(p.name);
    params.push({ name: p.name, type: p.canonical! });
  }

  const ret = sig.getReturnType();
  const returns = canonicalTypeOf(checker, checker.getAwaitedType(ret) ?? ret, `${where} return`);
  const signature: UnitSignature = { unit: { file: unit.file, symbol: unit.symbol }, params, returns };
  if (omitted.length > 0) signature.omitted = omitted;
  if (inferred.length > 0) signature.inferred = inferred;
  return signature;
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

interface CallBindings {
  /** Identifiers that are the Unit itself. */
  direct: Set<string>;
  /** Identifiers whose property `property` is the Unit. */
  namespaces: Set<string>;
  property: string;
}

/** The bindings in one test file that reach the Unit. */
function unitCallBindings(sf: ts.SourceFile, testFile: string, unitAbsFile: string, access: UnitAccess): CallBindings {
  const direct = new Set<string>();
  const namespaces = new Set<string>();
  const named = access.kind === "named" ? access.name : undefined;
  const property = access.kind === "named" ? access.name : "default";
  const defaultDirect = access.kind === "default" || access.kind === "module" || named === "default";
  const namespaceDirect = access.kind === "named" || access.kind === "default";
  const reaches = (spec: string): boolean => {
    const target = resolveRelative(testFile, spec);
    return target !== undefined && resolve(target) === resolve(unitAbsFile);
  };
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      if (!reaches(stmt.moduleSpecifier.text)) continue;
      const clause = stmt.importClause;
      if (clause === undefined || clause.isTypeOnly) continue;
      if (clause.name !== undefined && defaultDirect) direct.add(clause.name.text);
      const nb = clause.namedBindings;
      if (nb === undefined) continue;
      if (ts.isNamespaceImport(nb)) {
        if (namespaceDirect) namespaces.add(nb.name.text);
      } else if (named !== undefined) {
        for (const el of nb.elements) if (!el.isTypeOnly && (el.propertyName ?? el.name).text === named) direct.add(el.name.text);
      }
      continue;
    }
    if (!ts.isVariableStatement(stmt)) continue;
    for (const d of stmt.declarationList.declarations) {
      if (d.initializer === undefined) continue;
      const init = unwrap(d.initializer);
      if (!ts.isCallExpression(init) || !ts.isIdentifier(init.expression) || init.expression.text !== "require") continue;
      if (init.arguments.length !== 1 || !ts.isStringLiteral(init.arguments[0]) || !reaches(init.arguments[0].text)) continue;
      if (ts.isIdentifier(d.name)) {
        if (access.kind === "module") direct.add(d.name.text);
        else if (access.kind === "named") namespaces.add(d.name.text);
      } else if (ts.isObjectBindingPattern(d.name) && named !== undefined) {
        for (const el of d.name.elements) {
          if (el.dotDotDotToken !== undefined || !ts.isIdentifier(el.name)) continue;
          const key = el.propertyName ?? el.name;
          if ((ts.isIdentifier(key) || ts.isStringLiteral(key)) && key.text === named) direct.add(el.name.text);
        }
      }
    }
  }
  return { direct, namespaces, property };
}

/** True when a call expression reaches the Unit through `bindings`. */
function isUnitCall(node: ts.CallExpression, bindings: CallBindings): boolean {
  const callee = unwrap(node.expression);
  return (
    (ts.isIdentifier(callee) && bindings.direct.has(callee.text)) ||
    (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && bindings.namespaces.has(callee.expression.text) && callee.name.text === bindings.property)
  );
}

/** A `new Date(...)` argument with any arguments is datetime evidence; its value need not be literal. */
function dateTypeHint(expr: ts.Expression): { t: "datetime" } | undefined {
  const e = unwrap(expr);
  return ts.isNewExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "Date" ? { t: "datetime" } : undefined;
}

/**
 * Type evidence from every call to the Unit in one test file: a literal's
 * Canonical value, a bare `{t:"datetime"}` hint for `new Date(...)`, or
 * `undefined` where an argument shows neither.
 */
function callArguments(
  testFile: string,
  text: string,
  unitAbsFile: string,
  access: UnitAccess,
): Array<Array<Canonical | { t: "datetime" } | undefined>> {
  const sf = ts.createSourceFile(testFile, text, ts.ScriptTarget.Latest, true);
  const bindings = unitCallBindings(sf, testFile, unitAbsFile, access);
  const out: Array<Array<Canonical | { t: "datetime" } | undefined>> = [];
  if (bindings.direct.size === 0 && bindings.namespaces.size === 0) return out;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isUnitCall(node, bindings)) {
      out.push(node.arguments.map((a) => (ts.isSpreadElement(a) ? undefined : (literalCanonical(a, undefined) ?? dateTypeHint(a)))));
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** Real_Inputs from the calls to the Unit in one test file. */
export function harvestFile(testFile: string, text: string, unitAbsFile: string, signature: UnitSignature, access?: UnitAccess): HarvestResult {
  const sf = ts.createSourceFile(testFile, text, ts.ScriptTarget.Latest, true);
  const symbol = signature.unit.symbol;
  const acc: UnitAccess = access ?? (symbol === "default" ? { kind: "default" } : { kind: "named", name: symbol });
  const cases: Case[] = [];
  let skipped = 0;
  if (acc.kind === "hidden") return { cases, skipped };
  const bindings = unitCallBindings(sf, testFile, unitAbsFile, acc);
  if (bindings.direct.size === 0 && bindings.namespaces.size === 0) return { cases, skipped };
  const params = signature.params;
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node) && isUnitCall(node, bindings)) {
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
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { cases, skipped };
}

// ---------------------------------------------------------------------------
// Emitting a module closure (.mjs for ESM, .cjs for CommonJS)

interface EmitTree {
  root: string;
  outDir: string;
  /** Absolute source file -> emitted path relative to outDir, "/" separated. */
  emitted: Map<string, string>;
  /** Absolute source file -> hidden names the emitted file must expose. */
  hidden: Map<string, Set<string>>;
}

const CJS_EXTS = new Set([".js", ".cjs", ".jsx"]);

function emittedRel(tree: EmitTree, abs: string, cjs: boolean): string {
  return `${toPosix(relative(tree.root, abs))}${cjs ? ".cjs" : ".mjs"}`;
}

function relSpec(fromRel: string, toRel: string): string {
  const r = toPosix(relative(dirname(fromRel), toRel));
  return r.startsWith(".") ? r : `./${r}`;
}

/** True for a JavaScript file Node runs as CommonJS: `.cjs`, or no ESM syntax and a require/exports assignment. */
function isCommonJsFile(abs: string, sf: ts.SourceFile): boolean {
  if (extname(abs) === ".cjs") return true;
  if (!CJS_EXTS.has(extname(abs))) return false;
  let esm = false;
  let cjs = false;
  const visit = (node: ts.Node): void => {
    if (esm) return;
    if (ts.isImportDeclaration(node) || ts.isImportEqualsDeclaration(node) || ts.isExportDeclaration(node) || ts.isExportAssignment(node)) {
      esm = true;
      return;
    }
    if (ts.canHaveModifiers(node) && ts.getModifiers(node)?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      esm = true;
      return;
    }
    if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require") {
      if (node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0])) cjs = true;
    } else if (ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken && isCjsAssignTarget(node.left)) {
      cjs = true;
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return !esm && cjs;
}

/** The lines that expose hidden names at the end of an emitted file. */
function hiddenLines(tree: EmitTree, abs: string, cjs: boolean): string {
  const names = tree.hidden.get(abs);
  if (names === undefined || names.size === 0) return "";
  return [...names].map((n) => (cjs ? `\nmodule.exports.__twinport_hidden_${n} = ${n};\n` : `\nexport { ${n} as __twinport_hidden_${n} };\n`)).join("");
}

/** Makes the emitted file expose the hidden function `name`; a file already emitted is extended in place. */
function exposeHidden(tree: EmitTree, abs: string, name: string): void {
  let names = tree.hidden.get(abs);
  if (names === undefined) {
    names = new Set();
    tree.hidden.set(abs, names);
  }
  if (names.has(name)) return;
  names.add(name);
  const rel = tree.emitted.get(abs);
  if (rel === undefined) return;
  const cjs = rel.endsWith(".cjs");
  appendFileSync(join(tree.outDir, ...rel.split("/")), cjs ? `\nmodule.exports.__twinport_hidden_${name} = ${name};\n` : `\nexport { ${name} as __twinport_hidden_${name} };\n`, "utf-8");
}

/** Emits `abs` and every relative import it reaches into the tree; returns its emitted path. */
function emitClosure(tree: EmitTree, abs: string): string {
  const done = tree.emitted.get(abs);
  if (done !== undefined) return done;
  const text = readFileSync(abs, "utf-8");
  const sf = ts.createSourceFile(abs, text, ts.ScriptTarget.Latest, true);
  const cjs = isCommonJsFile(abs, sf);
  const rel = emittedRel(tree, abs, cjs);
  tree.emitted.set(abs, rel);
  const edits: Array<{ start: number; end: number; text: string }> = [];
  const rewriteSpec = (spec: ts.Expression): void => {
    if (!ts.isStringLiteral(spec) || !spec.text.startsWith(".")) return;
    const target = resolveRelative(abs, spec.text);
    if (target !== undefined && isSourceFile(target)) {
      const targetRel = emitClosure(tree, target);
      edits.push({ start: spec.getStart(sf), end: spec.getEnd(), text: JSON.stringify(relSpec(rel, targetRel)) });
      return;
    }
    // A data file (JSON and the like): copy it next to the emitted module under its own name.
    const dataFile = resolve(dirname(abs), spec.text);
    if (isFile(dataFile) && !relative(tree.root, dataFile).startsWith("..")) {
      const dst = join(tree.outDir, relative(tree.root, dataFile));
      mkdirSync(dirname(dst), { recursive: true });
      copyFileSync(dataFile, dst);
      const dstRel = toPosix(relative(tree.root, dataFile));
      edits.push({ start: spec.getStart(sf), end: spec.getEnd(), text: JSON.stringify(relSpec(rel, dstRel)) });
    }
  };
  const visit = (node: ts.Node): void => {
    if (cjs) {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require" && node.arguments.length === 1) rewriteSpec(node.arguments[0]);
    } else {
      let spec: ts.Expression | undefined;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier !== undefined) spec = node.moduleSpecifier;
      else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments.length > 0) spec = node.arguments[0];
      if (spec !== undefined) rewriteSpec(spec);
      if (ts.isExportAssignment(node) && node.isExportEquals) {
        // `export = x` has no ESM form: emit the default export Node can import.
        edits.push({ start: node.getStart(sf), end: node.expression.getStart(sf), text: "export default " });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  let rewritten = text;
  for (const e of edits.sort((a, b) => b.start - a.start)) rewritten = rewritten.slice(0, e.start) + e.text + rewritten.slice(e.end);
  let outText: string;
  if (cjs) {
    outText = rewritten + hiddenLines(tree, abs, true);
  } else {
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
    outText = out.outputText + hiddenLines(tree, abs, false);
  }
  const dst = join(tree.outDir, ...rel.split("/"));
  mkdirSync(dirname(dst), { recursive: true });
  writeFileSync(dst, outText, "utf-8");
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
      t = { root: key, outDir, emitted: new Map(), hidden: new Map() };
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

/** Programs a SignatureCache keeps (one per Unit file). */
const PROGRAM_CACHE_SIZE = 4;

/** Unit_Signatures read from the files that run, keyed by absolute file, symbol and evidence; null when unreadable. */
class SignatureCache {
  private readonly programs = new Map<string, ts.Program>();
  private readonly reads = new Map<string, UnitSignature>();
  private readonly sigs = new Map<string, UnitSignature | null>();
  private last: ts.Program | undefined;

  /**
   * One Program per Unit file, at most PROGRAM_CACHE_SIZE kept (least recently
   * used dropped). Each new Program reuses the source files of the previous one
   * (`oldProgram`), so the lib files and shared imports are parsed once. Without
   * the bound, planning a repository with hundreds of Unit files kept a full
   * Program per file and ran out of heap.
   */
  program(abs: string): ts.Program {
    let p = this.programs.get(abs);
    if (p === undefined) {
      p = ts.createProgram([abs], PROGRAM_OPTIONS, programHost(), this.last);
      if (this.programs.size >= PROGRAM_CACHE_SIZE) this.programs.delete(this.programs.keys().next().value!);
    } else {
      this.programs.delete(abs);
    }
    this.programs.set(abs, p);
    this.last = p;
    return p;
  }

  /** Programs held now (for tests). */
  get programCount(): number {
    return this.programs.size;
  }

  read(abs: string, unit: UnitRef, ctx: SignatureContext = {}): UnitSignature {
    const key = `${abs}#${unit.symbol}#${ctx.evidence === undefined ? "" : JSON.stringify(ctx.evidence)}`;
    let s = this.reads.get(key);
    if (s === undefined) {
      s = signatureFromProgram(this.program(abs), abs, unit, ctx);
      this.reads.set(key, s);
    }
    return s;
  }

  /** How the file reaches `symbol`, or undefined when it does not name a function. */
  access(abs: string, symbol: string): UnitAccess | undefined {
    if (symbol.includes(".")) return { kind: "named", name: symbol };
    const sf = this.program(abs).getSourceFile(abs);
    if (sf === undefined) return undefined;
    return resolveUnit(this.program(abs).getTypeChecker(), sf, symbol)?.access;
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
    this.reads.clear();
    this.sigs.clear();
  }
}

/** The prefix under which an emitted file exposes a hidden top-level function. */
const HIDDEN_PREFIX = "__twinport_hidden_";

/** Shim expression that reads the Unit from the imported namespace `m` (a CommonJS file's `module.exports` is `m.default`). */
function accessExpression(access: UnitAccess): string {
  switch (access.kind) {
    case "named": {
      const k = JSON.stringify(access.name);
      return `(${k} in m ? m[${k}] : m.default?.[${k}])`;
    }
    case "default":
    case "module":
      return "m.default";
    case "hidden": {
      const k = JSON.stringify(`${HIDDEN_PREFIX}${access.name}`);
      return `(${k} in m ? m[${k}] : m.default?.[${k}])`;
    }
  }
}

/**
 * Body of a call shim. The runner decodes an int as a number when it is a safe
 * integer and as a bigint otherwise; the shim converts each argument to the
 * number kind the Unit declares (number -> bigint where only bigint is declared,
 * bigint -> number where only number is declared) and returns collections
 * unchanged when nothing in them needs converting, so mutations stay visible.
 * A top-level parameter that takes both int and float gets the kind of the raw
 * Case value (the runner publishes the Case's Canonical args under
 * `Symbol.for("twinport.caseArgs")`): in JavaScript an int only comes from a
 * bigint. Omitted parameters are not passed.
 */
function shimSource(spec: string, access: UnitAccess, params: CanonicalType[]): string {
  return `import * as m from ${JSON.stringify(spec)};
const PLAN = ${JSON.stringify(params)};
const RAW = Symbol.for("twinport.caseArgs");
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
function top(v, t, raw) {
  const ts = tags(t);
  if (raw && ts.includes("int") && ts.includes("float")) {
    if (raw.t === "int") return BigInt(raw.v);
    if (raw.t === "float") return typeof v === "bigint" ? Number(v) : v;
  }
  return conv(v, t);
}
export function call(...args) {
  const raw = Array.isArray(globalThis[RAW]) ? globalThis[RAW] : [];
  const fn = ${accessExpression(access)};
  if (typeof fn !== "function") throw new TypeError("twinport shim: the Unit is not a function");
  return fn(...args.map((a, i) => (i < PLAN.length ? top(a, PLAN[i], raw[i]) : a)));
}
`;
}

/** Writes the call shim for a Unit next to the tree root; returns its path relative to the tree. */
function emitShim(tree: EmitTree, unitRel: string, access: UnitAccess, params: CanonicalType[]): string {
  const name = `__twinport_shim_${createHash("sha256").update(`${unitRel}\0${JSON.stringify(access)}\0${JSON.stringify(params)}`).digest("hex").slice(0, 16)}.mjs`;
  const dst = join(tree.outDir, name);
  if (!existsSync(dst)) writeFileSync(dst, shimSource(relSpec(name, unitRel), access, params), "utf-8");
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
  side: "source" | "target",
): Promise<CaseResult> {
  let tree: EmitTree;
  let rel: string;
  let symbol = signature.unit.symbol;
  try {
    tree = cache.tree(root);
    if (!symbol.includes(".")) {
      // Source: the given signature was read from this very file (inferred and omitted parameters included).
      // Target: convert number kinds to what the port declares, when it declares a Canonical signature.
      const access = sigs.access(absFile, symbol);
      const own = side === "source" ? signature : access === undefined ? null : sigs.tryRead(absFile, symbol);
      if (access !== undefined && own !== null) {
        if (access.kind === "hidden") exposeHidden(tree, absFile, access.name);
        rel = emitShim(tree, emitClosure(tree, absFile), access, own.params.map((p) => p.type));
        symbol = "call";
      } else rel = emitClosure(tree, absFile);
    } else rel = emitClosure(tree, absFile);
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

  async readSignature(repoRoot: string, unit: UnitRef, evidence?: readonly Case[]): Promise<UnitSignature> {
    const root = resolve(repoRoot);
    return this.sigs.read(absUnitFile(root, unit.file), unit, { repoRoot: root, ...(evidence === undefined ? {} : { evidence }) });
  }

  async harvestRealInputs(repoRoot: string, signature: UnitSignature): Promise<HarvestResult> {
    const root = resolve(repoRoot);
    const unitAbs = absUnitFile(root, signature.unit.file);
    const access = signature.unit.symbol.includes(".") ? undefined : this.sigs.access(unitAbs, signature.unit.symbol);
    const cases: Case[] = [];
    let skipped = 0;
    for (const file of walk(root)) {
      if (!isTestPath(relative(root, file)) || resolve(file) === resolve(unitAbs)) continue;
      const r = harvestFile(file, readFileSync(file, "utf-8"), unitAbs, signature, access);
      cases.push(...r.cases);
      skipped += r.skipped;
    }
    return { cases, skipped };
  }

  runCase(repoRoot: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
    return runInTree(this.cache, this.sigs, this.opts, repoRoot, absUnitFile(resolve(repoRoot), signature.unit.file), signature, cs, env, "source");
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

  /** Parameter types the TypeScript port declares (input contract). */
  portParams(portDir: string, symbol: string): PortParam[] | undefined {
    return readTsPortParams(portDir, symbol);
  }

  async runCase(portDir: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
    const dir = resolve(portDir);
    const file = portFileFor(dir, signature.unit);
    if (file === undefined) return { kind: "missing", reason: `no port file for ${signature.unit.file} in ${dir}` };
    return runInTree(this.cache, this.sigs, this.opts, dir, file, signature, cs, env, "target");
  }

  /** Removes the temporary transpile trees. */
  dispose(): void {
    this.cache.dispose();
    this.sigs.clear();
  }
}
