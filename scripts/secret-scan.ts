/**
 * Secret_Scan (task 2.3; Requirements 1.4, 1.5, 14.10, 15.1, 15.2, 15.3, 15.5, 15.8).
 *
 * Usage: node dist-scripts/scripts/secret-scan.js [mode...] [--no-dotenv]
 *   --paths <p...>   files or directories on disk (tracked or not)
 *   --staged         files in the git index
 *   --history        every commit from `git rev-list --all` (local branches,
 *                    remote-tracking branches and tags)
 *   --commit <sha>   one commit (repeatable)
 *   --no-dotenv      read key values from the process environment only, not
 *                    from `<repo>/.env` (lets tests run with a key unset)
 *   (no mode)        --staged --history, tracked working tree and local output surfaces
 *
 * Checks, in every mode:
 *   - "<NAME> value": the exact SIE, Fireworks (and, when set, Lebrel) key
 *     values, read through currentKeyValues() (scripts/lib/key-source.ts);
 *   - the key patterns in PATTERN_CHECKS;
 *   - `git check-ignore .env` must report `.env` as ignored.
 *
 * Output: one stdout line per match, `<where>:<path>:<1-based line>: <check>`,
 * where <where> is a commit sha, "staged" or "worktree". The matched value and
 * the rest of the line are never printed. A summary goes to stderr.
 *
 * Exit codes, highest precedence first:
 *   2  git failed or a path could not be read (the scan is incomplete);
 *   1  at least one match (a check that could not run is still named);
 *   2  a required key value could not be read, so its check did not run;
 *   0  zero matches and every check ran.
 * An incomplete scan is never reported clean.
 *
 * Key values reach child processes only through stdin
 * (`git grep -F -f -`): never through argv, and the child env has every key
 * variable removed. Matched line text from git is dropped before printing.
 *
 * Exclusions: none in the git modes (they cover tracked content only, so
 * node_modules/, dist/ and vendor/ are already out because .gitignore lists
 * them). In --paths mode, directory recursion skips the generated or vendored
 * directories in EXCLUDED_DIRS for speed; a path given explicitly is always
 * scanned. tests/fixtures is never excluded.
 *
 * History allowlist (task 34.1, Owner decision 2026-12-09): in --history mode
 * only, a key *pattern* finding is suppressed when its path and the SHA-256 of
 * every matched value on the line are listed in docs/secret-scan-allowlist.json
 * (scripts/lib/secret-allowlist.ts). Exact key-value findings are never
 * suppressed; the summary prints the suppressed count and the allowlist path.
 */
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { PRODUCT } from "../src/product.js";
import { type KeyValue, readKeySource, scrubbedEnv } from "./lib/key-source.js";
import { redact } from "./lib/redact.js";
import {
  ALLOWLIST_REL_PATH,
  type AllowlistEntry,
  AllowlistError,
  assertNoRealKeyEntries,
  isAllowlisted,
  loadAllowlist,
} from "./lib/secret-allowlist.js";

export interface PatternCheck {
  name: string;
  /** Used for --paths (in-process), and to re-test each `git grep -E`
   *  candidate line in memory (the line text is dropped right after). May be
   *  narrower than `ere` where ERE cannot express the exclusion. */
  js: RegExp;
  /** The pattern as POSIX ERE, for `git grep -E` (finds candidate lines). */
  ere: string;
  ignoreCase: boolean;
}

export const PATTERN_CHECKS: readonly PatternCheck[] = [
  { name: "pattern sk-", js: /sk-[A-Za-z0-9]{20,}/, ere: "sk-[A-Za-z0-9]{20,}", ignoreCase: false },
  { name: "pattern fw_", js: /fw_[A-Za-z0-9]{20,}/, ere: "fw_[A-Za-z0-9]{20,}", ignoreCase: false },
  {
    name: "pattern Bearer",
    js: /Bearer\s+[A-Za-z0-9._-]{20,}/,
    ere: "Bearer[[:space:]]+[A-Za-z0-9._-]{20,}",
    ignoreCase: false,
  },
  {
    // Tightened from the task text by one exclusion: a value that is an
    // environment lookup (`fireworksApiKey: process.env.FIREWORKS_API_KEY`)
    // is code, not a key literal; src/config.ts matched it as a false
    // positive. ERE has no lookahead, so the exclusion lives in `js` only.
    name: "pattern key assignment",
    js: /(api[_-]?key|secret|token)\s*[:=]\s*["']?(?!process\.env\.)[A-Za-z0-9._-]{24,}/i,
    ere: "(api[_-]?key|secret|token)[[:space:]]*[:=][[:space:]]*[\"']?[A-Za-z0-9._-]{24,}",
    ignoreCase: true,
  },
];

/** Directory names skipped while recursing in --paths mode. */
export const EXCLUDED_DIRS: ReadonlySet<string> = new Set([".git", "node_modules", "dist", "dist-scripts", "vendor"]);

/** Generated output can contain unstaged or ignored files that git grep cannot see. */
const REPO_OUTPUT_SURFACES = [
  "plugins", ".agents/plugins", ".claude-plugin",
  "docs/evidence", "bench", "runs",
  "demo", "media", "site",
];

/** Revisions per `git grep` call, to stay far below the Windows command-line
 *  limit (32 767 chars; a sha plus a space is 41). */
const REV_BATCH = 400;

export interface Finding {
  where: string;
  path: string;
  line: number;
  check: string;
}

export function valueCheckName(k: KeyValue): string {
  return `${k.name} value`;
}

export function formatFinding(f: Finding): string {
  return `${f.where}:${f.path}:${f.line}: ${f.check}`;
}

/** Scan one text in-process. Returns 1-based line numbers and check names
 *  only, never any matched text. */
export function scanText(text: string, keys: readonly KeyValue[]): { line: number; check: string }[] {
  const out: { line: number; check: string }[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const k of keys) if (k.value !== "" && line.includes(k.value)) out.push({ line: i + 1, check: valueCheckName(k) });
    for (const p of PATTERN_CHECKS) if (p.js.test(line)) out.push({ line: i + 1, check: p.name });
  }
  return out;
}

class ScanError extends Error {}

type GitScope = { kind: "worktree" } | { kind: "staged" } | { kind: "revs"; revs: string[] };

interface Ctx {
  root: string;
  env: NodeJS.ProcessEnv;
  keys: KeyValue[];
}

function runGit(ctx: Ctx, args: string[], input?: string): { status: number; stdout: string; stderr: string } {
  const r = spawnSync("git", args, {
    cwd: ctx.root,
    env: ctx.env,
    input,
    encoding: "utf8",
    maxBuffer: 1 << 29,
    windowsHide: true,
  });
  if (r.error) throw new ScanError(`git ${args[0]} could not run: ${r.error.message}`);
  return { status: r.status ?? -1, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
}

function gitFailure(ctx: Ctx, what: string, r: { status: number; stderr: string }): ScanError {
  const msg = redact(r.stderr.trim(), ctx.keys.map((k) => k.value)).slice(0, 300);
  return new ScanError(`${what} failed (exit ${r.status})${msg ? `: ${msg}` : ""}`);
}

/** History-mode allowlist state: the entries and a count of suppressed
 *  findings. Passed only for `--history`. */
interface HistoryAllow {
  entries: AllowlistEntry[];
  suppressed: number;
}

/** One `git grep` call. `scope` is [] for the working tree, ["--cached"] for
 *  the index, or a list of revisions. Patterns go through stdin. */
function gitGrep(
  ctx: Ctx,
  patterns: string,
  flags: string[],
  scope: GitScope,
  check: string,
  refine?: RegExp,
  allow?: HistoryAllow,
): Finding[] {
  const args = ["grep", "-n", "-I", "-z", "--no-color", ...flags, "-f", "-"];
  if (scope.kind === "staged") args.push("--cached");
  if (scope.kind === "revs") args.push(...scope.revs);
  args.push("--");
  const r = runGit(ctx, args, patterns + "\n");
  if (r.status === 1) return [];
  if (r.status !== 0) throw gitFailure(ctx, "git grep", r);
  const out: Finding[] = [];
  // With -z each record is `<name>\0<line>\0<text>`. The text is only
  // re-tested against `refine` in memory, then dropped; it is never printed.
  for (const rec of r.stdout.split("\n")) {
    if (rec === "") continue;
    const a = rec.indexOf("\0");
    const b = a < 0 ? -1 : rec.indexOf("\0", a + 1);
    if (a < 0 || b < 0) throw new ScanError("git grep returned output in an unexpected format");
    if (refine && !refine.test(rec.slice(b + 1))) continue;
    let name = rec.slice(0, a);
    const line = Number(rec.slice(a + 1, b));
    let where: string = scope.kind;
    if (scope.kind === "revs") {
      const c = name.indexOf(":");
      where = name.slice(0, c);
      name = name.slice(c + 1);
    }
    // Pattern findings only (`refine` is set for patterns, never for the
    // exact key-value checks), and only in --history mode.
    if (allow && refine && isAllowlisted(allow.entries, name, refine, rec.slice(b + 1))) {
      allow.suppressed++;
      continue;
    }
    out.push({ where, path: name, line, check });
  }
  return out;
}

function scanGitScope(ctx: Ctx, scope: GitScope, allow?: HistoryAllow): Finding[] {
  const scopes: GitScope[] = [];
  if (scope.kind === "revs") {
    for (let i = 0; i < scope.revs.length; i += REV_BATCH) scopes.push({ kind: "revs", revs: scope.revs.slice(i, i + REV_BATCH) });
  } else scopes.push(scope);
  const out: Finding[] = [];
  for (const s of scopes) {
    // One call per key so each match names its key; the value goes via stdin.
    // Key-value checks never get the allowlist.
    for (const k of ctx.keys) out.push(...gitGrep(ctx, k.value, ["-F"], s, valueCheckName(k)));
    for (const p of PATTERN_CHECKS) out.push(...gitGrep(ctx, p.ere, p.ignoreCase ? ["-E", "-i"] : ["-E"], s, p.name, p.js, allow));
  }
  return out;
}

function displayPath(abs: string, base: string): string {
  const rel = relative(base, abs);
  const shown = rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel) ? abs : rel;
  return shown.split(sep).join("/");
}

function scanPaths(ctx: Ctx, paths: string[], defaultSurfaces = false): Finding[] {
  const out: Finding[] = [];
  const show = (abs: string) => displayPath(abs, defaultSurfaces ? ctx.root : process.cwd());
  const scanFile = (abs: string) => {
    let buf: Buffer;
    try {
      buf = readFileSync(abs);
    } catch (e) {
      throw new ScanError(`cannot read ${show(abs)}: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
    }
    if (buf.subarray(0, 8000).includes(0)) return; // binary, as `git grep -I`
    for (const m of scanText(buf.toString("utf8"), ctx.keys)) out.push({ where: "worktree", path: show(abs), ...m });
  };
  const walk = (abs: string, explicit: boolean) => {
    let st;
    try {
      st = lstatSync(abs, { throwIfNoEntry: !(defaultSurfaces && explicit) });
      if (st === undefined) return; // An optional output surface may not have been generated yet.
      if (st.isSymbolicLink()) {
        st = statSync(abs);
        if (st.isDirectory()) return; // do not follow directory links (loops)
      }
    } catch (e) {
      throw new ScanError(`cannot read ${show(abs)}: ${(e as NodeJS.ErrnoException).code ?? "error"}`);
    }
    if (st.isDirectory()) {
      for (const name of readdirSync(abs).sort()) {
        if (EXCLUDED_DIRS.has(name)) continue;
        walk(join(abs, name), false);
      }
    } else if (st.isFile()) scanFile(abs);
    else if (explicit) throw new ScanError(`not a file or directory: ${show(abs)}`);
  };
  for (const p of paths) walk(resolve(p), true);
  return out;
}

interface Args {
  paths: string[];
  staged: boolean;
  history: boolean;
  worktree: boolean;
  commits: string[];
  noDotEnv: boolean;
}

const USAGE = "usage: secret-scan [--paths <p...>] [--staged] [--history] [--commit <sha>] [--no-dotenv]";

export function parseArgs(argv: string[]): Args {
  const a: Args = { paths: [], staged: false, history: false, worktree: false, commits: [], noDotEnv: false };
  let modeGiven = false;
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--paths") {
      modeGiven = true;
      const start = i;
      while (i + 1 < argv.length && !argv[i + 1].startsWith("--")) a.paths.push(argv[++i]);
      if (i === start) throw new ScanError(`--paths needs at least one path\n${USAGE}`);
    } else if (t === "--staged") {
      modeGiven = true;
      a.staged = true;
    } else if (t === "--history") {
      modeGiven = true;
      a.history = true;
    } else if (t === "--commit") {
      modeGiven = true;
      const sha = argv[++i];
      if (!sha || sha.startsWith("-")) throw new ScanError(`--commit needs a commit id\n${USAGE}`);
      a.commits.push(sha);
    } else if (t === "--no-dotenv") a.noDotEnv = true;
    else throw new ScanError(`unknown argument: ${t}\n${USAGE}`);
  }
  if (!modeGiven) {
    a.staged = true;
    a.history = true;
    a.worktree = true;
  }
  return a;
}

/** Runs the scan, prints findings and the summary, returns the exit code. */
export function main(argv: string[]): number {
  const findings: Finding[] = [];
  const print = (f: Finding) => process.stdout.write(formatFinding(f) + "\n");
  try {
    const args = parseArgs(argv);
    const bare: Ctx = { root: process.cwd(), env: scrubbedEnv(process.env, []), keys: [] };
    const top = runGit(bare, ["rev-parse", "--show-toplevel"]);
    if (top.status !== 0) throw gitFailure(bare, "git rev-parse --show-toplevel", top);
    const root = resolve(top.stdout.trim());

    const source = readKeySource({ root, noDotEnv: args.noDotEnv });
    const ctx: Ctx = { root, env: scrubbedEnv(process.env, source.found), keys: source.found };

    const ign = runGit(ctx, ["check-ignore", "-q", ".env"]);
    let envNotIgnored = false;
    if (ign.status === 1) envNotIgnored = true;
    else if (ign.status !== 0) throw gitFailure(ctx, "git check-ignore .env", ign);

    const scopes: string[] = [];
    const add = (fs: Finding[]) => {
      for (const f of fs) {
        findings.push(f);
        print(f);
      }
    };
    if (args.paths.length > 0) {
      scopes.push(`paths (${args.paths.length})`);
      add(scanPaths(ctx, args.paths));
    }
    if (args.worktree) {
      scopes.push("tracked tree");
      const tracked = scanGitScope(ctx, { kind: "worktree" });
      add(tracked);
      const trackedFindings = new Set(tracked.map(formatFinding));
      const outputPaths = [
        ...REPO_OUTPUT_SURFACES.map((path) => join(ctx.root, path)),
        join(homedir(), `.${PRODUCT.cliName}`, "runs"),
      ];
      scopes.push("local output surfaces");
      add(scanPaths(ctx, outputPaths, true).filter((f) => !trackedFindings.has(formatFinding(f))));
    }
    if (args.staged) {
      scopes.push("staged");
      add(scanGitScope(ctx, { kind: "staged" }));
    }
    let historyAllow: HistoryAllow | undefined;
    if (args.history) {
      const rl = runGit(ctx, ["rev-list", "--all"]);
      if (rl.status !== 0) throw gitFailure(ctx, "git rev-list --all", rl);
      const revs = rl.stdout.split(/\r?\n/).filter((s) => s !== "");
      scopes.push(`history (${revs.length} commits)`);
      try {
        const entries = loadAllowlist(root);
        assertNoRealKeyEntries(entries, ctx.keys.map((k) => k.value));
        historyAllow = { entries, suppressed: 0 };
      } catch (e) {
        if (e instanceof AllowlistError) throw new ScanError(e.message);
        throw e;
      }
      if (revs.length > 0) add(scanGitScope(ctx, { kind: "revs", revs }, historyAllow));
    }
    for (const c of args.commits) {
      const rp = runGit(ctx, ["rev-parse", "--verify", "--quiet", `${c}^{commit}`]);
      if (rp.status !== 0) throw new ScanError(`not a commit: ${c}`);
      const sha = rp.stdout.trim();
      scopes.push(`commit ${sha.slice(0, 12)}`);
      add(scanGitScope(ctx, { kind: "revs", revs: [sha] }));
    }

    const checks = [...source.found.map(valueCheckName), ...PATTERN_CHECKS.map((p) => p.name), ".env ignored"];
    const err = (s: string) => process.stderr.write(`secret-scan: ${s}\n`);
    if (envNotIgnored) err("FAIL .env is not ignored: `git check-ignore .env` reports it as not ignored; add .env to .gitignore");
    for (const name of source.missing) err(`check not run: ${name} value (no value in the environment or .env)`);
    const matchCount = findings.length + (envNotIgnored ? 1 : 0);
    err(`scanned ${scopes.join(", ")} with checks: ${checks.join(", ")}`);
    if (historyAllow) {
      err(
        `history allowlist ${ALLOWLIST_REL_PATH} (${historyAllow.entries.length} entr${historyAllow.entries.length === 1 ? "y" : "ies"}): ` +
          `${historyAllow.suppressed} history match(es) suppressed`,
      );
    }
    if (matchCount > 0) {
      err(`${findings.length} match(es)${envNotIgnored ? " and .env not ignored" : ""}; values not printed`);
      return 1;
    }
    if (source.missing.length > 0) {
      err("INCOMPLETE: not every key value check ran, so the scan is not clean");
      return 2;
    }
    err("clean: 0 matches, every check ran");
    return 0;
  } catch (e) {
    // Any failure, expected or not, is exit 2 (never 1, which means "match").
    const msg = e instanceof ScanError ? e.message : `unexpected: ${e instanceof Error ? e.message : String(e)}`;
    const values = readKeySource({ root: process.cwd(), noDotEnv: true }).found.map((k) => k.value);
    process.stderr.write(`secret-scan: ERROR ${redact(msg, values)}\n`);
    if (findings.length > 0) process.stderr.write(`secret-scan: ${findings.length} match(es) found before the error\n`);
    process.stderr.write("secret-scan: INCOMPLETE: the scan did not finish, so it is not clean\n");
    return 2;
  }
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
