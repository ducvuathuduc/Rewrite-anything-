/**
 * Guard rules for the Toolkit engines' actions (task 4.5; Requirements 10.3,
 * 10.9). Every rule holds for every target language: the Recorder, Replayer,
 * Fuzzer, MCP_Server and Toolkit_CLI write ports, run toolchains and harnesses,
 * use git and the network only as the Legacy_CLI rule ids allow.
 * Sandbox wiring and Audit_Log details are in tests/engine/sandbox.test.ts.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { AuditLog } from "../src/audit.js";
import { GuardBlockedError, Sandbox } from "../src/engine/sandbox.js";
import { Guard, type GuardConfig } from "../src/guard.js";
import type { GuardAction } from "../src/types.js";

const HOSTS = ["api.superlinked.com", "attested.lebrel.ai", "api.fireworks.ai", "api.stepfun.ai"];

/** Rule ids of the Legacy_CLI plus the Toolkit's allow ids; nothing else may appear. */
const KNOWN_RULE_IDS = new Set([
  "G-DENY-1",
  "G-DENY-2",
  "G-DENY-3",
  "G-DENY-4",
  "G-DENY-5",
  "G-DENY-6",
  "G-GATE-7",
  "G-DENY-8",
  "G-DENY-DRYRUN",
  "G-DENY-EXEC",
  "G-ALLOW-READ",
  "G-ALLOW-WRITE",
  "G-ALLOW-GO",
  "G-ALLOW-HARNESS",
  "G-ALLOW-GIT-READ",
  "G-ALLOW-NET",
]);

/** Port file and toolchain of each target language of the P0 Language_Pairs. */
const TARGETS = [
  { lang: "go", port: "isValid.go" },
  { lang: "typescript", port: "isValid.ts" },
  { lang: "javascript", port: "isValid.mjs" },
  { lang: "python", port: "is_valid.py" },
] as const;

let root: string;
let sourceDir: string;
let sandboxDir: string;
let harnessDir: string;

function guard(over: Partial<GuardConfig> = {}): Guard {
  return new Guard({ sourceDir, sandboxDir, allowedHosts: HOSTS, approved: true, dryRun: false, harnessDir, ...over });
}

function check(g: Guard, a: GuardAction): [string, string] {
  const d = g.check(a);
  expect(KNOWN_RULE_IDS.has(d.ruleId)).toBe(true);
  return [d.decision, d.ruleId];
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-guard-engine-"));
  sourceDir = join(root, "source");
  sandboxDir = join(root, "runs", "run-1", "output");
  harnessDir = join(root, "harness");
  mkdirSync(join(sourceDir, "src"), { recursive: true });
  mkdirSync(sandboxDir, { recursive: true });
  mkdirSync(join(harnessDir, "node"), { recursive: true });
  mkdirSync(join(harnessDir, "python"), { recursive: true });
  writeFileSync(join(harnessDir, "node", "runner.mjs"), "");
  writeFileSync(join(harnessDir, "python", "twinport_runner.py"), "");
  writeFileSync(join(sourceDir, ".env"), "NOT_A_REAL_KEY=x\n");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe.each(TARGETS)("writes of a $lang port (Requirement 10.3)", ({ port }) => {
  it("inside the sandbox: allowed with --approve, gated without, denied in dry-run", () => {
    const p = join(sandboxDir, "ports", port);
    expect(check(guard(), { kind: "write", path: p })).toEqual(["allowed", "G-ALLOW-WRITE"]);
    expect(check(guard({ approved: false }), { kind: "write", path: p })).toEqual(["needs-approval", "G-GATE-7"]);
    expect(check(guard({ dryRun: true }), { kind: "write", path: p })).toEqual(["denied", "G-DENY-DRYRUN"]);
  });

  it("outside the sandbox: denied under G-DENY-2 in every form, approved or not", () => {
    for (const approved of [true, false]) {
      const g = guard({ approved });
      for (const p of [
        join(sourceDir, "src", port),
        join(sandboxDir, "..", port),
        join(sandboxDir, "a", "..", "..", port),
        join(root, "runs", "run-2", "output", port),
        `${sandboxDir}-evil/${port}`,
        join(sandboxDir, `${port}.`),
        join(sandboxDir, `${port}::$DATA`),
      ]) {
        expect(check(g, { kind: "write", path: p }), p).toEqual(["denied", "G-DENY-2"]);
      }
    }
  });
});

describe("toolchain and harness runs (Requirement 10.3)", () => {
  it("go build, test and vet run in the sandbox; other go commands and exec flags are denied", () => {
    const g = guard();
    for (const sub of ["build", "test", "vet"]) {
      expect(check(g, { kind: "exec", command: "go", args: [sub, "./..."], cwd: sandboxDir })).toEqual(["allowed", "G-ALLOW-GO"]);
    }
    expect(check(g, { kind: "exec", command: "C:\\Users\\x\\.local\\go\\bin\\go.exe", args: ["build", "."], cwd: sandboxDir })).toEqual([
      "allowed",
      "G-ALLOW-GO",
    ]);
    for (const args of [["run", "."], ["generate", "./..."], ["test", "-exec=sh", "./..."], ["vet", "-vettool=/tmp/x", "./..."], ["build", "-toolexec", "sh", "."]]) {
      expect(check(g, { kind: "exec", command: "go", args, cwd: sandboxDir }), args.join(" ")).toEqual(["denied", "G-DENY-EXEC"]);
    }
    expect(check(g, { kind: "exec", command: "go", args: ["test", "./..."], cwd: sourceDir })).toEqual(["denied", "G-DENY-2"]);
  });

  it("node and python run only a harness script, from inside the sandbox", () => {
    const g = guard();
    const nodeRunner = join(harnessDir, "node", "runner.mjs");
    const pyRunner = join(harnessDir, "python", "twinport_runner.py");
    expect(check(g, { kind: "exec", command: "node", args: ["--no-warnings", nodeRunner], cwd: sandboxDir })).toEqual(["allowed", "G-ALLOW-HARNESS"]);
    expect(check(g, { kind: "exec", command: "python", args: ["-B", "-X", "utf8", pyRunner], cwd: sandboxDir })).toEqual(["allowed", "G-ALLOW-HARNESS"]);
    expect(check(g, { kind: "exec", command: "python3", args: [pyRunner], cwd: sandboxDir })).toEqual(["allowed", "G-ALLOW-HARNESS"]);
    for (const [command, args] of [
      ["node", ["-e", "1"]],
      ["node", ["--inspect", nodeRunner]],
      ["node", ["--require", "x", nodeRunner]],
      ["node", [join(sourceDir, "src", "isValid.mjs")]],
      ["node", [pyRunner]],
      ["python", ["-c", "print(1)"]],
      ["python", ["-m", "pip", "install", "x"]],
      ["python", [join(sandboxDir, "evil.py")]],
      ["python", []],
      ["tsc", ["-p", "."]],
      ["npx", ["tsx", "x.ts"]],
      ["curl", ["https://evil.example"]],
    ] as const) {
      expect(check(g, { kind: "exec", command, args: [...args], cwd: sandboxDir }), `${command} ${args.join(" ")}`).toEqual(["denied", "G-DENY-EXEC"]);
    }
    expect(check(g, { kind: "exec", command: "node", args: [nodeRunner], cwd: sourceDir })).toEqual(["denied", "G-DENY-2"]);
    expect(check(g, { kind: "exec", command: "node", args: [nodeRunner] })).toEqual(["denied", "G-DENY-2"]);
    expect(check(guard({ harnessDir: undefined }), { kind: "exec", command: "node", args: [nodeRunner], cwd: sandboxDir })).toEqual(["denied", "G-DENY-EXEC"]);
  });

  it("a toolchain binary written into the sandbox cannot pose as the toolchain", () => {
    const g = guard();
    for (const command of [join(sandboxDir, "go.exe"), join(sandboxDir, "bin", "node"), "./python", "bin/go"]) {
      const args = command.includes("go") ? ["build", "."] : [join(harnessDir, "node", "runner.mjs")];
      expect(check(g, { kind: "exec", command, args, cwd: sandboxDir }), command).toEqual(["denied", "G-DENY-EXEC"]);
    }
  });

  it("rm -rf is denied in every spelling", () => {
    const g = guard();
    for (const args of [["-rf", sandboxDir], ["-fr", sandboxDir], ["-r", "-f", sandboxDir], ["--recursive", "--force", sandboxDir]]) {
      expect(check(g, { kind: "exec", command: "rm", args, cwd: sandboxDir }), args.join(" ")).toEqual(["denied", "G-DENY-1"]);
    }
  });
});

describe("git (Requirement 10.3)", () => {
  it("every git push is denied; a push to upstream date-fns under G-DENY-8", () => {
    const g = guard();
    expect(check(g, { kind: "git", command: "push", args: ["origin", "tw/x"] })).toEqual(["denied", "G-DENY-3"]);
    expect(check(g, { kind: "git", command: "PUSH" })).toEqual(["denied", "G-DENY-3"]);
    for (const args of [["push"], ["-C", sourceDir, "push"], ["-c", "a.b=c", "push", "--force"], ["--git-dir", join(sourceDir, ".git"), "push"]]) {
      expect(check(g, { kind: "exec", command: "git", args }), args.join(" ")).toEqual(["denied", "G-DENY-3"]);
    }
    expect(check(g, { kind: "exec", command: "git", args: ["push", "git@github.com:Date-Fns/Date-Fns.git"] })).toEqual(["denied", "G-DENY-8"]);
    expect(check(g, { kind: "pr", target: "github.com/date-fns/date-fns" })).toEqual(["denied", "G-DENY-8"]);
  });

  it("commit, checkout, switch and restore on the source checkout are denied", () => {
    const g = guard();
    for (const sub of ["commit", "checkout", "switch", "restore", "Commit"]) {
      expect(check(g, { kind: "git", command: sub, args: [] })).toEqual(["denied", "G-DENY-4"]);
      expect(check(g, { kind: "exec", command: "git", args: ["-C", sourceDir, sub.toLowerCase(), "-m", "x"] })).toEqual(["denied", "G-DENY-4"]);
    }
  });

  it("only plain git status and diff are allowed", () => {
    const g = guard();
    expect(check(g, { kind: "git", command: "status" })).toEqual(["allowed", "G-ALLOW-GIT-READ"]);
    expect(check(g, { kind: "exec", command: "git", args: ["diff", "--stat"] })).toEqual(["allowed", "G-ALLOW-GIT-READ"]);
    expect(check(g, { kind: "exec", command: "git", args: ["diff", "--output=x.txt"] })).toEqual(["denied", "G-DENY-EXEC"]);
    expect(check(g, { kind: "exec", command: "git", args: ["diff", "--ext-diff"] })).toEqual(["denied", "G-DENY-EXEC"]);
    expect(check(g, { kind: "exec", command: "git", args: ["-C", sourceDir, "status"] })).toEqual(["denied", "G-DENY-EXEC"]);
    expect(check(g, { kind: "exec", command: "git", args: ["diff", join(sourceDir, ".env")] })).toEqual(["denied", "G-DENY-5"]);
    for (const sub of ["reset", "clean", "fetch", "clone", "remote"]) {
      expect(check(g, { kind: "git", command: sub })).toEqual(["denied", "G-DENY-EXEC"]);
    }
  });
});

describe("key and credentials files (Requirement 10.3)", () => {
  it("reads are denied in every form", () => {
    const g = guard();
    for (const path of [
      join(sourceDir, ".env"),
      join(sourceDir, "src", "..", ".env"),
      join(sourceDir, ".", ".ENV"),
      join(sourceDir, ".Env.Local"),
      join(sourceDir, ".env "),
      join(sourceDir, ".env::$DATA"),
      "../../.env",
      ".env.production",
      join(root, "keys", "deploy.pem"),
      join(root, "keys", "deploy.KEY"),
      join(root, ".aws", "Credentials"),
      join(root, ".ssh", "id_ed25519"),
      join(root, "cert.pfx"),
      join(root, ".netrc"),
    ]) {
      expect(check(g, { kind: "read", path }), path).toEqual(["denied", "G-DENY-5"]);
    }
    expect(check(g, { kind: "read", path: join(sourceDir, "src", "isValid.ts") })).toEqual(["allowed", "G-ALLOW-READ"]);
  });

  it("a key file passed to a toolchain or a harness is denied", () => {
    const g = guard();
    const env = join(sourceDir, ".env");
    expect(check(g, { kind: "exec", command: "go", args: ["test", `-coverprofile=${env}`, "./..."], cwd: sandboxDir })).toEqual(["denied", "G-DENY-5"]);
    expect(check(g, { kind: "exec", command: "node", args: [join(harnessDir, "node", "runner.mjs"), env], cwd: sandboxDir })).toEqual(["denied", "G-DENY-5"]);
    expect(check(g, { kind: "exec", command: "python", args: [join(harnessDir, "python", "twinport_runner.py"), "../.ENV"], cwd: sandboxDir })).toEqual([
      "denied",
      "G-DENY-5",
    ]);
    // A test name that merely mentions credentials is not a path.
    expect(check(g, { kind: "exec", command: "go", args: ["test", "-run", "TestCredentials", "./..."], cwd: sandboxDir })).toEqual(["allowed", "G-ALLOW-GO"]);
  });
});

describe("network (Requirement 10.3)", () => {
  it("only the SIE and LLM endpoints are reachable", () => {
    const g = guard();
    for (const host of HOSTS) expect(check(g, { kind: "network", url: `https://${host}/v1/x` })).toEqual(["allowed", "G-ALLOW-NET"]);
    for (const url of [
      "https://registry.npmjs.org/x",
      "https://proxy.golang.org/x",
      "https://pypi.org/simple/x",
      "https://api.stepfun.ai@evil.example/",
      "https://api.stepfun.ai.evil.example/",
      "file:///etc/passwd",
      "ws://api.stepfun.ai/",
      "not a url",
    ]) {
      expect(check(g, { kind: "network", url }), url).toEqual(["denied", "G-DENY-6"]);
    }
  });
});

describe("Sandbox records each engine's actions (Requirements 10.3, 10.9)", () => {
  it.each(["recorder", "replayer", "fuzzer", "mcp", "cli"])("%s: rule id and outcome in the Audit_Log; a blocked action does not run", (engine) => {
    const runsDir = join(root, "runs");
    const audit = new AuditLog(join(runsDir, "run-1", "audit.jsonl"), "run-1", []);
    const sb = Sandbox.open({ runId: "run-1", runsDir, sourceDir, allowedHosts: HOSTS, approved: false, dryRun: false, harnessDir, audit, engine });
    let ran = 0;
    const blocked = (fn: () => unknown): GuardBlockedError => {
      try {
        fn();
      } catch (e) {
        if (e instanceof GuardBlockedError) return e;
        throw e;
      }
      throw new Error("expected GuardBlockedError");
    };
    expect(sb.exec("go", ["vet", "./..."], () => ++ran)).toBe(1);
    expect(blocked(() => sb.writeFile("port.go", "package x\n")).ruleId).toBe("G-GATE-7");
    expect(blocked(() => sb.git("push", [], () => ++ran)).ruleId).toBe("G-DENY-3");
    expect(blocked(() => sb.exec("git", ["commit", "-m", "x"], () => ++ran)).ruleId).toBe("G-DENY-4");
    expect(sb.check({ kind: "read", path: join(sourceDir, ".env") }).ruleId).toBe("G-DENY-5");
    expect(blocked(() => sb.perform({ kind: "network", url: "https://evil.example/" }, () => ++ran)).ruleId).toBe("G-DENY-6");
    expect(ran).toBe(1);
    const events = AuditLog.readAll(audit.filePath).filter((e) => e.type === "guard_decision");
    expect(events.map((e) => [e.engine, e.detail.kind, e.detail.outcome, e.detail.ruleId])).toEqual([
      [engine, "exec", "allowed", "G-ALLOW-GO"],
      [engine, "write", "gated", "G-GATE-7"],
      [engine, "git", "denied", "G-DENY-3"],
      [engine, "exec", "denied", "G-DENY-4"],
      [engine, "read", "denied", "G-DENY-5"],
      [engine, "network", "denied", "G-DENY-6"],
    ]);
    expect(AuditLog.verifyChain(audit.filePath).ok).toBe(true);
  });
});
