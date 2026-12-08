/**
 * Review-ready patch artifact — turns a completed migration run into
 * something a human reviewer can apply and check without running the
 * agent: a unified diff that adds the Go files, plus a review sheet
 * (what was ported, what was skipped, the verification evidence, and
 * how to apply + re-verify). The patch is generated from the run's
 * actual output files, never hand-edited (CUT LIST: never hand-edit Go
 * output — the patch is a mechanical rendering of it).
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";

export interface PatchInput {
  functionName: string;
  runId: string;
  code: string;
  tests: string;
  arm: string;
  model: string;
  difficulty: string;
  verdict: { build: string; testsPassed: number; testsTotal: number; failingCases: string[]; repairsUsed: number; durationMs: number };
  auditChainOk: boolean;
  auditLines: number;
  sieCalls: number;
  llmCalls: number;
  llmInputTokens: number;
  llmOutputTokens: number;
}

/** Unified diff for two brand-new files (a/go/<fn>.go, a/go/<fn>_test.go),
 *  plus a go.mod so the patch applies to an empty repo and `go test`
 *  works immediately. New files only, so the diff is one hunk per file:
 *  `@@ -0,0 +1,N @@`. */
export function buildPatch(input: PatchInput): string {
  const parts: string[] = [];
  const goMod = "module datefns-port\n\ngo 1.23\n";
  for (const [file, content] of [
    ["go/go.mod", goMod],
    [`go/${input.functionName}.go`, input.code],
    [`go/${input.functionName}_test.go`, input.tests],
  ] as const) {
    const lines = content.replace(/\n$/, "").split("\n");
    parts.push(
      `diff --git a/${file} b/${file}`,
      `new file mode 100644`,
      `--- /dev/null`,
      `+++ b/${file}`,
      `@@ -0,0 +1,${lines.length} @@`,
      ...lines.map((l) => `+${l}`),
    );
  }
  return parts.join("\n") + "\n";
}

export function buildReviewSheet(input: PatchInput): string {
  const skipped = input.verdict.failingCases.filter((f) => f.startsWith("missing-case:")).map((f) => f.replace("missing-case: ", ""));
  const other = input.verdict.failingCases.filter((f) => !f.startsWith("missing-case:"));
  return [
    `# Review — ${input.functionName} (run ${input.runId})`,
    "",
    `- Function: ${input.functionName} (difficulty: ${input.difficulty})`,
    `- Arm: ${input.arm}; model: ${input.model}`,
    `- SIE calls: ${input.sieCalls}; LLM generate calls: ${input.llmCalls} (${input.llmInputTokens} in / ${input.llmOutputTokens} out tokens)`,
    `- Verdict: build ${input.verdict.build}, tests ${input.verdict.testsPassed}/${input.verdict.testsTotal}, repairs ${input.verdict.repairsUsed}, ${input.verdict.durationMs}ms`,
    `- Audit chain: ${input.auditChainOk ? `intact (${input.auditLines} lines)` : "BROKEN — do not trust this run"}`,
    `- TS case names with no exact Go table entry (${skipped.length}): ${skipped.length > 0 ? skipped.map((s) => `"${s}"`).join("; ") : "(none)"} — a name diff (renamed/split entry) or a genuinely unported case; check the test file.`,
    ...(other.length > 0 ? [`- Other failures: ${other.join("; ")}`] : []),
    "",
    "## How to review",
    "",
    `1. Apply: \`git apply ${input.functionName}-${input.runId}.patch\` in an empty repo (adds \`go/go.mod\` + \`go/${input.functionName}.go\` + \`go/${input.functionName}_test.go\`).`,
    "2. Re-verify: `cd go && go test ./... -v` — expect the same pass count as above.",
    "3. Check the port against the TypeScript source in `vendor/date-fns/pkgs/core/src/" +
      input.functionName + "/index.ts` — behaviour must match exactly; the agent must not change behaviour to make tests pass.",
    "4. The skipped cases above are the honest gap: they are TS cases the port does not cover, listed by name.",
    "",
    "## What this patch is",
    "",
    "Machine output of the Verifiable Migration Agent, rendered mechanically from the run's output files. No line was hand-edited.",
    "",
  ].join("\n");
}

/** Load a run's artifact + verdict from runs/<runId>. Throws when the run
 *  or its output files are missing. */
export function loadRunForPatch(runsDir: string, runId: string): { code: string; tests: string; results: any } {
  const dir = join(runsDir, runId);
  const outputDir = join(dir, "output");
  if (!existsSync(dir)) throw new Error(`run not found: ${runId}`);
  const files = readdirSync(outputDir);
  const codeFile = files.find((f) => f.endsWith(".go") && !f.endsWith("_test.go"));
  const testFile = files.find((f) => f.endsWith("_test.go"));
  if (!codeFile || !testFile) throw new Error(`run ${runId} has no Go output files`);
  return {
    code: readFileSync(join(outputDir, codeFile), "utf-8"),
    tests: readFileSync(join(outputDir, testFile), "utf-8"),
    results: JSON.parse(readFileSync(join(dir, "results.json"), "utf-8")),
  };
}
