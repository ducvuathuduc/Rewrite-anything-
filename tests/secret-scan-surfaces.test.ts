import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { KEY_ENV_NAMES } from "../src/config.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const FIXTURES = join(ROOT, "tests/fixtures/secret-scan");
const SCRIPT = join(ROOT, "scripts/secret-scan.ts");
const LOADER = new URL("../node_modules/tsx/dist/loader.mjs", import.meta.url).href;
const FAKE_SIE = "FAKE_SURFACE_SIE_FIXTURE_8xx2";
const FAKE_FW = "FAKE_SURFACE_FW_FIXTURE_3yy1";

const surfaces = [
  { fixture: "plugin-manifest", ext: "json", line: 3, path: "plugins/codex/.codex-plugin/plugin.json" },
  { fixture: "mcp-session-log", ext: "jsonl", line: 2, path: "home/.twinport/runs/mcp-test/audit.jsonl" },
  { fixture: "trace-file", ext: "jsonl", line: 3, path: "runs/engine-test/trace.jsonl" },
  { fixture: "bench-transcript", ext: "jsonl", line: 2, path: "docs/evidence/bench/test/baseline/transcript.jsonl" },
  { fixture: "bench-transcript", ext: "jsonl", line: 2, path: "docs/evidence/bench/test/toolkit/transcript.jsonl" },
  { fixture: "demo-input", ext: "json", line: 3, path: "demo/scenario.json" },
] as const;

describe("Secret_Scan output surfaces", () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "twinport-secret-surfaces-"));
    const git = spawnSync("git", ["init", "--quiet"], { cwd: root, encoding: "utf8" });
    if (git.status !== 0) throw new Error(git.stderr || git.error?.message || "git init failed");
    writeFileSync(join(root, ".gitignore"), ".env\nruns/\n");
  });

  afterEach(() => rmSync(root, { recursive: true, force: true }));

  function scan(args: string[] = []) {
    const home = join(root, "home");
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home };
    for (const name of KEY_ENV_NAMES) delete env[name];
    env.SIE_API_KEY = FAKE_SIE;
    env.FIREWORKS_API_KEY = FAKE_FW;
    const result = spawnSync(process.execPath, ["--import", LOADER, SCRIPT, "--no-dotenv", ...args], {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 60_000,
      windowsHide: true,
    });
    if (result.error) throw result.error;
    return result;
  }

  function writeFixtures(variant: "planted" | "clean") {
    for (const { fixture, ext, path } of surfaces) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(join(FIXTURES, fixture, `${variant}.${ext}`), target);
    }
  }

  it("reports planted values in every generated surface, including both arms and built site HTML", { timeout: 60_000 }, () => {
    writeFixtures("planted");
    const extra = [
      "site/docs/index.html",
      "plugins/claude/skills/port/SKILL.md",
      ".agents/plugins/marketplace.json",
      ".claude-plugin/marketplace.json",
    ];
    for (const path of extra) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, `Generated output\n${FAKE_SIE}\n`);
    }

    const result = scan();
    expect(result.status).toBe(1);
    expect(result.stdout.trim().split(/\r?\n/).sort()).toEqual(
      [...surfaces, ...extra.map((path) => ({ path, line: 2 }))]
        .map(({ path, line }) => `worktree:${path}:${line}: SIE_API_KEY value`)
        .sort(),
    );
    const output = result.stdout + result.stderr;
    for (let i = 0; i <= FAKE_SIE.length - 8; i++) {
      expect(output).not.toContain(FAKE_SIE.slice(i, i + 8));
    }
  });

  it("passes clean fixtures in the default scan", { timeout: 60_000 }, () => {
    writeFixtures("clean");
    const result = scan();
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
    expect(result.stderr).toContain("clean: 0 matches, every check ran");
  });

  it("keeps the explicit path scope limited to the files requested", { timeout: 60_000 }, () => {
    writeFixtures("planted");
    const clean = join(FIXTURES, "demo-input/clean.json");
    const result = scan(["--paths", clean]);
    expect(result.status).toBe(0);
    expect(result.stdout).toBe("");
  });
});
