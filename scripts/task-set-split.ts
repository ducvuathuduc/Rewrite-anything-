/**
 * Applies the seeded Dev/Test split to the Task_Set file (task 22.3;
 * Requirements 19.5, 38.6).
 *
 * Reads bench/task-set.json, draws the split with src/bench/split.ts, and
 * writes a top-level "seed" and "splitAbout" after "pairs" and a "split"
 * field after each task's "pair" line. It edits lines instead of
 * re-serialising, so the file's hand formatting stays as it is. Refuses when
 * the file already has a seed: the assignment is made once, before the first
 * Iteration run, and is never redrawn.
 *
 * Usage (from the repo root):
 *   npm run build:scripts && node dist-scripts/scripts/task-set-split.js [--seed N] [bench/task-set.json]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assignSplit, splitCounts } from "../src/bench/split.js";
import { formatError, validateTaskSet } from "../src/bench/task-set.js";

/** The fixed split seed recorded in bench/task-set.json (chosen once on 9 Dec 2026). */
export const SPLIT_SEED = 20261209;

const SPLIT_ABOUT =
  "Dev/Test split (task 22.3; Requirement 38.6). Seed " +
  "SEED fixed once and never redrawn. Per Language_Pair, the task ids are sorted, shuffled by Fisher-Yates with the splitmix64 PRNG " +
  "(src/engine/prng.ts, stream Prng(seed).derive(index of the pair in P0_PAIRS)), and the first floor(n/2) go to the Test_Split, the rest to the Dev_Split " +
  "(src/bench/split.ts). Applied by scripts/task-set-split.ts; checked by scripts/task-set-verify.ts. This assignment was committed before any Iteration 1 run.";

export function main(argv: string[]): number {
  let seed = SPLIT_SEED;
  const paths: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--seed") seed = Number(argv[++i]);
    else paths.push(argv[i]);
  }
  const file = resolve(paths[0] ?? "bench/task-set.json");
  const text = readFileSync(file, "utf8");
  const parsed = JSON.parse(text.replace(/^\uFEFF/, "")) as { seed?: unknown };
  if (parsed.seed !== undefined) {
    console.error(`task-set-split: ${file} already has seed ${String(parsed.seed)}; the split is never redrawn`);
    return 1;
  }
  const result = validateTaskSet(parsed);
  if (!result.ok || !result.taskSet) {
    for (const e of result.errors) console.error(`FAIL ${formatError(e)}`);
    return 1;
  }
  const assignment = assignSplit(result.taskSet.tasks, seed);

  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const out: string[] = [];
  let currentId: string | null = null;
  let seedWritten = false;
  let written = 0;
  for (const line of text.split(/\r?\n/)) {
    out.push(line);
    const id = /^\s*"id":\s*"([^"]+)",\s*$/.exec(line);
    if (id) currentId = id[1];
    if (!seedWritten && /^ {2}"pairs":/.test(line)) {
      out.push(`  "seed": ${seed},`, `  "splitAbout": ${JSON.stringify(SPLIT_ABOUT.replace("SEED", String(seed)))},`);
      seedWritten = true;
    }
    const pair = /^(\s*)"pair":\s*"[^"]+",\s*$/.exec(line);
    if (pair && currentId !== null) {
      const split = assignment.get(currentId);
      if (split === undefined) throw new Error(`task-set-split: no split drawn for ${currentId}`);
      out.push(`${pair[1]}"split": "${split}",`);
      currentId = null;
      written++;
    }
  }
  if (!seedWritten || written !== assignment.size) {
    console.error(`task-set-split: could not place the fields (seed placed: ${seedWritten}, splits ${written} of ${assignment.size})`);
    return 1;
  }
  writeFileSync(file, out.join(eol));
  for (const c of splitCounts(result.taskSet.tasks.map((t) => ({ ...t, split: assignment.get(t.id) })))) {
    console.log(`task-set-split: ${c.pair} dev ${c.dev} test ${c.test}`);
  }
  return 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === resolve(process.argv[1]).toLowerCase()) {
  process.exitCode = main(process.argv.slice(2));
}
