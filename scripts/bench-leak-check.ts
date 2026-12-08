/**
 * Benchmark leak check (task 22.6; Requirement 38.9).
 *
 * A Benchmark_Task is only fair while its identity stays out of everything the
 * Toolkit itself ships. This check fails `npm run checks` when a Skill,
 * Subagent prompt, adapter, Fuzzer, Edge_Set or Benchmark_Harness file names a
 * task: its id, its repository URL (or owner/repo slug), or its source file
 * path and symbol. The Task_Set, Held_Out_Trace files and test fixtures are the
 * places those terms may live, so they are excluded.
 *
 * Scanned, relative to --root (missing roots are skipped silently):
 *   templates/skills/**, templates/agents/**, src/adapters/**, harness/**,
 *   src/bench/**, src/engine/fuzzer.ts, src/engine/edge-set.ts
 * Excluded even inside those roots:
 *   - the Task_Set file itself: the resolved --task-set path, and any file
 *     named task-set.json;
 *   - Held_Out_Trace files and their manifest: any path segment matching
 *     /^held[-_]?out/i;
 *   - test fixtures: any path segment tests, test, __tests__, fixtures or
 *     testdata, and files matching *.test.*, *.spec.*, *_test.go, test_*.py or
 *     *_test.py.
 * node_modules, .git, directories and files that are not regular files, and
 * binary files (a NUL byte in the first 8 KB) are skipped.
 *
 * Terms come from every task of the Task_Set:
 *   1. Task id: case-sensitive, whole token, neither side may be
 *      [A-Za-z0-9_-].
 *   2. Repository: the full URL, case-insensitive, http or https, with or
 *      without a trailing .git or /; and the owner/repo slug (the URL path),
 *      case-insensitive, whole token: not preceded by [A-Za-z0-9_.-/] and not
 *      followed by [A-Za-z0-9_-/]. A following "." is allowed only when no
 *      word character follows it, so "owner/repo." at a sentence end matches.
 *      One hit names every task that uses that repository.
 *   3. Source file and symbol. A path with "/" is distinctive: a whole-token
 *      match (neither side may be [A-Za-z0-9_.-/]) is a leak by itself and
 *      names every task with that file. A bare file name (index.js,
 *      toInteger.js) is generic: it counts only on a line that also holds that
 *      task's symbol as a whole identifier. A symbol is a leak when the same
 *      file contains that task's distinctive file path (whole token, any
 *      line), when a line holds the task's bare file name together with the
 *      symbol, or when the symbol is distinctive (>= 10 characters). A bare
 *      file name never unlocks the symbol elsewhere in the file. File paths
 *      and symbols match case-sensitively.
 *
 * The corroboration rules exist to avoid false positives. "parse", "weekday",
 * "isValid" and "isleap" are ordinary words in prose about JSON, dates and
 * calendars, and a check that flagged them on sight would bury the real leaks.
 * A short name therefore fires only next to its task's distinctive file path,
 * or on the line that names its bare file; a long one (getDaysInMonth,
 * _divide_and_round, prettyMilliseconds) is distinctive enough to fire
 * anywhere.
 *
 * Output, one line per finding on stdout:
 *   LEAK <relative/path>:<line> <kind> "<matched text>" task <id>[,<id>...]
 * where kind is task-id, repo-url, repo-slug, source-file or symbol; lines are
 * sorted by path, line and kind and duplicates are dropped. Then a summary:
 *   bench-leak-check: <N> file(s) scanned, <M> leak(s)
 * Exit 1 when M > 0, 2 on a usage or Task_Set error, 0 otherwise.
 *
 * Usage (from the repo root):
 *   npm run build:scripts && node dist-scripts/scripts/bench-leak-check.js
 *     [--root <dir>] [--task-set <path>]
 */

import { type Dirent, type Stats, readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** Files or directories under --root that the check reads; each is a POSIX path. */
export const SCAN_ROOTS = [
  "templates/skills",
  "templates/agents",
  "src/adapters",
  "harness",
  "src/bench",
  "src/engine/fuzzer.ts",
  "src/engine/edge-set.ts",
] as const;

export type LeakKind = "task-id" | "repo-url" | "repo-slug" | "source-file" | "symbol";

export interface Leak {
  /** Path relative to the scan root, with forward slashes. */
  file: string;
  /** 1-based line number. */
  line: number;
  kind: LeakKind;
  /** The text as it appears in the file. */
  match: string;
  taskIds: string[];
}

export interface ScanResult {
  filesScanned: number;
  leaks: Leak[];
}

/** The Task_Set fields this check needs; the schema is validated elsewhere. */
interface ScanTask {
  id: string;
  repo: string;
  file: string;
  symbol: string;
}

interface FileTerm {
  re: RegExp;
  distinctive: boolean;
  taskIds: string[];
}

interface CompiledTerms {
  ids: { re: RegExp; taskIds: string[] }[];
  repos: { url: RegExp | null; slug: RegExp; taskIds: string[] }[];
  files: FileTerm[];
  symbols: { symbol: string; re: RegExp; taskIds: string[] }[];
  /** The symbol of one task, for the bare-file-name rule. */
  symbolById: Map<string, RegExp>;
}

const USAGE = `usage: bench-leak-check [--root <dir>] [--task-set <path>]
  --root <dir>       tree to scan (default: the current directory)
  --task-set <path>  Task_Set file, relative to --root (default: bench/task-set.json)`;

const TEST_SEGMENTS = new Set(["tests", "test", "__tests__", "fixtures", "testdata"]);

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function taskField(raw: Record<string, unknown>, key: "id" | "repo" | "file" | "symbol", index: number, path: string): string {
  const value = raw[key];
  if (typeof value !== "string" || value === "") {
    throw new Error(`Task_Set ${path} task ${index} is missing a non-empty string "${key}"`);
  }
  return value;
}

/** Reads the Task_Set and returns the four fields the scanner needs, or throws a readable reason. */
function loadTaskSet(path: string): ScanTask[] {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (e) {
    throw new Error(`cannot read Task_Set ${path}: ${e instanceof Error ? e.message : String(e)}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch (e) {
    throw new Error(`cannot read Task_Set ${path} as JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  if (!isRecord(parsed) || !Array.isArray(parsed.tasks)) {
    throw new Error(`Task_Set ${path} is not a JSON object with a "tasks" array`);
  }
  return parsed.tasks.map((raw, i) => {
    if (!isRecord(raw)) throw new Error(`Task_Set ${path} task ${i} is not a JSON object`);
    return {
      id: taskField(raw, "id", i, path),
      repo: taskField(raw, "repo", i, path),
      file: taskField(raw, "file", i, path),
      symbol: taskField(raw, "symbol", i, path),
    };
  });
}

/** The URL path without leading or trailing slashes and without a trailing .git. */
function repoSlug(repo: string): string {
  try {
    const u = new URL(repo);
    return u.pathname.replace(/^\/+/, "").replace(/\/+$/, "").replace(/\.git$/i, "");
  } catch {
    return repo
      .replace(/^[A-Za-z][A-Za-z0-9+.-]*:\/\//, "")
      .replace(/\/+$/, "")
      .replace(/\.git$/i, "");
  }
}

/** Groups spellings of one repository (http/https, trailing .git or /) under one key. */
function repoKey(repo: string): string {
  try {
    const u = new URL(repo);
    return `${u.host}${u.pathname}`.replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
  } catch {
    return repo.replace(/\/+$/, "").replace(/\.git$/i, "").toLowerCase();
  }
}

/** http or https, case-insensitive, optional trailing .git or /, then a path boundary. */
function repoUrlRegex(repo: string): RegExp | null {
  let u: URL;
  try {
    u = new URL(repo);
  } catch {
    return null;
  }
  const path = u.pathname.replace(/\/+$/, "").replace(/\.git$/i, "");
  if (path === "") return null;
  const hostPath = `${u.host}${path}`;
  return new RegExp(`https?://${escapeRegExp(hostPath)}(?:\\.git)?/?(?![A-Za-z0-9_\\-/])(?!\\.[A-Za-z0-9_])`, "i");
}

/** The owner/repo slug as a whole token; a preceding "/" is excluded so a full URL reports only once. */
function repoSlugRegex(slug: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_.\\-/])${escapeRegExp(slug)}(?![A-Za-z0-9_\\-/])(?!\\.[A-Za-z0-9_])`, "i");
}

/** A path with "/" is distinctive; a bare file name may start after "/" but not inside another word. */
function fileRegex(path: string, distinctive: boolean): RegExp {
  const before = distinctive ? "(?<![A-Za-z0-9_.\\-/])" : "(?<![A-Za-z0-9_.\\-])";
  return new RegExp(`${before}${escapeRegExp(path)}(?![A-Za-z0-9_.\\-/])`);
}

function symbolRegex(symbol: string): RegExp {
  return new RegExp(`(?<![A-Za-z0-9_$])${escapeRegExp(symbol)}(?![A-Za-z0-9_$])`);
}

function addTerm(map: Map<string, string[]>, key: string, id: string): void {
  const ids = map.get(key);
  if (ids) ids.push(id);
  else map.set(key, [id]);
}

function compile(tasks: ScanTask[]): CompiledTerms {
  const ids = new Map<string, string[]>();
  const repos = new Map<string, { repo: string; taskIds: string[] }>();
  const files = new Map<string, string[]>();
  const symbols = new Map<string, string[]>();
  const symbolById = new Map<string, RegExp>();
  for (const t of tasks) {
    addTerm(ids, t.id, t.id);
    const key = repoKey(t.repo);
    const group = repos.get(key);
    if (group) group.taskIds.push(t.id);
    else repos.set(key, { repo: t.repo, taskIds: [t.id] });
    addTerm(files, t.file, t.id);
    addTerm(symbols, t.symbol, t.id);
    symbolById.set(t.id, symbolRegex(t.symbol));
  }
  return {
    ids: [...ids].map(([id, taskIds]) => ({
      re: new RegExp(`(?<![A-Za-z0-9_-])${escapeRegExp(id)}(?![A-Za-z0-9_-])`),
      taskIds,
    })),
    repos: [...repos.values()].map(({ repo, taskIds }) => {
      const slug = repoSlug(repo);
      return {
        url: repoUrlRegex(repo),
        slug: slug === "" ? /(?!)/ : repoSlugRegex(slug),
        taskIds,
      };
    }),
    files: [...files].map(([file, taskIds]) => ({
      re: fileRegex(file, file.includes("/")),
      distinctive: file.includes("/"),
      taskIds,
    })),
    symbols: [...symbols].map(([symbol, taskIds]) => ({ symbol, re: symbolRegex(symbol), taskIds })),
    symbolById,
  };
}

function allMatches(re: RegExp, text: string): string[] {
  const global = re.global ? re : new RegExp(re.source, `${re.flags}g`);
  return [...text.matchAll(global)].map((m) => m[0]);
}

/** Scans one file's text; `file` is the path reported relative to the root. */
function scanFile(file: string, text: string, terms: CompiledTerms): Leak[] {
  const leaks: Leak[] = [];
  const lines = text.split(/\r?\n/);

  // Rule (a) for symbols: only a distinctive file path unlocks the task's
  // symbol for the whole file; a bare file name stays same-line only.
  const filePathPresent = new Set<string>();
  for (const f of terms.files) {
    if (f.distinctive && f.re.test(text)) for (const id of f.taskIds) filePathPresent.add(id);
  }

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const emit = (kind: LeakKind, match: string, taskIds: string[]) => {
      leaks.push({ file, line: lineNo, kind, match, taskIds: [...taskIds] });
    };

    for (const t of terms.ids) {
      for (const m of allMatches(t.re, line)) emit("task-id", m, t.taskIds);
    }
    for (const r of terms.repos) {
      if (r.url) for (const m of allMatches(r.url, line)) emit("repo-url", m, r.taskIds);
      for (const m of allMatches(r.slug, line)) emit("repo-slug", m, r.taskIds);
    }
    // Bare file names that share this line with their task's symbol; they
    // unlock that symbol for this line only.
    const bareNameOnLine = new Set<string>();
    for (const f of terms.files) {
      const hits = allMatches(f.re, line);
      if (hits.length === 0) continue;
      if (f.distinctive) {
        for (const m of hits) emit("source-file", m, f.taskIds);
      } else {
        // A bare file name is generic: it needs one of its tasks' symbols on the same line.
        const ids = f.taskIds.filter((id) => {
          const symbol = terms.symbolById.get(id);
          return symbol !== undefined && symbol.test(line);
        });
        if (ids.length > 0) {
          emit("source-file", hits[0], ids);
          for (const id of ids) bareNameOnLine.add(id);
        }
      }
    }
    for (const s of terms.symbols) {
      if (!s.re.test(line)) continue;
      const ids = s.taskIds.filter((id) => s.symbol.length >= 10 || filePathPresent.has(id) || bareNameOnLine.has(id));
      if (ids.length === 0) continue;
      for (const m of allMatches(s.re, line)) emit("symbol", m, ids);
    }
  }
  return leaks;
}

function walk(root: string, entry: string, out: string[]): void {
  const abs = join(root, ...entry.split("/"));
  let info: Stats;
  try {
    info = statSync(abs);
  } catch {
    return; // A missing or unreadable root is not a leak.
  }
  if (info.isFile()) {
    out.push(entry);
    return;
  }
  if (!info.isDirectory()) return;
  let children: Dirent[];
  try {
    children = readdirSync(abs, { withFileTypes: true });
  } catch {
    return;
  }
  for (const child of children) {
    if (child.name === "node_modules" || child.name === ".git") continue;
    if (child.isDirectory() || child.isFile()) walk(root, `${entry}/${child.name}`, out);
  }
}

function isHeldOut(relFile: string): boolean {
  return relFile.split("/").some((segment) => /^held[-_]?out/i.test(segment));
}

function isTestFixture(relFile: string): boolean {
  const segments = relFile.split("/");
  if (segments.some((segment) => TEST_SEGMENTS.has(segment.toLowerCase()))) return true;
  const base = segments[segments.length - 1];
  return (
    base.includes(".test.") ||
    base.includes(".spec.") ||
    base.endsWith("_test.go") ||
    (base.startsWith("test_") && base.endsWith(".py")) ||
    base.endsWith("_test.py")
  );
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

function isTaskSetFile(absFile: string, taskSetPath: string): boolean {
  const base = absFile.split(/[\\/]/).pop() ?? absFile;
  return base.toLowerCase() === "task-set.json" || samePath(absFile, taskSetPath);
}

/** The file's text, or null when it cannot be read or looks binary. */
function readText(abs: string): string | null {
  let buf: Buffer;
  try {
    buf = readFileSync(abs);
  } catch {
    return null;
  }
  if (buf.subarray(0, 8192).includes(0)) return null;
  return buf.toString("utf8");
}

function compare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function normaliseLeaks(leaks: Leak[]): Leak[] {
  const seen = new Set<string>();
  const unique: Leak[] = [];
  for (const l of leaks) {
    const key = `${l.file}\n${l.line}\n${l.kind}\n${l.match}\n${l.taskIds.join(",")}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(l);
  }
  return unique.sort(
    (a, b) =>
      compare(a.file, b.file) ||
      a.line - b.line ||
      compare(a.kind, b.kind) ||
      compare(a.match, b.match) ||
      compare(a.taskIds.join(","), b.taskIds.join(",")),
  );
}

/**
 * Walks SCAN_ROOTS under `root`, applies the exclusions, and reports every
 * leak. `taskSetPath` is resolved against `root` when relative. Throws when
 * the Task_Set cannot be read or lacks id/repo/file/symbol on a task.
 */
export function scanForLeaks(root: string, taskSetPath: string): ScanResult {
  const base = resolve(root);
  const setPath = resolve(base, taskSetPath);
  const terms = compile(loadTaskSet(setPath));

  const entries: string[] = [];
  for (const entry of SCAN_ROOTS) walk(base, entry, entries);

  const leaks: Leak[] = [];
  let filesScanned = 0;
  const seen = new Set<string>();
  for (const file of entries) {
    if (seen.has(file)) continue;
    seen.add(file);
    const abs = join(base, ...file.split("/"));
    if (isTaskSetFile(abs, setPath) || isHeldOut(file) || isTestFixture(file)) continue;
    const text = readText(abs);
    if (text === null) continue;
    filesScanned++;
    leaks.push(...scanFile(file, text, terms));
  }
  return { filesScanned, leaks: normaliseLeaks(leaks) };
}

export function main(argv: string[]): number {
  let root = process.cwd();
  let taskSet: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return 0;
    }
    if (a === "--root" || a === "--task-set") {
      if (i + 1 >= argv.length) {
        console.error(`bench-leak-check: ${a} needs a value\n${USAGE}`);
        return 2;
      }
      const value = argv[++i];
      if (value === "" || value.startsWith("-")) {
        console.error(`bench-leak-check: ${a} needs a value\n${USAGE}`);
        return 2;
      }
      if (a === "--root") root = resolve(value);
      else taskSet = value;
      continue;
    }
    if (a.startsWith("-")) {
      console.error(`bench-leak-check: unknown flag ${a}\n${USAGE}`);
      return 2;
    }
    console.error(`bench-leak-check: unexpected argument ${a}\n${USAGE}`);
    return 2;
  }

  let result: ScanResult;
  try {
    result = scanForLeaks(root, taskSet ?? join("bench", "task-set.json"));
  } catch (e) {
    console.error(`bench-leak-check: ${e instanceof Error ? e.message : String(e)}`);
    return 2;
  }

  for (const l of result.leaks) {
    console.log(`LEAK ${l.file}:${l.line} ${l.kind} "${l.match}" task ${l.taskIds.join(",")}`);
  }
  console.log(`bench-leak-check: ${result.filesScanned} file(s) scanned, ${result.leaks.length} leak(s)`);
  return result.leaks.length === 0 ? 0 : 1;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`bench-leak-check: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
