/**
 * Seeded Dev/Test split of the Task_Set (task 22.3; Requirements 19.5, 38.6;
 * design "Dev/Test split and held-out storage").
 *
 * The draw is made within each Language_Pair. For a pair with n tasks the
 * Test_Split takes floor(n / 2) of them and the Dev_Split the rest. Which
 * tasks go to the Test_Split is a seeded Fisher-Yates shuffle of the pair's
 * task ids (sorted first, so file order does not matter), using the project
 * splitmix64 PRNG with one derived stream per pair. The same seed and the
 * same task ids always give the same assignment.
 *
 * Why floor(n / 2) meets the constraints: every pair has at least
 * MIN_TASKS_PER_PAIR = 5 tasks, so each pair puts at least 2 tasks in each
 * split, and floor(n / 2) / n lies in [2/5, 1/2] for n >= 5, so the whole
 * Test_Split holds between 40% and 50% of the tasks.
 */
import { Prng } from "../engine/prng.js";
import { type BenchmarkTask, P0_PAIRS, type PairName, type SplitName, type TaskSetError } from "./task-set.js";

/** Fewest tasks of one pair in each split (Requirement 38.6). */
export const MIN_TASKS_PER_PAIR_PER_SPLIT = 2;
/** Test_Split share bounds, inclusive (Requirement 38.6). */
export const TEST_SHARE_MIN = 0.4;
export const TEST_SHARE_MAX = 0.5;

/** The minimum fields the draw reads. */
export type SplitInput = Pick<BenchmarkTask, "id" | "pair">;

/** Stream key of a pair: its index in P0_PAIRS, so adding or cutting another pair does not move this one's draw. */
function pairKey(pair: PairName): number {
  const i = (P0_PAIRS as readonly string[]).indexOf(pair);
  if (i < 0) throw new RangeError(`assignSplit: unknown pair ${pair}`);
  return i;
}

/**
 * Assigns every task to "dev" or "test". Pure: returns a new map from task id
 * to split and reads nothing but its arguments. Throws when the seed is not a
 * non-negative safe integer, when an id repeats, or when a pair has too few
 * tasks to put 2 in each split.
 */
export function assignSplit(tasks: readonly SplitInput[], seed: number): Map<string, SplitName> {
  if (!Number.isSafeInteger(seed) || seed < 0) throw new RangeError(`assignSplit: seed must be a non-negative safe integer, got ${seed}`);
  const byPair = new Map<PairName, string[]>();
  const seen = new Set<string>();
  for (const t of tasks) {
    if (seen.has(t.id)) throw new RangeError(`assignSplit: task id ${t.id} appears twice`);
    seen.add(t.id);
    pairKey(t.pair);
    byPair.set(t.pair, [...(byPair.get(t.pair) ?? []), t.id]);
  }

  const root = new Prng(seed);
  const out = new Map<string, SplitName>();
  for (const [pair, ids] of byPair) {
    const n = ids.length;
    const testCount = Math.floor(n / 2);
    if (testCount < MIN_TASKS_PER_PAIR_PER_SPLIT) {
      throw new RangeError(`assignSplit: pair ${pair} has ${n} tasks; it needs at least ${2 * MIN_TASKS_PER_PAIR_PER_SPLIT}`);
    }
    const order = [...ids].sort();
    const rng = root.derive(pairKey(pair));
    for (let i = n - 1; i > 0; i--) {
      const j = rng.intIn(0, i);
      [order[i], order[j]] = [order[j], order[i]];
    }
    order.forEach((id, i) => out.set(id, i < testCount ? "test" : "dev"));
  }
  return out;
}

/** Dev and Test counts of one pair. */
export interface PairSplitCounts {
  pair: PairName;
  dev: number;
  test: number;
}

/** Per-pair Dev/Test counts, in P0_PAIRS order, for the pairs present. */
export function splitCounts(tasks: readonly (SplitInput & { split?: SplitName })[]): PairSplitCounts[] {
  return P0_PAIRS.filter((p) => tasks.some((t) => t.pair === p)).map((pair) => {
    const ofPair = tasks.filter((t) => t.pair === pair);
    return { pair, dev: ofPair.filter((t) => t.split === "dev").length, test: ofPair.filter((t) => t.split === "test").length };
  });
}

/**
 * Checks the split constraints of Requirement 38.6 on tasks that carry a
 * split: the recorded assignment equals the seeded draw, the Test_Split
 * holds 40% to 50% of the tasks, and each pair has at least 2 tasks in each
 * split. Returns one error per broken constraint; empty when all hold.
 */
export function checkSplit(tasks: readonly (SplitInput & { split?: SplitName })[], seed: number): TaskSetError[] {
  const errors: TaskSetError[] = [];
  let expected: Map<string, SplitName>;
  try {
    expected = assignSplit(tasks, seed);
  } catch (e) {
    return [{ taskId: null, check: "split", message: e instanceof Error ? e.message : String(e) }];
  }
  for (const t of tasks) {
    if (t.split !== expected.get(t.id)) {
      errors.push({ taskId: t.id, check: "split", message: `split is ${JSON.stringify(t.split)}; the seeded draw with seed ${seed} gives "${expected.get(t.id)}"` });
    }
  }
  const total = tasks.length;
  const test = tasks.filter((t) => t.split === "test").length;
  if (total > 0 && (test / total < TEST_SHARE_MIN || test / total > TEST_SHARE_MAX)) {
    errors.push({ taskId: null, check: "split", message: `Test_Split holds ${test} of ${total} tasks; it needs 40% to 50%` });
  }
  for (const c of splitCounts(tasks)) {
    if (c.dev < MIN_TASKS_PER_PAIR_PER_SPLIT || c.test < MIN_TASKS_PER_PAIR_PER_SPLIT) {
      errors.push({ taskId: null, check: "split", message: `pair ${c.pair} has ${c.dev} dev and ${c.test} test tasks; each split needs at least ${MIN_TASKS_PER_PAIR_PER_SPLIT}` });
    }
  }
  return errors;
}
