// Divergence shrinker (task 9.1; Requirement 7.7; design "Fuzzer" and
// "Research findings / Shrinking").
//
// Greedy and replay-based: for each argument in order, try simpler candidate
// values (integers and floats closer to 0, strings, bytes, lists, sets and maps
// shorter, then their members simpler), replay the candidate Case on both
// sides, and accept it when it still diverges on the same compared field.
// Accepted steps are strictly smaller under `compareArgsSize`, so the loop
// ends; it also stops after 1,000 replays or 60 seconds, whichever comes
// first. A "step" here is one replay of a candidate (accepted or not), which
// bounds the number of adapter runs; candidates that are not smaller, or that
// the Type_Map cannot carry, are skipped without a replay.
//
// `shrinkAndRecord` then records the shrunk Case's source Observation into the
// Unit's Trace_File through the Recorder (`appendCases`, digest recomputed)
// and returns the original and the shrunk Divergence for the Parity_Report.
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import type { SourceAdapter, TargetAdapter, TypeMapRow } from "../adapters/types.js";
import {
  type Canonical,
  bytes,
  compareArgsSize,
  compareSize,
  datetime,
  decimal,
  float,
  int,
  list,
  map,
  parseFloatText,
  set,
  str,
  canonicalEquals,
} from "./canonical.js";
import { type DifferOptions, compareCase } from "./differ.js";
import { unrepresentableInput } from "./fuzzer.js";
import { combinations } from "./pinned-env.js";
import { type AppendResult, appendCases } from "./recorder.js";
import type { Sandbox } from "./sandbox.js";
import type { CaseOrigin, Divergence, PinnedEnv, UnitSignature } from "./types.js";

export const SHRINK_MAX_STEPS = 1_000;
export const SHRINK_TIME_LIMIT_MS = 60_000;

/** Replays a candidate Case; returns its Divergence, or undefined when the sides agree (or the source gave no Observation). */
export type DivergenceCheck = (args: Canonical[]) => Promise<Divergence | undefined>;

export interface ShrinkOptions {
  args: readonly Canonical[];
  /** The compared field every accepted step must still diverge on (a member of `Divergence.fields`). */
  field: string;
  check: DivergenceCheck;
  /** At most 1,000. */
  maxSteps?: number;
  /** At most 60,000. */
  timeLimitMs?: number;
  /** Clock in milliseconds; default `performance.now`. */
  now?: () => number;
  /** With a signature, candidates the Type_Map cannot carry are skipped (Requirement 7.8). */
  typeMap?: readonly TypeMapRow[];
  signature?: UnitSignature;
}

export interface ShrinkResult {
  original: Canonical[];
  shrunk: Canonical[];
  field: string;
  /** Replays run. */
  steps: number;
  /** Replays accepted. */
  accepted: number;
  stoppedBy: "fixpoint" | "step limit" | "time limit";
  /** Divergence of the last accepted step; absent when no step was accepted. */
  divergence?: Divergence;
}

// ---------------------------------------------------------------------------
// Candidates

function bigintCandidates(x: bigint): bigint[] {
  if (x === 0n) return [];
  const out = [0n, x / 2n];
  if (x < 0n) out.push(-x);
  out.push(x < 0n ? x + 1n : x - 1n);
  return out;
}

function floatCandidates(x: number): number[] {
  if (Number.isNaN(x)) return [0, Infinity];
  if (!Number.isFinite(x)) return x > 0 ? [0, 1, Number.MAX_VALUE] : [0, -1, Infinity];
  if (x === 0) return Object.is(x, -0) ? [0] : [];
  const out = [0, Math.sign(x), Math.trunc(x), x / 2];
  if (x < 0) out.push(-x);
  return out;
}

function decimalCandidates(v: string): string[] {
  const m = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE][+-]?\d+)?$/.exec(v);
  if (m === null) return ["0"];
  const [, sign, whole, frac = ""] = m;
  const w = whole === "" ? "0" : whole;
  const out = ["0"];
  if (sign !== "") out.push(v.slice(1));
  if (frac !== "") {
    out.push(`${sign}${w}`);
    const f = frac.slice(0, -1);
    out.push(f === "" ? `${sign}${w}` : `${sign}${w}.${f}`);
  }
  if (w.length > 1) out.push(`${sign}${w.slice(0, -1)}${frac === "" ? "" : `.${frac}`}`);
  return out;
}

/** Shorter versions of a sequence: empty, each half, without the first, without the last. */
function shorter<T>(xs: readonly T[]): T[][] {
  const n = xs.length;
  if (n === 0) return [];
  const h = Math.floor(n / 2);
  const out: T[][] = [[], xs.slice(0, h), xs.slice(h), xs.slice(1), xs.slice(0, -1)];
  // Dropping single members of a short sequence.
  for (let i = 1; i < Math.min(n - 1, 8); i++) out.push([...xs.slice(0, i), ...xs.slice(i + 1)]);
  return out;
}

const MEMBER_CANDIDATES = 4;

/** Members replaced, one at a time, by their first few candidates. */
function memberSteps(members: readonly Canonical[]): Canonical[][] {
  const out: Canonical[][] = [];
  members.forEach((m, i) => {
    for (const c of shrinkCandidates(m).slice(0, MEMBER_CANDIDATES)) {
      const next = [...members];
      next[i] = c;
      out.push(next);
    }
  });
  return out;
}

function unique(members: readonly Canonical[]): boolean {
  for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) if (canonicalEquals(members[i], members[j])) return false;
  return true;
}

/**
 * Simpler values of the same Canonical_Value type, most aggressive first. The
 * list may hold values that are not smaller; `shrink` keeps only those that
 * are strictly smaller under `compareSize`.
 */
export function shrinkCandidates(c: Canonical): Canonical[] {
  switch (c.t) {
    case "null":
    case "undefined":
      return [];
    case "bool":
      return c.v ? [{ t: "bool", v: false }] : [];
    case "int":
      return bigintCandidates(BigInt(c.v)).map((x) => int(x));
    case "float": {
      const x = parseFloatText(c.v);
      return x === undefined ? [] : floatCandidates(x).map((n) => float(n));
    }
    case "decimal":
      return decimalCandidates(c.v).map((d) => decimal(d));
    case "str":
      return shorter([...c.v]).map((cps) => str(cps.join("")));
    case "bytes":
      return shorter([...Buffer.from(c.v, "base64")]).map((b) => bytes(Uint8Array.from(b)));
    case "datetime": {
      const ms = BigInt(c.v.ms);
      const zone = c.v.zone;
      const out = bigintCandidates(ms).map((x) => datetime(x, zone));
      if (zone !== undefined) out.push(datetime(ms));
      return out;
    }
    case "list":
      return [...shorter(c.v), ...memberSteps(c.v)].map((v) => list(v));
    case "set":
      return [...shorter(c.v), ...memberSteps(c.v).filter(unique)].map((v) => set(v));
    case "map": {
      const entries = c.v;
      const out: [Canonical, Canonical][][] = shorter(entries);
      entries.forEach(([k, v], i) => {
        for (const cv of shrinkCandidates(v).slice(0, MEMBER_CANDIDATES)) {
          const next = [...entries];
          next[i] = [k, cv];
          out.push(next);
        }
        for (const ck of shrinkCandidates(k).slice(0, MEMBER_CANDIDATES)) {
          if (entries.some(([o], j) => j !== i && canonicalEquals(o, ck))) continue;
          const next = [...entries];
          next[i] = [ck, v];
          out.push(next);
        }
      });
      return out.map((e) => map(e));
    }
  }
}

// ---------------------------------------------------------------------------
// Shrink loop

/** Greedy shrink of one diverging Case (see the header). */
export async function shrink(opts: ShrinkOptions): Promise<ShrinkResult> {
  const maxSteps = Math.min(opts.maxSteps ?? SHRINK_MAX_STEPS, SHRINK_MAX_STEPS);
  const timeLimit = Math.min(opts.timeLimitMs ?? SHRINK_TIME_LIMIT_MS, SHRINK_TIME_LIMIT_MS);
  const now = opts.now ?? (() => performance.now());
  const start = now();
  const original = [...opts.args];
  let cur = [...opts.args];
  let steps = 0;
  let accepted = 0;
  let divergence: Divergence | undefined;
  const done = (stoppedBy: ShrinkResult["stoppedBy"]): ShrinkResult => ({
    original,
    shrunk: cur,
    field: opts.field,
    steps,
    accepted,
    stoppedBy,
    ...(divergence === undefined ? {} : { divergence }),
  });

  for (;;) {
    let progressed = false;
    for (let pos = 0; pos < cur.length; pos++) {
      let improved = true;
      while (improved) {
        improved = false;
        for (const cand of shrinkCandidates(cur[pos])) {
          if (compareSize(cand, cur[pos]) >= 0) continue;
          const next = [...cur];
          next[pos] = cand;
          if (compareArgsSize(next, cur) >= 0) continue;
          if (opts.signature !== undefined && unrepresentableInput(next, opts.signature, opts.typeMap) !== undefined) continue;
          if (steps >= maxSteps) return done("step limit");
          if (now() - start >= timeLimit) return done("time limit");
          steps++;
          const d = await opts.check(next);
          if (d !== undefined && d.fields.includes(opts.field)) {
            cur = next;
            accepted++;
            divergence = d;
            improved = true;
            progressed = true;
            break;
          }
        }
      }
    }
    if (!progressed) return done("fixpoint");
  }
}

// ---------------------------------------------------------------------------
// Replay check and recording

export interface ReplayCheckOptions {
  source: SourceAdapter;
  target: TargetAdapter;
  repoRoot: string;
  portDir: string;
  signature: UnitSignature;
  /** The Pinned_Environment; the check runs under the given zone and locale. */
  env: PinnedEnv;
  zone: string;
  locale: string;
  differ: DifferOptions;
  origin?: CaseOrigin;
  seed?: number;
}

/** A DivergenceCheck that runs the candidate once on each side and compares with the Differ. */
export function replayCheck(opts: ReplayCheckOptions): DivergenceCheck {
  const env = combinations(opts.env).find((c) => c.zone === opts.zone && c.locale === opts.locale);
  if (env === undefined) throw new RangeError(`zone ${opts.zone} / locale ${opts.locale} is not in the Pinned_Environment`);
  const origin = opts.origin ?? "generated";
  return async (args) => {
    const cs = { origin, ...(opts.seed === undefined ? {} : { seed: opts.seed }), args };
    const source = await opts.source.runCase(opts.repoRoot, opts.signature, cs, env);
    if (source.kind === "missing") return undefined;
    const target = await opts.target.runCase(opts.portDir, opts.signature, cs, env);
    return compareCase({ case: args, origin, zone: env.zone, locale: env.locale, source, target }, opts.differ);
  };
}

export interface ShrinkAndRecordOptions extends Omit<ReplayCheckOptions, "zone" | "locale" | "origin"> {
  /** The Divergence to shrink. */
  divergence: Divergence;
  /** Compared field to keep; default the Divergence's first field. */
  field?: string;
  typeMap?: readonly TypeMapRow[];
  sandbox: Sandbox;
  /** The Unit's Trace_File, relative to the sandbox output directory or absolute. */
  tracePath: string;
  keyValues?: readonly string[];
  maxSteps?: number;
  timeLimitMs?: number;
  now?: () => number;
}

export interface ShrinkReport {
  original: Divergence;
  /** The shrunk Case's Divergence with `shrunkFrom` set; absent when no step was accepted. */
  shrunk?: Divergence;
  shrink: ShrinkResult;
  /** The Recorder's append of the shrunk Case; absent when no step was accepted (nothing new to record). */
  record?: AppendResult;
}

/**
 * Shrinks a Divergence by replay and records the shrunk Case's source
 * Observation into the Trace_File as a Generated_Input (Requirement 7.7).
 */
export async function shrinkAndRecord(opts: ShrinkAndRecordOptions): Promise<ShrinkReport> {
  const original = opts.divergence;
  const field = opts.field ?? original.fields[0];
  if (field === undefined) throw new RangeError("the Divergence has no compared field to shrink on");
  const check = replayCheck({ ...opts, zone: original.zone, locale: original.locale, origin: "generated" });
  const result = await shrink({
    args: original.case,
    field,
    check,
    maxSteps: opts.maxSteps,
    timeLimitMs: opts.timeLimitMs,
    now: opts.now,
    typeMap: opts.typeMap,
    signature: opts.signature,
  });
  if (result.divergence === undefined) return { original, shrink: result };
  const shrunk: Divergence = { ...result.divergence, shrunkFrom: result.original };
  const record = await appendCases({
    repoRoot: opts.repoRoot,
    adapter: opts.source,
    signature: opts.signature,
    sandbox: opts.sandbox,
    tracePath: opts.tracePath,
    cases: [{ origin: "generated", ...(opts.seed === undefined ? {} : { seed: opts.seed }), args: result.shrunk }],
    keyValues: opts.keyValues,
  });
  return { original, shrunk, shrink: result, record };
}
