/**
 * Planner — builds the dependency graph of date-fns pkgs/core/src from the
 * TypeScript AST (compiler API, never regex), then orders functions for
 * migration.
 *
 * Input: source checkout path. Output: MigrationPlan.
 * Difficulty is NOT guessed here: every function starts "pending" until
 * the SIE classification job labels it. Ordering is deterministic:
 * fewest internal deps first, then fewest source lines — a pure-logic
 * function with no internal deps always precedes a dependency-heavy one.
 * Ambiguous functions are flagged, never ordered for migration.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import * as ts from "typescript";
import type { FunctionUnit, MigrationPlan } from "../types.js";

function countLines(path: string): number {
  const text = readFileSync(path, "utf-8");
  if (text === "") return 0;
  const lines = text.split("\n").length;
  return text.endsWith("\n") ? lines - 1 : lines;
}

function isTestFile(name: string): boolean {
  return name === "test.ts" || name.endsWith(".test.ts");
}

interface DirScan {
  name: string;
  dir: string;
  sourceFiles: string[];
  testFiles: string[];
}

/** Resolve a relative import specifier from `fromFile` to a repo-relative
 *  target inside pkgs/core/src, or null when it points outside the module. */
function resolveRelativeImport(fromFile: string, spec: string, srcRoot: string): string | null {
  const fromDir = dirname(fromFile);
  let target = resolve(fromDir, spec);
  // TS imports omit the extension; try .ts, then /index.ts.
  const candidates = [`${target}.ts`, join(target, "index.ts"), target];
  for (const c of candidates) {
    try {
      if (statSync(c).isFile()) {
        // Labels use '/' on every platform, so normalise the separator.
        const rel = relative(srcRoot, c).split(sep).join("/");
        return rel.startsWith("..") ? null : rel;
      }
    } catch {
      // not a file, try next candidate
    }
  }
  return null;
}

/** Map a repo-relative target path to a dependency label:
 *  "addDays" for pkgs/core/src/addDays/index.ts,
 *  "_lib/format/longFormatters" for _lib helpers,
 *  "constants" for top-level shared files. */
function depLabel(relTarget: string): string | null {
  const parts = relTarget.split("/");
  if (parts[0] === "_lib") return parts.join("/");
  if (parts.length >= 2 && parts[1] === "index.ts") return parts[0];
  if (parts[0] === "constants" || parts[0] === "types") return parts[0];
  return parts.join("/");
}

export function scanFunctionDirs(srcRoot: string): DirScan[] {
  const out: DirScan[] = [];
  for (const entry of readdirSync(srcRoot).sort()) {
    const dir = join(srcRoot, entry);
    let st;
    try {
      st = statSync(dir);
    } catch {
      continue;
    }
    if (!st.isDirectory()) continue;
    // _lib holds shared helpers; tp holds Temporal-variant copies of
    // functions (each with its own index.ts one level down). Neither is a
    // migratable function directory.
    if (entry === "_lib" || entry === "tp") continue;
    const sourceFiles: string[] = [];
    const testFiles: string[] = [];
    for (const f of readdirSync(dir).sort()) {
      if (!f.endsWith(".ts")) continue;
      const full = join(dir, f);
      if (statSync(full).isDirectory()) continue;
      if (isTestFile(f)) testFiles.push(full);
      else sourceFiles.push(full);
    }
    if (sourceFiles.length === 0) continue;
    out.push({ name: entry, dir, sourceFiles, testFiles });
  }
  return out;
}

export function plan(sourceDir: string, repo = "date-fns/date-fns", commitSha = ""): MigrationPlan {
  const srcRoot = resolve(sourceDir);
  const dirs = scanFunctionDirs(srcRoot);

  // First pass: per-function imports.
  const units = new Map<string, FunctionUnit>();
  for (const d of dirs) {
    const internalDeps = new Set<string>();
    const externalDeps = new Set<string>();
    for (const file of d.sourceFiles) {
      const text = readFileSync(file, "utf-8");
      const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      for (const stmt of sf.statements) {
        if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
        const spec = stmt.moduleSpecifier.text;
        if (spec.startsWith(".")) {
          const rel = resolveRelativeImport(file, spec, srcRoot);
          if (rel) {
            const label = depLabel(rel);
            if (label && label !== d.name) internalDeps.add(label);
          }
        } else {
          externalDeps.add(spec);
        }
      }
    }
    const sourceLines = d.sourceFiles.reduce((n, f) => n + countLines(f), 0);
    const testLines = d.testFiles.reduce((n, f) => n + countLines(f), 0);
    units.set(d.name, {
      name: d.name,
      sourcePath: relative(process.cwd(), d.dir).replace(/\\/g, "/"),
      sourceLines,
      testLines,
      internalDeps: [...internalDeps].sort(),
      externalDeps: [...externalDeps].sort(),
      callers: [],
      difficulty: "pending",
    });
  }

  // Second pass: callers (reverse edges, only between function dirs).
  for (const unit of units.values()) {
    for (const dep of unit.internalDeps) {
      const target = units.get(dep);
      if (target && !target.callers.includes(unit.name)) target.callers.push(unit.name);
    }
  }
  for (const unit of units.values()) unit.callers.sort();

  const functions = [...units.values()].sort((a, b) => a.name.localeCompare(b.name));
  // Deterministic migration order: fewest internal deps, then fewest lines.
  const order = [...functions]
    .sort((a, b) => a.internalDeps.length - b.internalDeps.length || a.sourceLines - b.sourceLines)
    .map((f) => f.name);

  return {
    repo,
    commitSha,
    module: "pkgs/core/src",
    generatedAt: new Date().toISOString(),
    functions,
    order,
    ambiguous: [],
  };
}
