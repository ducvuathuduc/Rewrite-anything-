// Feature: polyglot-parity-toolkit, 4 - Recorder determinism
/**
 * Property 4: Recorder determinism (task 6.3).
 * **Validates: Requirements 3.6**
 *
 * For all Units, seeds, Pinned_Environments, case budgets and Real_Input sets,
 * recording twice through a fixed Source_Adapter (equal source commit and
 * toolchain version) writes byte-identical Trace_Files with the same digest.
 *
 * Each recording gets a fresh fixture project, adapter, log and sandbox (its
 * own run id and output directory), so nothing is shared between the two runs
 * except the generated inputs.
 *
 * On failure fast-check reports the seed and shrink path in the error message;
 * rerun with `{ seed, path }` added to RUNS to reproduce.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { type Canonical, int, str } from "../../src/engine/canonical.js";
import { SEED_MAX } from "../../src/engine/pinned-env.js";
import { type RecordOptions, record, staticCaseSource } from "../../src/engine/recorder.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { parseTrace, traceDigest } from "../../src/engine/trace-codec.js";
import type { Case, PinnedEnv } from "../../src/engine/types.js";
import { type FixtureProject, FixtureLog, addUnit, createFixtureSource } from "../helpers/fixture-adapters.js";
import { canonical, pinnedEnv, text } from "../helpers/arbitraries.js";

const RUNS = { numRuns: 100 };

let root: string;
let runN = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-recorder-det-"));
  mkdirSync(join(root, "source"));
  mkdirSync(join(root, "harness"));
});
afterAll(() => rmSync(root, { recursive: true, force: true }));

function freshSandbox(): Sandbox {
  const runId = `run-${++runN}`;
  const runsDir = join(root, "runs");
  return Sandbox.open({
    runId,
    runsDir,
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved: true,
    dryRun: false,
    harnessDir: join(root, "harness"),
    audit: new AuditLog(join(runsDir, runId, "audit.jsonl"), runId, []),
  });
}

const intPair: fc.Arbitrary<Canonical[]> = fc
  .tuple(fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }), fc.bigInt({ min: -1000n, max: 1000n }))
  .map(([a, b]) => [int(a), int(b)]);

interface Scenario {
  symbol: string;
  stdoutPrefix: string;
  /** Harvested Real_Inputs (at least one, so the Unit always has a recordable Case). */
  harvested: Canonical[][];
  skipped: number;
  /** Real_Inputs from a user fixture file; none means no fixture file. */
  fixtureRows: Canonical[][];
  /** Generated_Inputs offered; the first `budget` are used. */
  generated: Case[];
  budget: number;
  env: PinnedEnv;
  seed: number;
  commit: string;
  toolchain: { name: string; version: string };
}

const scenario: fc.Arbitrary<Scenario> = fc.record({
  symbol: fc.stringMatching(/^[A-Za-z_][A-Za-z0-9_]{0,10}$/),
  stdoutPrefix: text(8),
  harvested: fc.array(intPair, { minLength: 1, maxLength: 4 }),
  skipped: fc.nat({ max: 5 }),
  // Repeats of harvested pairs come from the small second component's range.
  fixtureRows: fc.array(intPair, { maxLength: 3 }),
  generated: fc.array(
    fc
      .record({ seed: fc.integer({ min: 0, max: SEED_MAX }), args: fc.array(canonical({ maxDepth: 3 }), { maxLength: 3 }) })
      .map(({ seed, args }): Case => ({ origin: "generated", seed, args })),
    { maxLength: 6 },
  ),
  budget: fc.nat({ max: 6 }),
  env: pinnedEnv,
  seed: fc.integer({ min: 0, max: SEED_MAX }),
  commit: fc.stringMatching(/^[0-9a-f]{40}$/),
  toolchain: fc.record({ name: fc.constant("fixsrc"), version: fc.stringMatching(/^\d{1,2}\.\d{1,2}\.\d{1,2}$/) }),
});

/**
 * A fresh project for the scenario: `add(a, b)` whose return value also carries
 * the (zone, locale, seed, instant) of the Case, so entries differ per
 * combination, and whose stdout depends on the arguments. Non-int arguments
 * throw a TypeError Observation.
 */
function project(s: Scenario): FixtureProject {
  const base = addUnit(s.symbol);
  return {
    units: [
      addUnit(s.symbol, {
        impl: (args, env) =>
          ({ t: "list", v: [base.impl(args, env), str(env.zone), str(env.locale), int(env.seed), str(env.instant)] }) as Canonical,
        stdout: (args) => `${s.stdoutPrefix}${args.length}:${JSON.stringify(args).slice(0, 32)}\n`,
        realInputs: s.harvested,
        skippedRealInputs: s.skipped,
      }),
    ],
  };
}

function fixtureText(rows: readonly Canonical[][]): string {
  return rows.map((args) => `${JSON.stringify({ args })}\n`).join("");
}

function options(s: Scenario): RecordOptions {
  return {
    repoRoot: join(root, "source"),
    unit: { file: "src/math.fx", symbol: s.symbol },
    adapter: createFixtureSource(project(s), new FixtureLog()),
    env: s.env,
    seed: s.seed,
    commit: s.commit,
    toolchain: { ...s.toolchain },
    sandbox: freshSandbox(),
    keyValues: [],
    generated: staticCaseSource(s.generated.slice(0, s.budget)),
    ...(s.fixtureRows.length > 0 ? { fixture: { path: "cases.jsonl", text: fixtureText(s.fixtureRows) } } : {}),
  };
}

describe("Property 4: Recorder determinism", () => {
  it("recording the same Unit twice with equal inputs writes byte-identical Trace_Files with the same digest", async () => {
    await fc.assert(
      fc.asyncProperty(scenario, async (s) => {
        const oa = options(s);
        const ob = options(s);
        const a = await record(oa);
        const b = await record(ob);

        expect(a.status).toBe("recorded");
        expect(b.status).toBe("recorded");
        if (a.status !== "recorded" || b.status !== "recorded") return;

        // Different sandboxes, same relative Trace_File path.
        expect(oa.sandbox.dir).not.toBe(ob.sandbox.dir);
        expect(relative(ob.sandbox.dir, b.tracePath)).toBe(relative(oa.sandbox.dir, a.tracePath));

        const bytesA = readFileSync(a.tracePath);
        const bytesB = readFileSync(b.tracePath);
        expect(bytesB.equals(bytesA)).toBe(true);
        expect(b.text).toBe(a.text);
        expect(b.digest).toBe(a.digest);

        // The digest is the one in the file and the one over its entry lines.
        const parsed = parseTrace(bytesA);
        expect(parsed.ok).toBe(true);
        if (!parsed.ok) return;
        expect(parsed.meta.digest).toBe(a.digest);
        const lines = bytesA.toString("utf8").split("\n").slice(1, -1);
        expect(traceDigest(lines)).toBe(a.digest);
      }),
      RUNS,
    );
  });
});
