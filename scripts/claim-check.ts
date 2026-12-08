/**
 * claim-check (task 28.1; Requirements 22.1, 22.2, 22.6, 22.8, 22.10, 22.11, 26.10).
 *
 * Usage: node dist-scripts/scripts/claim-check.js [--file <path>]... [--root <dir>]
 *   --file <path>  scan only these files (repeatable; relative to the root).
 *                  Without --file the default set is scanned.
 *   --root <dir>   repository root (default: the current directory)
 *
 * Default set (missing files are skipped): README.md, every site/**\/*.html,
 * site/llms.txt, docs/demo-recording/*.cast, and the Demo_Video text inputs
 * demo/scenario.json, demo/captions.json and demo/cards/**\/*.html.
 *
 * Reads docs/banned-words.txt (required), docs/claim-allowlist.json and
 * docs/evidence/evidence-index.json (each optional; missing means empty).
 * The rules are in scripts/lib/claims.ts.
 *
 * Output: one line per failure, `<file>:<line>: <criterion>: "<match>"` plus the
 * sentence for word matches, then a summary with the files scanned, the
 * accepted matches (measured fractions and allowlisted) and the problem count.
 * Allowlist entries that accepted nothing are reported on stderr. Exit 1 on any
 * failure, 0 on none, 2 when the check could not run.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBannedWords } from "./lib/banned-words.js";
import {
  type AcceptedMatch,
  type AllowlistEntry,
  type ClaimProblem,
  ClaimInputError,
  CRITERION,
  formatProblem,
  HOMEPAGE,
  parseAllowlist,
  scanFile,
} from "./lib/claims.js";

export const BANNED_WORDS_FILE = "docs/banned-words.txt";
export const ALLOWLIST_FILE = "docs/claim-allowlist.json";
export const EVIDENCE_INDEX_FILE = "docs/evidence/evidence-index.json";

const USAGE = "usage: claim-check [--file <path>]... [--root <dir>]";

export class CheckError extends Error {}

export interface ClaimCheckOptions {
  root?: string;
  files?: string[];
}

export interface ClaimCheckResult {
  files: string[];
  problems: ClaimProblem[];
  accepted: AcceptedMatch[];
  unusedEntries: AllowlistEntry[];
}

const toPosix = (p: string): string => p.split(sep).join("/");

function walk(dir: string, keep: (name: string) => boolean): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name === "node_modules" || e.name.startsWith(".")) continue;
    const full = join(dir, e.name);
    if (e.isDirectory()) out.push(...walk(full, keep));
    else if (e.isFile() && keep(e.name)) out.push(full);
  }
  return out;
}

/** Repository-relative paths of the default scan set that exist, in a stable order. */
export function defaultFiles(root: string): string[] {
  const rel = (abs: string): string => toPosix(relative(root, abs));
  const isHtml = (n: string): boolean => /\.html?$/i.test(n);
  const sorted = (xs: string[]): string[] => xs.map(rel).sort();
  const singles = ["README.md", "site/llms.txt", "demo/scenario.json", "demo/captions.json"];
  const out = [
    ...singles.slice(0, 1),
    ...sorted(walk(resolve(root, "site"), isHtml)),
    ...singles.slice(1, 2),
    ...sorted(walk(resolve(root, "docs", "demo-recording"), (n) => n.toLowerCase().endsWith(".cast"))),
    ...singles.slice(2),
    ...sorted(walk(resolve(root, "demo", "cards"), isHtml)),
  ];
  return out.filter((p, i) => out.indexOf(p) === i && existsSync(resolve(root, p)) && statSync(resolve(root, p)).isFile());
}

function readOptional(abs: string): string | null {
  return existsSync(abs) ? readFileSync(abs, "utf8") : null;
}

export function loadEvidenceIds(raw: string | null): Set<string> {
  if (raw === null) return new Set();
  let data: unknown;
  try {
    data = JSON.parse(raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw);
  } catch (e) {
    throw new CheckError(`${EVIDENCE_INDEX_FILE} is not valid JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
  const entries = (data as { entries?: unknown })?.entries;
  if (!Array.isArray(entries)) throw new CheckError(`${EVIDENCE_INDEX_FILE} has no entries array`);
  const ids = new Set<string>();
  for (const e of entries) {
    const r = e as { id?: unknown; unresolved?: unknown };
    if (typeof r?.id === "string" && r.unresolved !== true) ids.add(r.id);
  }
  return ids;
}

export function runClaimCheck(opts: ClaimCheckOptions = {}): ClaimCheckResult {
  const root = resolve(opts.root ?? process.cwd());
  const bannedRaw = readOptional(resolve(root, BANNED_WORDS_FILE));
  if (bannedRaw === null) throw new CheckError(`${BANNED_WORDS_FILE} not found in ${root}`);
  const bannedWords = parseBannedWords(bannedRaw);
  const evidenceIds = loadEvidenceIds(readOptional(resolve(root, EVIDENCE_INDEX_FILE)));
  const allowRaw = readOptional(resolve(root, ALLOWLIST_FILE));
  let allowlist: AllowlistEntry[] = [];
  if (allowRaw !== null) {
    try {
      allowlist = parseAllowlist(allowRaw);
    } catch (e) {
      throw new CheckError(`${ALLOWLIST_FILE}: ${(e as Error).message}`);
    }
  }

  let files: string[];
  if (opts.files && opts.files.length > 0) {
    files = [];
    for (const f of opts.files) {
      const abs = resolve(root, f);
      if (!existsSync(abs) || !statSync(abs).isFile()) throw new CheckError(`--file ${f}: not a file`);
      const p = toPosix(relative(root, abs));
      if (!files.includes(p)) files.push(p);
    }
  } else {
    files = defaultFiles(root);
  }

  const problems: ClaimProblem[] = [];
  const accepted: AcceptedMatch[] = [];
  const used = new Set<number>();

  allowlist.forEach((e, i) => {
    if (e.file === HOMEPAGE) {
      const line = allowRaw!.split(/\r?\n/).findIndex((l) => l.includes(JSON.stringify(e.sentence))) + 1;
      problems.push({ path: ALLOWLIST_FILE, line: line > 0 ? line : 1, match: e.sentence, criterion: CRITERION.homepageAllowlist, sentence: "" });
      used.add(i);
    }
  });

  const ctx = { bannedWords, evidenceIds, allowlist };
  for (const path of files) {
    const src = readFileSync(resolve(root, path), "utf8");
    let r;
    try {
      r = scanFile(path, src, ctx);
    } catch (e) {
      if (e instanceof ClaimInputError) throw new CheckError(`${path}: ${e.message}`);
      throw e;
    }
    problems.push(...r.problems);
    accepted.push(...r.accepted);
    for (const i of r.usedEntries) used.add(i);
  }

  return { files, problems, accepted, unusedEntries: allowlist.filter((_e, i) => !used.has(i)) };
}

export function formatSummary(r: ClaimCheckResult): string {
  const measured = r.accepted.filter((a) => a.how === "measured-fraction").length;
  const allowed = r.accepted.length - measured;
  return `claim-check: ${r.files.length} file(s) scanned; ${r.accepted.length} accepted match(es) (${measured} measured fraction, ${allowed} allowlisted); ${r.problems.length} problem(s)`;
}

export function parseArgs(argv: readonly string[]): ClaimCheckOptions {
  const opts: ClaimCheckOptions = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--file" || a === "--root") {
      const v = argv[++i];
      if (v === undefined || v.startsWith("--")) throw new CheckError(`${a} needs a path\n${USAGE}`);
      if (a === "--file") opts.files!.push(v);
      else opts.root = v;
    } else throw new CheckError(`unknown argument: ${a}\n${USAGE}`);
  }
  return opts;
}

export function main(argv: readonly string[] = process.argv.slice(2)): number {
  try {
    const r = runClaimCheck(parseArgs(argv));
    for (const p of r.problems) process.stdout.write(`${formatProblem(p)}\n`);
    for (const e of r.unusedEntries) {
      process.stderr.write(`claim-check: warning: ${ALLOWLIST_FILE} entry for ${e.file} matched nothing: "${e.sentence}"\n`);
    }
    process.stdout.write(`${formatSummary(r)}\n`);
    return r.problems.length > 0 ? 1 : 0;
  } catch (e) {
    const msg = e instanceof CheckError ? e.message : `unexpected: ${e instanceof Error ? e.message : String(e)}`;
    process.stderr.write(`claim-check: ERROR ${msg}\n`);
    return 2;
  }
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main();
