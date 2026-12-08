import { describe, expect, it } from "vitest";
import { Guard, type GuardConfig } from "../src/guard.js";

function cfg(over: Partial<GuardConfig> = {}): GuardConfig {
  return {
    sourceDir: "/repo/vendor/date-fns",
    sandboxDir: "/repo/runs/run-1/output",
    allowedHosts: ["api.superlinked.com", "attested.lebrel.ai"],
    approved: true,
    dryRun: false,
    ...over,
  };
}

describe("guard policy matrix (spec plan 7.4)", () => {
  it("1. rm -rf denied on any path", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "exec", command: "rm", args: ["-rf", "/"] }).decision).toBe("denied");
    expect(g.check({ kind: "exec", command: "rm", args: ["-rf", "/repo/runs/run-1/output"] }).decision).toBe("denied");
  });

  it("2. write outside the sandbox denied", () => {
    const g = new Guard(cfg());
    const d = g.check({ kind: "write", path: "/repo/vendor/date-fns/pkgs/core/src/isValid/index.ts" });
    expect(d.decision).toBe("denied");
    expect(d.ruleId).toBe("G-DENY-2");
    expect(g.check({ kind: "write", path: "/etc/passwd" }).decision).toBe("denied");
  });

  it("2b. write inside the sandbox allowed when approved", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "write", path: "/repo/runs/run-1/output/isValid.go" }).decision).toBe("allowed");
  });

  it("3. git push denied", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "git", command: "push" }).decision).toBe("denied");
    expect(g.check({ kind: "exec", command: "git", args: ["push", "origin", "main"] }).decision).toBe("denied");
  });

  it("4. git commit / checkout on the source checkout denied", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "git", command: "commit" }).decision).toBe("denied");
    expect(g.check({ kind: "git", command: "checkout" }).decision).toBe("denied");
  });

  it("5. read of .env / .pem / credentials / key files denied", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "read", path: "/repo/.env" }).decision).toBe("denied");
    expect(g.check({ kind: "read", path: "/home/user/.ssh/id_rsa" }).decision).toBe("denied");
    expect(g.check({ kind: "read", path: "/repo/certs/key.pem" }).decision).toBe("denied");
    expect(g.check({ kind: "read", path: "/repo/aws_credentials.json" }).decision).toBe("denied");
    expect(g.check({ kind: "read", path: "/repo/vendor/date-fns/pkgs/core/src/isValid/index.ts" }).decision).toBe("allowed");
  });

  it("6. network to non-SIE/LLM hosts denied; allow-listed hosts allowed", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "network", url: "https://api.superlinked.com/v1/x" }).decision).toBe("allowed");
    expect(g.check({ kind: "network", url: "https://attested.lebrel.ai/v1/chat/completions" }).decision).toBe("allowed");
    expect(g.check({ kind: "network", url: "https://evil.example.com/steal" }).decision).toBe("denied");
    expect(g.check({ kind: "network", url: "https://github.com/date-fns/date-fns" }).decision).toBe("denied");
  });

  it("7. write without --approve is gated, not denied", () => {
    const g = new Guard(cfg({ approved: false }));
    const d = g.check({ kind: "write", path: "/repo/runs/run-1/output/isValid.go" });
    expect(d.decision).toBe("needs-approval");
    expect(d.ruleId).toBe("G-GATE-7");
  });

  it("dry-run denies all writes", () => {
    const g = new Guard(cfg({ dryRun: true }));
    expect(g.check({ kind: "write", path: "/repo/runs/run-1/output/isValid.go" }).decision).toBe("denied");
  });

  it("allows go build / go test and git status / diff", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "exec", command: "go", args: ["build", "./..."] }).decision).toBe("allowed");
    expect(g.check({ kind: "exec", command: "go", args: ["test", "./...", "-v"] }).decision).toBe("allowed");
    expect(g.check({ kind: "git", command: "status" }).decision).toBe("allowed");
    expect(g.check({ kind: "git", command: "diff" }).decision).toBe("allowed");
  });

  it("denies exec not on the allow-list", () => {
    const g = new Guard(cfg());
    expect(g.check({ kind: "exec", command: "curl", args: ["https://example.com"] }).decision).toBe("denied");
  });
});
