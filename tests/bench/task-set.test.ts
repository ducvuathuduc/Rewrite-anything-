import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  OSI_SPDX_ALLOWLIST,
  P0_PAIRS,
  REQUIRED_TAGS,
  type PairName,
  formatError,
  isLicenceFileName,
  licenceMatches,
  symbolInSource,
  validateTaskSet,
} from "../../src/bench/task-set.js";
import { main } from "../../scripts/task-set-verify.js";

// Task 22.1: Task_Set schema and offline verifier checks
// (Requirements 19.1, 19.2, 19.3, 19.7; split field for 38.6). Offline only.

const EXT: Record<PairName, string> = {
  "typescript->go": "ts",
  "python->go": "py",
  "javascript->typescript": "js",
  "python->typescript": "py",
};

type RawTask = Record<string, unknown>;

function task(pair: PairName, i: number): RawTask {
  const slug = pair.replace("->", "-");
  return {
    id: `${slug}-${i}`,
    pair,
    repo: `https://github.com/example/${slug}`,
    commit: "0123456789abcdef0123456789abcdef01234567",
    file: `src/unit${i}.${EXT[pair]}`,
    symbol: `unit${i}`,
    spdx: "MIT",
    // Task i carries required tag i (tasks 0 to 3), so each pair has all four.
    tags: i < REQUIRED_TAGS.length ? [{ tag: REQUIRED_TAGS[i], line: 10 + i }] : [],
  };
}

function makeSet(pairs: readonly PairName[] = P0_PAIRS, perPair = 5): { version: number; pairs: string[]; tasks: RawTask[]; seed?: number } {
  return { version: 1, pairs: [...pairs], tasks: pairs.flatMap((p) => Array.from({ length: perPair }, (_, i) => task(p, i))) };
}

function checksFor(set: unknown): string[] {
  return validateTaskSet(set).errors.map(formatError);
}

describe("validateTaskSet", () => {
  it("accepts four pairs with five tasks each and every required tag", () => {
    const r = validateTaskSet(makeSet());
    expect(r.errors).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.taskSet?.tasks).toHaveLength(20);
    expect(r.taskSet?.seed).toBeUndefined();
  });

  it("accepts the three pairs left after the Deadline cut", () => {
    const pairs = P0_PAIRS.filter((p) => p !== "python->typescript");
    expect(validateTaskSet(makeSet(pairs, 7)).ok).toBe(true);
  });

  it("rejects a pairs list that drops a pair that is never cut", () => {
    const set = makeSet(["typescript->go", "python->go", "python->typescript"], 7);
    expect(checksFor(set)).toContain("<task-set> pairs: missing P0 pair(s) that are never cut: javascript->typescript");
  });

  it("names both the reused id and the check for a duplicate id", () => {
    const set = makeSet();
    set.tasks[1].id = set.tasks[0].id;
    expect(checksFor(set)).toContain("typescript-go-0 id-unique: id is used by tasks[0] and tasks[1]");
  });

  it.each(["0123456", "0123456789ABCDEF0123456789ABCDEF01234567", "0123456789abcdef0123456789abcdef0123456g"])(
    "rejects commit %s as not a 40-hex SHA",
    (commit) => {
      const set = makeSet();
      set.tasks[2].commit = commit;
      expect(checksFor(set)).toEqual([`typescript-go-2 commit-sha: "${commit}" is not a full 40-character lower-case hex SHA`]);
    },
  );

  it("rejects a licence that is not on the OSI allowlist", () => {
    const set = makeSet();
    set.tasks[5].spdx = "SSPL-1.0";
    expect(checksFor(set)).toEqual(['python-go-0 spdx-osi: "SSPL-1.0" is not on the OSI-approved SPDX allowlist']);
    expect(OSI_SPDX_ALLOWLIST).toEqual(expect.arrayContaining(["MIT", "Apache-2.0", "BSD-3-Clause", "Python-2.0"]));
  });

  it("names each missing field with the task id", () => {
    const set = makeSet();
    delete set.tasks[3].symbol;
    delete set.tasks[3].repo;
    const lines = checksFor(set);
    expect(lines).toContain('typescript-go-3 field: missing field "symbol"');
    expect(lines).toContain('typescript-go-3 field: missing field "repo"');
  });

  it("labels a task without an id by its index", () => {
    const set = makeSet();
    delete set.tasks[0].id;
    expect(checksFor(set)).toContain('tasks[0] field: missing field "id"');
  });

  it("requires every tag in every shipped pair", () => {
    const set = makeSet();
    set.tasks[10].tags = []; // javascript->typescript task 0 held integer-division-or-remainder
    expect(checksFor(set)).toEqual([
      "<task-set> required-tags: pair javascript->typescript has no task tagged integer-division-or-remainder",
    ]);
  });

  it("requires at least 5 tasks per pair and 20 in total", () => {
    const set = makeSet();
    set.tasks = set.tasks.filter((t) => t.id !== "python-typescript-4");
    const lines = checksFor(set);
    expect(lines).toContain("<task-set> pair-count: pair python->typescript has 4 tasks; it needs at least 5");
    expect(lines).toContain("<task-set> total-count: the Task_Set has 19 tasks; it needs 20 to 40");
  });

  it("rejects more than 40 tasks", () => {
    expect(checksFor(makeSet(P0_PAIRS, 11))).toEqual(["<task-set> total-count: the Task_Set has 44 tasks; it needs 20 to 40"]);
  });

  it.each([
    ["http://github.com/a/b", "is not an HTTPS URL"],
    ["https://user:secret@github.com/a/b", "the URL carries credentials"],
    ["https://github.com/a/b?x=1", "the URL has a query or fragment"],
    ["git@github.com:a/b.git", "is not a URL"],
  ])("rejects repo URL %s", (repo, detail) => {
    const set = makeSet();
    set.tasks[0].repo = repo;
    const lines = checksFor(set);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/^typescript-go-0 repo-url: /);
    expect(lines[0]).toContain(detail);
  });

  it("rejects an unsafe file path and a file in the wrong source language", () => {
    const set = makeSet();
    set.tasks[0].file = "../outside.ts";
    set.tasks[5].file = "Lib/colorsys.ts"; // python->go needs a .py file
    const lines = checksFor(set);
    expect(lines).toContain('typescript-go-0 file-path: "../outside.ts" has an empty, "." or ".." segment');
    expect(lines).toContain('python-go-0 source-language: "Lib/colorsys.ts" is not a python file (.py) for pair python->go');
  });

  it("rejects an unknown pair and a pair not listed in pairs", () => {
    const set = makeSet(P0_PAIRS.filter((p) => p !== "python->typescript"), 7);
    set.tasks[0].pair = "go->rust";
    set.tasks[1].pair = "python->typescript";
    set.tasks[1].file = "src/unit1.py";
    const lines = checksFor(set);
    expect(lines).toContain('typescript-go-0 pair: "go->rust" is not one of typescript->go, python->go, javascript->typescript, python->typescript');
    expect(lines).toContain('typescript-go-1 pair: pair python->typescript is not listed in "pairs"');
  });

  it("rejects two tasks for the same repository, commit, file and symbol", () => {
    const set = makeSet();
    set.tasks[1] = { ...set.tasks[0], id: "copy", repo: `${set.tasks[0].repo as string}.git` };
    expect(checksFor(set)).toContain("copy duplicate-unit: same repo, commit, file and symbol as task typescript-go-0");
  });

  it("checks tag names and 1-based lines", () => {
    const set = makeSet();
    set.tasks[4].tags = [{ tag: "overflow", line: 3 }, { tag: "rounding", line: 0 }];
    const lines = checksFor(set);
    expect(lines).toContain('typescript-go-4 tags: tags[0].tag "overflow" is not one of integer-division-or-remainder, rounding, date-time-or-locale, error-path');
    expect(lines).toContain("typescript-go-4 tags: tags[1] (rounding) needs a 1-based source line");
  });

  it("accepts a seed with a split on every task", () => {
    const set = makeSet();
    set.seed = 20261208;
    set.tasks.forEach((t, i) => (t.split = i % 2 === 0 ? "dev" : "test"));
    const r = validateTaskSet(set);
    expect(r.errors).toEqual([]);
    expect(r.taskSet?.seed).toBe(20261208);
    expect(r.taskSet?.tasks[1].split).toBe("test");
  });

  it("requires seed and split together and a known split name", () => {
    const withSeed = makeSet();
    withSeed.seed = 7;
    withSeed.tasks.forEach((t) => (t.split = "dev"));
    delete withSeed.tasks[0].split;
    withSeed.tasks[1].split = "train";
    const lines = checksFor(withSeed);
    expect(lines).toContain('typescript-go-0 split: the file has a "seed" but this task has no "split"');
    expect(lines).toContain('typescript-go-1 split: split "train" is not "dev" or "test"');

    const noSeed = makeSet();
    noSeed.tasks[2].split = "test";
    expect(checksFor(noSeed)).toContain('typescript-go-2 split: the task has a "split" but the file has no "seed"');

    const badSeed = makeSet();
    badSeed.seed = -1.5;
    expect(checksFor(badSeed)).toContain("<task-set> seed: \"seed\" must be a non-negative integer, got -1.5");
  });

  it("rejects a file that is not a Task_Set object", () => {
    expect(checksFor(null)).toEqual(["<task-set> file-shape: the Task_Set file is not a JSON object"]);
    expect(checksFor({ version: 1, pairs: [] })).toEqual(['<task-set> file-shape: "tasks" must be an array']);
  });
});

describe("licence heuristics", () => {
  const MIT =
    "MIT License\n\nCopyright (c) 2021 Sasha\n\nPermission is hereby granted, free of charge, to any person obtaining a copy\nof this software ... The above copyright notice and this\npermission notice shall be included in all copies.";
  const APACHE = "                                 Apache License\n                           Version 2.0, January 2004";
  const BSD2 = "Redistribution and use in source and binary forms, with or without modification, are permitted provided that ...";
  const BSD3 = `${BSD2} 3. Neither the name of the copyright holder nor the names of its contributors may be used`;
  const PSF = "PYTHON SOFTWARE FOUNDATION LICENSE VERSION 2\n--------------------------------------------";
  const LGPL3 = "GNU LESSER GENERAL PUBLIC LICENSE Version 3 ... the GNU General Public License";

  it("matches each licence text to its own SPDX id only", () => {
    expect(licenceMatches("MIT", MIT)).toBe(true);
    expect(licenceMatches("MIT-0", MIT)).toBe(false);
    expect(licenceMatches("Apache-2.0", MIT)).toBe(false);
    expect(licenceMatches("Apache-2.0", APACHE)).toBe(true);
    expect(licenceMatches("BSD-2-Clause", BSD2)).toBe(true);
    expect(licenceMatches("BSD-3-Clause", BSD2)).toBe(false);
    expect(licenceMatches("BSD-3-Clause", BSD3)).toBe(true);
    expect(licenceMatches("BSD-2-Clause", BSD3)).toBe(false);
    expect(licenceMatches("Python-2.0", PSF)).toBe(true);
    expect(licenceMatches("LGPL-3.0-only", LGPL3)).toBe(true);
    expect(licenceMatches("GPL-3.0-only", LGPL3)).toBe(false);
  });

  it("accepts an SPDX-License-Identifier line and rejects ids off the allowlist", () => {
    expect(licenceMatches("ISC", "SPDX-License-Identifier: ISC")).toBe(true);
    expect(licenceMatches("MIT", "SPDX-License-Identifier: MIT-0")).toBe(false);
    expect(licenceMatches("SSPL-1.0", "SPDX-License-Identifier: SSPL-1.0")).toBe(false);
  });

  it("recognises root licence file names", () => {
    for (const name of ["LICENSE", "LICENSE.md", "license.txt", "LICENCE", "COPYING", "LICENSE-MIT", "UNLICENSE"]) {
      expect(isLicenceFileName(name), name).toBe(true);
    }
    for (const name of ["README.md", "licenses", "package.json"]) expect(isLicenceFileName(name), name).toBe(false);
  });
});

describe("symbolInSource", () => {
  it("matches whole words only, every part of a dotted symbol", () => {
    expect(symbolInSource("isValid", "export function isValid(date) {}")).toBe(true);
    expect(symbolInSource("isValid", "export function isValidDate(date) {}")).toBe(false);
    expect(symbolInSource("Fraction.limit_denominator", "class Fraction:\n    def limit_denominator(self):")).toBe(true);
    expect(symbolInSource("Fraction.limit", "class Fraction:\n    def limit_denominator(self):")).toBe(false);
    expect(symbolInSource("a(b", "a(b")).toBe(false);
  });
});

describe("task-set-verify --offline", () => {
  let dir: string | undefined;
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = undefined;
  });

  function run(content: string, args: string[] = ["--offline"]) {
    dir = mkdtempSync(join(tmpdir(), "task-set-test-"));
    const file = join(dir, "task-set.json");
    writeFileSync(file, content);
    const out: string[] = [];
    const err: string[] = [];
    vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
    vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
    const code = main([...args, file]);
    return { code, out, err };
  }

  it("exits 0 on a valid Task_Set without cloning", () => {
    const r = run(JSON.stringify(makeSet()));
    expect(r.code).toBe(0);
    expect(r.err).toEqual([]);
    expect(r.out).toEqual(["task-set-verify: 20 task(s), 0 failure(s), schema checks only (--offline)"]);
  });

  it("prints each failing task id with its check and exits 1", () => {
    const set = makeSet();
    set.tasks[0].commit = "abc";
    set.tasks[6].spdx = "Proprietary";
    const r = run(JSON.stringify(set));
    expect(r.code).toBe(1);
    expect(r.err).toEqual([
      'FAIL typescript-go-0 commit-sha: "abc" is not a full 40-character lower-case hex SHA',
      'FAIL python-go-1 spdx-osi: "Proprietary" is not on the OSI-approved SPDX allowlist',
    ]);
  });

  it("exits 1 on a file that is not JSON and 2 on an unknown flag", () => {
    const bad = run("{ not json");
    expect(bad.code).toBe(1);
    expect(bad.err[0]).toMatch(/^FAIL <task-set> file-shape: cannot read .* as JSON/);
    vi.restoreAllMocks();
    rmSync(dir as string, { recursive: true, force: true });
    expect(run("{}", ["--offline", "--fast"]).code).toBe(2);
  });
});
