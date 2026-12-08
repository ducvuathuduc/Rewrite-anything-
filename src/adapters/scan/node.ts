// Nondeterminism_Signal scanner for TypeScript and JavaScript Units (task 12.4;
// Requirements 6.5, 10.4; design "Pinned_Environment" and "Refuse_Path").
//
// The scan is static: it parses the Unit's file with the TypeScript compiler API
// (`allowJs`, no emit, no code is run), starts at the Unit's declaration and
// follows every reference whose declaration sits in a source file of the repo
// (not a `.d.ts`, not under `node_modules`): called functions, methods reached
// through `obj.method`, functions passed as values, classes reached through
// `new` (constructor, field initialisers, static blocks and base class), and
// module-level variables (their initialisers). Signals are reported only inside
// code reached this way, so an unused import of `net` raises nothing.
//
// What the Node preamble pins, and so is NOT a signal: Date.now(), no-argument
// `new Date()`/`Date()`, performance.now()/timeOrigin, Math.random(), the TZ zone
// and the default locale of Intl constructors and toLocale*/localeCompare.
//
// Heuristics, chosen to keep false positives low:
// - A name counts as a module member only when it resolves to an import or a
//   `require(...)` binding of that module; a global (fetch, setTimeout, crypto,
//   process, Intl) counts only when no repo declaration shadows it. Values copied
//   into local variables (`const c = crypto; c.randomUUID()`) are not tracked.
// - thread: any use of worker_threads, child_process or cluster, and the global
//   Worker/SharedWorker.
// - unawaited-async: timers and scheduled callbacks (setTimeout, setInterval,
//   setImmediate, queueMicrotask, process.nextTick, the `timers` modules), a call
//   or `new` whose type has a `then` member used as a bare statement (also under
//   `void`), and `forEach` with an async callback. Untyped (`any`) values are not
//   flagged.
// - network: any use of http, https, http2, net, tls, dgram, dns, the common
//   HTTP client packages, and the globals fetch, WebSocket, XMLHttpRequest,
//   EventSource, navigator.sendBeacon.
// - fs-write: the write, delete, rename, link, permission and time-changing
//   functions of fs, fs/promises, graceful-fs and fs-extra; `open` only when its
//   flags are not a string literal or contain "w", "a" or "+".
// - random: crypto randomUUID, getRandomValues, randomBytes, randomInt,
//   randomFill(Sync), generateKey*, generateKeyPair*, generatePrime* (module or
//   global), uuid v1/v4/v6/v7 and nanoid.
// - clock: process.hrtime (and .bigint), process.uptime, process.cpuUsage,
//   process.resourceUsage, os.uptime.
// - locale: an Intl constructor or toLocale*/localeCompare call whose locale
//   argument, or whose `timeZone` option, is passed through (anything but a
//   string literal, a single string-literal type, an array of string literals or
//   `undefined`); a read or write of process.env LANG, LANGUAGE or LC_*; a write
//   or delete of process.env.TZ.

import * as ts from "typescript";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import type { UnitRef } from "../../engine/types.js";
import { normalizeSignals, ScanError, type NondeterminismSignal, type SignalKind } from "./signal.js";

export { ScanError };

export interface NodeScanOptions {
  /** Most declarations followed before the scan stops with a ScanError (default 5000). */
  maxDeclarations?: number;
}

const THREAD_MODULES = new Set(["worker_threads", "child_process", "cluster"]);
const NETWORK_MODULES = new Set([
  "http",
  "https",
  "http2",
  "net",
  "tls",
  "dgram",
  "dns",
  "dns/promises",
  "undici",
  "axios",
  "node-fetch",
  "cross-fetch",
  "isomorphic-fetch",
  "got",
  "ky",
  "ws",
  "superagent",
  "request",
  "socket.io-client",
]);
const TIMER_MODULES = new Set(["timers", "timers/promises"]);
const FS_MODULES = new Set(["fs", "fs/promises", "graceful-fs", "fs-extra"]);
const FS_WRITE_BASE = [
  "writeFile",
  "appendFile",
  "mkdir",
  "mkdtemp",
  "rm",
  "rmdir",
  "unlink",
  "rename",
  "copyFile",
  "cp",
  "truncate",
  "ftruncate",
  "symlink",
  "link",
  "chmod",
  "fchmod",
  "lchmod",
  "chown",
  "fchown",
  "lchown",
  "utimes",
  "futimes",
  "lutimes",
  "write",
  "writev",
];
const FS_WRITE_NAMES = new Set([...FS_WRITE_BASE, ...FS_WRITE_BASE.map((n) => `${n}Sync`), "createWriteStream"]);
const FS_EXTRA_PREFIXES = ["output", "write", "append", "ensure", "remove", "move", "copy", "empty", "mkdir"];
const CRYPTO_RANDOM = new Set([
  "randomUUID",
  "getRandomValues",
  "randomBytes",
  "randomInt",
  "randomFill",
  "randomFillSync",
  "generateKey",
  "generateKeySync",
  "generateKeyPair",
  "generateKeyPairSync",
  "generatePrime",
  "generatePrimeSync",
]);
const UUID_RANDOM = new Set(["v1", "v4", "v6", "v7"]);
const TIMER_GLOBALS = new Set([
  "setTimeout",
  "setInterval",
  "setImmediate",
  "queueMicrotask",
  "requestAnimationFrame",
  "requestIdleCallback",
]);
const NETWORK_GLOBALS = new Set(["fetch", "WebSocket", "XMLHttpRequest", "EventSource"]);
const PROCESS_CLOCKS = new Set(["hrtime", "uptime", "cpuUsage", "resourceUsage"]);
const GLOBAL_PREFIXES = new Set(["globalThis", "window", "self", "global"]);
const INTL_CTORS = new Set([
  "DateTimeFormat",
  "NumberFormat",
  "Collator",
  "PluralRules",
  "RelativeTimeFormat",
  "ListFormat",
  "DisplayNames",
  "Segmenter",
  "DurationFormat",
]);
/** Locale-sensitive methods: [locale argument index, options argument index]. */
const LOCALE_METHODS = new Map<string, [number, number]>([
  ["toLocaleString", [0, 1]],
  ["toLocaleDateString", [0, 1]],
  ["toLocaleTimeString", [0, 1]],
  ["toLocaleUpperCase", [0, -1]],
  ["toLocaleLowerCase", [0, -1]],
  ["localeCompare", [1, 2]],
]);

/** Where a name comes from: a module member path, or a global path. */
interface Qualified {
  module?: string;
  path: string[];
}

interface ImportBinding {
  module: string;
  /** Imported member, or undefined for a namespace/default/`require` of the whole module. */
  member?: string;
}

/**
 * Scans the Unit and its repo-defined callees. `unit.file` is relative to
 * `repoRoot`; `unit.symbol` names a top-level function, variable or class, a
 * `Class.method`, or `default`. Throws ScanError when the file or the symbol is
 * missing. Never runs the scanned code.
 */
export function scanNodeUnit(repoRoot: string, unit: UnitRef, opts: NodeScanOptions = {}): NondeterminismSignal[] {
  const root = resolve(repoRoot);
  const entry = resolve(root, unit.file);
  if (!existsSync(entry)) throw new ScanError(`unit file not found: ${unit.file}`);

  const program = ts.createProgram([entry], {
    allowJs: true,
    checkJs: false,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    resolveJsonModule: true,
    esModuleInterop: true,
    lib: ["lib.es2022.d.ts"],
    types: [],
  });
  const checker = program.getTypeChecker();
  const entrySf = program.getSourceFile(entry);
  if (entrySf === undefined) throw new ScanError(`unit file could not be parsed: ${unit.file}`);

  const fold = (p: string): string => {
    const s = p.replace(/\\/g, "/");
    return process.platform === "win32" ? s.toLowerCase() : s;
  };
  const rootPrefix = fold(root).replace(/\/?$/, "/");
  const inRepo = (sf: ts.SourceFile): boolean => {
    if (sf.isDeclarationFile || program.isSourceFileFromExternalLibrary(sf)) return false;
    const f = fold(sf.fileName);
    return f.startsWith(rootPrefix) && !f.includes("/node_modules/");
  };
  const relFile = (sf: ts.SourceFile): string => sf.fileName.replace(/\\/g, "/").slice(rootPrefix.length);

  const start = findUnitDeclaration(entrySf, unit.symbol);
  if (start === undefined) throw new ScanError(`unit symbol not found: ${unit.symbol} in ${unit.file}`);

  const signals: NondeterminismSignal[] = [];
  const importCache = new Map<ts.SourceFile, Map<ts.Node, ImportBinding>>();
  const visited = new Set<ts.Node>();
  const queue: ts.Node[] = [start];
  const maxDecls = opts.maxDeclarations ?? 5000;

  const add = (kind: SignalKind, node: ts.Node, source: string): void => {
    const sf = node.getSourceFile();
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    signals.push({ kind, file: relFile(sf), line, source });
  };

  const imports = (sf: ts.SourceFile): Map<ts.Node, ImportBinding> => {
    let m = importCache.get(sf);
    if (m === undefined) {
      m = collectImports(sf);
      importCache.set(sf, m);
    }
    return m;
  };

  /** Follows a reference to a repo declaration. */
  const follow = (id: ts.Node): void => {
    let sym = checker.getSymbolAtLocation(id);
    if (sym === undefined) return;
    if (sym.flags & ts.SymbolFlags.Alias) {
      try {
        sym = checker.getAliasedSymbol(sym);
      } catch {
        return;
      }
    }
    for (const d of sym.declarations ?? []) {
      if (!inRepo(d.getSourceFile()) || visited.has(d) || !isFollowable(d)) continue;
      queue.push(d);
    }
  };

  /** Resolves the leftmost identifier of a member chain to a module or global path. */
  const qualify = (root: ts.Identifier, path: string[]): Qualified | undefined => {
    const sym = checker.getSymbolAtLocation(root);
    const decls = sym?.declarations ?? [];
    if (decls.length === 0) return globalPath([root.text, ...path]);
    for (const d of decls) {
      const b = imports(d.getSourceFile()).get(d);
      if (b !== undefined) return { module: b.module, path: b.member === undefined ? path : [b.member, ...path] };
    }
    if (decls.every((d) => !inRepo(d.getSourceFile()))) return globalPath([root.text, ...path]);
    return undefined;
  };

  const checkChain = (rootId: ts.Identifier): void => {
    const path: string[] = [];
    let top: ts.Expression = rootId;
    for (;;) {
      const p: ts.Node = top.parent;
      if (ts.isPropertyAccessExpression(p) && p.expression === top) {
        path.push(p.name.text);
        top = p;
      } else if (ts.isElementAccessExpression(p) && p.expression === top && ts.isStringLiteralLike(p.argumentExpression)) {
        path.push(p.argumentExpression.text);
        top = p;
      } else break;
    }
    const q = qualify(rootId, path);
    if (q === undefined) return;
    const call = callOf(top);
    const hit = classify(q, top, call);
    if (hit !== undefined) add(hit[0], rootId, hit[1]);
    if (q.module === undefined && q.path[0] === "Intl" && q.path.length === 2 && INTL_CTORS.has(q.path[1]!) && call) {
      checkLocaleArgs(call, 0, 1, `Intl.${q.path[1]}`);
    }
  };

  const isPassedThrough = (arg: ts.Expression | undefined): boolean => {
    if (arg === undefined) return false;
    const e = skipParens(arg);
    if (ts.isStringLiteralLike(e)) return false;
    if (ts.isIdentifier(e) && e.text === "undefined") return false;
    if (ts.isArrayLiteralExpression(e)) return e.elements.some((el) => !ts.isStringLiteralLike(skipParens(el as ts.Expression)));
    const t = checker.getTypeAtLocation(e);
    if (t.isStringLiteral() || t.flags & ts.TypeFlags.Undefined) return false;
    return true;
  };

  const checkLocaleArgs = (call: ts.CallExpression | ts.NewExpression, li: number, oi: number, what: string): void => {
    const args = call.arguments ?? ts.factory.createNodeArray<ts.Expression>();
    if (isPassedThrough(args[li])) add("locale", call, `${what}(locale passed through)`);
    const o = oi >= 0 ? args[oi] : undefined;
    if (o !== undefined && ts.isObjectLiteralExpression(skipParens(o))) {
      for (const prop of (skipParens(o) as ts.ObjectLiteralExpression).properties) {
        const name = prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) ? prop.name.text : undefined;
        if (name !== "timeZone") continue;
        const value = ts.isPropertyAssignment(prop)
          ? prop.initializer
          : ts.isShorthandPropertyAssignment(prop)
            ? prop.name
            : undefined;
        if (value !== undefined && isPassedThrough(value)) add("locale", prop, `${what}(timeZone passed through)`);
      }
    }
  };

  const checkStatement = (st: ts.ExpressionStatement): void => {
    let e = skipParens(st.expression);
    if (ts.isVoidExpression(e)) e = skipParens(e.expression);
    if (!ts.isCallExpression(e) && !ts.isNewExpression(e)) return;
    if (isThenable(checker, checker.getTypeAtLocation(e))) add("unawaited-async", e, "promise left unawaited");
  };

  const visit = (node: ts.Node): void => {
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isIdentifier(node)) {
      follow(node);
      if (isChainRoot(node)) checkChain(node);
    } else if (ts.isExpressionStatement(node)) {
      checkStatement(node);
    }
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const method = node.expression.name.text;
      const idx = LOCALE_METHODS.get(method);
      if (idx !== undefined) checkLocaleArgs(node, idx[0], idx[1], method);
      if (method === "forEach" && node.arguments.some(isAsyncFunction)) {
        add("unawaited-async", node, "forEach with an async callback");
      }
    }
    ts.forEachChild(node, visit);
  };

  while (queue.length > 0) {
    const d = queue.shift()!;
    if (visited.has(d)) continue;
    visited.add(d);
    if (visited.size > maxDecls) throw new ScanError(`scan followed more than ${maxDecls} declarations`);
    for (const part of scanRoots(d)) visit(part);
  }
  return normalizeSignals(signals);
}

/** Classifies a qualified reference; returns [kind, source] or undefined. */
function classify(q: Qualified, top: ts.Expression, call: ts.CallExpression | ts.NewExpression | undefined): [SignalKind, string] | undefined {
  const { module, path } = q;
  const label = (module !== undefined ? [module, ...path] : path).join(".");
  if (module !== undefined) {
    if (THREAD_MODULES.has(module)) return ["thread", label];
    if (NETWORK_MODULES.has(module)) return ["network", label];
    if (TIMER_MODULES.has(module)) return path.length > 0 ? ["unawaited-async", label] : undefined;
    if (FS_MODULES.has(module)) {
      const p = path[0] === "promises" ? path.slice(1) : path;
      const name = p[0];
      if (name === undefined || p.length > 1) return undefined;
      if (FS_WRITE_NAMES.has(name)) return ["fs-write", label];
      if (module === "fs-extra" && FS_EXTRA_PREFIXES.some((x) => name.startsWith(x))) return ["fs-write", label];
      if ((name === "open" || name === "openSync") && call !== undefined && opensForWrite(call.arguments?.[1])) {
        return ["fs-write", `${label}(flags for writing)`];
      }
      return undefined;
    }
    if (module === "crypto" || module === "node:crypto") {
      return path.some((n) => CRYPTO_RANDOM.has(n)) ? ["random", label] : undefined;
    }
    if (module === "uuid") return path[0] !== undefined && UUID_RANDOM.has(path[0]) ? ["random", label] : undefined;
    if (module === "nanoid") return ["random", label];
    if (module === "os") return path[0] === "uptime" ? ["clock", label] : undefined;
    if (module === "process") return classifyProcess(path, top, "process." + path.join("."));
    return undefined;
  }
  const head = path[0];
  if (head === undefined) return undefined;
  if (head === "Worker" || head === "SharedWorker") return ["thread", label];
  if (TIMER_GLOBALS.has(head)) return ["unawaited-async", label];
  if (NETWORK_GLOBALS.has(head)) return ["network", label];
  if (head === "navigator" && path[1] === "sendBeacon") return ["network", label];
  if (head === "crypto") return path.slice(1).some((n) => CRYPTO_RANDOM.has(n)) ? ["random", label] : undefined;
  if (head === "process") return classifyProcess(path.slice(1), top, label);
  return undefined;
}

function classifyProcess(path: string[], top: ts.Expression, label: string): [SignalKind, string] | undefined {
  const name = path[0];
  if (name === undefined) return undefined;
  if (PROCESS_CLOCKS.has(name)) return ["clock", label];
  if (name === "nextTick") return ["unawaited-async", label];
  if (name === "env" && path.length === 2) {
    const v = path[1]!;
    if (v === "LANG" || v === "LANGUAGE" || v.startsWith("LC_")) return ["locale", label];
    if (v === "TZ" && isWriteTarget(top)) return ["locale", `${label} (written)`];
  }
  return undefined;
}

function isWriteTarget(e: ts.Expression): boolean {
  const p = e.parent;
  if (ts.isDeleteExpression(p)) return true;
  return ts.isBinaryExpression(p) && p.left === e && p.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && p.operatorToken.kind <= ts.SyntaxKind.LastAssignment;
}

function opensForWrite(flags: ts.Expression | undefined): boolean {
  if (flags === undefined) return false;
  const e = skipParens(flags);
  if (ts.isStringLiteralLike(e)) return /[wa+]/.test(e.text);
  return true;
}

function globalPath(path: string[]): Qualified {
  let p = path;
  while (p.length > 1 && GLOBAL_PREFIXES.has(p[0]!)) p = p.slice(1);
  return { path: p };
}

function skipParens(e: ts.Expression): ts.Expression {
  let x = e;
  while (ts.isParenthesizedExpression(x) || ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) {
    x = x.expression;
  }
  return x;
}

function callOf(top: ts.Expression): ts.CallExpression | ts.NewExpression | undefined {
  const p = top.parent;
  if ((ts.isCallExpression(p) || ts.isNewExpression(p)) && p.expression === top) return p;
  return undefined;
}

function isAsyncFunction(e: ts.Expression): boolean {
  const x = skipParens(e);
  return (
    (ts.isArrowFunction(x) || ts.isFunctionExpression(x)) &&
    (ts.getModifiers(x) ?? []).some((m) => m.kind === ts.SyntaxKind.AsyncKeyword)
  );
}

function isThenable(checker: ts.TypeChecker, t: ts.Type): boolean {
  if (t.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown)) return false;
  if (t.isUnion()) return t.types.some((u) => isThenable(checker, u));
  const then = t.getProperty("then");
  if (then === undefined) return false;
  const decl = then.valueDeclaration ?? then.declarations?.[0];
  if (decl === undefined) return false;
  return checker.getTypeOfSymbolAtLocation(then, decl).getCallSignatures().length > 0;
}

/** True for an identifier that starts a value expression (not a declared name or a member name). */
function isChainRoot(id: ts.Identifier): boolean {
  const p = id.parent;
  if (ts.isPropertyAccessExpression(p) && p.name === id) return false;
  if (ts.isQualifiedName(p)) return false;
  if ((ts.isPropertyAssignment(p) || ts.isPropertyDeclaration(p) || ts.isMethodDeclaration(p)) && p.name === id) return false;
  if (ts.isBindingElement(p) && p.propertyName === id) return false;
  if (ts.isLabeledStatement(p) || ts.isBreakOrContinueStatement(p)) return false;
  if (ts.isShorthandPropertyAssignment(p)) return true;
  // Any other parent whose `name` is this identifier declares it (variable,
  // function, parameter, class, member, import specifier, enum member).
  const named = p as ts.Node & { name?: ts.Node };
  if (named.name === id) return false;
  return true;
}

function isFollowable(d: ts.Declaration): boolean {
  return (
    ts.isFunctionDeclaration(d) ||
    ts.isMethodDeclaration(d) ||
    ts.isGetAccessorDeclaration(d) ||
    ts.isSetAccessorDeclaration(d) ||
    ts.isClassDeclaration(d) ||
    ts.isClassExpression(d) ||
    ts.isPropertyDeclaration(d) ||
    ts.isPropertyAssignment(d) ||
    ts.isExportAssignment(d) ||
    (ts.isVariableDeclaration(d) && d.initializer !== undefined) ||
    (ts.isBinaryExpression(d) && d.operatorToken.kind === ts.SyntaxKind.EqualsToken)
  );
}

/** The parts of a followed declaration that run when it is used. */
function scanRoots(d: ts.Node): ts.Node[] {
  if (ts.isClassDeclaration(d) || ts.isClassExpression(d)) {
    const out: ts.Node[] = [...(d.heritageClauses ?? [])];
    for (const m of d.members) {
      if (ts.isConstructorDeclaration(m) || ts.isClassStaticBlockDeclaration(m)) out.push(m);
      else if (ts.isPropertyDeclaration(m) && m.initializer !== undefined) out.push(m.initializer);
    }
    return out;
  }
  if (ts.isVariableDeclaration(d) || ts.isPropertyDeclaration(d)) return d.initializer ? [d.initializer] : [];
  if (ts.isPropertyAssignment(d)) return [d.initializer];
  if (ts.isExportAssignment(d)) return [d.expression];
  if (ts.isBinaryExpression(d)) return [d.right];
  if (ts.isFunctionLike(d)) {
    const body = (d as ts.FunctionLikeDeclaration).body;
    return body ? [body] : [];
  }
  return [d];
}

/** Finds a top-level function, variable, class, `Class.member` or `default` export. */
function findUnitDeclaration(sf: ts.SourceFile, symbol: string): ts.Node | undefined {
  const [head, member] = symbol.split(".", 2) as [string, string | undefined];
  for (const st of sf.statements) {
    if (member === undefined) {
      if (ts.isFunctionDeclaration(st) && st.body) {
        if (st.name?.text === head) return st;
        const def = (ts.getCombinedModifierFlags(st) & ts.ModifierFlags.Default) !== 0;
        if (head === "default" && def) return st;
      }
      if (ts.isClassDeclaration(st)) {
        if (st.name?.text === head) return st;
        if (head === "default" && (ts.getCombinedModifierFlags(st) & ts.ModifierFlags.Default) !== 0) return st;
      }
      if (ts.isVariableStatement(st)) {
        for (const v of st.declarationList.declarations) {
          if (ts.isIdentifier(v.name) && v.name.text === head && v.initializer) return v;
        }
      }
      if (head === "default" && ts.isExportAssignment(st) && !st.isExportEquals) return st;
      if (ts.isExpressionStatement(st) && ts.isBinaryExpression(st.expression)) {
        const b = st.expression;
        if (b.operatorToken.kind === ts.SyntaxKind.EqualsToken && cjsExportName(b.left) === head) return b;
      }
    } else if (ts.isClassDeclaration(st) && st.name?.text === head) {
      for (const m of st.members) {
        if (member === "constructor" && ts.isConstructorDeclaration(m)) return m;
        const name = m.name && (ts.isIdentifier(m.name) || ts.isStringLiteral(m.name)) ? m.name.text : undefined;
        if (name === member && (ts.isMethodDeclaration(m) || ts.isGetAccessorDeclaration(m) || ts.isPropertyDeclaration(m))) return m;
      }
    }
  }
  return undefined;
}

/** `exports.x` / `module.exports.x` -> "x". */
function cjsExportName(e: ts.Expression): string | undefined {
  if (!ts.isPropertyAccessExpression(e)) return undefined;
  const o = e.expression;
  if (ts.isIdentifier(o) && o.text === "exports") return e.name.text;
  if (ts.isPropertyAccessExpression(o) && ts.isIdentifier(o.expression) && o.expression.text === "module" && o.name.text === "exports") {
    return e.name.text;
  }
  return undefined;
}

function normalizeModule(spec: string): string {
  return spec.startsWith("node:") ? spec.slice(5) : spec;
}

/** `require("m")` or `require("m").x` -> binding parts. */
function requireOf(e: ts.Expression | undefined): ImportBinding | undefined {
  if (e === undefined) return undefined;
  let x = skipParens(e);
  if (ts.isAwaitExpression(x)) x = skipParens(x.expression);
  let member: string | undefined;
  if (ts.isPropertyAccessExpression(x)) {
    member = x.name.text;
    x = skipParens(x.expression);
  }
  if (!ts.isCallExpression(x) || x.arguments.length !== 1 || !ts.isStringLiteralLike(x.arguments[0]!)) return undefined;
  const isRequire = ts.isIdentifier(x.expression) && x.expression.text === "require";
  const isImport = x.expression.kind === ts.SyntaxKind.ImportKeyword;
  if (!isRequire && !isImport) return undefined;
  return { module: normalizeModule((x.arguments[0] as ts.StringLiteralLike).text), member };
}

/** Maps each import-like declaration node of a file to its module binding. */
function collectImports(sf: ts.SourceFile): Map<ts.Node, ImportBinding> {
  const m = new Map<ts.Node, ImportBinding>();
  const walk = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier) && node.importClause) {
      const module = normalizeModule(node.moduleSpecifier.text);
      const c = node.importClause;
      if (c.name) m.set(c, { module });
      const nb = c.namedBindings;
      if (nb && ts.isNamespaceImport(nb)) m.set(nb, { module });
      if (nb && ts.isNamedImports(nb)) {
        for (const el of nb.elements) {
          const imported = (el.propertyName ?? el.name).text;
          m.set(el, imported === "default" ? { module } : { module, member: imported });
        }
      }
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      const ex = node.moduleReference.expression;
      if (ts.isStringLiteral(ex)) m.set(node, { module: normalizeModule(ex.text) });
    } else if (ts.isVariableDeclaration(node)) {
      const b = requireOf(node.initializer);
      if (b !== undefined) {
        if (ts.isIdentifier(node.name)) m.set(node, b);
        else if (ts.isObjectBindingPattern(node.name) && b.member === undefined) {
          for (const el of node.name.elements) {
            const key = el.propertyName ?? el.name;
            if (ts.isIdentifier(key)) m.set(el, { module: b.module, member: key.text });
          }
        }
      }
    }
    ts.forEachChild(node, walk);
  };
  walk(sf);
  return m;
}
