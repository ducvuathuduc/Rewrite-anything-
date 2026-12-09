/**
 * Held_Out_Trace storage, acceptance and manifest (task 22.5; Requirements
 * 19.4, 19.6, 19.7, 38.8; design "Dev/Test split and held-out storage").
 *
 * Held-out seed: 7. It is the Fuzzer seed and the Pinned_Environment seed of
 * every Held_Out_Trace. The Toolkit_Arm's Fuzzer seeds are the run
 * configuration default (`DEFAULT_SEED` = 1 in src/engine/pinned-env.ts,
 * which `fuzzSeed` falls back to in src/engine/run-config.ts) and the seed the
 * shipped Skill, Subagent and plugin templates pass to the `fuzz` tool (1).
 * `heldOutSeedProblem` rejects a held-out seed equal to any of them
 * (Requirement 19.4); the harness passes the arm's configured seeds to it.
 *
 * Private storage lives outside the repository, outside every task snapshot
 * and outside every path given to the Improvement_Loop's analysis and change
 * steps (Requirement 38.8):
 *
 *   %LOCALAPPDATA%\twinport-bench\
 *     cache\<repo>-<commit>\       pinned upstream checkouts (read only)
 *     private\
 *       vault\<task id>.trace.enc  Held_Out_Traces sealed with AES-256-GCM
 *                                  (src/bench/held-out-vault.ts, task 23.4)
 *       traces\<task id>.trace     plaintext Held_Out_Traces before sealing;
 *                                  empty after scripts/held-out-seal.ts
 *       inputs\<task id>.fixture.jsonl     Real_Inputs copied from upstream tests
 *                                          when the adapter cannot harvest them
 *       inputs\<task id>.provenance.json   upstream file and lines of those inputs
 *       runs\                      Recorder sandboxes and Audit_Logs
 *       test-split\                Test_Split Divergences, Parity_Reports, final ports
 *       record-log.json            per-task counts of the last recording
 *
 * `TWINPORT_BENCH_HOME` replaces `%LOCALAPPDATA%\twinport-bench` (tests).
 *
 * The committed manifest (`bench/held-out-manifest.json`) holds the seed and,
 * per task, the task id and the SHA-256 of the trace file bytes, or
 * `"status": "missing"` with no digest. No inputs and no paths.
 *
 * Language-neutral by rule (Requirement 2.2), and free of Task_Set ids, repo
 * URLs and source file names (Requirement 38.9).
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, relative, resolve } from "node:path";
import { DEFAULT_SEED, SEED_MAX } from "../engine/pinned-env.js";
import type { PinnedEnv } from "../engine/types.js";
import { parseTrace } from "../engine/trace-codec.js";

/** Seed of every Held_Out_Trace (Fuzzer and Pinned_Environment). */
export const HELD_OUT_SEED = 7;

/** Fuzzer seeds the Toolkit_Arm passes: the run configuration default and the template seed. */
export const TOOLKIT_ARM_FUZZ_SEEDS: readonly number[] = [DEFAULT_SEED, 1];

/** Random Fuzzer Cases per Held_Out_Trace, on top of the Edge_Set and tuple Cases. */
export const HELD_OUT_CASE_BUDGET = 60;

/** Requirement 19.6: Generated_Inputs per Held_Out_Trace, at least. */
export const MIN_GENERATED_INPUTS = 50;

/** Requirement 19.6: Real_Inputs per Held_Out_Trace, at least. */
export const MIN_REAL_INPUTS = 1;

/** Pinned_Environment of every Held_Out_Trace: two zones, so a port that ignores the local zone is caught. */
export const HELD_OUT_PINNED: Readonly<Omit<PinnedEnv, "defaults">> = Object.freeze({
  instant: "2026-01-15T12:00:00.000Z",
  zones: ["UTC", "America/New_York"],
  locales: ["en-US"],
  seed: HELD_OUT_SEED,
  vars: {},
});

export const MANIFEST_VERSION = 1;
export const DEFAULT_MANIFEST_PATH = "bench/held-out-manifest.json";

// ---------------------------------------------------------------------------
// Seed

/** Why a held-out seed is not acceptable, or undefined when it is (Requirement 19.4). */
export function heldOutSeedProblem(seed: number, armSeeds: readonly number[] = TOOLKIT_ARM_FUZZ_SEEDS): string | undefined {
  if (!Number.isInteger(seed) || seed < 0 || seed > SEED_MAX) return `held-out seed ${seed} is not an integer from 0 to ${SEED_MAX}`;
  if (armSeeds.includes(seed)) return `held-out seed ${seed} equals a Toolkit_Arm Fuzzer seed (${[...new Set(armSeeds)].join(", ")})`;
  return undefined;
}

// ---------------------------------------------------------------------------
// Private storage layout

export interface BenchPaths {
  /** `%LOCALAPPDATA%\twinport-bench` or `TWINPORT_BENCH_HOME`. */
  home: string;
  cache: string;
  private: string;
  traces: string;
  inputs: string;
  runs: string;
  testSplit: string;
  recordLog: string;
}

/** The bench home directory: TWINPORT_BENCH_HOME, else %LOCALAPPDATA%\twinport-bench, else ~/.local/share/twinport-bench. */
export function benchHome(env: NodeJS.ProcessEnv = process.env): string {
  const override = (env.TWINPORT_BENCH_HOME ?? "").trim();
  if (override !== "") return resolve(override);
  const local = (env.LOCALAPPDATA ?? "").trim();
  if (local !== "") return join(local, "twinport-bench");
  return join(homedir(), ".local", "share", "twinport-bench");
}

export function benchPaths(home: string = benchHome()): BenchPaths {
  const priv = join(home, "private");
  return {
    home,
    cache: join(home, "cache"),
    private: priv,
    traces: join(priv, "traces"),
    inputs: join(priv, "inputs"),
    runs: join(priv, "runs"),
    testSplit: join(priv, "test-split"),
    recordLog: join(priv, "record-log.json"),
  };
}

const TASK_ID = /^[a-z0-9][a-z0-9-]*$/;

function safeId(taskId: string): string {
  if (!TASK_ID.test(taskId)) throw new Error(`task id ${JSON.stringify(taskId)} is not a file-name-safe id`);
  return taskId;
}

export const traceFile = (paths: BenchPaths, taskId: string): string => join(paths.traces, `${safeId(taskId)}.trace`);
export const fixtureFile = (paths: BenchPaths, taskId: string): string => join(paths.inputs, `${safeId(taskId)}.fixture.jsonl`);
export const provenanceFile = (paths: BenchPaths, taskId: string): string => join(paths.inputs, `${safeId(taskId)}.provenance.json`);

/** True when `child` is `parent` or inside it (case-insensitive on Windows). */
export function isInside(parent: string, child: string): boolean {
  const norm = (p: string) => (process.platform === "win32" ? resolve(p).toLowerCase() : resolve(p));
  const rel = relative(norm(parent), norm(child));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/**
 * Problems with the private directory's location (Requirements 19.4, 38.8):
 * it must not be inside or contain the repository, the cache of task
 * checkouts, or any of the given paths (snapshots, analysis and change inputs).
 */
export function privateLocationProblems(privateDir: string, forbidden: readonly { label: string; path: string }[]): string[] {
  const out: string[] = [];
  for (const f of forbidden) {
    if (isInside(f.path, privateDir)) out.push(`private directory ${privateDir} is inside the ${f.label} ${f.path}`);
    else if (isInside(privateDir, f.path)) out.push(`the ${f.label} ${f.path} is inside the private directory ${privateDir}`);
  }
  return out;
}

// ---------------------------------------------------------------------------
// Acceptance of one recorded trace (Requirement 19.6)

export interface RecordingFacts {
  status: string;
  /** Recorder digest of the entry lines. */
  digest?: string;
  /** Full Trace_File text. */
  text?: string;
  message?: string;
}

export interface TraceFacts {
  real: number;
  generated: number;
  /**
   * Parameters whose Edge_Set has sendable Cases in the Fuzzer plan but none
   * of them recorded with an Observation (Requirement 19.6 coverage).
   */
  uncoveredEdgeParams: string[];
  /** (zone, locale) combinations of the Pinned_Environment with no Observation at all (the source cannot apply them). */
  combosWithoutObservation: string[];
  /** Throw Observations in the trace. */
  throws: number;
  /** The task carries the "error-path" tag (Requirement 19.3). */
  errorPath: boolean;
  /** Nondeterminism_Signals from the source scan or the Recorder. */
  nondeterminism: number;
}

/** Why a pair of recordings is not an acceptable Held_Out_Trace; empty when it is. */
export function acceptanceProblems(first: RecordingFacts, second: RecordingFacts, facts: TraceFacts | undefined): string[] {
  const out: string[] = [];
  for (const [n, r] of [
    ["first", first],
    ["second", second],
  ] as const) {
    if (r.status !== "recorded") out.push(`${n} recording: ${r.status}${r.message === undefined ? "" : `: ${r.message}`}`);
  }
  if (out.length > 0) return out;
  if (first.digest !== second.digest) out.push(`the two recordings have different digests (${first.digest} and ${second.digest})`);
  else if (first.text !== second.text) out.push("the two recordings have equal entry digests but different file text");
  if (facts === undefined) return out;
  if (facts.nondeterminism > 0) out.push(`${facts.nondeterminism} Nondeterminism_Signal(s) reported`);
  if (facts.real < MIN_REAL_INPUTS) out.push(`no Real_Input recorded (need at least ${MIN_REAL_INPUTS})`);
  if (facts.generated < MIN_GENERATED_INPUTS) out.push(`${facts.generated} Generated_Inputs recorded (need at least ${MIN_GENERATED_INPUTS})`);
  if (facts.uncoveredEdgeParams.length > 0) out.push(`no Edge_Set Case recorded for parameter(s) ${facts.uncoveredEdgeParams.join(", ")}`);
  if (facts.combosWithoutObservation.length > 0) out.push(`no Observation under ${facts.combosWithoutObservation.join(", ")}`);
  if (facts.errorPath && facts.throws === 0) out.push('tagged "error-path" but the trace has no throw Observation');
  return out;
}

// ---------------------------------------------------------------------------
// Manifest

export type ManifestEntry = { id: string; digest: string } | { id: string; status: "missing" };

export interface HeldOutManifest {
  version: number;
  about: string;
  seed: number;
  tasks: ManifestEntry[];
}

export const MANIFEST_ABOUT =
  "Held_Out_Trace manifest (task 22.5; Requirements 19.4, 19.6, 38.8). Per Task_Set task: the SHA-256 of its private " +
  "Held_Out_Trace file, or status missing when no acceptable trace was recorded. The traces, their Real_Inputs and the " +
  "Test_Split artefacts live outside the repository; this file holds no inputs and no paths. Seed: the Fuzzer and " +
  "Pinned_Environment seed of every trace, different from every Toolkit_Arm Fuzzer seed. Check with " +
  "`node dist-scripts/scripts/held-out-record.js --verify`.";

/** SHA-256 hex of a file's bytes. */
export function fileDigest(bytes: string | Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

/** A manifest with entries in the given task order. */
export function buildManifest(taskIds: readonly string[], digests: ReadonlyMap<string, string>, seed: number = HELD_OUT_SEED): HeldOutManifest {
  return {
    version: MANIFEST_VERSION,
    about: MANIFEST_ABOUT,
    seed,
    tasks: taskIds.map((id) => {
      const d = digests.get(id);
      return d === undefined ? { id, status: "missing" as const } : { id, digest: d };
    }),
  };
}

export function printManifest(m: HeldOutManifest): string {
  return `${JSON.stringify(m, null, 2)}\n`;
}

/** Parses and checks a manifest's shape; throws with the first problem. */
export function parseManifest(text: string): HeldOutManifest {
  const raw = JSON.parse(text.replace(/^\uFEFF/, "")) as unknown;
  const bad = (why: string): never => {
    throw new Error(`held-out manifest: ${why}`);
  };
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) bad("not a JSON object");
  const m = raw as Record<string, unknown>;
  if (m.version !== MANIFEST_VERSION) bad(`version must be ${MANIFEST_VERSION}`);
  if (typeof m.seed !== "number" || !Number.isInteger(m.seed)) bad("seed must be an integer");
  if (!Array.isArray(m.tasks)) bad("tasks must be a list");
  const seen = new Set<string>();
  const tasks: ManifestEntry[] = (m.tasks as unknown[]).map((t, i) => {
    if (t === null || typeof t !== "object") return bad(`tasks[${i}] is not an object`);
    const e = t as Record<string, unknown>;
    const keys = Object.keys(e).sort().join(",");
    if (typeof e.id !== "string" || !TASK_ID.test(e.id)) return bad(`tasks[${i}].id is not a task id`);
    if (seen.has(e.id)) return bad(`task ${e.id} is listed twice`);
    seen.add(e.id);
    if (keys === "digest,id" && typeof e.digest === "string" && /^[0-9a-f]{64}$/.test(e.digest)) return { id: e.id, digest: e.digest };
    if (keys === "id,status" && e.status === "missing") return { id: e.id, status: "missing" as const };
    return bad(`tasks[${i}] (${e.id}) must be {id, digest} with a 64-hex digest or {id, status: "missing"}`);
  });
  return { version: MANIFEST_VERSION, about: typeof m.about === "string" ? m.about : "", seed: m.seed as number, tasks };
}

export interface VerifyReport {
  /** Tasks whose private trace matches its digest and parses. */
  verified: string[];
  /** Tasks the manifest marks missing. */
  missing: string[];
  problems: { id: string; problem: string }[];
}

/**
 * Recomputes the digest of every private trace the manifest lists and checks
 * that each parses as a Trace_File with the manifest seed and an intact entry
 * digest. Checks the manifest seed, and that the manifest lists exactly the
 * given task ids when they are given.
 */
/**
 * Gives the bytes of one task's trace, or undefined when there is none; may
 * throw (a vault that does not open), which is reported as a problem.
 * Default: the plaintext file under `paths.traces`.
 */
export type TraceReader = (taskId: string) => Uint8Array | undefined;

export function verifyManifest(
  manifest: HeldOutManifest,
  paths: BenchPaths,
  taskIds?: readonly string[],
  armSeeds?: readonly number[],
  readTrace?: TraceReader,
): VerifyReport {
  const read: TraceReader =
    readTrace ??
    ((id) => {
      const file = traceFile(paths, id);
      return existsSync(file) ? readFileSync(file) : undefined;
    });
  const report: VerifyReport = { verified: [], missing: [], problems: [] };
  const seedProblem = heldOutSeedProblem(manifest.seed, armSeeds);
  if (seedProblem !== undefined) report.problems.push({ id: "<manifest>", problem: seedProblem });
  if (taskIds !== undefined) {
    const listed = new Set(manifest.tasks.map((t) => t.id));
    for (const id of taskIds) if (!listed.has(id)) report.problems.push({ id, problem: "in the Task_Set but not in the manifest" });
    const wanted = new Set(taskIds);
    for (const t of manifest.tasks) if (!wanted.has(t.id)) report.problems.push({ id: t.id, problem: "in the manifest but not in the Task_Set" });
  }
  for (const t of manifest.tasks) {
    if (!("digest" in t)) {
      report.missing.push(t.id);
      continue;
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = read(t.id);
    } catch (e) {
      report.problems.push({ id: t.id, problem: e instanceof Error ? e.message : String(e) });
      continue;
    }
    if (bytes === undefined) {
      report.problems.push({ id: t.id, problem: "private trace file not found" });
      continue;
    }
    const actual = fileDigest(bytes);
    if (actual !== t.digest) {
      report.problems.push({ id: t.id, problem: `digest ${actual} differs from the manifest digest ${t.digest}` });
      continue;
    }
    const parsed = parseTrace(bytes);
    if (!parsed.ok) {
      report.problems.push({ id: t.id, problem: `trace does not parse: ${parsed.error.message}` });
      continue;
    }
    if (parsed.meta.seed !== manifest.seed) {
      report.problems.push({ id: t.id, problem: `trace seed ${parsed.meta.seed} differs from the manifest seed ${manifest.seed}` });
      continue;
    }
    report.verified.push(t.id);
  }
  return report;
}
