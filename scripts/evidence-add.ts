/**
 * evidence-add: copy Run_Directories into the Evidence_Directory and run
 * Secret_Scan on the copy before anything is staged (task 3.5;
 * Requirements 1.1, 1.3, 1.4, 1.5, 1.9).
 *
 * Usage: node dist-scripts/scripts/evidence-add.js [--root <dir>] [--no-dotenv] <run-id...>
 *   --root <dir>   repository root (default: process.cwd())
 *   --no-dotenv    passed through to Secret_Scan: read key values from the
 *                  process environment only (test isolation)
 *
 * Steps:
 *   1. Check every run id first. Each must name `<root>/runs/<run-id>/` and
 *      that directory must hold report.md, results.json and audit.jsonl. If any
 *      run or required file is missing, print the run id and the missing names
 *      and copy nothing (exit 1).
 *   2. Copy the required files, plus cost.jsonl, pr-body.md and every *.patch
 *      when present, byte for byte to `<root>/docs/evidence/<run-id>/`. Each
 *      copy is read back and compared with its source.
 *   3. Run Secret_Scan `--paths` on the copies (one child process, the
 *      compiled sibling script, or the .ts one through tsx under tests).
 *      - Exit 0: print the exact `git add` lines. This script never stages.
 *      - Matches: print path and line of each match only (never the value or
 *        the check text), set `unresolved: true` on every Evidence_Index entry
 *        that cites a flagged file, print no `git add` line (exit 1).
 *      - Exit 2 or any other failure: print "scan did not complete" and no
 *        `git add` line (exit 2).
 *
 * Exit codes: 0 copied and clean; 1 missing input, bad argument or matches;
 * 2 the scan did not complete.
 */
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, extname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { EvidenceEntry } from "./lib/numbers.js";

export const REQUIRED_FILES = ["report.md", "results.json", "audit.jsonl"] as const;
export const OPTIONAL_FILES = ["cost.jsonl", "pr-body.md"] as const;

/** Run ids are directory names written by `newRunId()` (`run-<base36>-<hex>`);
 *  anything with a path separator or outside this set is refused. */
const RUN_ID = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** File names printed unquoted in `git add` lines; *.patch names outside it are refused. */
const SAFE_NAME = /^[A-Za-z0-9._-]+$/;

export interface AddArgs {
  root: string;
  noDotEnv: boolean;
  runIds: string[];
}

const USAGE = "usage: evidence-add [--root <dir>] [--no-dotenv] <run-id...>";

export function parseArgs(argv: string[], cwd: string = process.cwd()): AddArgs {
  const a: AddArgs = { root: cwd, noDotEnv: false, runIds: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    if (t === "--root") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new Error(`--root needs a directory\n${USAGE}`);
      a.root = resolve(cwd, v);
    } else if (t === "--no-dotenv") a.noDotEnv = true;
    else if (t.startsWith("--")) throw new Error(`unknown argument: ${t}\n${USAGE}`);
    else if (!a.runIds.includes(t)) a.runIds.push(t);
  }
  if (a.runIds.length === 0) throw new Error(`no run id given\n${USAGE}`);
  return a;
}

export interface RunPlan {
  runId: string;
  srcDir: string;
  destDir: string;
  /** File names to copy, required files first. */
  files: string[];
}

export interface PlanProblem {
  runId: string;
  missing: string[];
  detail?: string;
}

/** Checks every run and lists the files to copy. Reads only; copies nothing. */
export function planRuns(root: string, runIds: string[]): { plans: RunPlan[]; problems: PlanProblem[] } {
  const runsDir = join(root, "runs");
  const evidenceDir = join(root, "docs", "evidence");
  const plans: RunPlan[] = [];
  const problems: PlanProblem[] = [];
  for (const runId of runIds) {
    if (!RUN_ID.test(runId) || runId === "." || runId === "..") {
      problems.push({ runId, missing: [], detail: "not a valid run id (letters, digits, '.', '_' and '-' only)" });
      continue;
    }
    const srcDir = join(runsDir, runId);
    if (!existsSync(srcDir) || !statSync(srcDir).isDirectory()) {
      problems.push({ runId, missing: [`runs/${runId}/`, ...REQUIRED_FILES] });
      continue;
    }
    const isFile = (name: string) => {
      const p = join(srcDir, name);
      return existsSync(p) && statSync(p).isFile();
    };
    const missing = REQUIRED_FILES.filter((f) => !isFile(f));
    if (missing.length > 0) {
      problems.push({ runId, missing: [...missing] });
      continue;
    }
    const patches = readdirSync(srcDir)
      .filter((n) => extname(n).toLowerCase() === ".patch" && isFile(n))
      .sort();
    const unsafe = patches.filter((n) => !SAFE_NAME.test(n));
    if (unsafe.length > 0) {
      problems.push({
        runId,
        missing: [],
        detail: `patch file name outside [A-Za-z0-9._-]: ${unsafe.map((n) => JSON.stringify(n)).join(", ")}`,
      });
      continue;
    }
    const files = [...REQUIRED_FILES, ...OPTIONAL_FILES.filter(isFile), ...patches];
    plans.push({ runId, srcDir, destDir: join(evidenceDir, runId), files });
  }
  return { plans, problems };
}

/** Copies each planned file byte for byte and reads it back to confirm. */
export function copyRuns(plans: RunPlan[]): void {
  for (const p of plans) {
    mkdirSync(p.destDir, { recursive: true });
    for (const name of p.files) {
      const src = join(p.srcDir, name);
      const dest = join(p.destDir, name);
      copyFileSync(src, dest);
      if (!readFileSync(src).equals(readFileSync(dest))) {
        throw new Error(`copy of runs/${p.runId}/${name} is not byte-identical to its source`);
      }
    }
  }
}

export interface ScanLocation {
  /** Path relative to the repository root, forward slashes. */
  path: string;
  line: number;
}

export interface ScanOutcome {
  /** "clean" = exit 0; "matches" = exit 1; "incomplete" = exit 2 or any failure. */
  status: "clean" | "matches" | "incomplete";
  locations: ScanLocation[];
  detail?: string;
}

/** The Secret_Scan script next to this one: the compiled .js, or the .ts
 *  run through tsx when this file runs from source (tests). */
function secretScanCommand(): string[] {
  const self = fileURLToPath(import.meta.url);
  const ext = extname(self);
  const script = join(dirname(self), `secret-scan${ext}`);
  return ext === ".ts" ? ["--import", "tsx", script] : [script];
}

const FINDING = /^[^:\s]+:(.+):(\d+): .+$/;

/** Runs Secret_Scan `--paths` on the given directories (relative to root).
 *  Keeps only path and line from each finding line. */
export function runSecretScan(root: string, relDirs: string[], noDotEnv: boolean): ScanOutcome {
  const args = [...secretScanCommand(), "--paths", ...relDirs];
  if (noDotEnv) args.push("--no-dotenv");
  const r = spawnSync(process.execPath, args, {
    cwd: root,
    env: process.env,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    windowsHide: true,
    maxBuffer: 1 << 26,
  });
  if (r.error) return { status: "incomplete", locations: [], detail: `secret-scan could not run: ${r.error.message}` };
  const locations: ScanLocation[] = [];
  const seen = new Set<string>();
  for (const raw of (r.stdout ?? "").split(/\r?\n/)) {
    const m = FINDING.exec(raw);
    if (!m) continue;
    const loc = { path: m[1]!.split("\\").join("/"), line: Number(m[2]) };
    const key = `${loc.path}:${loc.line}`;
    if (seen.has(key)) continue;
    seen.add(key);
    locations.push(loc);
  }
  if (r.status === 0) return { status: "clean", locations: [] };
  if (r.status === 1) return { status: "matches", locations };
  return { status: "incomplete", locations, detail: `secret-scan exited ${r.status ?? r.signal ?? "unknown"}` };
}

function samePath(a: string, b: string): boolean {
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

/** Path of an index entry's file relative to docs/evidence/, without any `#selector`. */
function entryFilePath(e: { file?: unknown }): string | null {
  if (typeof e.file !== "string") return null;
  const hash = e.file.indexOf("#");
  const p = (hash >= 0 ? e.file.slice(0, hash) : e.file).split("\\").join("/");
  return p.replace(/^\.\//, "");
}

/**
 * Sets `unresolved: true` on every index entry whose file is one of
 * `flagged` (paths relative to docs/evidence/). Writes the index through a
 * temp file and rename. Returns the ids marked, or an error message.
 */
export function markUnresolved(indexPath: string, flagged: string[]): { marked: string[] } | { error: string } {
  if (!existsSync(indexPath)) return { marked: [] };
  let index: { entries?: unknown };
  try {
    const text = readFileSync(indexPath, "utf8");
    index = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text) as { entries?: unknown };
  } catch {
    return { error: "evidence-index.json is not valid JSON; no entry was marked" };
  }
  if (!index || !Array.isArray(index.entries)) return { error: 'evidence-index.json has no "entries" array; no entry was marked' };
  const marked: string[] = [];
  for (const e of index.entries as Partial<EvidenceEntry>[]) {
    if (!e || typeof e !== "object") continue;
    const p = entryFilePath(e);
    if (p !== null && flagged.some((f) => samePath(f, p))) {
      e.unresolved = true;
      marked.push(typeof e.id === "string" ? e.id : "<entry without id>");
    }
  }
  if (marked.length > 0) {
    const tmp = `${indexPath}.tmp-${process.pid}`;
    writeFileSync(tmp, JSON.stringify(index, null, 2) + "\n");
    renameSync(tmp, indexPath);
  }
  return { marked };
}

function toPosix(p: string): string {
  return p.split(sep).join("/");
}

export function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
): number {
  let args: AddArgs;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(`evidence-add: ${(e as Error).message}`);
    return 1;
  }
  const root = resolve(args.root);
  const evidenceDir = join(root, "docs", "evidence");

  const { plans, problems } = planRuns(root, args.runIds);
  if (problems.length > 0) {
    for (const p of problems) {
      const parts = [`evidence-add: run ${p.runId}`];
      if (p.missing.length > 0) parts.push(`missing: ${p.missing.join(", ")}`);
      if (p.detail) parts.push(p.detail);
      err(parts.join(": "));
    }
    err("evidence-add: nothing copied. Remove every number that cites these run ids from the README before commit.");
    return 1;
  }

  try {
    copyRuns(plans);
  } catch (e) {
    err(`evidence-add: copy failed: ${(e as Error).message}`);
    err("evidence-add: scan did not complete; stage nothing.");
    return 2;
  }
  const relDirs = plans.map((p) => toPosix(relative(root, p.destDir)));
  for (const p of plans) out(`copied ${p.files.length} file(s) to ${toPosix(relative(root, p.destDir))}/: ${p.files.join(", ")}`);

  const scan = runSecretScan(root, relDirs, args.noDotEnv);

  if (scan.status === "incomplete") {
    if (scan.detail) err(`evidence-add: ${scan.detail}`);
    err("evidence-add: scan did not complete. Stage nothing from docs/evidence/; run again once Secret_Scan can read the SIE and Fireworks key values.");
    return 2;
  }

  if (scan.status === "matches") {
    for (const l of scan.locations) out(`secret-scan match: ${l.path}:${l.line}`);
    const flagged = [...new Set(scan.locations.map((l) => toPosix(relative(evidenceDir, resolve(root, l.path)))))];
    const marked = markUnresolved(join(evidenceDir, "evidence-index.json"), flagged);
    if ("error" in marked) err(`evidence-add: ${marked.error}`);
    else if (marked.marked.length > 0) err(`evidence-add: marked unresolved: ${marked.marked.join(", ")}`);
    else err("evidence-add: no Evidence_Index entry cites the flagged file(s)");
    if (scan.locations.length === 0) err("evidence-add: Secret_Scan reported a problem not tied to a copied file (see its output above)");
    err("evidence-add: leave the flagged files unstaged. No git add line printed.");
    return 1;
  }

  out("secret-scan clean. Stage the copies with:");
  for (const p of plans) {
    const rel = toPosix(relative(root, p.destDir));
    out(`git add -- ${p.files.map((f) => `${rel}/${f}`).join(" ")}`);
  }
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
