import { describe, expect, it } from "vitest";
import { checkChangedPaths, awaitChange } from "../../src/bench/change-handoff.js";
import { runLoop, type LoopDeps } from "../../src/bench/loop.js";

// Task 25.3: the Improvement_Loop state machine with a fake harness and clock (Requirements 38.3, 38.7, 38.8, 38.12).

function fake(over: Partial<LoopDeps> & { perIteration?: number; startLog?: { iteration: number; taskSetDigest: string }[] } = {}) {
  let clock = Date.parse("2026-12-09T10:00:00Z");
  let started = 0;
  const log = [...(over.startLog ?? [])];
  const calls: string[] = [];
  const deps: LoopDeps = {
    now: () => new Date(clock),
    deadline: new Date("2026-12-09T16:30:00Z"),
    runCap: 400,
    startedRuns: () => started,
    taskSetDigest: () => "d1",
    logged: () => log,
    benchmark: async (n, arms) => {
      calls.push(`bench ${n} ${arms.join("+")}`);
      started += (over.perIteration ?? 10) * arms.length;
      clock += 60 * 60_000;
      return { finished: true };
    },
    analyze: async (n) => {
      calls.push(`analyze ${n}`);
      return { findings: `docs/evidence/loop/findings-${n}.json`, paths: [`docs/evidence/loop/findings-${n}.json`] };
    },
    change: async (n) => {
      calls.push(`change ${n}`);
      return { iteration: n, commits: ["a".repeat(40)], summary: "edited a skill" };
    },
    record: (e) => {
      calls.push(`record ${e.iteration} ${e.status}${e.reason ? ` ${e.reason}` : ""}`);
      log.push({ iteration: e.iteration, taskSetDigest: "d1" });
    },
    ...over,
  };
  return { deps, calls, setClock: (t: string) => { clock = Date.parse(t); }, bump: (n: number) => { started += n; } };
}

describe("runLoop", () => {
  it("runs benchmark, analysis and change in order, both arms in Iteration 1 and the Toolkit_Arm after", async () => {
    const f = fake({ maxIterations: 2 });
    const r = await runLoop(f.deps);
    expect(r).toEqual({ ran: [1, 2], stopped: "max iterations" });
    expect(f.calls).toEqual([
      "bench 1 baseline+toolkit", "analyze 1", "change 1", "record 1 completed",
      "bench 2 toolkit", "analyze 2", "change 2", "record 2 completed",
    ]);
  });

  it("resumes at the Iteration after the last logged one", async () => {
    const f = fake({ maxIterations: 1, startLog: [{ iteration: 1, taskSetDigest: "d1" }, { iteration: 2, taskSetDigest: "d1" }] });
    await runLoop(f.deps);
    expect(f.calls[0]).toBe("bench 3 toolkit");
  });

  it("stops at the deadline: no new Iteration, and an Iteration whose benchmark finished is completed", async () => {
    const f = fake();
    f.deps.deadline = new Date("2026-12-09T11:30:00Z");
    const r = await runLoop(f.deps);
    expect(r.stopped).toBe("deadline");
    expect(f.calls).toEqual(["bench 1 baseline+toolkit", "analyze 1", "change 1", "record 1 completed", "bench 2 toolkit", "record 2 completed"]);
  });

  it("stops at the Run-count cap and logs an unfinished benchmark step as incomplete", async () => {
    const f = fake({ runCap: 25 });
    const bench = f.deps.benchmark;
    f.deps.benchmark = async (n, arms) => (n === 2 ? (f.calls.push(`bench ${n}`), { finished: false, reason: "run-count cap" }) : bench(n, arms));
    const r = await runLoop(f.deps);
    expect(r.stopped).toBe("benchmark incomplete");
    expect(f.calls.slice(-2)).toEqual(["bench 2", "record 2 incomplete run-count cap"]);
    const capped = fake({ runCap: 20 });
    expect((await runLoop(capped.deps)).stopped).toBe("run-count cap");
    expect(capped.calls).toEqual(["bench 1 baseline+toolkit", "record 1 completed"]);
  });

  it("stops with Task_Set changed when the digest differs from Iteration 1", async () => {
    const f = fake({ startLog: [{ iteration: 1, taskSetDigest: "old" }] });
    const r = await runLoop(f.deps);
    expect(r.stopped).toBe("Task_Set changed");
    expect(f.calls).toEqual(["record 2 incomplete Task_Set changed"]);
  });
});

describe("change handoff", () => {
  it("accepts only allowed paths and refuses forbidden ones", () => {
    expect(checkChangedPaths(["templates/skills/port.md", "src/adapters/lang/go.ts", "src/engine/fuzzer.ts"], [])).toEqual([]);
    expect(checkChangedPaths(["README.md", "src/engine/differ.ts", "bench/task-set.json"], [])).toEqual(["README.md", "src/engine/differ.ts", "bench/task-set.json"]);
    expect(checkChangedPaths(["src/bench/private-copy/x.json"], ["src/bench/private-copy/"])).toEqual(["src/bench/private-copy/x.json"]);
  });

  it("returns no change: timeout when no change-done file arrives", async () => {
    let t = 0;
    const done = await awaitChange("does-not-exist", 3, 100, 1, () => (t += 60));
    expect(done).toEqual({ iteration: 3, commits: [], summary: "no change: timeout" });
  });
});
