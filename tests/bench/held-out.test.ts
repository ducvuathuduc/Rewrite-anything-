/**
 * Held_Out_Trace digest, manifest and acceptance logic (task 22.5;
 * Requirements 19.4, 19.6, 38.8). Uses a temp bench home; no real Task_Set ids.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  type BenchPaths,
  type RecordingFacts,
  type TraceFacts,
  HELD_OUT_SEED,
  TOOLKIT_ARM_FUZZ_SEEDS,
  acceptanceProblems,
  benchHome,
  benchPaths,
  buildManifest,
  fileDigest,
  heldOutSeedProblem,
  parseManifest,
  printManifest,
  privateLocationProblems,
  traceFile,
  verifyManifest,
} from "../../src/bench/held-out.js";
import { int } from "../../src/engine/canonical.js";
import { DEFAULT_SEED } from "../../src/engine/pinned-env.js";
import { printTrace } from "../../src/engine/trace-codec.js";
import type { PinnedEnv, TraceEntry } from "../../src/engine/types.js";

let home: string;
let paths: BenchPaths;

beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "twinport-held-out-"));
  paths = benchPaths(home);
  mkdirSync(paths.traces, { recursive: true });
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

const ENV: PinnedEnv = { instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: HELD_OUT_SEED, vars: {}, defaults: [] };

function traceText(seed: number, n = 2): string {
  const entries: TraceEntry[] = [];
  for (let i = 0; i < n; i++) {
    entries.push({ origin: i === 0 ? "real" : "generated", zone: "UTC", locale: "en-US", args: [int(i)], obs: { kind: "return", value: int(i * 2), stdout: "", mutated: [] } });
  }
  return printTrace({ commit: "a".repeat(40), unit: "src/x.fx#double", env: { ...ENV, seed }, seed, toolchain: { name: "fixsrc", version: "1.0.0" } }, entries, { keyValues: [] });
}

function writeTrace(id: string, text: string): string {
  writeFileSync(traceFile(paths, id), text);
  return fileDigest(text);
}

describe("held-out seed", () => {
  it("is not a Toolkit_Arm Fuzzer seed", () => {
    expect(TOOLKIT_ARM_FUZZ_SEEDS).toContain(DEFAULT_SEED);
    expect(heldOutSeedProblem(HELD_OUT_SEED)).toBeUndefined();
  });

  it("rejects a seed the arm uses and an out-of-range seed", () => {
    expect(heldOutSeedProblem(1)).toMatch(/equals a Toolkit_Arm Fuzzer seed/);
    expect(heldOutSeedProblem(42, [42, 7])).toMatch(/equals a Toolkit_Arm Fuzzer seed \(42, 7\)/);
    expect(heldOutSeedProblem(-1)).toMatch(/not an integer/);
    expect(heldOutSeedProblem(2 ** 32)).toMatch(/not an integer/);
  });
});

describe("private storage layout", () => {
  it("uses TWINPORT_BENCH_HOME, else LOCALAPPDATA/twinport-bench", () => {
    expect(benchHome({ TWINPORT_BENCH_HOME: home })).toBe(home);
    expect(benchHome({ LOCALAPPDATA: join(home, "local") })).toBe(join(home, "local", "twinport-bench"));
    expect(paths.traces).toBe(join(home, "private", "traces"));
    expect(paths.testSplit).toBe(join(home, "private", "test-split"));
  });

  it("rejects a private directory inside or around the repository or a snapshot", () => {
    const repo = join(home, "repo");
    expect(privateLocationProblems(join(home, "private"), [{ label: "repository", path: repo }])).toEqual([]);
    expect(privateLocationProblems(join(repo, "private"), [{ label: "repository", path: repo }])[0]).toMatch(/inside the repository/);
    expect(privateLocationProblems(home, [{ label: "task checkout", path: join(home, "snap") }])[0]).toMatch(/task checkout .* is inside the private directory/);
  });

  it("refuses task ids that are not file-name safe", () => {
    expect(() => traceFile(paths, "../x")).toThrow(/file-name-safe/);
  });
});

describe("manifest", () => {
  it("round-trips and holds only ids, digests and missing marks", () => {
    const m = buildManifest(["task-a", "task-b"], new Map([["task-a", "f".repeat(64)]]));
    const back = parseManifest(printManifest(m));
    expect(back.seed).toBe(HELD_OUT_SEED);
    expect(back.tasks).toEqual([{ id: "task-a", digest: "f".repeat(64) }, { id: "task-b", status: "missing" }]);
    for (const t of JSON.parse(printManifest(m)).tasks) expect(Object.keys(t).sort()).toEqual("digest" in t ? ["digest", "id"] : ["id", "status"]);
  });

  it("rejects extra fields, bad digests and duplicate ids", () => {
    const base = { version: 1, about: "", seed: 7 };
    expect(() => parseManifest(JSON.stringify({ ...base, tasks: [{ id: "a", digest: "f".repeat(64), path: "x" }] }))).toThrow(/must be/);
    expect(() => parseManifest(JSON.stringify({ ...base, tasks: [{ id: "a", digest: "abc" }] }))).toThrow(/must be/);
    expect(() => parseManifest(JSON.stringify({ ...base, tasks: [{ id: "a", status: "missing" }, { id: "a", status: "missing" }] }))).toThrow(/twice/);
  });
});

describe("verifyManifest", () => {
  it("verifies matching traces and lists missing tasks", () => {
    const d = writeTrace("task-a", traceText(HELD_OUT_SEED));
    const m = buildManifest(["task-a", "task-b"], new Map([["task-a", d]]));
    const r = verifyManifest(m, paths, ["task-a", "task-b"]);
    expect(r).toEqual({ verified: ["task-a"], missing: ["task-b"], problems: [] });
  });

  it("reports a changed trace, a missing file, a seed mismatch and an id set mismatch", () => {
    const d = writeTrace("task-a", traceText(HELD_OUT_SEED));
    writeTrace("task-a", traceText(HELD_OUT_SEED, 3));
    const other = writeTrace("task-c", traceText(99));
    const m = buildManifest(["task-a", "task-b", "task-c"], new Map([["task-a", d], ["task-b", "0".repeat(64)], ["task-c", other]]));
    const r = verifyManifest(m, paths, ["task-a", "task-b", "task-d"]);
    expect(r.verified).toEqual([]);
    const byId = Object.fromEntries(r.problems.map((p) => [p.id, p.problem]));
    expect(byId["task-a"]).toMatch(/differs from the manifest digest/);
    expect(byId["task-b"]).toBe("private trace file not found");
    expect(byId["task-c"]).toMatch(/in the manifest but not in the Task_Set|seed 99 differs/);
    expect(byId["task-d"]).toBe("in the Task_Set but not in the manifest");
    expect(r.problems.some((p) => p.id === "task-c" && /seed 99 differs/.test(p.problem))).toBe(true);
  });

  it("reports a manifest seed equal to an arm seed", () => {
    const r = verifyManifest(buildManifest([], new Map(), 1), paths);
    expect(r.problems[0].problem).toMatch(/equals a Toolkit_Arm Fuzzer seed/);
  });
});

describe("acceptanceProblems", () => {
  const ok: RecordingFacts = { status: "recorded", digest: "d1", text: "t" };
  const facts: TraceFacts = { real: 1, generated: 50, uncoveredEdgeParams: [], combosWithoutObservation: [], throws: 0, errorPath: false, nondeterminism: 0 };

  it("accepts two equal recordings that meet Requirement 19.6", () => {
    expect(acceptanceProblems(ok, { ...ok }, facts)).toEqual([]);
  });

  it("rejects a failed recording, unequal digests and missing coverage", () => {
    expect(acceptanceProblems({ status: "nondeterminism", message: "differ" }, ok, undefined)).toEqual(["first recording: nondeterminism: differ"]);
    expect(acceptanceProblems(ok, { ...ok, digest: "d2" }, facts)[0]).toMatch(/different digests/);
    const bad = acceptanceProblems(ok, ok, {
      ...facts,
      real: 0,
      generated: 49,
      uncoveredEdgeParams: ["x"],
      combosWithoutObservation: ["America/New_York / en-US"],
      errorPath: true,
      nondeterminism: 1,
    });
    expect(bad).toHaveLength(6);
    expect(bad.join("\n")).toMatch(/Nondeterminism_Signal/);
    expect(bad.join("\n")).toMatch(/no Real_Input/);
    expect(bad.join("\n")).toMatch(/49 Generated_Inputs/);
    expect(bad.join("\n")).toMatch(/no throw Observation/);
  });
});
