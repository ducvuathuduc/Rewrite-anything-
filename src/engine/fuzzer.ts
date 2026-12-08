// Fuzzer: Generated_Inputs from a Unit_Signature and a seed (task 9.1;
// Requirements 7.1, 7.2-7.6, 7.8, 7.9, 7.10; design "Fuzzer").
//
// Case order for one Unit (all Cases carry the run seed):
//   1. Edge Cases: for each parameter in order whose type has an Edge_Set, one
//      Case per Edge_Set value in Edge_Set order; the other parameters are
//      random values from that Case's stream.
//   2. Tuple Cases: when the signature has two or more parameters declared
//      `int`, the four tuples of Requirement 7.2 on the first two of them.
//   3. N random Cases, N = the case budget (default 200, 0 to 100,000).
// Case number k (0-based, over the whole list) draws from its own splitmix64
// stream, `new Prng(seed).derive(k)`, so a Case depends only on (seed,
// signature, k) and the list is identical on every machine (Requirement 7.9).
//
// Random integers are drawn inside the Type_Map's target integer range (and
// inside int64), so random Cases are representable; Edge_Set values are not
// adjusted. A Case holding a value the Type_Map cannot carry (a type mapped to
// "unsupported", or an integer outside the target range) is "unrepresentable":
// it is kept out of `cases()` (so neither the Recorder nor the Replayer runs
// it, and it never reaches the Target_Adapter), listed in the plan with the
// value and target type, and turned into an "unrepresentable" Divergence by
// `unrepresentableDivergences` (Requirement 7.8).
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { UNSUPPORTED, type TypeMapRow } from "../adapters/types.js";
import {
  type Canonical,
  bool,
  bytes,
  canonicalEquals,
  datetime,
  decimal,
  float,
  int,
  list,
  map,
  nul,
  set,
  str,
  undef,
} from "./canonical.js";
import { INT_TUPLES, edgeValues, tupleParams } from "./edge-set.js";
import { intBoundsFromTypeMap } from "./numeric-policy.js";
import { ConfigError, type ConfigIssue, SEED_MAX, isValidSeed, showValue } from "./pinned-env.js";
import { Prng } from "./prng.js";
import type { CaseSource } from "./recorder.js";
import { CASE_BUDGET_MAX, CASE_BUDGET_MIN, DEFAULT_CASE_BUDGET } from "./run-config.js";
import { encodeCanonical } from "./trace-codec.js";
import type { Case, CanonicalType, Divergence, FuzzSummary, UnitSignature, UnrepresentableInput } from "./types.js";

export interface FuzzerOptions {
  /** 0 to 4,294,967,295 (Requirement 7.10). */
  seed: number;
  /** Random Cases, 0 to 100,000; default 200 (Requirement 7.6). */
  caseBudget?: number;
  /** The Adapter_Pair's Type_Map; without one every value counts as representable. */
  typeMap?: readonly TypeMapRow[];
}

export type PlannedKind = "edge" | "tuple" | "random";

export interface PlannedCase {
  /** 0-based position in the full plan; also the key of the Case's PRNG stream. */
  index: number;
  kind: PlannedKind;
  /** Parameter position the Edge_Set value was put in ("edge" Cases). */
  param?: number;
  case: Case;
  /** Set when the Case is not sent (Requirement 7.8). */
  unrepresentable?: UnrepresentableInput;
}

export interface FuzzPlan {
  summary: FuzzSummary;
  /** Every planned Case, in order. */
  planned: PlannedCase[];
  /** The Cases to record and replay: `planned` without the unrepresentable ones, in order. */
  cases: Case[];
  /** The unrepresentable Cases, in order. */
  unrepresentable: PlannedCase[];
}

// ---------------------------------------------------------------------------
// Options (Requirement 7.10)

const neverSecret = (): boolean => false;

/** Issues with the seed and case budget, in the run configuration's wording; empty when valid. */
export function validateFuzzOptions(opts: { seed: unknown; caseBudget?: unknown }): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const budget = opts.caseBudget ?? DEFAULT_CASE_BUDGET;
  if (typeof budget !== "number" || !Number.isInteger(budget) || budget < CASE_BUDGET_MIN || budget > CASE_BUDGET_MAX) {
    issues.push({
      field: "caseBudget",
      rule: `must be an integer from ${CASE_BUDGET_MIN} to ${CASE_BUDGET_MAX.toLocaleString("en-US")}`,
      ...showValue(budget, neverSecret),
    });
  }
  if (!isValidSeed(opts.seed)) {
    issues.push({ field: "fuzzSeed", rule: `must be an integer from 0 to ${SEED_MAX}`, ...showValue(opts.seed, neverSecret) });
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Representability (Requirement 7.8)

const INT64_MIN = -(1n << 63n);
const INT64_MAX = (1n << 63n) - 1n;

function rowsByTag(typeMap: readonly TypeMapRow[] | undefined): Map<string, TypeMapRow> | undefined {
  return typeMap === undefined ? undefined : new Map(typeMap.map((r) => [r.canonical, r]));
}

function valueText(c: Canonical): string {
  const text = encodeCanonical(c);
  return text.length > 200 ? `${text.slice(0, 200)}...` : text;
}

function findUnrepresentable(
  c: Canonical,
  rows: Map<string, TypeMapRow>,
  path: string,
): Omit<UnrepresentableInput, "position" | "name"> | undefined {
  const row = rows.get(c.t);
  if (row === undefined || row.target === UNSUPPORTED) {
    return {
      path,
      canonicalType: c.t,
      valueText: valueText(c),
      targetType: UNSUPPORTED,
      rule: row === undefined ? `the Type_Map has no row for ${c.t}` : `the Type_Map maps ${c.t} to ${UNSUPPORTED}`,
    };
  }
  switch (c.t) {
    case "int": {
      const range = row.targetIntRange;
      if (range === undefined || range === "unbounded") return undefined;
      const v = BigInt(c.v);
      if (v < BigInt(range.min) || v > BigInt(range.max)) {
        return {
          path,
          canonicalType: "int",
          valueText: valueText(c),
          targetType: row.target,
          rule: `outside the ${row.target} range ${range.min} to ${range.max}`,
        };
      }
      return undefined;
    }
    case "list":
    case "set":
      for (let i = 0; i < c.v.length; i++) {
        const r = findUnrepresentable(c.v[i], rows, `${path}[${i}]`);
        if (r !== undefined) return r;
      }
      return undefined;
    case "map":
      for (let i = 0; i < c.v.length; i++) {
        const r = findUnrepresentable(c.v[i][0], rows, `${path}{${i}}.key`) ?? findUnrepresentable(c.v[i][1], rows, `${path}{${i}}.value`);
        if (r !== undefined) return r;
      }
      return undefined;
    default:
      return undefined;
  }
}

/** The first argument value the Type_Map cannot carry to the target, or undefined. */
export function unrepresentableInput(
  args: readonly Canonical[],
  signature: UnitSignature,
  typeMap: readonly TypeMapRow[] | undefined,
): UnrepresentableInput | undefined {
  const rows = rowsByTag(typeMap);
  if (rows === undefined) return undefined;
  for (let i = 0; i < args.length; i++) {
    const r = findUnrepresentable(args[i], rows, `args[${i}]`);
    if (r !== undefined) return { position: i, name: signature.params[i]?.name ?? `arg${i}`, ...r };
  }
  return undefined;
}

// ---------------------------------------------------------------------------
// Random values

const MAX_DEPTH = 3;
const MAX_COLLECTION = 4;
const MAX_STRING = 12;
const MAX_BYTES = 12;

/** Code point ranges for random strings, with weights; no surrogates. */
const CODE_POINT_POOLS: readonly { lo: number; hi: number; weight: number }[] = [
  { lo: 0x20, hi: 0x7e, weight: 6 }, // ASCII printable
  { lo: 0xc0, hi: 0x24f, weight: 1 }, // Latin-1 and Latin Extended
  { lo: 0x1ea0, hi: 0x1ef9, weight: 1 }, // Latin Extended Additional (precomposed Vietnamese)
  { lo: 0x300, hi: 0x36f, weight: 1 }, // combining marks
  { lo: 0x5d0, hi: 0x5ea, weight: 1 }, // Hebrew letters
  { lo: 0x4e00, hi: 0x9fff, weight: 1 }, // CJK
  { lo: 0x1f300, hi: 0x1faff, weight: 1 }, // emoji and symbols
];
const POOL_WEIGHT = CODE_POINT_POOLS.reduce((s, p) => s + p.weight, 0);

const ZONES: readonly string[] = ["UTC", "America/New_York", "Europe/Berlin", "Asia/Ho_Chi_Minh", "Asia/Tokyo"];
/** 1900-01-01T00:00:00Z and 2100-01-01T00:00:00Z. */
const DATETIME_MIN = -2208988800000n;
const DATETIME_MAX = 4102444800000n;

interface IntRangeBig {
  lo: bigint;
  hi: bigint;
}

function clampRange(lo: bigint, hi: bigint, outer: IntRangeBig): IntRangeBig {
  const l = lo > outer.lo ? lo : outer.lo;
  const h = hi < outer.hi ? hi : outer.hi;
  return l <= h ? { lo: l, hi: h } : outer;
}

class Generator {
  private readonly ints: IntRangeBig;

  constructor(typeMap: readonly TypeMapRow[] | undefined) {
    const b = typeMap === undefined ? undefined : intBoundsFromTypeMap(typeMap);
    this.ints = b === undefined ? { lo: INT64_MIN, hi: INT64_MAX } : clampRange(b.min, b.max, { lo: INT64_MIN, hi: INT64_MAX });
  }

  value(type: CanonicalType, rng: Prng, depth = 1): Canonical {
    switch (type.t) {
      case "null":
        return nul;
      case "undefined":
        return undef;
      case "bool":
        return bool(rng.nextBool());
      case "int":
        return int(this.int(rng));
      case "float":
        return float(this.float(rng));
      case "decimal":
        return decimal(this.decimal(rng));
      case "str":
        return str(this.string(rng));
      case "bytes": {
        const n = rng.intIn(0, MAX_BYTES);
        const b = new Uint8Array(n);
        for (let i = 0; i < n; i++) b[i] = rng.intIn(0, 255);
        return bytes(b);
      }
      case "datetime": {
        const ms = rng.bigIntIn(DATETIME_MIN, DATETIME_MAX);
        return rng.nextBool() ? datetime(ms) : datetime(ms, rng.pick(ZONES));
      }
      case "list": {
        const n = depth >= MAX_DEPTH ? 0 : rng.intIn(0, MAX_COLLECTION);
        const out: Canonical[] = [];
        for (let i = 0; i < n; i++) out.push(this.value(type.of, rng, depth + 1));
        return list(out);
      }
      case "set": {
        const n = depth >= MAX_DEPTH ? 0 : rng.intIn(0, MAX_COLLECTION);
        const out: Canonical[] = [];
        for (let i = 0; i < n; i++) {
          const v = this.value(type.of, rng, depth + 1);
          if (!out.some((o) => canonicalEquals(o, v))) out.push(v);
        }
        return set(out);
      }
      case "map": {
        const n = depth >= MAX_DEPTH ? 0 : rng.intIn(0, MAX_COLLECTION);
        const out: [Canonical, Canonical][] = [];
        for (let i = 0; i < n; i++) {
          const k = this.value(type.key, rng, depth + 1);
          const v = this.value(type.value, rng, depth + 1);
          if (!out.some((o) => canonicalEquals(o[0], k))) out.push([k, v]);
        }
        return map(out);
      }
      case "union":
        if (type.of.length === 0) throw new TypeError("union type with no members");
        return this.value(rng.pick(type.of), rng, depth);
    }
  }

  private int(rng: Prng): bigint {
    const r = rng.intIn(0, 9);
    if (r < 4) {
      const s = clampRange(-100n, 100n, this.ints);
      return rng.bigIntIn(s.lo, s.hi);
    }
    if (r < 7) {
      const s = clampRange(-2147483648n, 2147483647n, this.ints);
      return rng.bigIntIn(s.lo, s.hi);
    }
    return rng.bigIntIn(this.ints.lo, this.ints.hi);
  }

  private float(rng: Prng): number {
    switch (rng.intIn(0, 3)) {
      case 0:
        return rng.intIn(-100, 100);
      case 1:
        return rng.intIn(-100_000, 100_000) / 100;
      case 2:
        return rng.nextDouble() * 2e6 - 1e6;
      default: {
        const dv = new DataView(new ArrayBuffer(8));
        dv.setBigUint64(0, rng.nextU64());
        const x = dv.getFloat64(0);
        return Number.isFinite(x) ? x : rng.nextDouble();
      }
    }
  }

  private decimal(rng: Prng): string {
    const sign = rng.chance(3, 10) ? "-" : "";
    const intDigits = rng.intIn(1, 6);
    let whole = String(rng.intIn(intDigits === 1 ? 0 : 1, 9));
    for (let i = 1; i < intDigits; i++) whole += String(rng.intIn(0, 9));
    let frac = "";
    if (rng.nextBool()) {
      const n = rng.intIn(1, 4);
      for (let i = 0; i < n; i++) frac += String(rng.intIn(0, 9));
    }
    return frac === "" ? `${sign}${whole}` : `${sign}${whole}.${frac}`;
  }

  private string(rng: Prng): string {
    const n = rng.intIn(0, MAX_STRING);
    let s = "";
    for (let i = 0; i < n; i++) {
      let w = rng.intIn(0, POOL_WEIGHT - 1);
      let pool = CODE_POINT_POOLS[0];
      for (const p of CODE_POINT_POOLS) {
        if (w < p.weight) {
          pool = p;
          break;
        }
        w -= p.weight;
      }
      s += String.fromCodePoint(rng.intIn(pool.lo, pool.hi));
    }
    return s;
  }
}

// ---------------------------------------------------------------------------
// Plan

/**
 * Every Case the Fuzzer generates for a signature, in order (see the header).
 * Throws `ConfigError` (exit code 1) on an invalid seed or case budget, before
 * any Case exists (Requirement 7.10).
 */
export function planCases(signature: UnitSignature, opts: FuzzerOptions): FuzzPlan {
  const issues = validateFuzzOptions(opts);
  if (issues.length > 0) throw new ConfigError(issues);
  const budget = opts.caseBudget ?? DEFAULT_CASE_BUDGET;
  const root = new Prng(opts.seed);
  const gen = new Generator(opts.typeMap);
  const params = signature.params;
  const planned: PlannedCase[] = [];

  const base = (index: number): Canonical[] => {
    const rng = root.derive(index);
    return params.map((p) => gen.value(p.type, rng));
  };
  const add = (kind: PlannedKind, args: Canonical[], param?: number): void => {
    const index = planned.length;
    const pc: PlannedCase = { index, kind, ...(param === undefined ? {} : { param }), case: { origin: "generated", seed: opts.seed, args } };
    const u = unrepresentableInput(args, signature, opts.typeMap);
    if (u !== undefined) pc.unrepresentable = u;
    planned.push(pc);
  };

  params.forEach((p, i) => {
    for (const edge of edgeValues(p.type)) {
      const args = base(planned.length);
      args[i] = edge;
      add("edge", args, i);
    }
  });
  const tp = tupleParams(params);
  let tupleCases = 0;
  if (tp !== undefined) {
    for (const [x, y] of INT_TUPLES) {
      const args = base(planned.length);
      args[tp[0]] = x;
      args[tp[1]] = y;
      add("tuple", args);
      tupleCases++;
    }
  }
  const edgeCases = planned.length;
  for (let n = 0; n < budget; n++) add("random", base(planned.length));

  const unrepresentable = planned.filter((p) => p.unrepresentable !== undefined);
  return {
    summary: { seed: opts.seed, edgeCases, tupleCases, randomCases: budget, unrepresentable: unrepresentable.length },
    planned,
    cases: planned.filter((p) => p.unrepresentable === undefined).map((p) => p.case),
    unrepresentable,
  };
}

/**
 * The Fuzzer as the Recorder's CaseSource. The seed and case budget are
 * checked when it is built, so an invalid value stops the run before any
 * adapter runs a Case (Requirement 7.10).
 */
export class Fuzzer implements CaseSource {
  readonly opts: Readonly<Required<Pick<FuzzerOptions, "seed" | "caseBudget">>> & Pick<FuzzerOptions, "typeMap">;

  constructor(opts: FuzzerOptions) {
    const issues = validateFuzzOptions(opts);
    if (issues.length > 0) throw new ConfigError(issues);
    this.opts = { seed: opts.seed, caseBudget: opts.caseBudget ?? DEFAULT_CASE_BUDGET, typeMap: opts.typeMap };
  }

  plan(signature: UnitSignature): FuzzPlan {
    return planCases(signature, this.opts);
  }

  /** The representable Cases, in plan order. */
  cases(signature: UnitSignature): Case[] {
    return this.plan(signature).cases;
  }
}

/**
 * One "unrepresentable" Divergence per unrepresentable Case and (zone, locale)
 * combination, in plan order, zone-major (Requirement 7.8). Neither side ran
 * the Case; both Observation views are `missing` with the reason, and
 * `detail.unrepresentable` names the value and the target type.
 */
export function unrepresentableDivergences(plan: FuzzPlan, combos: readonly { zone: string; locale: string }[]): Divergence[] {
  const out: Divergence[] = [];
  for (const pc of plan.unrepresentable) {
    const u = pc.unrepresentable!;
    const reason = `not sent: ${u.path} (${u.name}) = ${u.valueText} cannot be represented as target type ${u.targetType}: ${u.rule}`;
    for (const c of combos) {
      out.push({
        case: pc.case.args,
        origin: "generated",
        zone: c.zone,
        locale: c.locale,
        kind: "unrepresentable",
        fields: ["input"],
        source: { kind: "missing", reason },
        target: { kind: "missing", reason },
        detail: { unrepresentable: u },
      });
    }
  }
  return out;
}
