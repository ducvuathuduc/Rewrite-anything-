/**
 * Task_Set verifier (task 22.1; Requirements 19.1, 19.2, 19.3, 19.7; split
 * check of task 22.3, Requirement 38.6).
 *
 * Runs the offline schema checks of src/bench/task-set.ts; when the file has a
 * seed, checks the Dev/Test split with src/bench/split.ts (recorded splits
 * equal the seeded draw, Test_Split 40-50%, >= 2 tasks of each pair per
 * split) and prints per-pair counts; then, unless
 * --offline is given, clones every task's repository without credentials and
 * checks at the pinned commit that:
 *   - the commit exists ("commit");
 *   - a licence file exists at the repository root ("licence-file") and its
 *     text matches the recorded SPDX id by a simple heuristic ("licence-match");
 *   - the source file exists ("source-file"), contains the symbol ("symbol"),
 *     and has every tagged source line ("tag-line").
 *
 * Tasks that share a repository and commit share one clone. Each clone is a
 * blobless, shallow `git clone --filter=blob:none` into a fresh temp dir,
 * with GIT_TERMINAL_PROMPT=0 and an empty credential helper list, so a
 * private or missing repository fails instead of prompting. The checkout is
 * sparse: only the root files and the tasks' source files are fetched.
 *
 * Prints one line per failure as `FAIL <task id> <check>: <detail>` and exits
 * 1 on any failure, 2 on a usage error, 0 when every check passes.
 *
 * Usage (from the repo root):
 *   npm run build:scripts && node dist-scripts/scripts/task-set-verify.js
 *     [--offline] [bench/task-set.json]
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  type BenchmarkTask,
  type TaskSetError,
  formatError,
  isLicenceFileName,
  licenceMatches,
  normaliseRepoUrl,
  symbolInSource,
  validateTaskSet,
} from "../src/bench/task-set.js";
import { checkSplit, splitCounts } from "../src/bench/split.js";

export const DEFAULT_TASK_SET = "bench/task-set.json";
const GIT_TIMEOUT_MS = 600_000;

const USAGE = "usage: task-set-verify [--offline] [path/to/task-set.json]";

export interface GitResult {
  status: number;
  stdout: string;
  stderr: string;
}

/** Runs git with no credential helper, no terminal prompt and HTTPS as the only transport. */
export function runGit(args: string[], cwd?: string): GitResult {
  const r = spawnSync(
    "git",
    ["-c", "credential.helper=", "-c", "protocol.allow=never", "-c", "protocol.https.allow=always", ...args],
    {
      cwd,
      encoding: "utf8",
      timeout: GIT_TIMEOUT_MS,
      windowsHide: true,
      env: { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never", GIT_ASKPASS: "", SSH_ASKPASS: "" },
    },
  );
  return {
    status: r.status ?? 1,
    stdout: r.stdout ?? "",
    stderr: r.error ? r.error.message : (r.stderr ?? ""),
  };
}

function lastLine(s: string): string {
  const lines = s.trim().split(/\r?\n/).filter(Boolean);
  return lines.length > 0 ? lines[lines.length - 1] : "no output";
}

/** Clones one repository at one commit and checks every task that names it. */
function verifyGroup(repo: string, commit: string, tasks: BenchmarkTask[]): TaskSetError[] {
  const errors: TaskSetError[] = [];
  const failAll = (check: TaskSetError["check"], message: string) => {
    for (const t of tasks) errors.push({ taskId: t.id, check, message });
  };
  const tmp = mkdtempSync(join(tmpdir(), "task-set-verify-"));
  const dir = join(tmp, "repo");
  try {
    const clone = runGit(["clone", "--quiet", "--filter=blob:none", "--no-checkout", "--depth", "1", "--", repo, dir]);
    if (clone.status !== 0) {
      failAll("clone", `git clone ${repo} failed without credentials: ${lastLine(clone.stderr)}`);
      return errors;
    }
    const hasCommit = () => runGit(["cat-file", "-e", `${commit}^{commit}`], dir).status === 0;
    if (!hasCommit()) {
      runGit(["fetch", "--quiet", "--filter=blob:none", "--depth", "1", "origin", commit], dir);
      if (!hasCommit()) {
        failAll("commit", `commit ${commit} was not found in ${repo}`);
        return errors;
      }
    }

    // Sparse checkout: root files plus each task's source file.
    const patterns = ["/*", "!/*/", ...new Set(tasks.map((t) => `/${t.file}`))];
    const infoDir = join(dir, ".git", "info");
    mkdirSync(infoDir, { recursive: true });
    writeFileSync(join(infoDir, "sparse-checkout"), patterns.join("\n") + "\n");
    const checkout = runGit(["-c", "core.sparseCheckout=true", "checkout", "--quiet", "--detach", commit], dir);
    const head = runGit(["rev-parse", "HEAD"], dir).stdout.trim();
    if (checkout.status !== 0 || head !== commit) {
      failAll("commit", `checkout of ${commit} failed: ${lastLine(checkout.stderr)}`);
      return errors;
    }

    const licenceFiles = readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isFile() && isLicenceFileName(e.name))
      .map((e) => e.name);
    const licenceTexts = licenceFiles.map((name) => readFileSync(join(dir, name), "utf8"));

    for (const t of tasks) {
      if (licenceFiles.length === 0) {
        errors.push({ taskId: t.id, check: "licence-file", message: `no LICENSE, LICENCE or COPYING file at the root of ${repo} at ${commit}` });
      } else if (!licenceTexts.some((text) => licenceMatches(t.spdx, text))) {
        errors.push({ taskId: t.id, check: "licence-match", message: `${licenceFiles.join(", ")} does not match SPDX id ${t.spdx}` });
      }

      const path = join(dir, ...t.file.split("/"));
      if (!existsSync(path)) {
        errors.push({ taskId: t.id, check: "source-file", message: `${t.file} does not exist at ${commit}` });
        continue;
      }
      const source = readFileSync(path, "utf8");
      if (!symbolInSource(t.symbol, source)) {
        errors.push({ taskId: t.id, check: "symbol", message: `symbol ${t.symbol} not found in ${t.file}` });
      }
      const lineCount = source.split(/\r?\n/).length;
      for (const tag of t.tags) {
        if (tag.line > lineCount) {
          errors.push({ taskId: t.id, check: "tag-line", message: `${tag.tag} line ${tag.line} is past the end of ${t.file} (${lineCount} lines)` });
        }
      }
    }
    return errors;
  } finally {
    try {
      rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
    } catch {
      // A leftover temp dir is not a verification failure.
    }
  }
}

/** Runs the clone-based checks for tasks that passed the schema checks. */
export function verifyOnline(tasks: BenchmarkTask[], log: (line: string) => void = () => {}): TaskSetError[] {
  const groups = new Map<string, BenchmarkTask[]>();
  for (const t of tasks) {
    const key = `${normaliseRepoUrl(t.repo)} ${t.commit}`;
    groups.set(key, [...(groups.get(key) ?? []), t]);
  }
  const errors: TaskSetError[] = [];
  for (const group of groups.values()) {
    const { repo, commit } = group[0];
    log(`checking ${repo} at ${commit} (${group.length} task${group.length === 1 ? "" : "s"})`);
    errors.push(...verifyGroup(repo, commit, group));
  }
  return errors;
}

export function main(argv: string[]): number {
  let offline = false;
  const paths: string[] = [];
  for (const a of argv) {
    if (a === "--offline") offline = true;
    else if (a === "--help" || a === "-h") {
      console.log(USAGE);
      return 0;
    } else if (a.startsWith("-")) {
      console.error(`task-set-verify: unknown flag ${a}\n${USAGE}`);
      return 2;
    } else paths.push(a);
  }
  if (paths.length > 1) {
    console.error(`task-set-verify: expected one Task_Set path\n${USAGE}`);
    return 2;
  }
  const file = resolve(paths[0] ?? DEFAULT_TASK_SET);

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, ""));
  } catch (e) {
    console.error(`FAIL <task-set> file-shape: cannot read ${file} as JSON: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }

  const result = validateTaskSet(parsed);
  const errors = [...result.errors];
  // Split constraints of Requirement 38.6, once the schema checks pass and the file carries a seed.
  if (result.ok && result.taskSet?.seed !== undefined) {
    errors.push(...checkSplit(result.taskSet.tasks, result.taskSet.seed));
    const counts = splitCounts(result.taskSet.tasks)
      .map((c) => `${c.pair} dev ${c.dev} test ${c.test}`)
      .join("; ");
    console.log(`task-set-verify: split seed ${result.taskSet.seed}: ${counts}`);
  }
  if (!offline) errors.push(...verifyOnline(result.validTasks, (line) => console.log(`task-set-verify: ${line}`)));

  for (const e of errors) console.error(`FAIL ${formatError(e)}`);
  const tasks = parsed !== null && typeof parsed === "object" ? (parsed as { tasks?: unknown }).tasks : undefined;
  const count = Array.isArray(tasks) ? tasks.length : 0;
  const mode = offline ? "schema checks only (--offline)" : "schema and clone checks";
  console.log(`task-set-verify: ${count} task(s), ${errors.length} failure(s), ${mode}`);
  return errors.length === 0 ? 0 : 1;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(`task-set-verify: ${e instanceof Error ? e.message : String(e)}`);
    process.exitCode = 1;
  }
}
