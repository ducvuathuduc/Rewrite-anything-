import { describe, expect, it } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import fc from "fast-check";
import type { ABRow } from "../src/ab.js";
import {
  type PatchInput,
  loadAbRows,
  renderPatch,
  renderPrBody,
  unifiedDiff,
  writePatchArtifact,
} from "../src/patch.js";
import { findBanned } from "../scripts/lib/banned-words.js";

const CLOSING_LINE = "Opened by a human from this artifact; the agent does not push or open pull requests.";
const NO_NEWLINE_MARKER = "\\ No newline at end of file";

function git(cwd: string, args: string[]): void {
  execFileSync("git", ["-c", "core.autocrlf=false", "-c", "core.safecrlf=false", ...args], { cwd, stdio: "pipe" });
}

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

function writeFiles(root: string, files: Record<string, string>): void {
  for (const [path, text] of Object.entries(files)) {
    const abs = join(root, path);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text);
  }
}

function input(over: Partial<PatchInput> = {}): PatchInput {
  return {
    before: {},
    after: {},
    runId: "2026-01-01T00-00-00Z-abc",
    functionName: "isValid",
    model: "gpt-x",
    testCommand: "go test ./...",
    passed: 7,
    total: 9,
    unported: [],
    abRows: [],
    ...over,
  };
}

function abRow(over: Partial<ABRow> = {}): ABRow {
  return {
    functionName: "isValid",
    arm: "with-sie",
    model: "gpt-x",
    compile: "pass",
    testsPassed: 7,
    testsTotal: 9,
    inputTokens: 1200,
    outputTokens: 345,
    timeMs: 900,
    repairs: 1,
    runId: "2026-01-01T00-00-00Z-abc",
    n: 1,
    sieCredit: "credit not reported; retrieve 1, rerank 1, classify 0, extract 1, guard check 0",
    templateId: "tpl-abc123",
    temperature: 0,
    outputTokenLimit: 4096,
    contextSource: "sie",
    ...over,
  };
}

/** Writes `before` into a fresh git repo, applies the artifact, checks every
 *  `after` file byte for byte, and returns the patch text. */
function roundTrip(before: Record<string, string>, after: Record<string, string>): string {
  const repo = tempDir("patch-repo-");
  const run = tempDir("patch-run-");
  try {
    git(repo, ["init", "-q"]);
    writeFiles(repo, before);
    const artifact = writePatchArtifact(run, input({ before, after }));
    if (artifact.patch !== "") {
      git(repo, ["apply", "--check", artifact.patchPath]);
      git(repo, ["apply", artifact.patchPath]);
    }
    for (const [path, text] of Object.entries(after)) {
      expect(readFileSync(join(repo, path))).toEqual(Buffer.from(text));
    }
    return artifact.patch;
  } finally {
    rmSync(repo, { recursive: true, force: true });
    rmSync(run, { recursive: true, force: true });
  }
}

describe("unifiedDiff / renderPatch", () => {
  it("creates a new Go file from /dev/null", () => {
    const patch = roundTrip({}, { "isvalid.go": "package port\n\nfunc IsValid() bool {\n\treturn true\n}\n" });
    expect(patch).toContain("diff --git a/isvalid.go b/isvalid.go");
    expect(patch).toContain("new file mode 100644");
    expect(patch).toContain("--- /dev/null");
    expect(patch).toContain("+++ b/isvalid.go");
  });

  it("applies added, removed and changed lines in two hunks", () => {
    const oldText = [
      "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
      "eleven", "twelve", "thirteen", "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen", "twenty",
    ].join("\n") + "\n";
    const newText = [
      "one", "two", "THREE", "four", "four and a half", "five", "six", "seven", "eight", "nine", "ten",
      "eleven", "twelve", "thirteen", "fourteen", "sixteen", "seventeen", "EIGHTEEN", "nineteen", "twenty",
    ].join("\n") + "\n";
    const patch = roundTrip({ "src/a.go": oldText }, { "src/a.go": newText });
    expect(patch.match(/^@@ /gm)).toHaveLength(2);
  });

  it("handles a missing or added trailing newline", () => {
    const withoutNewline = "package a\n\nfunc A() {}";
    const withNewline = "package a\n\nfunc A() {}\n";
    expect(roundTrip({ "a.go": withoutNewline }, { "a.go": withNewline })).toContain(NO_NEWLINE_MARKER);
    expect(roundTrip({ "a.go": withNewline }, { "a.go": withoutNewline })).toContain(NO_NEWLINE_MARKER);
  });

  it("puts a new file and a modified file in a subdirectory in one patch", () => {
    const patch = roundTrip(
      { "pkg/x/a.go": "package x\n\nconst A = 1\n" },
      { "pkg/x/a.go": "package x\n\nconst A = 2\n", "pkg/x/b.go": "package x\n\nconst B = 3\n" },
    );
    expect(patch).toContain("diff --git a/pkg/x/a.go b/pkg/x/a.go");
    expect(patch).toContain("diff --git a/pkg/x/b.go b/pkg/x/b.go");
  });

  it("creates an empty new file", () => {
    const patch = roundTrip({}, { "empty.go": "" });
    expect(patch).toContain("diff --git a/empty.go b/empty.go");
  });

  it("emits no section for an unchanged file", () => {
    expect(renderPatch({ "a.go": "same\n" }, { "a.go": "same\n" })).toBe("");
    expect(unifiedDiff("a.go", "same\n", "same\n")).toBe("");
  });
});

describe("renderPatch property", () => {
  // **Validates: Requirements 7.2**
  it("applies any generated diff and reproduces the after file byte for byte", () => {
    const line = fc.constantFrom("alpha", "beta", "", "gamma delta", "x");
    const file = fc
      .tuple(fc.array(line, { maxLength: 8 }), fc.boolean())
      .map(([lines, trailing]) => (trailing ? `${lines.join("\n")}\n` : lines.join("\n")));

    fc.assert(
      fc.property(file, file, (before, after) => {
        roundTrip({ "a.go": before }, { "a.go": after });
      }),
      { numRuns: 25 },
    );
  });
});

describe("renderPrBody", () => {
  it("prints the run facts, the function's AB rows and no other function's rows", () => {
    const unported = ["handles leap years", "handles a negative step"];
    const rows = [
      abRow({ runId: "run-with-sie" }),
      abRow({ arm: "without-sie", runId: "run-without-sie", sieCredit: "0", contextSource: "none" }),
      abRow({ functionName: "format", runId: "run-format" }),
    ];
    const body = renderPrBody(input({ unported, abRows: rows }));

    expect(body).toContain("7/9 passed");
    expect(body).toContain("2026-01-01T00-00-00Z-abc");
    expect(body).toContain("gpt-x");
    expect(body).toContain("go test ./...");
    for (const name of unported) expect(body).toContain(name);
    expect(body).toContain("run-with-sie");
    expect(body).toContain("run-without-sie");
    expect(body).not.toContain("run-format");
    expect(body.split("\n").at(-1)).toBe(CLOSING_LINE);
    expect(findBanned(body)).toEqual([]);
    expect(/\p{Extended_Pictographic}/u.test(body)).toBe(false);
  });

  it("prints none and no A/B run when the lists are empty, and mock LLM for a null model", () => {
    const body = renderPrBody(
      input({ unported: [], model: null, abRows: [abRow({ functionName: "format", runId: "run-format" })] }),
    );
    expect(body).toMatch(/^none$/m);
    expect(body).toMatch(/^no A\/B run$/m);
    expect(body).toContain("mock LLM");
    expect(body).not.toContain("run-format");
    expect(body.split("\n").at(-1)).toBe(CLOSING_LINE);
  });
});

describe("writePatchArtifact / loadAbRows", () => {
  it("writes exactly changes.patch and pr-body.md into an empty run directory", () => {
    const run = tempDir("patch-write-");
    try {
      const artifact = writePatchArtifact(run, input({ after: { "a.go": "package a\n" } }));
      expect(readdirSync(run).sort()).toEqual(["changes.patch", "pr-body.md"]);
      expect(readFileSync(artifact.patchPath, "utf8")).toBe(artifact.patch);
      expect(readFileSync(artifact.prBodyPath, "utf8")).toBe(artifact.prBody);
    } finally {
      rmSync(run, { recursive: true, force: true });
    }
  });

  it("returns [] when the AB table file is missing", () => {
    const dir = tempDir("patch-ab-");
    try {
      expect(loadAbRows(join(dir, "missing.md"))).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
