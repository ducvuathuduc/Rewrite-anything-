/**
 * Toolkit_CLI `init` (task 20.3; Requirements 18.3, 18.7).
 *
 * In an empty directory `init` writes exactly one file, the run configuration
 * file, holding the Pinned_Environment defaults (instant
 * 2026-01-15T12:00:00.000Z, zone UTC, locale en-US, seed 1), and creates no
 * other file or directory (no runs directory either). Where the file already
 * exists, `init` without `--approve` leaves it byte-identical, prints its path
 * and exits non-zero; with `--approve` it overwrites it. Runs `run()`
 * in-process; every run gets a fresh temporary directory.
 */
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { run } from "../../src/toolkit-cli.js";

let root: string;
let runsDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-cli-init-"));
  runsDir = join(root, "runs");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

async function cli(argv: string[]) {
  let out = "";
  let err = "";
  const code = await run(argv, { out: (t) => (out += t), err: (t) => (err += t) }, undefined, () => "0.0.0", {
    context: { cwd: root, runsDir, newRunId: () => "cli-init" },
  });
  return { code, out, err };
}

/** Every file and directory under `dir`, relative, with `/` separators, sorted. */
function tree(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      out.push(relative(dir, p).split("\\").join("/") + (statSync(p).isDirectory() ? "/" : ""));
      if (statSync(p).isDirectory()) walk(p);
    }
  };
  walk(dir);
  return out.sort();
}

const DEFAULT_FILE = "twinport.config.json";

function expectDefaults(path: string): void {
  const config = JSON.parse(readFileSync(path, "utf8")) as { pinned: Record<string, unknown> };
  expect(config.pinned).toMatchObject({ instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: 1 });
}

describe("init in a directory without a run configuration file", () => {
  it("writes exactly the run configuration file with the Pinned_Environment defaults", async () => {
    const r = await cli(["init"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    const path = join(root, DEFAULT_FILE);
    expect(r.out).toBe(`wrote ${path}\n`);
    expect(tree(root)).toEqual([DEFAULT_FILE]);
    expectDefaults(path);
  });

  it("--path writes only the named file", async () => {
    mkdirSync(join(root, "cfg"));
    const r = await cli(["init", "--path", "cfg/my.config.json"]);
    expect(r.code).toBe(0);
    expect(tree(root)).toEqual(["cfg/", "cfg/my.config.json"]);
    expectDefaults(join(root, "cfg", "my.config.json"));
  });

  it("writes the same bytes on every run", async () => {
    await cli(["init"]);
    const first = readFileSync(join(root, DEFAULT_FILE));
    rmSync(join(root, DEFAULT_FILE));
    await cli(["init"]);
    expect(readFileSync(join(root, DEFAULT_FILE)).equals(first)).toBe(true);
  });
});

describe("init where the run configuration file exists", () => {
  const EXISTING = Buffer.from('{\r\n  "pinned": { "seed": 42 },\r\n  "caseBudget": 7\r\n}\r\n\u00ff', "latin1");

  beforeEach(() => {
    writeFileSync(join(root, DEFAULT_FILE), EXISTING);
  });

  it("without --approve leaves the file byte-identical, prints its path and exits non-zero", async () => {
    const before = statSync(join(root, DEFAULT_FILE)).mtimeMs;
    const r = await cli(["init"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toBe("");
    expect(r.err).toContain(join(root, DEFAULT_FILE));
    expect(r.err).toContain("--approve");
    expect(readFileSync(join(root, DEFAULT_FILE)).equals(EXISTING)).toBe(true);
    expect(statSync(join(root, DEFAULT_FILE)).mtimeMs).toBe(before);
    expect(tree(root)).toEqual([DEFAULT_FILE]);
  });

  it("with --approve overwrites it with the defaults and writes nothing else", async () => {
    const r = await cli(["init", "--approve"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toBe(`wrote ${join(root, DEFAULT_FILE)}\n`);
    expect(readFileSync(join(root, DEFAULT_FILE)).equals(EXISTING)).toBe(false);
    expectDefaults(join(root, DEFAULT_FILE));
    expect(tree(root)).toEqual([DEFAULT_FILE]);
  });

  it("--path naming a directory exits non-zero and changes nothing", async () => {
    mkdirSync(join(root, "adir"));
    const r = await cli(["init", "--path", "adir", "--approve"]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain("not a file");
    expect(tree(root)).toEqual(["adir/", DEFAULT_FILE]);
    expect(readFileSync(join(root, DEFAULT_FILE)).equals(EXISTING)).toBe(true);
  });
});
