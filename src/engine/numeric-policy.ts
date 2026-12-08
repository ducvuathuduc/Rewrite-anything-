// Numeric_Policy: how the Differ compares returned values and post-call
// argument state (task 8.1; Requirements 8.1-8.5, 8.8; design "Numeric_Policy").
//
// Rules, applied at every depth inside lists, maps and sets:
// - Integers by exact value (bigint), at any size.
// - Decimals by digit string after removing trailing fractional zeros and a
//   dangling decimal point, sign kept: "1.50" = "1.5", "2.0" = "2",
//   "-0" != "0" (Requirement 8.2). Nothing else is normalised: "1e3" != "1000",
//   "+1" != "1".
// - Floats by exact binary64 value with no tolerance: NaN = NaN, +Infinity
//   only = +Infinity, -Infinity only = -Infinity, -0 != +0 (Requirement 8.4).
// - With a declared tolerance t (Requirement 8.5): two finite floats are equal
//   when |s - t| <= t (absolute) or |s - t| <= t * max(|s|, |t|) (relative),
//   computed in binary64; -0 = +0 follows. NaN and infinity rules stay, and
//   integers and decimals stay exact.
// - Different Canonical_Value types at the same position: "type" (Requirement 8.3).
// - A source integer outside the Type_Map target integer range: "overflow",
//   unless the target holds exactly the same integer there (Requirement 8.8).
//
// Decimal equality here differs on purpose from `canonicalEquals`
// (`./canonical.ts`): the Trace_Codec round trip keeps decimals as exact digit
// strings, so "1.10" and "1.1" stay distinct values in a Trace_File
// (Requirement 4.5), while the Differ treats them as equal (Requirement 8.2).
// Both rules are kept; only the Differ uses this module.
//
// One Case yields at most one value difference. When several positions differ,
// the most specific kind wins: overflow, then type, then value; among equal
// kinds the first position in walk order (list index order; sets and maps in
// sorted member order) wins. Set members and map entries have no position, so
// they are paired in sorted order; under a tolerance a set or map is still
// equal when some one-to-one pairing of members matches (float tolerance is not
// transitive, so sorted pairing alone could miss it).

import { UNSUPPORTED, type TypeMapRow } from "../adapters/types.js";
import { type Canonical, canonicalEquals, compareCanonical, parseFloatText } from "./canonical.js";

export interface FloatToleranceSpec {
  kind: "absolute" | "relative";
  /** Finite and > 0 (relative <= 1), validated by the run configuration (Requirement 8.7). */
  value: number;
}

/** Inclusive target integer range from the Type_Map, with the target type name for the report. */
export interface IntBounds {
  min: bigint;
  max: bigint;
  targetType: string;
}

export interface NumericPolicy {
  /** Declared float tolerance for the Unit; absent means exact. */
  tolerance?: FloatToleranceSpec;
  /** Target integer range; absent when the target integer is unbounded or the pair declares none. */
  intBounds?: IntBounds;
}

export type ValueDiffKind = "overflow" | "type" | "value";

export interface ValueDiff {
  kind: ValueDiffKind;
  /** Position, rooted at the path given to `diffValues` (for example `value[2]`). */
  path: string;
  /** Source value at that position. */
  source: Canonical;
  /** Target value at that position; absent when the target has nothing there. */
  target?: Canonical;
}

const INT_TEXT = /^-?\d+$/;

/** Integer bounds from the Type_Map "int" row; undefined when unbounded, unsupported or not declared. */
export function intBoundsFromTypeMap(rows: readonly TypeMapRow[]): IntBounds | undefined {
  const row = rows.find((r) => r.canonical === "int");
  if (row === undefined || row.target === UNSUPPORTED) return undefined;
  const range = row.targetIntRange;
  if (range === undefined || range === "unbounded") return undefined;
  if (!INT_TEXT.test(range.min) || !INT_TEXT.test(range.max)) {
    throw new TypeError(`Type_Map int range is not two integers: ${JSON.stringify(range)}`);
  }
  const min = BigInt(range.min);
  const max = BigInt(range.max);
  if (min > max) throw new TypeError(`Type_Map int range has min > max: ${JSON.stringify(range)}`);
  return { min, max, targetType: row.target };
}

/** Requirement 8.2: drop trailing fractional zeros, then a dangling point; the sign and the exponent stay. */
export function normalizeDecimal(s: string): string {
  const e = s.search(/[eE]/);
  const mantissa = e < 0 ? s : s.slice(0, e);
  const exponent = e < 0 ? "" : s.slice(e);
  if (!mantissa.includes(".")) return s;
  return mantissa.replace(/0+$/, "").replace(/\.$/, "") + exponent;
}

export function decimalsEqual(a: string, b: string): boolean {
  return normalizeDecimal(a) === normalizeDecimal(b);
}

/** Float equality under the policy (Requirements 8.1, 8.4, 8.5). */
export function floatsEqual(x: number, y: number, tolerance?: FloatToleranceSpec): boolean {
  if (Number.isNaN(x) || Number.isNaN(y)) return Number.isNaN(x) && Number.isNaN(y);
  // Same binary64 value; -0 and +0 differ.
  if (tolerance === undefined) return Object.is(x, y);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return x === y;
  const d = Math.abs(x - y);
  return tolerance.kind === "absolute" ? d <= tolerance.value : d <= tolerance.value * Math.max(Math.abs(x), Math.abs(y));
}

function floatOf(c: { v: string }): number {
  const n = parseFloatText(c.v);
  if (n === undefined) throw new TypeError(`invalid float payload: ${JSON.stringify(c.v)}`);
  return n;
}

function outOfRange(v: string, bounds: IntBounds | undefined): boolean {
  if (bounds === undefined) return false;
  const n = BigInt(v);
  return n < bounds.min || n > bounds.max;
}

const RANK: Record<ValueDiffKind, number> = { value: 1, type: 2, overflow: 3 };

function worse(a: ValueDiff | undefined, b: ValueDiff | undefined): ValueDiff | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return RANK[b.kind] > RANK[a.kind] ? b : a;
}

/** Map entries are compared as two-member lists [key, value]. */
function entryItems(entries: readonly [Canonical, Canonical][]): Canonical[] {
  return entries.map(([k, v]) => ({ t: "list", v: [k, v] }));
}

/**
 * Sort key under the policy: decimals normalised and, under a tolerance, -0
 * folded to +0, at every depth. In exact mode two values are Differ-equal iff
 * their keys are `canonicalEquals`, so sorted pairing decides set and map
 * equality exactly.
 */
function sortKey(c: Canonical, policy: NumericPolicy): Canonical {
  switch (c.t) {
    case "decimal":
      return { t: "decimal", v: normalizeDecimal(c.v) };
    case "float":
      return policy.tolerance !== undefined && c.v === "-0" ? { t: "float", v: "0" } : c;
    case "list":
      return { t: "list", v: c.v.map((m) => sortKey(m, policy)) };
    case "set":
      return { t: "set", v: c.v.map((m) => sortKey(m, policy)) };
    case "map":
      return { t: "map", v: c.v.map(([k, v]): [Canonical, Canonical] => [sortKey(k, policy), sortKey(v, policy)]) };
    default:
      return c;
  }
}

function sortedByKey(items: readonly Canonical[], policy: NumericPolicy): Canonical[] {
  return items
    .map((c) => ({ c, k: sortKey(c, policy) }))
    .sort((a, b) => compareCanonical(a.k, b.k))
    .map((x) => x.c);
}

/** First source integer outside the target range in a source subtree that has no target counterpart. */
function findOverflow(s: Canonical, policy: NumericPolicy, path: string): ValueDiff | undefined {
  switch (s.t) {
    case "int":
      return outOfRange(s.v, policy.intBounds) ? { kind: "overflow", path, source: s } : undefined;
    case "list":
      for (let i = 0; i < s.v.length; i++) {
        const d = findOverflow(s.v[i], policy, `${path}[${i}]`);
        if (d !== undefined) return d;
      }
      return undefined;
    case "set":
    case "map": {
      const items = sortedByKey(s.t === "set" ? s.v : entryItems(s.v), policy);
      for (let i = 0; i < items.length; i++) {
        const d = findOverflow(items[i], policy, `${path}{${i}}`);
        if (d !== undefined) return d;
      }
      return undefined;
    }
    default:
      return undefined;
  }
}

/** One-to-one pairing where every pair is equal (Kuhn's augmenting paths). Same lengths assumed. */
function perfectMatching(a: readonly Canonical[], b: readonly Canonical[], policy: NumericPolicy): boolean {
  const n = a.length;
  const eq: boolean[][] = a.map((x) => b.map((y) => diffValues(x, y, policy, "") === undefined));
  const owner = new Array<number>(n).fill(-1);
  const augment = (i: number, seen: boolean[]): boolean => {
    for (let j = 0; j < n; j++) {
      if (!eq[i][j] || seen[j]) continue;
      seen[j] = true;
      if (owner[j] < 0 || augment(owner[j], seen)) {
        owner[j] = i;
        return true;
      }
    }
    return false;
  };
  for (let i = 0; i < n; i++) if (!augment(i, new Array<boolean>(n).fill(false))) return false;
  return true;
}

/** Sets, and maps as sets of [key, value] entries. */
function bagDiff(s: Canonical, t: Canonical, sItems: readonly Canonical[], tItems: readonly Canonical[], policy: NumericPolicy, path: string): ValueDiff | undefined {
  const ss = sortedByKey(sItems, policy);
  const ts = sortedByKey(tItems, policy);
  let acc: ValueDiff | undefined;
  const n = Math.min(ss.length, ts.length);
  for (let i = 0; i < n && acc?.kind !== "overflow"; i++) acc = worse(acc, diffValues(ss[i], ts[i], policy, `${path}{${i}}`));
  for (let i = n; i < ss.length && acc?.kind !== "overflow"; i++) acc = worse(acc, findOverflow(ss[i], policy, `${path}{${i}}`));
  if (ss.length !== ts.length) return worse(acc, { kind: "value", path, source: s, target: t });
  if (acc === undefined) return undefined;
  if (policy.tolerance !== undefined && perfectMatching(ss, ts, policy)) return undefined;
  return acc;
}

/**
 * Compare a source value with a target value under the policy. Returns
 * undefined when equal, else the most specific difference (overflow, then
 * type, then value; first position on a tie).
 */
export function diffValues(s: Canonical, t: Canonical, policy: NumericPolicy, path = "value"): ValueDiff | undefined {
  if (s.t === "int" && outOfRange(s.v, policy.intBounds)) {
    // Requirement 8.8: overflow unless the target holds the same integer exactly.
    return t.t === "int" && BigInt(s.v) === BigInt(t.v) ? undefined : { kind: "overflow", path, source: s, target: t };
  }
  if (s.t !== t.t) return findOverflow(s, policy, path) ?? { kind: "type", path, source: s, target: t };
  const leaf = (equal: boolean): ValueDiff | undefined => (equal ? undefined : { kind: "value", path, source: s, target: t });
  switch (s.t) {
    case "int":
      return leaf(BigInt(s.v) === BigInt((t as typeof s).v));
    case "float":
      return leaf(floatsEqual(floatOf(s), floatOf(t as typeof s), policy.tolerance));
    case "decimal":
      return leaf(decimalsEqual(s.v, (t as typeof s).v));
    case "list": {
      const tv = (t as typeof s).v;
      let acc: ValueDiff | undefined;
      const n = Math.min(s.v.length, tv.length);
      for (let i = 0; i < n && acc?.kind !== "overflow"; i++) acc = worse(acc, diffValues(s.v[i], tv[i], policy, `${path}[${i}]`));
      for (let i = n; i < s.v.length && acc?.kind !== "overflow"; i++) acc = worse(acc, findOverflow(s.v[i], policy, `${path}[${i}]`));
      return s.v.length === tv.length ? acc : worse(acc, { kind: "value", path, source: s, target: t });
    }
    case "set":
      return bagDiff(s, t, s.v, (t as typeof s).v, policy, path);
    case "map":
      return bagDiff(s, t, entryItems(s.v), entryItems((t as typeof s).v), policy, path);
    default:
      // null, undefined, bool, str, bytes, datetime: no numeric rule applies.
      return leaf(canonicalEquals(s, t));
  }
}

/** True when the two values are equal under the policy. */
export function valuesEqual(s: Canonical, t: Canonical, policy: NumericPolicy): boolean {
  return diffValues(s, t, policy) === undefined;
}
