// Host side of the in-process date-fns runtime used by E2 (mutation testing).
// Every evaluation gets a fresh vm context (no state leaks between mutants), TS is
// transpiled once per (file, text) and the compiled vm.Script is reused across contexts.
// A whole evaluation runs under one vm timeout, so a mutant that loops forever is
// reported as "timeout" instead of hanging the benchmark.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import zlib from "node:zlib";
import ts from "typescript";

const HERE = path.dirname(new URL(import.meta.url).pathname);
const KERNEL = new vm.Script(fs.readFileSync(path.join(HERE, "kernel.js"), "utf8"), { filename: "kernel.js" });

export interface SrcTree { commit: string; files: Record<string, string> }
export function loadSrcTree(file: string): SrcTree {
  return JSON.parse(zlib.gunzipSync(fs.readFileSync(file)).toString("utf8"));
}

const scriptCache = new Map<string, vm.Script>();
function compiled(file: string, text: string): vm.Script {
  const key = file + "\u0000" + crypto.createHash("sha1").update(text).digest("hex");
  let s = scriptCache.get(key);
  if (!s) {
    const js = ts.transpileModule(text, {
      fileName: file,
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: false, isolatedModules: true, allowImportingTsExtensions: true },
    }).outputText;
    s = new vm.Script(`(function (exports, require, module) {${js}\n})`, { filename: file });
    scriptCache.set(key, s);
  }
  return s;
}

export class Runtime {
  constructor(private tree: SrcTree) {}
  has(file: string) { return file in this.tree.files; }
  text(file: string) { return this.tree.files[file]; }

  resolve(from: string, spec: string): string {
    if (spec === "vitest") return "__vitest__";
    if (spec === "@date-fns/tz") return "pkgs/tz/src/index.ts";
    if (spec === "@date-fns/utc") return "pkgs/utc/src/index.ts";
    if (!spec.startsWith(".")) throw new Error(`cannot resolve ${spec} from ${from}`);
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
    for (const c of [base, base.replace(/\.js$/, ".ts"), base + ".ts", base + "/index.ts"]) if (c in this.tree.files) return c;
    throw new Error(`cannot resolve ${spec} from ${from}`);
  }

  /** Run `task` (code evaluated in the context) with optional per-file source overrides. */
  private run(overrides: Record<string, string>, task: string, timeoutMs: number): string {
    const ctx = vm.createContext({});
    const host = {
      factory: (file: string) => compiled(file, overrides[file] ?? this.tree.files[file]).runInContext(ctx),
      resolve: (from: string, spec: string) => this.resolve(from, spec),
    };
    Object.defineProperty(ctx, "__host", { value: host });
    KERNEL.runInContext(ctx);
    return vm.runInContext(task, ctx, { timeout: timeoutMs }) as string;
  }

  runTests(testFile: string, overrides: Record<string, string> = {}, timeoutMs = 4000): { name: string; ok: boolean; err: string }[] | "timeout" | { error: string } {
    try {
      return JSON.parse(this.run(overrides, `__runTests(${JSON.stringify(testFile)})`, timeoutMs));
    } catch (e) {
      const m = String((e as Error).message ?? e);
      return /timed out/.test(m) ? "timeout" : { error: m.slice(0, 200) };
    }
  }

  runCases(unitFile: string, symbol: string, cases: unknown[][], overrides: Record<string, string> = {}, timeoutMs = 4000): Obs[] | "timeout" | { error: string } {
    try {
      return JSON.parse(this.run(overrides, `__runCases(${JSON.stringify(unitFile)}, ${JSON.stringify(symbol)}, ${JSON.stringify(JSON.stringify(cases))})`, timeoutMs));
    } catch (e) {
      const m = String((e as Error).message ?? e);
      return /timed out/.test(m) ? "timeout" : { error: m.slice(0, 200) };
    }
  }
}

export type Obs = { kind: "return"; value: unknown } | { kind: "throw"; error: string } | { kind: "unrecordable"; why: string } | { kind: "unbuildable"; why: string };
export const obsKey = (o: Obs) => (o.kind === "return" ? "R" + JSON.stringify(o.value) : o.kind === "throw" ? "T" + o.error : o.kind === "unrecordable" ? "U" : "B");
