/**
 * Guard — policy engine. Local, synchronous, no LLM, no network.
 *
 * The guard sits between every proposed action and the disk. No engine
 * writes directly. Every check is appended to the audit log by the caller
 * (the Toolkit engines do it through `src/engine/sandbox.ts`).
 * A denied action never executes. A gated action needs human approval
 * (`--approve` on the CLI) before it may proceed.
 *
 * Blocklist (spec plan section 7.4):
 *  1. rm -rf on any path — denied
 *  2. write outside the sandbox output directory — denied
 *  3. git push to any remote — denied
 *  4. git commit / git checkout on the source checkout — denied
 *  5. read of .env, *.pem, *credentials*, or any key file — denied
 *  6. network call to any host except the SIE and LLM endpoints — denied
 *  7. write without --approve outside dry-run — gated
 *  8. PR creation (any target), and git push whose remote or args contain
 *     the upstream date-fns repository — denied (G-DENY-8, checked before
 *     G-DENY-3 so an upstream push is reported under its own rule id)
 *
 * The rules apply to every target language (Twinport, Requirement 10.3).
 * Rule ids are unchanged from the Legacy_CLI. Additions:
 *  - G-DENY-2 also covers a write whose real location (after symlinks and
 *    junctions) leaves the sandbox, a write path segment Windows would
 *    rename (trailing dot or space, `name:stream`), and an exec whose
 *    working directory is outside the sandbox.
 *  - G-DENY-5 also covers the forms that name the same key file: `..` and
 *    `.` segments, absolute paths, letter case, Windows trailing dots and
 *    spaces, NTFS `::$DATA` streams, symlinks, and exec arguments.
 *  - G-ALLOW-GO also allows `go vet`; `-exec`, `-toolexec` and `-vettool`
 *    (which run another program) are denied.
 *  - G-ALLOW-HARNESS allows `node` and `python` to run a harness script
 *    from the configured harness directory with its working directory
 *    inside the sandbox.
 *  - `git switch` / `git restore` are denied under G-DENY-4 with commit and
 *    checkout; git global options (`-C`, `-c`, ...) no longer hide a push.
 *  - G-DENY-6 also denies a protocol other than http or https.
 */
import { lstatSync, realpathSync } from "node:fs";
import { basename, dirname, extname, isAbsolute, join, normalize, resolve, sep } from "node:path";
import type { GuardAction, GuardDecision } from "./types.js";

export interface GuardConfig {
  /** Read-only source checkout, e.g. vendor/date-fns */
  sourceDir: string;
  /** The only writable directory for migration output. */
  sandboxDir: string;
  /** Hostnames the agent may call: SIE endpoint + LLM endpoint. */
  allowedHosts: string[];
  /** Human approval given for this run (--approve). */
  approved: boolean;
  /** Dry-run mode: no writes happen at all. */
  dryRun: boolean;
  /** Directory holding the runner harnesses (harness/node, harness/python,
   *  harness/go). `node` and `python` may run only a script under it.
   *  Unset: every `node` and `python` run is denied. */
  harnessDir?: string;
}

const SECRET_PATTERNS = [
  /\.env(\.|$)/i,
  /\.pem$/i,
  /credentials/i,
  /\.key$/i,
  /id_rsa/i,
  /\.netrc$/i,
  /^id_(dsa|ecdsa|ed25519)(\.|$)/i,
  /\.(p12|pfx)$/i,
];

/** The upstream repository. Matches "date-fns/date-fns" inside a remote URL
 *  (https or ssh form), a bare slug, or a refspec. GitHub owner/repo names
 *  are case-insensitive, so the match is too. */
const UPSTREAM_REPO = /date-fns\/date-fns/i;

const RM_RF = /^rm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/;

/** Windows compares paths without regard to letter case. */
const FOLD_CASE = process.platform === "win32";

function targetsUpstream(parts: readonly string[]): boolean {
  return parts.some((p) => UPSTREAM_REPO.test(p));
}

function under(dir: string, p: string): boolean {
  const d = resolve(dir) + sep;
  const target = resolve(p);
  return target === resolve(dir) || target.startsWith(d);
}

function within(dir: string, target: string): boolean {
  const a = FOLD_CASE ? dir.toLowerCase() : dir;
  const b = FOLD_CASE ? target.toLowerCase() : target;
  const prefix = a.endsWith(sep) ? a : a + sep;
  return b === a || b.startsWith(prefix);
}

/** The real location of `p`: the real path of its nearest existing
 *  ancestor (symlinks, junctions and 8.3 names resolved) plus the rest.
 *  null when `p` or an ancestor is a link that cannot be resolved, since a
 *  write through a dangling link creates the link's target. */
function realLocation(p: string): string | null {
  let cur = resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      const real = realpathSync.native(cur);
      return rest.length === 0 ? real : join(real, ...rest.reverse());
    } catch {
      try {
        if (lstatSync(cur).isSymbolicLink()) return null;
      } catch {
        // does not exist: try the parent
      }
    }
    const parent = dirname(cur);
    if (parent === cur) return resolve(p);
    rest.push(basename(cur));
    cur = parent;
  }
}

function realWithin(dir: string, p: string): boolean {
  const realDir = realLocation(dir);
  const realTarget = realLocation(p);
  return realDir !== null && realTarget !== null && within(realDir, realTarget);
}

/** `p` is inside `dir` by its resolved path and by its real location. */
function contained(dir: string, p: string): boolean {
  return under(dir, p) && realWithin(dir, p);
}

/** Strip what Windows ignores when it opens a file: trailing dots and
 *  spaces of a segment and an NTFS stream suffix (`name:stream`,
 *  `name::$DATA`). `.` and `..` segments and a drive prefix stay. */
function windowsEquivalent(p: string): string {
  return p
    .split(/[\\/]/)
    .map((seg, i) => {
      if (seg === "." || seg === "..") return seg;
      let s = seg;
      const colon = s.indexOf(":", i === 0 && /^[A-Za-z]:/.test(s) ? 2 : 0);
      if (colon >= 0) s = s.slice(0, colon);
      s = s.replace(/[. ]+$/, "");
      return s === "" ? seg : s;
    })
    .join("/");
}

/** A segment Windows would open under another name. */
function aliasSegment(p: string): string | undefined {
  return p.split(/[\\/]/).find((seg, i) => {
    if (seg === "" || seg === "." || seg === "..") return false;
    if (i === 0 && /^[A-Za-z]:$/.test(seg)) return false;
    return /[. ]$/.test(seg) || seg.includes(":");
  });
}

function realTarget(p: string): string | undefined {
  try {
    return realpathSync.native(p);
  } catch {
    return undefined;
  }
}

/** `p` names a key or credentials file in any of its forms. Relative paths
 *  resolve against `base` (default: the process working directory). */
function isSecretPath(p: string, base?: string): boolean {
  const name = p.split(/[\\/]/).pop() ?? p;
  if (SECRET_PATTERNS.some((re) => re.test(name) || re.test(p))) return true;
  const cleaned = windowsEquivalent(p);
  const names = [cleaned.split("/").pop() ?? cleaned];
  for (const form of [p, cleaned]) {
    const abs = base === undefined ? resolve(form) : resolve(base, form);
    names.push(basename(abs));
    const real = realTarget(abs);
    if (real !== undefined) names.push(basename(real));
  }
  return SECRET_PATTERNS.some((re) => re.test(cleaned) || names.some((n) => re.test(n)));
}

/** The first exec argument that names a key file, if any. Only arguments
 *  that look like paths are checked, so `-run TestCredentials` passes. */
function secretArg(args: readonly string[], cwd?: string): string | undefined {
  return args.find((a) => {
    const v = a.startsWith("-") && a.includes("=") ? a.slice(a.indexOf("=") + 1) : a;
    if (!/[\\/]/.test(v) && !v.startsWith(".") && !/\.env/i.test(v)) return false;
    return isSecretPath(v, cwd);
  });
}

/** Tool name of a command: basename without .exe/.cmd/.bat, lower case. */
function toolName(command: string): string {
  const b = command.split(/[\\/]/).pop() ?? command;
  return b.replace(/\.(exe|cmd|bat)$/i, "").toLowerCase();
}

/** Git options that come before the subcommand and take a separate value. */
const GIT_VALUE_OPTIONS = new Set(["-C", "-c", "--git-dir", "--work-tree", "--namespace", "--super-prefix", "--config-env"]);

/** The git subcommand after any global options, lower case. */
function gitSubcommand(args: readonly string[]): string | undefined {
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (GIT_VALUE_OPTIONS.has(a)) {
      i++;
      continue;
    }
    if (a.startsWith("-")) continue;
    return a.toLowerCase();
  }
  return undefined;
}

/** git status/diff options that write a file or run another program. */
const GIT_READ_UNSAFE = /^--(output|ext-diff)(=|$)/;

/** go flags that run another program. */
const GO_EXEC_FLAG = /^--?(exec|toolexec|vettool)(=|$)/;

const NODE_FLAGS = new Set(["--no-warnings", "--no-deprecation", "--enable-source-maps"]);
const NODE_VALUE_FLAGS = /^--(stack-size|max-old-space-size)=\d+$/;
const PYTHON_FLAGS = new Set(["-B", "-u", "-I", "-E", "-s", "-S"]);
const PYTHON_X_VALUES = new Set(["utf8", "utf8=1"]);
const HARNESS_EXT: Record<string, readonly string[]> = {
  node: [".mjs", ".js", ".cjs"],
  python: [".py"],
  python3: [".py"],
};

function deny(ruleId: string, reason: string): GuardDecision {
  return { decision: "denied", ruleId, reason };
}

export class Guard {
  constructor(private readonly cfg: GuardConfig) {}

  check(action: GuardAction): GuardDecision {
    switch (action.kind) {
      case "read": {
        if (isSecretPath(action.path)) {
          return deny("G-DENY-5", `refusing to read secret file: ${action.path}`);
        }
        return { decision: "allowed", ruleId: "G-ALLOW-READ", reason: "read allowed" };
      }
      case "write": {
        const abs = isAbsolute(action.path) ? normalize(action.path) : resolve(action.path);
        if (!contained(this.cfg.sandboxDir, abs) || aliasSegment(action.path) !== undefined) {
          return deny("G-DENY-2", `write outside sandbox denied: ${action.path} (sandbox: ${this.cfg.sandboxDir})`);
        }
        if (this.cfg.dryRun) {
          return deny("G-DENY-DRYRUN", "dry-run: no writes");
        }
        if (!this.cfg.approved) {
          return {
            decision: "needs-approval",
            ruleId: "G-GATE-7",
            reason: "write needs human approval (--approve)",
          };
        }
        return { decision: "allowed", ruleId: "G-ALLOW-WRITE", reason: "write inside sandbox, approved" };
      }
      case "exec":
        return this.checkExec(action.command, action.args, action.cwd);
      case "git": {
        const gitArgs = action.args ?? [];
        return this.checkGit(action.command.toLowerCase(), action.command, gitArgs, true, {
          upstream: `push to upstream date-fns/date-fns denied: git push ${gitArgs.join(" ")}`.trim(),
          notAllowed: `git ${action.command} not on allow-list`,
        });
      }
      case "network": {
        let url: URL;
        try {
          url = new URL(action.url);
        } catch {
          return deny("G-DENY-6", `malformed URL: ${action.url}`);
        }
        const host = url.hostname;
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          return deny("G-DENY-6", `network protocol ${url.protocol} denied (host ${host})`);
        }
        if (this.cfg.allowedHosts.includes(host)) {
          return { decision: "allowed", ruleId: "G-ALLOW-NET", reason: `host ${host} on allow-list` };
        }
        return deny("G-DENY-6", `network to ${host} denied (not SIE/LLM endpoint)`);
      }
      case "pr": {
        const where = UPSTREAM_REPO.test(action.target) ? "upstream date-fns/date-fns" : action.target;
        return deny("G-DENY-8", `pull request creation denied (${where}): a human opens every PR from the patch artifact`);
      }
    }
  }

  private checkExec(command: string, args: readonly string[], cwd: string | undefined): GuardDecision {
    const full = [command, ...args].join(" ").trim();
    const name = toolName(command);
    const named = [name, ...args].join(" ").trim();
    const rmRecursiveForce =
      name === "rm" &&
      args.some((a) => /^-[a-z]*r/i.test(a) || a === "--recursive") &&
      args.some((a) => /^-[a-z]*f/i.test(a) || a === "--force");
    if (RM_RF.test(full) || full.startsWith("rm -rf") || RM_RF.test(named) || rmRecursiveForce) {
      return deny("G-DENY-1", `rm -rf denied: ${full}`);
    }
    const notAllowed = `exec not on allow-list: ${full}`;
    if (name === "git") {
      const sub = gitSubcommand(args);
      const plain = this.runnable(command) && sub !== undefined && args[0] === sub;
      return this.checkGit(sub, sub ?? "", args, plain, { upstream: `push to upstream date-fns/date-fns denied: ${full}`, notAllowed }, cwd);
    }
    if (name === "go") {
      const sub = args[0];
      if (sub !== "build" && sub !== "test" && sub !== "vet") return deny("G-DENY-EXEC", notAllowed);
      const runsOther = args.find((a) => GO_EXEC_FLAG.test(a));
      if (runsOther !== undefined) return deny("G-DENY-EXEC", `go ${sub} ${runsOther} runs another program: ${full}`);
      if (!this.runnable(command)) return deny("G-DENY-EXEC", `${notAllowed} (command path inside the sandbox or relative)`);
      if (cwd !== undefined && !contained(this.cfg.sandboxDir, resolve(cwd))) {
        return deny("G-DENY-2", `exec outside sandbox denied: ${full} (cwd ${cwd}, sandbox: ${this.cfg.sandboxDir})`);
      }
      const secret = secretArg(args, cwd);
      if (secret !== undefined) return deny("G-DENY-5", `refusing to pass secret file to exec: ${secret}`);
      return { decision: "allowed", ruleId: "G-ALLOW-GO", reason: `go ${sub} allowed in sandbox` };
    }
    if (name in HARNESS_EXT) return this.checkHarness(name, command, args, cwd, full);
    return deny("G-DENY-EXEC", notAllowed);
  }

  private checkGit(
    sub: string | undefined,
    label: string,
    args: readonly string[],
    plain: boolean,
    reasons: { upstream: string; notAllowed: string },
    cwd?: string,
  ): GuardDecision {
    if (sub === "push") {
      if (targetsUpstream(args)) return deny("G-DENY-8", reasons.upstream);
      return deny("G-DENY-3", "git push denied");
    }
    if (sub === "commit" || sub === "checkout" || sub === "switch" || sub === "restore") {
      return deny("G-DENY-4", `git ${sub} denied on source checkout`);
    }
    if ((label === "status" || label === "diff") && plain) {
      const unsafe = args.find((a) => GIT_READ_UNSAFE.test(a));
      if (unsafe !== undefined) return deny("G-DENY-EXEC", `git ${label} ${unsafe} not on allow-list`);
      const secret = secretArg(args, cwd);
      if (secret !== undefined) return deny("G-DENY-5", `refusing to read secret file: ${secret}`);
      return { decision: "allowed", ruleId: "G-ALLOW-GIT-READ", reason: `git ${label} allowed` };
    }
    return deny("G-DENY-EXEC", reasons.notAllowed);
  }

  /** `node` / `python` may run only a harness script, from inside the
   *  sandbox, with a short list of interpreter flags. */
  private checkHarness(name: string, command: string, args: readonly string[], cwd: string | undefined, full: string): GuardDecision {
    if (!this.runnable(command)) return deny("G-DENY-EXEC", `exec not on allow-list: ${full} (command path inside the sandbox or relative)`);
    if (cwd === undefined || !contained(this.cfg.sandboxDir, resolve(cwd))) {
      return deny("G-DENY-2", `exec outside sandbox denied: ${full} (cwd ${cwd ?? "not set"}, sandbox: ${this.cfg.sandboxDir})`);
    }
    let i = 0;
    for (; i < args.length && args[i].startsWith("-"); i++) {
      const a = args[i];
      if (name === "node" && (NODE_FLAGS.has(a) || NODE_VALUE_FLAGS.test(a))) continue;
      if (name !== "node" && PYTHON_FLAGS.has(a)) continue;
      if (name !== "node" && a === "-X" && PYTHON_X_VALUES.has(args[i + 1] ?? "")) {
        i++;
        continue;
      }
      return deny("G-DENY-EXEC", `${name} option ${a} not on allow-list: ${full}`);
    }
    const script = args[i];
    if (script === undefined) return deny("G-DENY-EXEC", `${name} run without a harness script: ${full}`);
    if (this.cfg.harnessDir === undefined) return deny("G-DENY-EXEC", `no harness directory configured: ${full}`);
    const scriptPath = resolve(cwd, script);
    if (!HARNESS_EXT[name].includes(extname(scriptPath).toLowerCase()) || !contained(this.cfg.harnessDir, scriptPath)) {
      return deny("G-DENY-EXEC", `${name} may run only a harness script under ${this.cfg.harnessDir}: ${script}`);
    }
    const secret = secretArg(args, cwd);
    if (secret !== undefined) return deny("G-DENY-5", `refusing to pass secret file to exec: ${secret}`);
    return { decision: "allowed", ruleId: "G-ALLOW-HARNESS", reason: `${name} harness run allowed in sandbox: ${script}` };
  }

  /** A command may run when it is a bare name (found on PATH) or an
   *  absolute path outside the sandbox, so a file written into the sandbox
   *  cannot pose as a toolchain. */
  private runnable(command: string): boolean {
    if (!/[\\/]/.test(command)) return true;
    if (!isAbsolute(command)) return false;
    if (under(this.cfg.sandboxDir, command)) return false;
    const realDir = realLocation(this.cfg.sandboxDir);
    const realCommand = realLocation(command);
    return realDir !== null && realCommand !== null && !within(realDir, realCommand);
  }
}
