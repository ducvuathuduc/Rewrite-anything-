// Fixture Adapter_Pair for engine and registry tests (task 3.3; Requirements 2.2, 2.4, 2.5, 2.6).
//
// In-memory, deterministic Source and Target adapters that implement the real
// `SourceAdapter` and `TargetAdapter` interfaces. No child process runs: each
// Unit is a plain function over Canonical_Values. Each Unit plants one
// behaviour per side:
//
//   correct      the Unit's own implementation
//   mutant       the Unit's one-operator mutant (for example `a + b` -> `a - b`)
//   alternating  the implementation on even calls of a Case, the mutant (or a
//                fixed string) on odd calls: the same Case gives two outputs
//   throw        a throw Observation with the given error kind and message
//   timeout      the Observation the harness gives a Case over the 10 s limit
//                (kind "throw", error kind "timeout"; Requirement 2.8), at once
//   missing      no Observation: `{ kind: "missing", reason }` (Requirement 3.7)
//
// A behaviour can be limited to some Cases with `when`; other Cases run correct.
// Determinism: a fresh adapter instance gives the same Observations for the
// same sequence of calls. The alternating counter is per adapter instance and
// per (Unit, Case, zone, locale).

import { CANONICAL_TAGS, type Canonical, int, str } from "../../src/engine/canonical.js";
import type { Case, ObservedError, UnitRef, UnitSignature } from "../../src/engine/types.js";
import type {
  AdapterPair,
  BuildResult,
  CaseEnv,
  CaseResult,
  ErrorMapRow,
  HarvestResult,
  SourceAdapter,
  TargetAdapter,
  ToolchainReq,
  TypeMapRow,
} from "../../src/adapters/types.js";

export const FIXTURE_SOURCE_LANG = "fixsrc";
export const FIXTURE_TARGET_LANG = "fixtgt";
export const FIXTURE_PAIR = `${FIXTURE_SOURCE_LANG}->${FIXTURE_TARGET_LANG}`;

/** Odd-call output of an "alternating" Unit that has no mutant. */
export const ALTERNATE_VALUE: Canonical = str("alternate");

/** Message of the planted timeout Observation. */
export const TIMEOUT_MESSAGE = "no outcome within 10 s";

/** Thrown by a Unit implementation to produce a throw Observation. */
export class FixtureError extends Error {
  constructor(readonly kind: string, message: string) {
    super(message);
    this.name = "FixtureError";
  }
}

export type UnitImpl = (args: Canonical[], env: CaseEnv) => Canonical;

export type BehaviourKind = "correct" | "mutant" | "alternating" | "throw" | "timeout" | "missing";

export type Behaviour =
  | { kind: "correct" }
  | { kind: "mutant" }
  | { kind: "alternating" }
  | { kind: "throw"; error: { kind: string; message: string } }
  | { kind: "timeout" }
  | { kind: "missing"; reason?: string };

/** A behaviour, optionally limited to the Cases `when` accepts. */
export type PlantedBehaviour = Behaviour & { when?: (args: Canonical[]) => boolean };

export interface FixtureUnit {
  ref: UnitRef;
  signature: Omit<UnitSignature, "unit">;
  impl: UnitImpl;
  /** One-operator mutant of `impl`. Required by the "mutant" behaviour. */
  mutant?: UnitImpl;
  /** Stdout printed by a run that returns or throws from the implementation. Defaults to "". */
  stdout?: (args: Canonical[]) => string;
  /** Real_Inputs returned by `harvestRealInputs`, as argument tuples. */
  realInputs?: Canonical[][];
  /** Non-literal test calls reported as skipped by `harvestRealInputs`. */
  skippedRealInputs?: number;
  /** Defaults to correct. */
  source?: PlantedBehaviour;
  /** Defaults to correct. */
  target?: PlantedBehaviour;
}

export interface FixtureProject {
  units: FixtureUnit[];
}

export interface FixtureCall {
  side: "source" | "target";
  unit: string;
  args: Canonical[];
  env: CaseEnv;
  result: CaseResult;
}

/** Shared record of every call, for assertions such as "each Case ran twice". */
export class FixtureLog {
  readonly calls: FixtureCall[] = [];
  readonly builds: string[] = [];
  count(side?: "source" | "target"): number {
    return side === undefined ? this.calls.length : this.calls.filter((c) => c.side === side).length;
  }
}

export interface FixtureTargetOptions {
  /** Result of every `build` call. Defaults to exit code 0. */
  build?: BuildResult;
  /** Maps an implementation error kind to the target kind. Defaults to `fixtureErrorMap()`. */
  errorMap?: ErrorMapRow[];
}

export interface FixturePairOptions extends FixtureTargetOptions {
  toolchains?: ToolchainReq[];
  typeMap?: TypeMapRow[];
  log?: FixtureLog;
}

export const unitId = (ref: UnitRef): string => `${ref.file}#${ref.symbol}`;

// ---------------------------------------------------------------------------
// Tables

/** One row per Canonical_Value type; the target int is 64-bit. */
export function fixtureTypeMap(): TypeMapRow[] {
  return CANONICAL_TAGS.map((t): TypeMapRow => {
    if (t === "int") {
      return {
        canonical: t,
        source: "bigint",
        target: "int64",
        targetIntRange: { min: "-9223372036854775808", max: "9223372036854775807" },
      };
    }
    if (t === "undefined") return { canonical: t, source: "undefined", target: "unsupported" };
    return { canonical: t, source: `src_${t}`, target: `tgt_${t}` };
  });
}

export function fixtureErrorMap(): ErrorMapRow[] {
  return [
    { source: "RangeError", target: "ErrRange" },
    { source: "TypeError", target: "ErrType" },
    { source: "timeout", target: "timeout" },
  ];
}

// ---------------------------------------------------------------------------
// Behaviour evaluation

function intArg(args: Canonical[], i: number): bigint {
  const a = args[i];
  if (a === undefined || a.t !== "int") throw new FixtureError("TypeError", `argument ${i} is not an int`);
  return BigInt(a.v);
}

const INT_TYPE = { t: "int" } as const;

/** `add(a, b) = a + b`; its mutant is `a - b`. */
export function addUnit(symbol: string, extra: Partial<FixtureUnit> = {}): FixtureUnit {
  return {
    ref: { file: "src/math.fx", symbol },
    signature: {
      params: [
        { name: "a", type: INT_TYPE },
        { name: "b", type: INT_TYPE },
      ],
      returns: INT_TYPE,
    },
    impl: (args) => int(intArg(args, 0) + intArg(args, 1)),
    mutant: (args) => int(intArg(args, 0) - intArg(args, 1)),
    realInputs: [
      [int(1), int(2)],
      [int(0), int(0)],
    ],
    ...extra,
  };
}

/**
 * One Unit per planted behaviour, each planted on the target side, plus
 * `alternating_source` and `missing_source` for recorder tests. Symbols are
 * the behaviour names.
 */
export function plantedProject(): FixtureProject {
  return {
    units: [
      addUnit("correct"),
      addUnit("mutant", { target: { kind: "mutant" } }),
      addUnit("alternating", { target: { kind: "alternating" } }),
      addUnit("throw", { target: { kind: "throw", error: { kind: "ErrRange", message: "planted throw" } } }),
      addUnit("timeout", { target: { kind: "timeout" } }),
      addUnit("missing", { target: { kind: "missing", reason: "planted: no observation" } }),
      addUnit("alternating_source", { source: { kind: "alternating" } }),
      addUnit("missing_source", { source: { kind: "missing", reason: "planted: unrecordable" } }),
    ],
  };
}

function caseKey(unit: FixtureUnit, args: Canonical[], env: CaseEnv): string {
  return JSON.stringify([unitId(unit.ref), args, env.zone, env.locale]);
}

class Runner {
  private readonly counters = new Map<string, number>();

  constructor(
    private readonly side: "source" | "target",
    private readonly mapKind: (kind: string) => string,
    private readonly log: FixtureLog,
  ) {}

  run(unit: FixtureUnit, cs: Case, env: CaseEnv): CaseResult {
    const result = this.evaluate(unit, cs.args, env);
    this.log.calls.push({ side: this.side, unit: unitId(unit.ref), args: cs.args, env, result });
    return result;
  }

  private evaluate(unit: FixtureUnit, args: Canonical[], env: CaseEnv): CaseResult {
    const planted = (this.side === "source" ? unit.source : unit.target) ?? { kind: "correct" };
    const active = planted.when === undefined || planted.when(args);
    const b: Behaviour = active ? planted : { kind: "correct" };
    switch (b.kind) {
      case "correct":
        return this.call(unit, unit.impl, args, env);
      case "mutant":
        if (unit.mutant === undefined) throw new Error(`fixture unit ${unitId(unit.ref)} has no mutant`);
        return this.call(unit, unit.mutant, args, env);
      case "alternating": {
        const key = caseKey(unit, args, env);
        const n = this.counters.get(key) ?? 0;
        this.counters.set(key, n + 1);
        if (n % 2 === 0) return this.call(unit, unit.impl, args, env);
        if (unit.mutant !== undefined) return this.call(unit, unit.mutant, args, env);
        return { kind: "return", value: ALTERNATE_VALUE, stdout: "", mutated: [] };
      }
      case "throw":
        return { kind: "throw", error: { ...b.error }, stdout: "", mutated: [] };
      case "timeout":
        return { kind: "throw", error: { kind: "timeout", message: TIMEOUT_MESSAGE }, stdout: "", mutated: [] };
      case "missing":
        return { kind: "missing", reason: b.reason ?? "fixture: no observation" };
    }
  }

  private call(unit: FixtureUnit, f: UnitImpl, args: Canonical[], env: CaseEnv): CaseResult {
    const stdout = unit.stdout?.(args) ?? "";
    try {
      return { kind: "return", value: f(args, env), stdout, mutated: [] };
    } catch (e) {
      if (!(e instanceof FixtureError)) throw e;
      const error: ObservedError = { kind: this.mapKind(e.kind), message: e.message };
      return { kind: "throw", error, stdout, mutated: [] };
    }
  }
}

function findUnit(project: FixtureProject, ref: UnitRef): FixtureUnit {
  const u = project.units.find((x) => x.ref.file === ref.file && x.ref.symbol === ref.symbol);
  if (u === undefined) throw new Error(`fixture: unknown unit ${unitId(ref)}`);
  return u;
}

// ---------------------------------------------------------------------------
// Adapters

/** Source adapter over an in-memory project. `repoRoot` is accepted and ignored. */
export function createFixtureSource(project: FixtureProject, log: FixtureLog = new FixtureLog()): SourceAdapter {
  const runner = new Runner("source", (k) => k, log);
  return {
    async discoverUnits(_repoRoot: string): Promise<UnitRef[]> {
      return project.units.map((u) => ({ ...u.ref }));
    },
    async readSignature(_repoRoot: string, unit: UnitRef): Promise<UnitSignature> {
      const u = findUnit(project, unit);
      return { unit: { ...u.ref }, params: u.signature.params, returns: u.signature.returns };
    },
    async harvestRealInputs(_repoRoot: string, signature: UnitSignature): Promise<HarvestResult> {
      const u = findUnit(project, signature.unit);
      return {
        cases: (u.realInputs ?? []).map((args) => ({ origin: "real", args })),
        skipped: u.skippedRealInputs ?? 0,
      };
    },
    async runCase(_repoRoot: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
      return runner.run(findUnit(project, signature.unit), cs, env);
    },
  };
}

/**
 * Target adapter over the same project. `runCase` on a `portDir` that has no
 * passing `build` returns `missing` with reason "port not built" (the call is
 * still logged). Error kinds
 * thrown by an implementation are translated through the Error_Map, so a
 * correct Unit that throws gives the mapped target kind.
 */
export function createFixtureTarget(
  project: FixtureProject,
  opts: FixtureTargetOptions = {},
  log: FixtureLog = new FixtureLog(),
): TargetAdapter {
  const errorMap = new Map((opts.errorMap ?? fixtureErrorMap()).map((r) => [r.source, r.target]));
  const runner = new Runner("target", (k) => errorMap.get(k) ?? k, log);
  const buildResult = opts.build ?? { exitCode: 0, output: "fixture build ok" };
  const built = new Set<string>();
  return {
    async build(portDir: string): Promise<BuildResult> {
      log.builds.push(portDir);
      if (buildResult.exitCode === 0) built.add(portDir);
      return { ...buildResult };
    },
    async runCase(portDir: string, signature: UnitSignature, cs: Case, env: CaseEnv): Promise<CaseResult> {
      const unit = findUnit(project, signature.unit);
      if (!built.has(portDir)) {
        const result: CaseResult = { kind: "missing", reason: "port not built" };
        log.calls.push({ side: "target", unit: unitId(unit.ref), args: cs.args, env, result });
        return result;
      }
      return runner.run(unit, cs, env);
    },
  };
}

/**
 * The fixture Adapter_Pair `fixsrc->fixtgt`. Each `source()` and `target()`
 * call returns a fresh adapter (fresh alternating counters, empty build set)
 * that writes to the shared `log`.
 */
export function fixturePair(
  project: FixtureProject = plantedProject(),
  opts: FixturePairOptions = {},
): AdapterPair & { log: FixtureLog } {
  const log = opts.log ?? new FixtureLog();
  const errorMap = opts.errorMap ?? fixtureErrorMap();
  return {
    pair: FIXTURE_PAIR,
    sourceLang: FIXTURE_SOURCE_LANG,
    targetLang: FIXTURE_TARGET_LANG,
    source: () => createFixtureSource(project, log),
    target: () => createFixtureTarget(project, { build: opts.build, errorMap }, log),
    typeMap: opts.typeMap ?? fixtureTypeMap(),
    errorMap,
    toolchains: opts.toolchains ?? [],
    log,
  };
}

/** A single-zone, single-locale CaseEnv with the design defaults. */
export function fixtureEnv(overrides: Partial<CaseEnv> = {}): CaseEnv {
  return {
    instant: "2026-01-15T12:00:00.000Z",
    zone: "UTC",
    locale: "en-US",
    seed: 1,
    vars: {},
    ...overrides,
  };
}
