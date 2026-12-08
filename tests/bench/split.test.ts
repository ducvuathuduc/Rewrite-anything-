import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  MIN_TASKS_PER_PAIR_PER_SPLIT,
  TEST_SHARE_MAX,
  TEST_SHARE_MIN,
  assignSplit,
  checkSplit,
  splitCounts,
  type SplitInput,
} from "../../src/bench/split.js";
import { P0_PAIRS, type PairName, type SplitName } from "../../src/bench/task-set.js";
import { SPLIT_SEED, main } from "../../scripts/task-set-split.js";

// Task 22.4: tests for the seeded Dev/Test split (Requirement 38.6).

type SplitTask = SplitInput & { split?: SplitName };

/** n tasks for each listed pair, ids `<pair>-<i>`. */
function makeTasks(counts: Partial<Record<PairName, number>>): SplitInput[] {
  const out: SplitInput[] = [];
  for (const pair of P0_PAIRS) {
    for (let i = 0; i < (counts[pair] ?? 0); i++) out.push({ id: `${pair.replace("->", "-")}-${i}`, pair });
  }
  return out;
}

function applySplit(tasks: readonly SplitInput[], seed: number): SplitTask[] {
  const a = assignSplit(tasks, seed);
  return tasks.map((t) => ({ ...t, split: a.get(t.id) }));
}

const SIX_EACH = makeTasks({ "typescript->go": 6, "python->go": 6, "javascript->typescript": 6, "python->typescript": 6 });

describe("assignSplit", () => {
  it("is deterministic for the same seed and independent of input order", () => {
    const a = assignSplit(SIX_EACH, 42);
    const b = assignSplit(SIX_EACH, 42);
    const c = assignSplit([...SIX_EACH].reverse(), 42);
    expect([...a.entries()].sort()).toEqual([...b.entries()].sort());
    expect([...c.entries()].sort()).toEqual([...a.entries()].sort());
    expect(a.size).toBe(SIX_EACH.length);
  });

  it("gives a different assignment for some other seed", () => {
    const base = assignSplit(SIX_EACH, 0);
    const differs = Array.from({ length: 20 }, (_, i) => i + 1).some((seed) => {
      const other = assignSplit(SIX_EACH, seed);
      return SIX_EACH.some((t) => other.get(t.id) !== base.get(t.id));
    });
    expect(differs).toBe(true);
  });

  it("puts floor(n/2) of each pair in the Test_Split (40% to 50% per pair)", () => {
    const tasks = makeTasks({ "typescript->go": 5, "python->go": 7, "javascript->typescript": 8, "python->typescript": 11 });
    const counts = splitCounts(applySplit(tasks, 7));
    expect(counts).toEqual([
      { pair: "typescript->go", dev: 3, test: 2 },
      { pair: "python->go", dev: 4, test: 3 },
      { pair: "javascript->typescript", dev: 4, test: 4 },
      { pair: "python->typescript", dev: 6, test: 5 },
    ]);
    for (const c of counts) {
      const share = c.test / (c.dev + c.test);
      expect(share).toBeGreaterThanOrEqual(TEST_SHARE_MIN);
      expect(share).toBeLessThanOrEqual(TEST_SHARE_MAX);
    }
  });

  it("throws on a pair too small for 2 per split, a repeated id, an unknown pair or a bad seed", () => {
    expect(() => assignSplit(makeTasks({ "python->go": 3 }), 1)).toThrow(/needs at least 4/);
    expect(() => assignSplit([...makeTasks({ "python->go": 5 }), { id: "python-go-0", pair: "python->go" }], 1)).toThrow(/appears twice/);
    expect(() => assignSplit([{ id: "x", pair: "rust->go" as PairName }], 1)).toThrow(/unknown pair/);
    expect(() => assignSplit(SIX_EACH, -1)).toThrow(/seed/);
    expect(() => assignSplit(SIX_EACH, 1.5)).toThrow(/seed/);
  });
});

describe("splitCounts", () => {
  it("lists only present pairs, in P0_PAIRS order", () => {
    const tasks: SplitTask[] = [
      { id: "a", pair: "python->typescript", split: "test" },
      { id: "b", pair: "typescript->go", split: "dev" },
      { id: "c", pair: "python->typescript", split: "dev" },
    ];
    expect(splitCounts(tasks)).toEqual([
      { pair: "typescript->go", dev: 1, test: 0 },
      { pair: "python->typescript", dev: 1, test: 1 },
    ]);
  });
});

describe("checkSplit", () => {
  const seed = 99;
  const good = applySplit(SIX_EACH, seed);

  it("accepts the seeded draw", () => {
    expect(checkSplit(good, seed)).toEqual([]);
  });

  it("flags a tampered task and a different seed", () => {
    const i = good.findIndex((t) => t.split === "dev");
    const tampered = good.map((t, k) => (k === i ? { ...t, split: "test" as const } : t));
    const errors = checkSplit(tampered, seed);
    expect(errors.some((e) => e.taskId === good[i].id && e.check === "split")).toBe(true);
    // A missing split is also a mismatch.
    const missing = good.map((t, k) => (k === i ? { id: t.id, pair: t.pair } : t));
    expect(checkSplit(missing, seed).some((e) => e.taskId === good[i].id)).toBe(true);
  });

  it("flags a Test_Split share outside 40% to 50%", () => {
    // Move one dev task of each pair into test: 3 + 1 test per pair, 16 of 24 = 67%.
    const moved = new Map<PairName, number>();
    const skewed = good.map((t) => {
      if (t.split !== "dev") return t;
      const n = moved.get(t.pair) ?? 0;
      if (n >= 1) return t;
      moved.set(t.pair, n + 1);
      return { ...t, split: "test" as const };
    });
    expect(skewed.filter((t) => t.split === "test").length).toBe(16);
    const errors = checkSplit(skewed, seed);
    expect(errors.some((e) => e.taskId === null && /Test_Split holds 16 of 24 tasks; it needs 40% to 50%/.test(e.message))).toBe(true);
  });

  it("flags a pair with fewer than 2 tasks in a split", () => {
    const allDev = good.map((t) => (t.pair === "python->go" ? { ...t, split: "dev" as const } : t));
    const errors = checkSplit(allDev, seed);
    expect(errors.some((e) => e.taskId === null && /pair python->go has 6 dev and 0 test tasks/.test(e.message))).toBe(true);
  });

  it("returns one error instead of throwing when the draw is impossible", () => {
    const errors = checkSplit(makeTasks({ "python->go": 3 }).map((t) => ({ ...t, split: "dev" as const })), seed);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatchObject({ taskId: null, check: "split" });
  });
});

describe("committed bench/task-set.json", () => {
  const file = join(process.cwd(), "bench", "task-set.json");
  const data = JSON.parse(readFileSync(file, "utf8").replace(/^\uFEFF/, "")) as { seed: number; tasks: SplitTask[] };

  it("records seed 20261209 and passes checkSplit", () => {
    expect(data.seed).toBe(20261209);
    expect(SPLIT_SEED).toBe(data.seed);
    expect(checkSplit(data.tasks, data.seed)).toEqual([]);
  });

  it("reproduces every recorded split from the seed", () => {
    const a = assignSplit(data.tasks, data.seed);
    for (const t of data.tasks) expect({ id: t.id, split: a.get(t.id) }).toEqual({ id: t.id, split: t.split });
    const test = data.tasks.filter((t) => t.split === "test").length;
    expect(test / data.tasks.length).toBeGreaterThanOrEqual(TEST_SHARE_MIN);
    expect(test / data.tasks.length).toBeLessThanOrEqual(TEST_SHARE_MAX);
    for (const c of splitCounts(data.tasks)) {
      expect(c.dev).toBeGreaterThanOrEqual(MIN_TASKS_PER_PAIR_PER_SPLIT);
      expect(c.test).toBeGreaterThanOrEqual(MIN_TASKS_PER_PAIR_PER_SPLIT);
    }
  });
});

describe("scripts/task-set-split.ts", () => {
  let dir: string | null = null;
  afterEach(() => {
    vi.restoreAllMocks();
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = null;
  });

  it("refuses and leaves the file unchanged when a seed already exists", () => {
    dir = mkdtempSync(join(tmpdir(), "split-test-"));
    const copy = join(dir, "task-set.json");
    copyFileSync(join(process.cwd(), "bench", "task-set.json"), copy);
    const before = readFileSync(copy, "utf8");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(main([copy])).toBe(1);
    expect(err.mock.calls.some((c) => /already has seed 20261209; the split is never redrawn/.test(String(c[0])))).toBe(true);
    expect(readFileSync(copy, "utf8")).toBe(before);
  });

  it("writes the seed and the same splits into a copy with them removed", () => {
    dir = mkdtempSync(join(tmpdir(), "split-test-"));
    const copy = join(dir, "task-set.json");
    const original = readFileSync(join(process.cwd(), "bench", "task-set.json"), "utf8");
    const stripped = original
      .split(/\r?\n/)
      .filter((l) => !/^ {2}"(seed|splitAbout)":/.test(l) && !/^\s*"split":\s*"(dev|test)",\s*$/.test(l))
      .join(original.includes("\r\n") ? "\r\n" : "\n");
    writeFileSync(copy, stripped);
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(main([copy])).toBe(0);
    expect(readFileSync(copy, "utf8")).toBe(original);
  });
});

describe("property: ratio and minimum constraints", () => {
  const countsArb = fc
    .record({
      "typescript->go": fc.option(fc.integer({ min: 5, max: 30 }), { nil: undefined }),
      "python->go": fc.option(fc.integer({ min: 5, max: 30 }), { nil: undefined }),
      "javascript->typescript": fc.option(fc.integer({ min: 5, max: 30 }), { nil: undefined }),
      "python->typescript": fc.option(fc.integer({ min: 5, max: 30 }), { nil: undefined }),
    })
    .filter((c) => Object.values(c).some((n) => n !== undefined));

  it("holds for random task lists and seeds", () => {
    // **Validates: Requirements 38.6**
    fc.assert(
      fc.property(countsArb, fc.integer({ min: 0, max: Number.MAX_SAFE_INTEGER }), fc.boolean(), (counts, seed, reverse) => {
        const base = makeTasks(counts);
        const tasks = reverse ? [...base].reverse() : base;
        const applied = applySplit(tasks, seed);
        expect(applied.every((t) => t.split === "dev" || t.split === "test")).toBe(true);
        const test = applied.filter((t) => t.split === "test").length;
        expect(test / applied.length).toBeGreaterThanOrEqual(TEST_SHARE_MIN);
        expect(test / applied.length).toBeLessThanOrEqual(TEST_SHARE_MAX);
        for (const c of splitCounts(applied)) {
          const share = c.test / (c.dev + c.test);
          expect(share).toBeGreaterThanOrEqual(TEST_SHARE_MIN);
          expect(share).toBeLessThanOrEqual(TEST_SHARE_MAX);
          expect(c.dev).toBeGreaterThanOrEqual(MIN_TASKS_PER_PAIR_PER_SPLIT);
          expect(c.test).toBeGreaterThanOrEqual(MIN_TASKS_PER_PAIR_PER_SPLIT);
        }
        expect(checkSplit(applied, seed)).toEqual([]);
      }),
      { numRuns: 200 },
    );
  });
});
