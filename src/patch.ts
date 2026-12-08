/**
 * Patch_Artifact writer (Requirement 7): a unified diff of every Go file the
 * run wrote plus a markdown pull-request body a human can open. The agent
 * never pushes or opens a pull request.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseAbTable } from "./ab.js";
import type { ABRow } from "./ab.js";

export interface PatchInput {
  before: Record<string, string>;   // relative path -> content before the run (missing key = new file)
  after: Record<string, string>;    // relative path -> content the Verifier checked (every Go file written)
  runId: string;
  functionName: string;
  model: string | null;             // provider model name; null or "" means the mock LLM
  testCommand: string;
  passed: number;
  total: number;
  unported: string[];               // unported TS test case names
  abRows: ABRow[];                  // rows from parseAbTable; filter here to functionName
}

export interface PatchArtifact {
  patchPath: string;
  prBodyPath: string;
  patch: string;
  prBody: string;
}

const CONTEXT = 3;
const NEW_FILE_MODE = "new file mode 100644";
const NO_NEWLINE = "\\ No newline at end of file";
const CLOSING_LINE = "Opened by a human from this artifact; the agent does not push or open pull requests.";

interface SplitFile {
  lines: string[];
  finalNewline: boolean;
}

/** Splits on "\n" and keeps every other byte of a line, "\r" included. A
 *  final "\n" terminates the last line instead of starting an empty one. */
function splitFile(text: string): SplitFile {
  if (text === "") return { lines: [], finalNewline: true };
  const parts = text.split("\n");
  const finalNewline = parts[parts.length - 1] === "";
  if (finalNewline) parts.pop();
  return { lines: parts, finalNewline };
}

/** Comparison key: the last line of a file without a trailing newline never
 *  equals the same text with one, so the diff replaces that line. */
function keyOf(file: SplitFile, index: number): string {
  const line = file.lines[index]!;
  return index === file.lines.length - 1 && !file.finalNewline ? `${line}\u0000` : line;
}

interface Op {
  kind: " " | "-" | "+";
  text: string;
}

/** Longest-common-subsequence edit script. */
function editScript(oldFile: SplitFile, newFile: SplitFile): Op[] {
  const a = oldFile.lines;
  const b = newFile.lines;
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i]![j] =
        keyOf(oldFile, i) === keyOf(newFile, j)
          ? dp[i + 1]![j + 1]! + 1
          : Math.max(dp[i + 1]![j]!, dp[i]![j + 1]!);
    }
  }

  const ops: Op[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (keyOf(oldFile, i) === keyOf(newFile, j)) {
      ops.push({ kind: " ", text: a[i]! });
      i++;
      j++;
    } else if (dp[i + 1]![j]! >= dp[i]![j + 1]!) {
      ops.push({ kind: "-", text: a[i]! });
      i++;
    } else {
      ops.push({ kind: "+", text: b[j]! });
      j++;
    }
  }
  while (i < n) {
    ops.push({ kind: "-", text: a[i]! });
    i++;
  }
  while (j < m) {
    ops.push({ kind: "+", text: b[j]! });
    j++;
  }
  return ops;
}

interface HunkRange {
  start: number;
  end: number;
}

/** Groups changed ops into hunks: a gap of more than 2 * CONTEXT equal lines
 *  starts a new hunk, and each hunk takes CONTEXT equal lines on both sides. */
function hunkRanges(ops: Op[]): HunkRange[] {
  const changed: number[] = [];
  ops.forEach((op, index) => {
    if (op.kind !== " ") changed.push(index);
  });
  if (changed.length === 0) return [];

  const out: HunkRange[] = [];
  let first = changed[0]!;
  let last = first;
  for (let k = 1; k < changed.length; k++) {
    const index = changed[k]!;
    if (index - last - 1 > CONTEXT * 2) {
      out.push({ start: Math.max(0, first - CONTEXT), end: Math.min(ops.length - 1, last + CONTEXT) });
      first = index;
    }
    last = index;
  }
  out.push({ start: Math.max(0, first - CONTEXT), end: Math.min(ops.length - 1, last + CONTEXT) });
  return out;
}

/** 1-based old and new line number of the op at each index. */
function positions(ops: Op[]): { oldAt: number[]; newAt: number[] } {
  const oldAt: number[] = [];
  const newAt: number[] = [];
  let oldNo = 0;
  let newNo = 0;
  for (const op of ops) {
    oldAt.push(oldNo + 1);
    newAt.push(newNo + 1);
    if (op.kind !== "+") oldNo++;
    if (op.kind !== "-") newNo++;
  }
  return { oldAt, newAt };
}

/** Unified diff for one file, "" when the contents are identical. */
export function unifiedDiff(path: string, oldText: string | null, newText: string): string {
  if (oldText !== null && oldText === newText) return "";

  const p = path.replace(/\\/g, "/");
  const oldFile = splitFile(oldText ?? "");
  const newFile = splitFile(newText);
  const ops = editScript(oldFile, newFile);
  const ranges = hunkRanges(ops);
  const { oldAt, newAt } = positions(ops);
  const oldTotal = oldFile.lines.length;
  const newTotal = newFile.lines.length;

  const out: string[] = [`diff --git a/${p} b/${p}`];
  if (oldText === null) {
    out.push(NEW_FILE_MODE);
    // Git's own format for an empty new file is the header and the mode
    // line only; there is no content side to write a hunk for.
    if (newTotal > 0) out.push("--- /dev/null", `+++ b/${p}`);
  } else {
    out.push(`--- a/${p}`, `+++ b/${p}`);
  }

  for (const range of ranges) {
    let oldCount = 0;
    let newCount = 0;
    for (let k = range.start; k <= range.end; k++) {
      const kind = ops[k]!.kind;
      if (kind !== "+") oldCount++;
      if (kind !== "-") newCount++;
    }
    let oldStart = oldAt[range.start]!;
    let newStart = newAt[range.start]!;
    if (oldCount === 0) oldStart--;
    if (newCount === 0) newStart--;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);

    for (let k = range.start; k <= range.end; k++) {
      const op = ops[k]!;
      out.push(`${op.kind}${op.text}`);
      const oldSide = op.kind !== "+";
      const newSide = op.kind !== "-";
      const oldMissing = oldSide && oldAt[k] === oldTotal && !oldFile.finalNewline;
      const newMissing = newSide && newAt[k] === newTotal && !newFile.finalNewline;
      if (oldMissing || newMissing) out.push(NO_NEWLINE);
    }
  }

  return out.map((line) => `${line}\n`).join("");
}

/** The whole patch: every file in `after`, sorted by path, unchanged files
 *  skipped. */
export function renderPatch(before: Record<string, string>, after: Record<string, string>): string {
  return Object.keys(after)
    .sort()
    .map((p) => unifiedDiff(p, Object.prototype.hasOwnProperty.call(before, p) ? before[p]! : null, after[p]!))
    .join("");
}

function cell(text: string): string {
  return text.replace(/\r?\n/g, " ").replace(/\|/g, "\\|");
}

function abResults(rows: ABRow[]): string {
  const header = "| Arm | Run id | Model | Compile | Tests | Input tokens | Output tokens | Repairs | SIE |";
  const separator = "|---|---|---|---|---|---|---|---|---|";
  const body = rows.map((r) => {
    const tests = r.testsPassed !== null && r.testsTotal !== null ? `${r.testsPassed}/${r.testsTotal}` : "";
    const cells = [
      r.arm,
      r.runId,
      r.model,
      r.compile,
      tests,
      r.inputTokens === null ? "" : String(r.inputTokens),
      r.outputTokens === null ? "" : String(r.outputTokens),
      String(r.repairs),
      r.sieCredit,
    ];
    return `| ${cells.map(cell).join(" | ")} |`;
  });
  return [header, separator, ...body].join("\n");
}

/** Markdown pull-request body for a passing run. */
export function renderPrBody(input: PatchInput): string {
  const model = input.model !== null && input.model !== "" ? input.model : "mock LLM";
  const unported = input.unported.length === 0 ? "none" : input.unported.map((name) => `- ${name}`).join("\n");
  const rows = input.abRows.filter((r) => r.functionName === input.functionName);

  return [
    `# ${input.functionName}: port to Go`,
    "## Summary",
    `The agent ported ${input.functionName} from TypeScript to Go. The Verifier passed ${input.passed}/${input.total} tests.`,
    "## Function",
    input.functionName,
    "## Model",
    model,
    "## Test command",
    ["```sh", input.testCommand, "```"].join("\n"),
    "## Tests",
    `${input.passed}/${input.total} passed`,
    "## Unported TypeScript test cases",
    unported,
    "## A/B results",
    rows.length === 0 ? "no A/B run" : abResults(rows),
    "## Run id",
    input.runId,
    "## Risks",
    [
      "- Only the ported test cases were run.",
      "- Unported test cases, if any, are not covered.",
      "- Review the Go code before merging.",
    ].join("\n"),
    CLOSING_LINE,
  ].join("\n\n");
}

/** AB_Table rows from disk; [] when the file does not exist. */
export function loadAbRows(file = "docs/evidence/ab-table.md"): ABRow[] {
  try {
    return parseAbTable(readFileSync(file, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw e;
  }
}

/** Writes exactly changes.patch and pr-body.md into `runDir` (created when
 *  missing) and returns their paths and contents. */
export function writePatchArtifact(runDir: string, input: PatchInput): PatchArtifact {
  mkdirSync(runDir, { recursive: true });
  const patch = renderPatch(input.before, input.after);
  const prBody = renderPrBody(input);
  const patchPath = join(runDir, "changes.patch");
  const prBodyPath = join(runDir, "pr-body.md");
  writeFileSync(patchPath, patch, "utf8");
  writeFileSync(prBodyPath, prBody, "utf8");
  return { patchPath, prBodyPath, patch, prBody };
}

// ---------------------------------------------------------------- Twinport

/** What the pull-request body of a Unit that reached "parity" needs
 *  (Twinport, Requirement 10.5). */
export interface ParityPrInput {
  /** Unit identifier, `<file>#<symbol>`. */
  unit: string;
  /** Language_Pair name. */
  pair: string;
  runId: string;
  /** Parity_Report summary lines: Case counts by origin, seed, Divergence
   *  count, verdict, numeric policy (with the tolerance and its reason when
   *  one is declared), Trace_File digest. */
  summary: string[];
  traceDigest: string;
  /** Ported files in the patch, relative paths. */
  files: string[];
}

/** Markdown pull-request body for a Unit whose Parity_Gate verdict is
 *  "parity". */
export function renderParityPrBody(input: ParityPrInput): string {
  const files = input.files.length === 0 ? "none" : [...input.files].sort().map((f) => `- ${f.replace(/\\/g, "/")}`).join("\n");
  return [
    `# ${input.unit}: port (${input.pair})`,
    "## Summary",
    `Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.`,
    "## Parity_Report summary",
    input.summary.join("\n"),
    "## Trace_File digest",
    input.traceDigest,
    "## Files",
    files,
    "## Run id",
    input.runId,
    "## Risks",
    [
      "- Parity covers the recorded and generated Cases only.",
      "- Review the port before merging.",
    ].join("\n"),
    CLOSING_LINE,
  ].join("\n\n") + "\n";
}

/** The changes.patch and pr-body.md contents of a Twinport Patch_Artifact.
 *  The engine writes them through its Sandbox so the Guard checks the
 *  writes; nothing is pushed. */
export function renderParityPatchArtifact(
  before: Record<string, string>,
  after: Record<string, string>,
  input: ParityPrInput,
): { patch: string; prBody: string } {
  return { patch: renderPatch(before, after), prBody: renderParityPrBody(input) };
}
