/**
 * The published npm package carries only what runs: the compiled CLI and MCP
 * server, the runner harnesses, the Catalog templates and the plugin shells.
 * `npm pack --dry-run --json` lists exactly what `npm publish` would upload.
 */
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { beforeAll, describe, expect, it } from "vitest";

const REPO = join(dirname(fileURLToPath(import.meta.url)), "..");

function npm(args: string[]): string {
  // shell: true so Windows finds npm.cmd; the arguments are fixed strings.
  const r = spawnSync("npm", args, { cwd: REPO, encoding: "utf8", shell: true, maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`npm ${args.join(" ")} exited ${r.status}: ${r.stderr}`);
  return r.stdout;
}

let files: string[] = [];

beforeAll(() => {
  // A clean checkout runs the tests before the build; the package lists dist/ only once it exists.
  if (!existsSync(join(REPO, "dist", "toolkit-cli.js"))) npm(["run", "build"]);
  const out = npm(["pack", "--dry-run", "--json", "--ignore-scripts"]);
  const [pack] = JSON.parse(out.slice(out.indexOf("["))) as Array<{ files: Array<{ path: string }> }>;
  files = pack.files.map((f) => f.path.replace(/\\/g, "/"));
}, 180_000);

describe("npm package contents", () => {
  it("includes the entry points, harnesses, templates, plugins, README and LICENSE", () => {
    for (const required of [
      "package.json",
      "README.md",
      "LICENSE",
      "dist/toolkit-cli.js",
      "dist/mcp/main.js",
      "dist/cli.js",
      "harness/node/runner.mjs",
      "harness/python/twinport_scan.py",
      "harness/go/go.mod",
    ]) {
      expect(files, required).toContain(required);
    }
    for (const dir of ["templates/skills/", "templates/agents/", "plugins/claude/", "plugins/codex/", "plugins/cursor/"]) {
      expect(files.some((f) => f.startsWith(dir)), dir).toBe(true);
    }
  });

  it("leaves out tests, docs, site, specs, benchmark data and local files", () => {
    const forbidden = /^(tests|docs|site|\.kiro|bench|src|scripts|demo|vendor|dist-scripts|node_modules)\/|^\.env|\.test\.js$|\.map$/;
    expect(files.filter((f) => forbidden.test(f))).toEqual([]);
  });
});
