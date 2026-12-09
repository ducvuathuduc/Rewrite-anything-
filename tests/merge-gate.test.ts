/**
 * Merge_Gate runner tests (task 34.1; Requirements 1.3, 1.8, 32.4).
 *
 * Uses a temp git repository for the clean-tree check and fake step commands
 * (`node -e ...`), so no real check runs here.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  EVIDENCE_DIR,
  type GateRecord,
  type GateStep,
  defaultExec,
  defaultSteps,
  runMergeGate,
} from "../scripts/merge-gate.js";

const roots: string[] = [];
afterEach(() => {
  for (const d of roots.splice(0)) rmSync(d, { recursive: true, force: true });
});

function git(cwd: string, args: string[]): string {
  const r = spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd,
    encoding: "utf8",
    windowsHide: true,
  });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${r.stderr}`);
  return r.stdout.trim();
}

/** A temp repo with one commit; ignores the merge-gate record directory so a
 *  second run in the same repo starts clean. */
function tempRepo(): { root: string; sha: string } {
  const root = mkdtempSync(join(tmpdir(), "merge-gate-"));
  roots.push(root);
  git(root, ["init", "-q", "-b", "main"]);
  writeFileSync(join(root, "a.txt"), "a\n");
  git(root, ["add", "a.txt"]);
  git(root, ["commit", "-q", "--no-verify", "-m", "init"]);
  return { root, sha: git(root, ["rev-parse", "HEAD"]) };
}

const node = (code: string) => `node -e "${code}"`;
const quiet = () => undefined;

function readRecord(root: string, sha: string): GateRecord {
  return JSON.parse(readFileSync(join(root, ...EVIDENCE_DIR.split("/"), `${sha}.json`), "utf8")) as GateRecord;
}

describe("Merge_Gate runner", () => {
  it("default steps cover every Merge_Gate check in order", () => {
    const steps = defaultSteps("abc123");
    expect(steps.map((s) => s.command)).toEqual([
      "npm run checks",
      "npx vitest run tests/engine tests/adapters tests/harness tests/pairs",
      "claude plugin validate plugins/claude",
      "node dist-scripts/scripts/catalog-check.js",
      "npm run site-build",
      "node dist-scripts/scripts/site-check.js",
      "npm run evidence-check",
      "npx vitest run tests/legacy-cli-regression.test.ts",
      "npm run secret-scan -- --history",
      "git config core.hooksPath",
      "git status --porcelain",
      "git rev-parse HEAD",
    ]);
    expect(steps.find((s) => s.id === "hooks-path")?.expectStdout).toBe(".githooks");
    expect(steps.find((s) => s.id === "head-unchanged")?.expectStdout).toBe("abc123");
  });

  it("refuses a dirty tree: lists the dirty paths, runs no step, writes no record, exits 2", () => {
    const { root, sha } = tempRepo();
    writeFileSync(join(root, "a.txt"), "changed\n");
    writeFileSync(join(root, "new.txt"), "x\n");
    let ran = 0;
    const lines: string[] = [];
    const out = runMergeGate({
      cwd: root,
      steps: () => [{ id: "s", command: "x" }],
      exec: () => {
        ran++;
        return { status: 0, stdout: "" };
      },
      log: (l) => lines.push(l),
    });
    expect(out.exitCode).toBe(2);
    expect(out.dirtyPaths?.sort()).toEqual(["a.txt", "new.txt"]);
    expect(lines.join("\n")).toContain("  a.txt");
    expect(lines.join("\n")).toContain("  new.txt");
    expect(ran).toBe(0);
    expect(existsSync(join(root, ...EVIDENCE_DIR.split("/"), `${sha}.json`))).toBe(false);
  });

  it("runs every step after a failure, records each exit code and duration, exits 1", { timeout: 60_000 }, () => {
    const { root, sha } = tempRepo();
    const steps: GateStep[] = [
      { id: "ok", command: node("process.exit(0)") },
      { id: "bad", command: node("process.exit(3)") },
      { id: "after", command: node("process.exit(0)") },
    ];
    let t = 1_000;
    const out = runMergeGate({ cwd: root, steps: () => steps, now: () => (t += 5), log: quiet });
    expect(out.exitCode).toBe(1);
    const rec = readRecord(root, sha);
    expect(rec.headSha).toBe(sha);
    expect(rec.passed).toBe(false);
    expect(rec.steps.map((s) => [s.id, s.command, s.exitCode])).toEqual([
      ["ok", steps[0].command, 0],
      ["bad", steps[1].command, 3],
      ["after", steps[2].command, 0],
    ]);
    for (const s of rec.steps) expect(s.durationMs).toBe(5);
  });

  it("passes with exit 0 when every step passes, including expected-output steps", { timeout: 60_000 }, () => {
    const { root, sha } = tempRepo();
    git(root, ["config", "core.hooksPath", ".githooks"]);
    const out = runMergeGate({
      cwd: root,
      steps: (head) => [
        { id: "one", command: node("process.exit(0)") },
        ...defaultSteps(head).filter((s) => s.expectStdout !== undefined),
      ],
      log: quiet,
    });
    expect(out.exitCode).toBe(0);
    const rec = readRecord(root, sha);
    expect(rec.passed).toBe(true);
    expect(rec.steps.map((s) => s.id)).toEqual(["one", "hooks-path", "tree-clean-after", "head-unchanged"]);
    expect(rec.steps.every((s) => s.exitCode === 0)).toBe(true);
  });

  it("fails hooks-path when core.hooksPath is unset or not .githooks", { timeout: 60_000 }, () => {
    const { root, sha } = tempRepo();
    const hooks = (head: string) => defaultSteps(head).filter((s) => s.id === "hooks-path");
    expect(runMergeGate({ cwd: root, steps: hooks, log: quiet }).exitCode).toBe(1);
    expect(readRecord(root, sha).steps[0].exitCode).not.toBe(0);

    rmSync(join(root, "docs"), { recursive: true, force: true });
    git(root, ["config", "core.hooksPath", "other-hooks"]);
    expect(runMergeGate({ cwd: root, steps: hooks, log: quiet }).exitCode).toBe(1);
    const step = readRecord(root, sha).steps[0];
    expect(step.exitCode).toBe(1);
    expect(step.note).toContain("other-hooks");
  });

  it("fails tree-clean-after and head-unchanged when a step edits a tracked file and commits", { timeout: 60_000 }, () => {
    const { root, sha } = tempRepo();
    git(root, ["config", "core.hooksPath", ".githooks"]);
    const out = runMergeGate({
      cwd: root,
      steps: (head) => [
        { id: "edit", command: node("require('fs').writeFileSync('a.txt','edited')") },
        ...defaultSteps(head).filter((s) => s.id === "tree-clean-after"),
        { id: "commit", command: "git -c user.name=t -c user.email=t@example.invalid commit -q --no-verify -am moved" },
        ...defaultSteps(head).filter((s) => s.id === "head-unchanged"),
      ],
      log: quiet,
    });
    expect(out.exitCode).toBe(1);
    // The record is named after the starting head.
    const rec = readRecord(root, sha);
    expect(rec.steps.map((s) => [s.id, s.exitCode])).toEqual([
      ["edit", 0],
      ["tree-clean-after", 1],
      ["commit", 0],
      ["head-unchanged", 1],
    ]);
  });

  it("records a step that throws or cannot start as a failure and keeps going", () => {
    const { root, sha } = tempRepo();
    const out = runMergeGate({
      cwd: root,
      steps: () => [
        { id: "throws", command: "x" },
        { id: "fine", command: "y" },
      ],
      exec: (command) => {
        if (command === "x") throw new Error("boom");
        return { status: 0, stdout: "" };
      },
      log: quiet,
    });
    expect(out.exitCode).toBe(1);
    const rec = readRecord(root, sha);
    expect(rec.steps[0]).toMatchObject({ id: "throws", exitCode: -1, note: "could not run: boom" });
    expect(rec.steps[1]).toMatchObject({ id: "fine", exitCode: 0 });
  });

  it("exits 2 outside a git repository", () => {
    const dir = mkdtempSync(join(tmpdir(), "merge-gate-nogit-"));
    roots.push(dir);
    expect(runMergeGate({ cwd: dir, exec: defaultExec, log: quiet }).exitCode).toBe(2);
  });
});
