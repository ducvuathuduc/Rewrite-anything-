// Go Target_Adapter (task 12.3; Requirements 2.1, 5.9; design "Adapter registry",
// "Runner harness protocol and pinned-environment injection").
//
// Port layout: `portDir` is a Go module (a go.mod at its root) whose root package
// holds the ported Units, the layout `src/run.ts` writes (`module datefns-port`,
// `package datefns`, one `<function>.go` per Unit).
//
// build(portDir) scans the root package without running Go (package name,
// exported non-generic functions, top-level variables), renders
// harness/go/runner/main.go.tmpl into a runner module in a fresh temp directory
// and runs `go build` once in a go.work workspace made of the runner module, the
// port module and harness/go. The port directory is never written. Template fields:
//   - UnitImport: the port's root package under the alias `tpport`.
//   - Units: every exported non-generic function, keyed by its Go name.
//   - ErrorSentinels: each Error_Map target kind ("panic " prefix removed) that
//     the port declares as a top-level variable.
//   - PinHook: assigns `pinned.Now`, `pinned.Rand` and `pinned.Locale` to the
//     port's top-level variables of the same names, when declared (the seams of
//     harness/go/twinport/pin.go).
// A failed build returns the exit code and the last 50 lines of the output
// (Requirement 5.9). The build runs with GOPROXY=off (no network: modules the port
// needs must already be in the module cache), GOTOOLCHAIN=local, CGO_ENABLED=0
// and no provider key variables.
//
// runCase maps the recorded Unit symbol to a Go function (exact name, then the
// name with its first letter upper-cased, then a unique case- and
// underscore-insensitive match, so `isValid` and `is_valid` both reach `IsValid`)
// and runs one Case through the built binary with runCaseInChild.

import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { PROJECT_ROOT, currentKeyValues, goBin } from "../../config.js";
import { childEnv, runCaseInChild, runChild } from "../../engine/child-runner.js";
import type { Case, ObservationView, UnitSignature } from "../../engine/types.js";
import { readGoPortParams } from "../port-signature.js";
import type { BuildResult, CaseEnv, ErrorMapRow, TargetAdapter, ToolchainReq } from "../types.js";

/** Lines of build output kept on a failed build (Requirement 5.9). */
export const BUILD_LOG_LINES = 50;
/** Wall-clock limit of one `go build`. */
export const GO_BUILD_TIMEOUT_MS = 300_000;
/** Go version the harness module declares; the workspace never asks for less. */
const MIN_GO_VERSION = "1.23";
/** Package alias of the port inside the rendered runner. */
const PORT_ALIAS = "tpport";
/** Module path of the rendered runner. */
const RUNNER_MODULE = "twinport/runner";
/** Module path of harness/go. */
const HARNESS_MODULE = "twinport/harness";

/** Parent variables a Case's child may see: Go binaries on Windows need SYSTEMROOT. */
export const GO_CASE_ENV_VARS = ["SYSTEMROOT"];

/** Parent variables `go build` may see. Provider key variables never pass (childEnv drops them). */
const GO_BUILD_ENV_VARS = [
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "SYSTEMDRIVE",
  "COMSPEC",
  "WINDIR",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "XDG_CACHE_HOME",
  "GOROOT",
  "GOPATH",
  "GOCACHE",
  "GOMODCACHE",
  "GOENV",
];

/** Pinned fields handed to same-named top-level variables of the port. */
const PIN_SEAMS = ["Now", "Rand", "Locale"] as const;

export const GO_INSTALL_HINT =
  "Install Go 1.23 or newer from https://go.dev/dl/ and set GO_BIN to the go executable " +
  "(lookup order: GO_BIN, then ~/.local/go/bin/go, then go on PATH).";

/** The Go toolchain the target adapter needs, queried with `go version` (Requirements 2.3, 2.4). */
export function goToolchain(bin: string = goBin()): ToolchainReq {
  return { adapter: "target", name: "go", versionQuery: { command: bin, args: ["version"] }, installHint: GO_INSTALL_HINT, envVars: [...GO_CASE_ENV_VARS] };
}

// ---------------------------------------------------------------------------
// Scanning Go source without running Go

/** Replaces comments, string, raw string and rune literals with spaces; newlines stay. */
export function stripGoLiterals(src: string): string {
  const out: string[] = [];
  const blank = (s: string): string => s.replace(/[^\n]/g, " ");
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i]!;
    const next = src[i + 1];
    if (c === "/" && next === "/") {
      const end = src.indexOf("\n", i);
      const stop = end === -1 ? n : end;
      out.push(blank(src.slice(i, stop)));
      i = stop;
    } else if (c === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? n : end + 2;
      out.push(blank(src.slice(i, stop)));
      i = stop;
    } else if (c === "`") {
      const end = src.indexOf("`", i + 1);
      const stop = end === -1 ? n : end + 1;
      out.push(blank(src.slice(i, stop)));
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1;
      const stop = Math.min(j + 1, n);
      out.push(blank(src.slice(i, stop)));
      i = stop;
    } else {
      out.push(c);
      i += 1;
    }
  }
  return out.join("");
}

const IDENT_START = /[\p{L}_]/u;
const IDENT_PART = /[\p{L}\p{N}_]/u;
const SPACE = /[ \t\r\n]/;

export interface GoFileScan {
  packageName: string | undefined;
  /** Exported, non-generic, receiver-less functions. */
  functions: string[];
  /** Top-level variable names, exported or not. */
  vars: string[];
}

/** Reads the package clause, top-level functions and top-level variables of one Go file. */
export function scanGoFile(src: string): GoFileScan {
  const s = stripGoLiterals(src);
  const n = s.length;
  const pkg = /^\s*package\s+([\p{L}_][\p{L}\p{N}_]*)/u.exec(s);
  const functions: string[] = [];
  const vars: string[] = [];

  const skipSpace = (i: number): number => {
    while (i < n && SPACE.test(s[i]!)) i += 1;
    return i;
  };
  const readIdent = (i: number): [string, number] => {
    let j = i;
    while (j < n && IDENT_PART.test(s[j]!)) j += 1;
    return [s.slice(i, j), j];
  };
  const readIdentList = (i: number): [string[], number] => {
    const names: string[] = [];
    for (;;) {
      i = skipSpace(i);
      if (i >= n || !IDENT_START.test(s[i]!)) break;
      const [name, j] = readIdent(i);
      names.push(name);
      i = skipSpace(j);
      if (s[i] !== ",") break;
      i += 1;
    }
    return [names, i];
  };
  const readVarBlock = (i: number): void => {
    // i is just past "(".
    let depth = 0;
    let atStart = true;
    while (i < n) {
      const c = s[i]!;
      if (depth === 0 && c === ")") return;
      if (c === "(" || c === "[" || c === "{") {
        depth += 1;
        atStart = false;
      } else if (c === ")" || c === "]" || c === "}") {
        depth -= 1;
      } else if (depth === 0 && (c === "\n" || c === ";")) {
        atStart = true;
      } else if (depth === 0 && atStart && IDENT_START.test(c)) {
        const [names, j] = readIdentList(i);
        vars.push(...names);
        atStart = false;
        i = j;
        continue;
      } else if (!SPACE.test(c)) {
        atStart = false;
      }
      i += 1;
    }
  };

  let depth = 0;
  let i = 0;
  while (i < n) {
    const c = s[i]!;
    if (c === "(" || c === "[" || c === "{") {
      depth += 1;
      i += 1;
      continue;
    }
    if (c === ")" || c === "]" || c === "}") {
      depth -= 1;
      i += 1;
      continue;
    }
    if (!IDENT_START.test(c) || (i > 0 && IDENT_PART.test(s[i - 1]!))) {
      i += 1;
      continue;
    }
    const [word, end] = readIdent(i);
    i = end;
    if (depth !== 0) continue;
    if (word === "func") {
      let j = skipSpace(i);
      if (s[j] === "(" || !IDENT_START.test(s[j] ?? "")) continue; // method or function literal
      const [name, k] = readIdent(j);
      j = skipSpace(k);
      if (s[j] === "(" && /^\p{Lu}/u.test(name)) functions.push(name); // "[" means generic: not callable uninstantiated
    } else if (word === "var") {
      const j = skipSpace(i);
      if (s[j] === "(") readVarBlock(j + 1);
      else vars.push(...readIdentList(j)[0]);
    }
  }
  return { packageName: pkg?.[1], functions, vars };
}

export interface GoPortScan {
  modulePath: string;
  /** `go` directive of the port's go.mod, when present. */
  goVersion: string | undefined;
  packageName: string;
  /** Go function name -> file (relative to the port directory) declaring it. */
  functions: Map<string, string>;
  vars: Set<string>;
}

export class GoPortError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GoPortError";
  }
}

function stripLineComments(text: string): string {
  return text.replace(/\/\/[^\n]*/g, "");
}

/** Reads the port module's go.mod and root package. Throws GoPortError on a layout the adapter cannot run. */
export function scanGoPort(portDir: string): GoPortScan {
  const goModPath = join(portDir, "go.mod");
  if (!existsSync(goModPath)) throw new GoPortError(`${goModPath} not found: the port must be a Go module`);
  const goMod = stripLineComments(readFileSync(goModPath, "utf8"));
  const mod = /^\s*module\s+"?([^\s"]+)"?/m.exec(goMod);
  if (mod === null) throw new GoPortError(`${goModPath} has no module directive`);
  const modulePath = mod[1]!;
  if (modulePath === RUNNER_MODULE || modulePath === HARNESS_MODULE) {
    throw new GoPortError(`port module path "${modulePath}" is reserved by the Twinport harness`);
  }
  const goVersion = /^\s*go\s+(\d+\.\d+(?:\.\d+)?)/m.exec(goMod)?.[1];

  const files = readdirSync(portDir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".go") && !e.name.endsWith("_test.go"))
    .map((e) => e.name)
    .sort();
  let packageName: string | undefined;
  const functions = new Map<string, string>();
  const vars = new Set<string>();
  for (const file of files) {
    const text = readFileSync(join(portDir, file), "utf8");
    if (/^\/\/go:build\s+ignore\s*$/m.test(text)) continue;
    const scan = scanGoFile(text);
    if (scan.packageName === undefined) throw new GoPortError(`${file} has no package clause`);
    if (packageName !== undefined && scan.packageName !== packageName) {
      throw new GoPortError(`${file} is package ${scan.packageName}, other files are package ${packageName}`);
    }
    packageName = scan.packageName;
    for (const f of scan.functions) if (!functions.has(f)) functions.set(f, file);
    for (const v of scan.vars) vars.add(v);
  }
  if (packageName === undefined) throw new GoPortError(`${portDir} has no Go source file at the module root`);
  if (packageName === "main") throw new GoPortError(`the port's root package is "main"; Twinport needs an importable package`);
  if (functions.size === 0) throw new GoPortError(`package ${packageName} in ${portDir} has no exported non-generic function`);
  return { modulePath, goVersion, packageName, functions, vars };
}

// ---------------------------------------------------------------------------
// Rendering

/** Substitutes every `{{.Field}}` of the runner template. Throws on a field not given. */
export function renderRunnerTemplate(template: string, fields: Readonly<Record<string, string>>): string {
  return template.replace(/\{\{\.(\w+)\}\}/g, (_, name: string) => {
    const value = fields[name];
    if (value === undefined) throw new Error(`runner template field ${name} not given`);
    return value;
  });
}

/** Template fields for a scanned port and the pair's Error_Map. */
export function runnerFields(scan: GoPortScan, errorMap: readonly ErrorMapRow[]): Record<string, string> {
  const units = [...scan.functions.keys()].map((f) => `${JSON.stringify(f)}: ${PORT_ALIAS}.${f},`);
  const sentinelNames: string[] = [];
  for (const row of errorMap) {
    const name = row.target.replace(/^panic\s+/, "");
    if (/^\p{Lu}[\p{L}\p{N}_]*$/u.test(name) && scan.vars.has(name) && !sentinelNames.includes(name)) sentinelNames.push(name);
  }
  const pins = PIN_SEAMS.filter((seam) => scan.vars.has(seam)).map((seam) => `${PORT_ALIAS}.${seam} = pinned.${seam}`);
  return {
    UnitImport: `${PORT_ALIAS} ${JSON.stringify(scan.modulePath)}`,
    Units: units.join("\n\t"),
    ErrorSentinels: sentinelNames.map((s) => `{${JSON.stringify(s)}, ${PORT_ALIAS}.${s}},`).join("\n\t"),
    PinHook: pins.join("\n\t"),
  };
}

function versionParts(v: string): number[] {
  return v.split(".").map((p) => Number.parseInt(p, 10) || 0);
}

/** The higher of two `go` directive versions. */
export function maxGoVersion(a: string, b: string): string {
  const pa = versionParts(a);
  const pb = versionParts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d !== 0) return d > 0 ? a : b;
  }
  return a;
}

const goPath = (p: string): string => JSON.stringify(p.replace(/\\/g, "/"));

// ---------------------------------------------------------------------------
// Symbol mapping

/** Maps a recorded Unit symbol to a Go function of the port, or undefined. */
export function resolveGoSymbol(symbol: string, functions: Iterable<string>): string | undefined {
  const names = [...functions];
  const base = symbol.slice(symbol.lastIndexOf(".") + 1);
  if (names.includes(base)) return base;
  const upper = base.charAt(0).toUpperCase() + base.slice(1);
  if (names.includes(upper)) return upper;
  const norm = (s: string): string => s.replace(/[_-]/g, "").toLowerCase();
  const hits = names.filter((f) => norm(f) === norm(base));
  return hits.length === 1 ? hits[0] : undefined;
}

// ---------------------------------------------------------------------------
// Temp directories

const liveTempDirs = new Set<string>();
let exitHookInstalled = false;

function trackTempDir(dir: string): void {
  liveTempDirs.add(dir);
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.once("exit", () => {
      for (const d of liveTempDirs) rmSync(d, { recursive: true, force: true });
    });
  }
}

function removeTempDir(dir: string): void {
  liveTempDirs.delete(dir);
  rmSync(dir, { recursive: true, force: true });
}

function lastLines(text: string, count: number): string {
  const lines = text.replace(/\r\n/g, "\n").trimEnd().split("\n");
  return lines.slice(-count).join("\n");
}

// ---------------------------------------------------------------------------
// The adapter

export interface GoTargetOptions {
  /** The pair's Error_Map; its target kinds name the port's error sentinels. */
  errorMap: readonly ErrorMapRow[];
  /** Go executable; default `goBin()` from src/config.ts, read at build time. */
  goBin?: string;
  /** harness/go directory; default `<project>/harness/go`. */
  harnessDir?: string;
  /** Parent directory of the per-build temp directories; default `os.tmpdir()`. */
  tempRoot?: string;
  /** Current provider key values (no variable holding one reaches a child); default `currentKeyValues()`. */
  keyValues?: () => readonly string[];
  /** Parent environment the build and Case children copy allowed variables from; default `process.env`. */
  parentEnv?: NodeJS.ProcessEnv;
  buildTimeoutMs?: number;
  /** Per-Case wall limit; default the engine's 10 s. */
  caseTimeoutMs?: number;
}

export interface GoTargetAdapter extends TargetAdapter {
  /** Removes every temp directory this adapter built into. */
  dispose(): void;
}

interface BuiltPort {
  dir: string;
  exe: string;
  functions: Map<string, string>;
}

export function createGoTargetAdapter(opts: GoTargetOptions): GoTargetAdapter {
  const harnessDir = resolve(opts.harnessDir ?? join(PROJECT_ROOT, "harness", "go"));
  const keyValues = opts.keyValues ?? (() => currentKeyValues());
  const built = new Map<string, BuiltPort>();

  const forget = (portDir: string): void => {
    const old = built.get(portDir);
    if (old !== undefined) {
      built.delete(portDir);
      removeTempDir(old.dir);
    }
  };

  return {
    portParams: (portDir: string, symbol: string) => readGoPortParams(portDir, symbol),
    async build(portDirIn: string): Promise<BuildResult> {
      const portDir = resolve(portDirIn);
      forget(portDir);

      let scan: GoPortScan;
      let template: string;
      try {
        scan = scanGoPort(portDir);
        template = readFileSync(join(harnessDir, "runner", "main.go.tmpl"), "utf8");
      } catch (e) {
        return { exitCode: 1, output: `twinport go adapter: ${e instanceof Error ? e.message : String(e)}` };
      }
      const harnessGoMod = existsSync(join(harnessDir, "go.mod")) ? readFileSync(join(harnessDir, "go.mod"), "utf8") : "";
      const harnessGo = /^\s*go\s+(\d+\.\d+(?:\.\d+)?)/m.exec(harnessGoMod)?.[1] ?? MIN_GO_VERSION;
      const goVersion = maxGoVersion(maxGoVersion(MIN_GO_VERSION, harnessGo), scan.goVersion ?? MIN_GO_VERSION);

      const dir = mkdtempSync(join(opts.tempRoot ?? tmpdir(), "twinport-go-"));
      trackTempDir(dir);
      const runnerDir = join(dir, "runner");
      mkdirSync(runnerDir);
      writeFileSync(join(runnerDir, "go.mod"), `module ${RUNNER_MODULE}\n\ngo ${goVersion}\n`);
      writeFileSync(join(runnerDir, "main.go"), renderRunnerTemplate(template, runnerFields(scan, opts.errorMap)));
      const goWork = join(dir, "go.work");
      writeFileSync(goWork, `go ${goVersion}\n\nuse (\n\t./runner\n\t${goPath(portDir)}\n\t${goPath(harnessDir)}\n)\n`);
      const exe = join(dir, process.platform === "win32" ? "runner.exe" : "runner");

      const env = childEnv({
        toolchainVars: GO_BUILD_ENV_VARS,
        vars: { GOWORK: goWork, GOFLAGS: "", GOTOOLCHAIN: "local", GOPROXY: "off", CGO_ENABLED: "0" },
        parentEnv: opts.parentEnv,
        keyValues: keyValues(),
      });
      const go = opts.goBin ?? goBin();
      const run = await runChild(
        { command: go, args: ["build", "-o", exe, "."], cwd: runnerDir },
        { stdin: "", env, timeoutMs: opts.buildTimeoutMs ?? GO_BUILD_TIMEOUT_MS, rawStdoutLimitBytes: 64 * 1024 * 1024 },
      );

      let result: BuildResult;
      switch (run.kind) {
        case "exited":
          result = { exitCode: run.code ?? 1, output: `${run.stdout.toString("utf8")}${run.stderr}` };
          break;
        case "timeout":
          result = { exitCode: 124, output: `${run.stderr}\ngo build did not finish within ${(opts.buildTimeoutMs ?? GO_BUILD_TIMEOUT_MS) / 1000} s` };
          break;
        case "stdout limit":
          result = { exitCode: 1, output: `${run.stderr}\ngo build wrote more output than the adapter keeps` };
          break;
        case "spawn error":
          result = { exitCode: 127, output: `"${go}" did not start: ${run.message}. ${GO_INSTALL_HINT}` };
          break;
      }
      if (result.exitCode !== 0 || !existsSync(exe)) {
        removeTempDir(dir);
        return { exitCode: result.exitCode === 0 ? 1 : result.exitCode, output: lastLines(result.output, BUILD_LOG_LINES) };
      }
      built.set(portDir, { dir, exe, functions: scan.functions });
      return result;
    },

    async runCase(portDirIn: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<ObservationView> {
      const portDir = resolve(portDirIn);
      const port = built.get(portDir);
      if (port === undefined) return { kind: "missing", reason: `the Go port in ${portDir} is not built` };
      const goName = resolveGoSymbol(signature.unit.symbol, port.functions.keys());
      if (goName === undefined) {
        return { kind: "missing", reason: `the Go port has no exported function for ${signature.unit.symbol}` };
      }
      const goSignature: UnitSignature = { ...signature, unit: { file: port.functions.get(goName)!, symbol: goName } };
      return runCaseInChild({ command: port.exe, args: [], cwd: port.dir }, goSignature, cs, env, {
        toolchainVars: GO_CASE_ENV_VARS,
        parentEnv: opts.parentEnv,
        keyValues: keyValues(),
        timeoutMs: opts.caseTimeoutMs,
      });
    },

    dispose(): void {
      for (const portDir of [...built.keys()]) forget(portDir);
    },
  };
}
