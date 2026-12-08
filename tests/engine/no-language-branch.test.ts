// No-language-branch static check (task 3.3; Requirement 2.2).
//
// The Parity_Engine (`src/engine/**`) must not branch on a language name; only
// the adapter registry may name a language. This test parses every engine file
// with the TypeScript compiler and fails on any of these, where LANG is a
// string literal (or no-substitution template) equal to a registered language
// name, compared case-insensitively:
//
//   x === LANG, x == LANG, x !== LANG, x != LANG (either side)
//   switch (x) { case LANG: }
//   x.includes(LANG), x.indexOf(LANG), x.has(LANG), x.startsWith(LANG),
//   x.endsWith(LANG), x.localeCompare(LANG), Object.is(x, LANG)
//   [..., LANG, ...].includes(x) / .indexOf(x) / .some(...), new Set([LANG]).has(x)
//   /\bLANG\b/.test(x), x.match(/\bLANG\b/)
//   an object literal keyed by a full language name ({ python: ... }[x])
//
// Language names come from three places: the P0 languages and their short
// aliases, every `sourceLang` / `targetLang` / `pair` literal in
// `src/adapters/**`, and the default registry in `src/adapters/index.ts` once
// it exists (task 13.1).

import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const ENGINE_DIR = join(ROOT, "src", "engine");
const ADAPTERS_DIR = join(ROOT, "src", "adapters");

/** P0 languages (requirements glossary) and the short names a branch would use. */
const BASELINE_LANGUAGES = ["typescript", "javascript", "python", "go"];
const ALIASES = ["ts", "js", "py", "golang"];

const SOURCE_EXT = /\.(ts|mts|cts|tsx|js|mjs|cjs)$/;
const MEMBER_CALLS = new Set(["includes", "indexOf", "lastIndexOf", "has", "startsWith", "endsWith", "localeCompare"]);
const ARRAY_RECEIVER_CALLS = new Set(["includes", "indexOf", "lastIndexOf", "some", "find", "findIndex", "every", "filter"]);
const EQUALITY_OPS = new Set([
  ts.SyntaxKind.EqualsEqualsEqualsToken,
  ts.SyntaxKind.EqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsEqualsToken,
  ts.SyntaxKind.ExclamationEqualsToken,
]);

interface Hit {
  file: string;
  line: number;
  pattern: string;
  language: string;
  text: string;
}

function listSourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listSourceFiles(p));
    else if (entry.isFile() && SOURCE_EXT.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(p);
  }
  return out.sort();
}

function parse(fileName: string, text: string): ts.SourceFile {
  const kind = /\.(js|mjs|cjs)$/.test(fileName) ? ts.ScriptKind.JS : fileName.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  return ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
}

function literalText(node: ts.Node): string | undefined {
  const n = skipWrappers(node);
  if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  return undefined;
}

/** Strip parentheses, `as` / `satisfies` / `!` / `<T>` so `("go" as const)` still counts. */
function skipWrappers(node: ts.Node): ts.Node {
  let n = node;
  for (;;) {
    if (ts.isParenthesizedExpression(n) || ts.isAsExpression(n) || ts.isNonNullExpression(n) || ts.isTypeAssertionExpression(n)) {
      n = n.expression;
    } else if (ts.isSatisfiesExpression(n)) {
      n = n.expression;
    } else {
      return n;
    }
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Scans one file's text; `languages` are lower-case names, `fullNames` the subset used for object keys. */
function scanSource(fileName: string, text: string, languages: readonly string[], fullNames: readonly string[] = languages): Hit[] {
  const names = new Set(languages.map((l) => l.toLowerCase()));
  const keyNames = new Set(fullNames.map((l) => l.toLowerCase()));
  const wordRes = [...names].map((l) => ({ l, re: new RegExp(`(^|[^A-Za-z0-9_])${escapeRegExp(l)}($|[^A-Za-z0-9_])`, "i") }));
  const sf = parse(fileName, text);
  const hits: Hit[] = [];

  const lang = (node: ts.Node | undefined): string | undefined => {
    if (node === undefined) return undefined;
    const t = literalText(node);
    if (t === undefined) return undefined;
    const k = t.trim().toLowerCase();
    return names.has(k) ? k : undefined;
  };
  const record = (node: ts.Node, pattern: string, language: string): void => {
    const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
    hits.push({ file: fileName, line: line + 1, pattern, language, text: node.getText(sf).split("\n")[0].slice(0, 160) });
  };
  const arrayLiteralLang = (node: ts.Node): string | undefined => {
    const n = skipWrappers(node);
    if (!ts.isArrayLiteralExpression(n)) return undefined;
    for (const el of n.elements) {
      const l = lang(el) ?? arrayLiteralLang(el);
      if (l !== undefined) return l;
    }
    return undefined;
  };
  const regexLang = (node: ts.Node): string | undefined => {
    const n = skipWrappers(node);
    if (!ts.isRegularExpressionLiteral(n)) return undefined;
    const body = n.text.slice(1, n.text.lastIndexOf("/"));
    return wordRes.find(({ re }) => re.test(body))?.l;
  };

  const visit = (node: ts.Node): void => {
    if (ts.isBinaryExpression(node) && EQUALITY_OPS.has(node.operatorToken.kind)) {
      const l = lang(node.left) ?? lang(node.right);
      if (l !== undefined) record(node, node.operatorToken.getText(sf), l);
    } else if (ts.isCaseClause(node)) {
      const l = lang(node.expression);
      if (l !== undefined) record(node, "case", l);
    } else if (ts.isCallExpression(node)) {
      const callee = skipWrappers(node.expression);
      if (ts.isPropertyAccessExpression(callee) || ts.isElementAccessExpression(callee)) {
        const method = ts.isPropertyAccessExpression(callee) ? callee.name.text : literalText(callee.argumentExpression);
        const receiver = callee.expression;
        if (method !== undefined) {
          const argLang = node.arguments.map((a) => lang(a)).find((l) => l !== undefined);
          if (MEMBER_CALLS.has(method) && argLang !== undefined) record(node, `.${method}()`, argLang);
          else if (method === "is" && ts.isIdentifier(skipWrappers(receiver)) && (skipWrappers(receiver) as ts.Identifier).text === "Object" && argLang !== undefined) {
            record(node, "Object.is()", argLang);
          } else if (ARRAY_RECEIVER_CALLS.has(method)) {
            const l = arrayLiteralLang(receiver);
            if (l !== undefined) record(node, `[...].${method}()`, l);
          } else if (method === "has") {
            // new Set([LANG]).has(x)
            const r = skipWrappers(receiver);
            if (ts.isNewExpression(r)) {
              const l = r.arguments?.map(arrayLiteralLang).find((x) => x !== undefined);
              if (l !== undefined) record(node, "new Set([...]).has()", l);
            }
          }
          if (method === "test") {
            const l = regexLang(receiver);
            if (l !== undefined) record(node, "/re/.test()", l);
          } else if (method === "match" || method === "matchAll" || method === "search") {
            const l = node.arguments.map(regexLang).find((x) => x !== undefined);
            if (l !== undefined) record(node, `.${method}(/re/)`, l);
          }
        }
      }
    } else if (ts.isPropertyAssignment(node) || ts.isShorthandPropertyAssignment(node) || ts.isMethodDeclaration(node)) {
      if (ts.isObjectLiteralExpression(node.parent)) {
        const name = node.name;
        const key = ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name) ? name.text.toLowerCase() : undefined;
        if (key !== undefined && keyNames.has(key)) record(node, "object key", key);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return hits;
}

function constStrings(sf: ts.SourceFile): Map<string, string> {
  const out = new Map<string, string>();
  const visit = (node: ts.Node): void => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer !== undefined) {
      const t = literalText(node.initializer);
      if (t !== undefined) out.set(node.name.text, t);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** `sourceLang`, `targetLang` and `pair` values written in `src/adapters/**`, literal or via a same-file const. */
function adapterLanguages(): string[] {
  const found = new Set<string>();
  for (const file of listSourceFiles(ADAPTERS_DIR)) {
    const sf = parse(file, readFileSync(file, "utf-8"));
    const consts = constStrings(sf);
    const value = (init: ts.Expression): string | undefined => {
      const t = literalText(init);
      if (t !== undefined) return t;
      const n = skipWrappers(init);
      return ts.isIdentifier(n) ? consts.get(n.text) : undefined;
    };
    const visit = (node: ts.Node): void => {
      if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) {
        const v = value(node.initializer);
        if (v !== undefined) {
          if (node.name.text === "sourceLang" || node.name.text === "targetLang") found.add(v);
          if (node.name.text === "pair" && v.includes("->")) for (const part of v.split("->")) found.add(part);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }
  return [...found].map((l) => l.trim().toLowerCase()).filter((l) => l.length > 0);
}

interface RegistryLike {
  names(): string[];
  get(name: string): { sourceLang: string; targetLang: string };
}

function isRegistry(x: unknown): x is RegistryLike {
  return typeof x === "object" && x !== null && typeof (x as RegistryLike).names === "function" && typeof (x as RegistryLike).get === "function";
}

/** Languages of the default registry (`src/adapters/index.ts`, task 13.1), when it exists. */
async function registeredLanguages(): Promise<string[]> {
  const index = ["index.ts", "index.js"].map((f) => join(ADAPTERS_DIR, f)).find((p) => existsSync(p));
  if (index === undefined) return [];
  const mod = (await import(pathToFileURL(index).href)) as Record<string, unknown>;
  const out = new Set<string>();
  for (const exp of Object.values(mod)) {
    const reg = typeof exp === "function" && exp.length === 0 ? safeCall(exp as () => unknown) : exp;
    if (!isRegistry(reg)) continue;
    for (const name of reg.names()) {
      const p = reg.get(name);
      out.add(p.sourceLang.toLowerCase());
      out.add(p.targetLang.toLowerCase());
    }
  }
  return [...out];
}

function safeCall(f: () => unknown): unknown {
  try {
    return f();
  } catch {
    return undefined;
  }
}

// ---------------------------------------------------------------------------

const SAMPLE_LANGS = ["typescript", "python", "go", "ts", "py"];
const SAMPLE_FULL = ["typescript", "python", "go"];
const scan = (code: string) => scanSource("sample.ts", code, SAMPLE_LANGS, SAMPLE_FULL);

describe("no-language-branch scanner", () => {
  const caught: Array<[string, string]> = [
    ["strict equality", 'if (lang === "go") run();'],
    ["literal on the left", 'if ("python" == p.sourceLang) run();'],
    ["inequality", 'const other = lang !== "typescript";'],
    ["loose inequality", 'const other = lang != "py";'],
    ["mixed case and spaces", 'if (lang.toLowerCase() === " Go ") run();'],
    ["template literal", "if (lang === `python`) run();"],
    ["parenthesised and as const", 'if (lang === ("go" as const)) run();'],
    ["switch case", 'switch (lang) { case "python": break; default: break; }'],
    ["includes with literal", 'if (pair.includes("ts")) run();'],
    ["startsWith", 'if (pair.startsWith("python")) run();'],
    ["array literal includes", 'if (["go", "python"].includes(lang)) run();'],
    ["array literal indexOf", 'if (["typescript"].indexOf(lang) >= 0) run();'],
    ["set has", 'if (new Set(["go"]).has(lang)) run();'],
    ["map has", 'if (seen.has("py")) run();'],
    ["element-access call", 'if (langs["includes"]("go")) run();'],
    ["Object.is", 'if (Object.is(lang, "go")) run();'],
    ["regex test", "if (/^python$/i.test(lang)) run();"],
    ["string match", "if (pair.match(/->go$/)) run();"],
    ["dispatch table", "const cmd = { python: 'py', go: 'go run' }[lang];"],
    ["quoted dispatch key", "const cmd = { 'typescript': 1 }[lang];"],
  ];
  for (const [name, code] of caught) {
    it(`catches ${name}`, () => {
      expect(scan(code).length, code).toBeGreaterThan(0);
    });
  }

  const clean: Array<[string, string]> = [
    ["a tag switch", 'switch (c.t) { case "int": case "float": break; }'],
    ["a language name in a comment", '// go and python adapters live elsewhere\nconst x = a === "null";'],
    ["a language name inside a longer literal", 'if (msg === "going") run(); if (s.includes("tsx-loader")) run();'],
    ["a language name in a message string", 'throw new Error("unit not found");'],
    ["a non-literal comparison", "if (lang === pair.targetLang) run();"],
    ["a timestamp key with an alias name", "const ev = { ts: now };"],
    ["a regex without a language word", "if (/^-?\\d+$/.test(s)) run();"],
  ];
  for (const [name, code] of clean) {
    it(`ignores ${name}`, () => {
      expect(scan(code), code).toEqual([]);
    });
  }

  it("reports file, line and pattern", () => {
    const hits = scan('const a = 1;\nif (lang === "go") run();\n');
    expect(hits).toEqual([{ file: "sample.ts", line: 2, pattern: "===", language: "go", text: 'lang === "go"' }]);
  });
});

describe("Parity_Engine has no branch on a language name (Requirement 2.2)", () => {
  it("finds zero comparisons against a registered language name in src/engine/**", async () => {
    const discovered = [...adapterLanguages(), ...(await registeredLanguages())];
    const full = [...new Set([...BASELINE_LANGUAGES, ...discovered])];
    const languages = [...new Set([...full, ...ALIASES])];
    expect(languages).toEqual(expect.arrayContaining(BASELINE_LANGUAGES));

    const files = listSourceFiles(ENGINE_DIR);
    expect(files.length).toBeGreaterThan(0);
    expect(files.some((f) => f.startsWith(ADAPTERS_DIR))).toBe(false);

    const hits = files.flatMap((f) => scanSource(relative(ROOT, f).replace(/\\/g, "/"), readFileSync(f, "utf-8"), languages, full));
    const report = hits.map((h) => `${h.file}:${h.line} ${h.pattern} "${h.language}": ${h.text}`).join("\n");
    expect(hits, `language branches in the Parity_Engine:\n${report}`).toEqual([]);
  });
});
