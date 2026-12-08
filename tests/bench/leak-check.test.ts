import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SCAN_ROOTS, main, scanForLeaks } from "../../scripts/bench-leak-check.js";

// Task 22.6: benchmark leak check (Requirement 38.9). The scan runs on a temp
// tree built per test, plus once on this repository and once on a copy of it.

interface Task {
  id: string;
  repo: string;
  file: string;
  symbol: string;
}

const ALPHA_REPO = "https://github.com/example-org/alpha-lib";

const TASKS: Task[] = [
  { id: "task-alpha", repo: ALPHA_REPO, file: "src/alpha/index.ts", symbol: "alphaFunction" },
  { id: "task-alpha-two", repo: ALPHA_REPO, file: "src/alpha/other.ts", symbol: "alphaFn" },
  { id: "task-generic", repo: "https://github.com/example-org/generic-lib", file: "index.js", symbol: "parse" },
  { id: "task-isvalid", repo: "https://github.com/example-org/valid-lib", file: "src/isValid/index.ts", symbol: "isValid" },
];

let dir: string | undefined;

afterEach(() => {
  vi.restoreAllMocks();
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

function write(relPath: string, content: string): void {
  const full = join(dir as string, ...relPath.split("/"));
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, content);
}

/** A temp root with the given scanned files and a Task_Set under bench/. */
function makeRoot(files: Record<string, string>, tasks: Task[] = TASKS): string {
  const root = mkdtempSync(join(tmpdir(), "bench-leak-test-"));
  dir = root;
  for (const [path, content] of Object.entries(files)) write(path, content);
  write("bench/task-set.json", JSON.stringify({ version: 1, tasks }, null, 2));
  return root;
}

function scan(files: Record<string, string>, tasks: Task[] = TASKS) {
  const root = makeRoot(files, tasks);
  return scanForLeaks(root, join(root, "bench", "task-set.json"));
}

function runMain(args: string[]): { code: number; out: string[]; err: string[] } {
  const out: string[] = [];
  const err: string[] = [];
  const log = vi.spyOn(console, "log").mockImplementation((...a: unknown[]) => void out.push(a.join(" ")));
  const error = vi.spyOn(console, "error").mockImplementation((...a: unknown[]) => void err.push(a.join(" ")));
  try {
    return { code: main(args), out, err };
  } finally {
    log.mockRestore();
    error.mockRestore();
  }
}

describe("scanForLeaks", () => {
  it("scans the roots the requirement names", () => {
    expect(SCAN_ROOTS).toEqual(
      expect.arrayContaining([
        "templates/skills",
        "templates/agents",
        "src/adapters",
        "harness",
        "src/bench",
        "src/engine/fuzzer.ts",
        "src/engine/edge-set.ts",
      ]),
    );
  });

  it("passes a clean tree", () => {
    const r = scan({ "templates/skills/x/SKILL.md": "# skill\nNo task names here.\n" });
    expect(r).toEqual({ filesScanned: 1, leaks: [] });
  });

  it("reports a planted task id with its file, line and id", () => {
    const r = scan({ "templates/skills/x/SKILL.md": "# skill\n\nuse task-alpha here\n" });
    expect(r.leaks).toEqual([
      { file: "templates/skills/x/SKILL.md", line: 3, kind: "task-id", match: "task-alpha", taskIds: ["task-alpha"] },
    ]);
  });

  it("does not report a longer identifier that merely contains a task id", () => {
    const r = scan({ "templates/skills/x/SKILL.md": "task-alphabet and xtask-alpha and task-alpha_two\n" });
    expect(r.leaks).toEqual([]);
  });

  it("reports a repo URL and an owner/repo slug for every task of that repo", () => {
    const r = scan({
      "src/adapters/foo.ts": `const repo = "${ALPHA_REPO}";\n// clone example-org/alpha-lib for the fixture\n`,
    });
    expect(r.leaks).toEqual([
      { file: "src/adapters/foo.ts", line: 1, kind: "repo-url", match: ALPHA_REPO, taskIds: ["task-alpha", "task-alpha-two"] },
      {
        file: "src/adapters/foo.ts",
        line: 2,
        kind: "repo-slug",
        match: "example-org/alpha-lib",
        taskIds: ["task-alpha", "task-alpha-two"],
      },
    ]);
  });

  it("accepts http, a trailing .git and a trailing slash for a repo URL", () => {
    const r = scan({
      "src/adapters/foo.ts": "http://github.com/example-org/alpha-lib.git\nhttps://github.com/example-org/alpha-lib/\n",
    });
    expect(r.leaks.map((l) => [l.line, l.kind])).toEqual([
      [1, "repo-url"],
      [2, "repo-url"],
    ]);
    expect(r.leaks.every((l) => l.taskIds.join(",") === "task-alpha,task-alpha-two")).toBe(true);
  });

  it("does not report a repo slug inside its own URL", () => {
    const r = scan({ "src/adapters/foo.ts": `${ALPHA_REPO}\n` });
    expect(r.leaks).toEqual([{ file: "src/adapters/foo.ts", line: 1, kind: "repo-url", match: ALPHA_REPO, taskIds: ["task-alpha", "task-alpha-two"] }]);
  });

  it("matches an owner/repo slug at a sentence end", () => {
    const r = scan({ "src/adapters/foo.ts": "See example-org/alpha-lib. It is the source.\n" });
    expect(r.leaks).toEqual([
      {
        file: "src/adapters/foo.ts",
        line: 1,
        kind: "repo-slug",
        match: "example-org/alpha-lib",
        taskIds: ["task-alpha", "task-alpha-two"],
      },
    ]);
  });

  it("reports a distinctive source file path", () => {
    const r = scan({ "harness/x/note.md": "see src/alpha/index.ts for details\n" });
    expect(r.leaks).toEqual([
      { file: "harness/x/note.md", line: 1, kind: "source-file", match: "src/alpha/index.ts", taskIds: ["task-alpha"] },
    ]);
  });

  it("does not report a generic symbol alone, including isValidSeed", () => {
    const r = scan({
      "src/adapters/g1.ts": "const a = parse(input);\n",
      "src/adapters/g2.ts": "if (isValid(date)) return 1;\n",
      "src/adapters/g3.ts": "if (isValidSeed(value)) return 2;\n",
    });
    expect(r.leaks).toEqual([]);
  });

  it("does not report a generic symbol when only its bare file name is in the same file", () => {
    const r = scan({ "src/adapters/g4.ts": "// copied from index.js\nconst v = parse(x);\n" });
    expect(r.leaks).toEqual([]);
  });

  it("reports a bare file name only on a line that also holds its task's symbol", () => {
    const r = scan({
      "src/adapters/g5.ts": "// index.js parse helper\n",
      "src/adapters/g6.ts": "// index.js helper without the symbol\n",
    });
    expect(r.leaks).toEqual([
      { file: "src/adapters/g5.ts", line: 1, kind: "source-file", match: "index.js", taskIds: ["task-generic"] },
      { file: "src/adapters/g5.ts", line: 1, kind: "symbol", match: "parse", taskIds: ["task-generic"] },
    ]);
  });

  it("reports a distinctive symbol anywhere", () => {
    const r = scan({ "src/adapters/g7.ts": "const v = alphaFunction(1);\n" });
    expect(r.leaks).toEqual([
      { file: "src/adapters/g7.ts", line: 1, kind: "symbol", match: "alphaFunction", taskIds: ["task-alpha"] },
    ]);
  });

  it("reports a short symbol when its file path is in the same file", () => {
    const r = scan({ "src/adapters/g8.ts": "// ported from src/isValid/index.ts\nif (isValid(x)) return 1;\n" });
    expect(r.leaks.map((l) => [l.line, l.kind, l.match])).toEqual([
      [1, "source-file", "src/isValid/index.ts"],
      [1, "symbol", "isValid"],
      [2, "symbol", "isValid"],
    ]);
  });

  it("excludes tests, fixtures, held-out paths and task-set.json", () => {
    const leak = "task-alpha\n";
    const r = scan({
      "src/adapters/clean.ts": "nothing to see\n",
      "src/adapters/tests/a.ts": leak,
      "src/adapters/__tests__/b.ts": leak,
      "src/adapters/fixtures/c.ts": leak,
      "src/adapters/testdata/d.ts": leak,
      "harness/held-out/e.ts": leak,
      "harness/held_out/f.ts": leak,
      "src/adapters/g.test.ts": leak,
      "src/adapters/h.spec.ts": leak,
      "harness/go/i_test.go": leak,
      "harness/python/test_j.py": leak,
      "harness/python/k_test.py": leak,
      "src/bench/nested/task-set.json": leak,
    });
    expect(r).toEqual({ filesScanned: 1, leaks: [] });
  });

  it("excludes the resolved --task-set path even when it is not named task-set.json", () => {
    const root = makeRoot({ "src/adapters/clean.ts": "nothing to see\n" });
    write(
      "src/bench/custom-set.json",
      JSON.stringify({
        version: 1,
        tasks: [{ id: "alt-task", repo: "https://github.com/example-org/alt", file: "src/alt/index.ts", symbol: "altSymbol" }],
      }),
    );
    expect(scanForLeaks(root, join(root, "src", "bench", "custom-set.json"))).toEqual({ filesScanned: 1, leaks: [] });
  });

  it("finds no leak in this repository", () => {
    const root = process.cwd();
    const r = scanForLeaks(root, join(root, "bench", "task-set.json"));
    expect(r.leaks).toEqual([]);
    expect(r.filesScanned).toBeGreaterThan(0);
  });

  it("finds the leaks planted in a copy of the real tree", () => {
    const source = process.cwd();
    const root = mkdtempSync(join(tmpdir(), "bench-leak-real-"));
    dir = root;

    // Copy the real Task_Set and every real scanned root, skipping missing ones.
    mkdirSync(join(root, "bench"), { recursive: true });
    cpSync(join(source, "bench", "task-set.json"), join(root, "bench", "task-set.json"));
    for (const entry of SCAN_ROOTS) {
      const from = join(source, ...entry.split("/"));
      if (!existsSync(from)) continue;
      const to = join(root, ...entry.split("/"));
      mkdirSync(dirname(to), { recursive: true });
      cpSync(from, to, { recursive: true });
    }
    const setPath = join(root, "bench", "task-set.json");

    // (a) The copied real tree is clean.
    const clean = scanForLeaks(root, setPath);
    expect(clean.leaks).toEqual([]);
    expect(clean.filesScanned).toBeGreaterThan(0);

    // (b) The JSDoc block that used to name a date-fns task is caught.
    const tsFile = join(root, "src", "bench", "task-set.ts");
    const before = readFileSync(tsFile, "utf8");
    const existing = before === "" ? 0 : before.split(/\r?\n/).length - (before.endsWith("\n") ? 1 : 0);
    writeFileSync(
      tsFile,
      `${before}${before === "" || before.endsWith("\n") ? "" : "\n"} *       repo: https://github.com/date-fns/date-fns,\n *       file: src/isValid/index.ts,\n *       symbol: isValid,\n`,
    );
    const at = existing + 1;
    const dated = scanForLeaks(root, setPath).leaks.filter((l) => l.file === "src/bench/task-set.ts");
    expect(dated.map((l) => [l.line, l.kind, l.match])).toEqual([
      [at, "repo-url", "https://github.com/date-fns/date-fns"],
      [at + 1, "source-file", "src/isValid/index.ts"],
      [at + 1, "symbol", "isValid"],
      [at + 2, "symbol", "isValid"],
    ]);
    const repoUrl = dated.find((l) => l.kind === "repo-url");
    expect(repoUrl?.taskIds).toHaveLength(7);
    expect(repoUrl?.taskIds).toContain("tsgo-datefns-isvalid");
    for (const l of dated.filter((l) => l.kind === "source-file" || l.kind === "symbol")) {
      expect(l.taskIds).toEqual(["tsgo-datefns-isvalid"]);
    }

    // (c) A real task id planted in a copied Skill is reported at its line.
    // The real templates/skills holds flat <name>.md.tmpl files, so name the
    // copied Skill directory after the first entry.
    const skillsDir = join(root, "templates", "skills");
    const firstSkill = readdirSync(skillsDir).sort()[0];
    const skillFile = `templates/skills/${firstSkill.replace(/\.md\.tmpl$/, "")}/SKILL.md`;
    write(skillFile, "# skill\n\nleak pygo-calendar-isleap\n");
    const planted = scanForLeaks(root, setPath).leaks.filter((l) => l.file === skillFile);
    expect(planted).toEqual([
      { file: skillFile, line: 3, kind: "task-id", match: "pygo-calendar-isleap", taskIds: ["pygo-calendar-isleap"] },
    ]);
    const run = runMain(["--root", root]);
    expect(run.code).toBe(1);
    expect(run.out).toContain(`LEAK ${skillFile}:3 task-id "pygo-calendar-isleap" task pygo-calendar-isleap`);
  });

  it("reports a planted task id at exactly its line (property)", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom(..."abcdefghijklmnopqrstuvwxyz0123456789".split("")), { minLength: 4, maxLength: 10 }),
        fc.integer({ min: 0, max: 6 }),
        fc.array(fc.array(fc.constantFrom(..."ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789 .,;:_".split("")), { maxLength: 40 }).map((cs) => cs.join("")), {
          minLength: 0,
          maxLength: 6,
        }),
        (suffix, lineIndex, filler) => {
          const id = `fc-task-${suffix.join("")}`;
          const tasks: Task[] = [
            { id, repo: "https://github.com/example-org/fc-lib", file: "src/fc/index.ts", symbol: "fcSymbol" },
          ];
          const lines = [...filler];
          const at = Math.min(lineIndex, lines.length);
          lines.splice(at, 0, `leak ${id} here`);
          const root = makeRoot({ "src/adapters/fc.ts": `${lines.join("\n")}\n` }, tasks);
          try {
            const hits = scanForLeaks(root, join(root, "bench", "task-set.json")).leaks.filter((l) => l.kind === "task-id");
            expect(hits).toHaveLength(1);
            expect(hits[0].line).toBe(at + 1);
            expect(hits[0].match).toBe(id);
            expect(hits[0].taskIds).toEqual([id]);
          } finally {
            rmSync(root, { recursive: true, force: true });
            dir = undefined;
          }
        },
      ),
      { numRuns: 50 },
    );
  });
});

describe("main", () => {
  it("prints the leak and exits 1", () => {
    const root = makeRoot({ "templates/skills/x/SKILL.md": "# skill\n\nuse task-alpha here\n" });
    const r = runMain(["--root", root]);
    expect(r.code).toBe(1);
    expect(r.err).toEqual([]);
    expect(r.out).toEqual([
      "LEAK templates/skills/x/SKILL.md:3 task-id \"task-alpha\" task task-alpha",
      "bench-leak-check: 1 file(s) scanned, 1 leak(s)",
    ]);
  });

  it("prints the summary and exits 0 on a clean tree", () => {
    const root = makeRoot({ "templates/skills/x/SKILL.md": "# skill\nclean\n" });
    const r = runMain(["--root", root]);
    expect(r.code).toBe(0);
    expect(r.out).toEqual(["bench-leak-check: 1 file(s) scanned, 0 leak(s)"]);
  });

  it("prints usage and exits 0 for --help", () => {
    const r = runMain(["--help"]);
    expect(r.code).toBe(0);
    expect(r.out[0]).toMatch(/^usage: bench-leak-check/);
    expect(r.err).toEqual([]);
  });

  it("exits 2 on an unknown flag", () => {
    const r = runMain(["--bogus"]);
    expect(r.code).toBe(2);
    expect(r.err[0]).toContain("unknown flag --bogus");
  });

  it("exits 2 on a missing value", () => {
    const r = runMain(["--root"]);
    expect(r.code).toBe(2);
    expect(r.err[0]).toContain("--root needs a value");
  });

  it("exits 2 with a reason when the Task_Set is not JSON", () => {
    const root = makeRoot({ "templates/skills/x/SKILL.md": "clean\n" });
    write("bench/task-set.json", "{ not json");
    const r = runMain(["--root", root]);
    expect(r.code).toBe(2);
    expect(r.err[0]).toMatch(/^bench-leak-check: cannot read Task_Set .* as JSON/);
    expect(r.out).toEqual([]);
  });

  it("exits 2 with a reason when a task lacks a scanned field", () => {
    const root = makeRoot({ "templates/skills/x/SKILL.md": "clean\n" });
    write("bench/task-set.json", JSON.stringify({ version: 1, tasks: [{ id: "x" }] }));
    const r = runMain(["--root", root]);
    expect(r.code).toBe(2);
    expect(r.err[0]).toContain('task 0 is missing a non-empty string "repo"');
  });
});
