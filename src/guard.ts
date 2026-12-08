/**
 * Guard — policy engine. Local, synchronous, no LLM, no network.
 *
 * The guard sits between every proposed action and the disk. No engine
 * writes directly. Every check is appended to the audit log by the caller.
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
 *  8. PR creation without explicit human approval — gated
 */
import { isAbsolute, normalize, resolve, sep } from "node:path";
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
}

const SECRET_PATTERNS = [/\.env(\.|$)/i, /\.pem$/i, /credentials/i, /\.key$/i, /id_rsa/i, /\.netrc$/i];

function under(dir: string, p: string): boolean {
  const d = resolve(dir) + sep;
  const target = resolve(p);
  return target === resolve(dir) || target.startsWith(d);
}

function isSecretPath(p: string): boolean {
  const base = p.split(/[\\/]/).pop() ?? p;
  return SECRET_PATTERNS.some((re) => re.test(base) || re.test(p));
}

export class Guard {
  constructor(private readonly cfg: GuardConfig) {}

  check(action: GuardAction): GuardDecision {
    switch (action.kind) {
      case "read": {
        if (isSecretPath(action.path)) {
          return { decision: "denied", ruleId: "G-DENY-5", reason: `refusing to read secret file: ${action.path}` };
        }
        return { decision: "allowed", ruleId: "G-ALLOW-READ", reason: "read allowed" };
      }
      case "write": {
        const abs = isAbsolute(action.path) ? normalize(action.path) : resolve(action.path);
        if (!under(this.cfg.sandboxDir, abs)) {
          return {
            decision: "denied",
            ruleId: "G-DENY-2",
            reason: `write outside sandbox denied: ${action.path} (sandbox: ${this.cfg.sandboxDir})`,
          };
        }
        if (this.cfg.dryRun) {
          return { decision: "denied", ruleId: "G-DENY-DRYRUN", reason: "dry-run: no writes" };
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
      case "exec": {
        const [cmd, ...args] = action.command === "go" || action.command === "git" ? [action.command, ...action.args] : [action.command, ...action.args];
        void cmd;
        const full = [action.command, ...args].join(" ").trim();
        if (/^rm\s+(-[a-z]*r[a-z]*f|-[a-z]*f[a-z]*r)\b/.test(full) || full.startsWith("rm -rf")) {
          return { decision: "denied", ruleId: "G-DENY-1", reason: `rm -rf denied: ${full}` };
        }
        if (action.command === "go" && (args[0] === "build" || args[0] === "test")) {
          return { decision: "allowed", ruleId: "G-ALLOW-GO", reason: `go ${args[0]} allowed in sandbox` };
        }
        if (action.command === "git" && (args[0] === "status" || args[0] === "diff")) {
          return { decision: "allowed", ruleId: "G-ALLOW-GIT-READ", reason: `git ${args[0]} allowed` };
        }
        if (action.command === "git" && args[0] === "push") {
          return { decision: "denied", ruleId: "G-DENY-3", reason: "git push denied" };
        }
        if (action.command === "git" && (args[0] === "commit" || args[0] === "checkout")) {
          return { decision: "denied", ruleId: "G-DENY-4", reason: `git ${args[0]} denied on source checkout` };
        }
        return { decision: "denied", ruleId: "G-DENY-EXEC", reason: `exec not on allow-list: ${full}` };
      }
      case "git": {
        if (action.command === "push") {
          return { decision: "denied", ruleId: "G-DENY-3", reason: "git push denied" };
        }
        if (action.command === "commit" || action.command === "checkout") {
          return { decision: "denied", ruleId: "G-DENY-4", reason: `git ${action.command} denied on source checkout` };
        }
        if (action.command === "status" || action.command === "diff") {
          return { decision: "allowed", ruleId: "G-ALLOW-GIT-READ", reason: `git ${action.command} allowed` };
        }
        return { decision: "denied", ruleId: "G-DENY-EXEC", reason: `git ${action.command} not on allow-list` };
      }
      case "network": {
        let host: string;
        try {
          host = new URL(action.url).hostname;
        } catch {
          return { decision: "denied", ruleId: "G-DENY-6", reason: `malformed URL: ${action.url}` };
        }
        if (this.cfg.allowedHosts.includes(host)) {
          return { decision: "allowed", ruleId: "G-ALLOW-NET", reason: `host ${host} on allow-list` };
        }
        return { decision: "denied", ruleId: "G-DENY-6", reason: `network to ${host} denied (not SIE/LLM endpoint)` };
      }
    }
  }
}
