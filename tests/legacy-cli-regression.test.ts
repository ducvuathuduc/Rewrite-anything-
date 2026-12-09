/**
 * Legacy_CLI regression check (task 1.4; Requirements 1.7, 18.5, 23.8).
 *
 * tests/fixtures/legacy-cli/baseline.json holds the exit codes the
 * Legacy_CLI returned at commit 9860492 (written once by
 * scripts/legacy-baseline.ts from the legacy worktree). This test compiles
 * the current src/ with the checkout's own tsc into a scratch dist/, runs the
 * same argument lists through the same sandbox (no .env, no LLM or SIE key in
 * the child env, global fetch replaced by a thrower) and asserts the same
 * exit code, the same flag acceptance and the same output-file count for
 * every case. Nothing here touches the network or the legacy worktree.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LEGACY_CASES, LEGACY_COMMIT, childEnv, makeSandbox, removeSandbox, runCase } from "../scripts/legacy-baseline.js";
import type { Baseline, CaseResult, SandboxSources } from "../scripts/legacy-baseline.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const baseline = JSON.parse(readFileSync(join(REPO, "tests", "fixtures", "legacy-cli", "baseline.json"), "utf-8")) as Baseline;

let buildDir = "";
let src: SandboxSources;

beforeAll(() => {
  const parent = join(REPO, "node_modules", ".cache", "legacy-cli");
  mkdirSync(parent, { recursive: true });
  buildDir = mkdtempSync(join(parent, "build-"));
  const tsc = join(REPO, "node_modules", "typescript", "bin", "tsc");
  const r = spawnSync(process.execPath, [tsc, "-p", join(REPO, "tsconfig.json"), "--outDir", buildDir], { cwd: REPO, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`tsc failed:\n${r.stdout}\n${r.stderr}`);
  src = { distDir: buildDir, checkout: REPO, miniSrc: join(REPO, "tests", "fixtures", "mini-src") };
}, 180_000);

afterAll(() => {
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
});

describe("Legacy_CLI baseline fixture", () => {
  it("was recorded at commit 9860492", () => {
    expect(baseline.legacyCommit.startsWith(LEGACY_COMMIT)).toBe(true);
  });

  it("holds exactly the argument lists the baseline script runs", () => {
    const strip = (c: CaseResult) => ({ id: c.id, group: c.group, args: c.args });
    expect(baseline.cases.map(strip)).toEqual(LEGACY_CASES);
  });

  it("covers help, invalid flags, plan, report and the Refuse_Path", () => {
    const groups = new Set(baseline.cases.map((c) => c.group));
    for (const g of ["help", "invalid-flag", "flag-acceptance", "plan", "report", "refuse-path"]) expect(groups).toContain(g);
  });

  it("strips every LLM and SIE key from the child env", () => {
    const env = childEnv({ PATH: "p", SIE_API_KEY: "x", FIREWORKS_API_KEY: "x", STEPFUN_API_KEY: "x", LEBREL_API_KEY: "x", LEBREL_MODEL: "m", GIT_DIR: "g" });
    expect(env).toEqual({ PATH: "p" });
  });
});

describe("current build against the Legacy_CLI baseline", () => {
  it.each(baseline.cases.map((c) => [c.id, c] as const))("%s", (_id, expected) => {
    const r = runCase(src, expected);
    expect(r.networkBlocked, r.stderr).toBe(false);
    expect({ exitCode: r.exitCode, flagError: r.flagError, outputFiles: r.outputFiles }, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`).toEqual({
      exitCode: expected.exitCode,
      flagError: expected.flagError,
      outputFiles: expected.outputFiles,
    });
    if (expected.group === "refuse-path") expect(r.stdout).toMatch(/: refused \(run /);
  });
});

// Task 20.3 (Requirement 18.5): the package.json `bin` targets, run from the
// same sandbox layout (dist/ next to a package.json, no .env, no key).
describe("package bin entry points", () => {
  const pkg = JSON.parse(readFileSync(join(REPO, "package.json"), "utf-8")) as { bin: Record<string, string> };

  function runBin(name: string, args: string[]) {
    const target = pkg.bin[name];
    expect(target, `package.json bin "${name}"`).toBeTypeOf("string");
    const root = makeSandbox(src);
    try {
      const entry = join(root, ...target.split("/"));
      const r = spawnSync(process.execPath, [entry, ...args], { cwd: root, env: childEnv(process.env), encoding: "utf-8", timeout: 60_000 });
      if (r.error) throw r.error;
      return { code: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" };
    } finally {
      removeSandbox(root);
    }
  }

  it("twinport --help exits 0 and prints the top-level help", () => {
    const r = runBin("twinport", ["--help"]);
    expect(r.code, r.stderr).toBe(0);
    expect(r.stdout).toContain("Usage: twinport [--help] [--version] <command> [flags]");
    expect(r.stdout).toContain("Commands:");
  });

  it("migration-agent --help still exits 1, as at commit 9860492", () => {
    expect(pkg.bin["migration-agent"]).toBe("dist/cli.js");
    const r = runBin("migration-agent", ["--help"]);
    expect(r.code, `stdout:\n${r.stdout}\nstderr:\n${r.stderr}`).toBe(1);
    expect(r.code).toBe(baseline.cases.find((c) => c.id === "help-flag")!.exitCode);
  });
});
