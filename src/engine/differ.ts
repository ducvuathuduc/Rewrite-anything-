// Differ: compares each target Observation with the recorded source
// Observation (task 8.1; Requirements 5.2, 5.3, 5.10, 8, 9, 36.2; design "Differ").
//
// Compared fields (Requirement 5.2), with the names used in `Divergence.fields`:
//   "outcome"        return / throw / missing (no target Observation, Requirement 5.10)
//   "value"          returned Canonical_Value under the Numeric_Policy (both returned)
//   "error kind"     Error_Map target kind for the source kind vs the observed target kind (both threw)
//   "error message"  exact code points, only where message matching is set and the kinds match (Requirement 9.4)
//   "stdout"         code point by code point after each "\r\n" becomes "\n"; nothing else normalised
//   "mutated[<i>]"   post-call state of mutable argument i under the Numeric_Policy, whatever the outcomes
//
// One Case yields at most one Divergence (Requirement 9.6). Its kind is the
// first that applies in this order:
//   outcome -> unmapped error -> error kind -> error message
//   -> overflow -> type -> value (returned value) -> value (stdout) -> mutation
// and `fields` lists every compared field that differs, so nothing found is
// hidden by the choice of kind. The order after "error message" is this
// module's decision: a returned-value difference is reported by its most
// specific kind (see `./numeric-policy.ts`); a stdout-only difference has no
// kind of its own in the design's list, so it is a "value" Divergence with
// field "stdout"; mutation comes last. Requirement 36.2 asks for one "mutation"
// Divergence per differing argument, which conflicts with Requirement 9.6;
// this module keeps 9.6 and names every differing argument in `fields` and
// `detail.mutated` of the Case's one Divergence.
//
// Every Case is compared; there is no cap and no early stop (Requirements 5.3, 5.4).

import type { AdapterPair, ErrorMapRow } from "../adapters/types.js";
import type { Canonical } from "./canonical.js";
import { errorRowsFor, matchErrorKind } from "./error-hierarchy.js";
import { type NumericPolicy, type ValueDiff, diffValues, intBoundsFromTypeMap } from "./numeric-policy.js";
import { type RunConfig, matchesMessages } from "./run-config.js";
import { encodeCanonical } from "./trace-codec.js";
import type { CaseOrigin, Divergence, DivergenceDetail, DivergenceKind, MutatedArg, Observation, ObservationView } from "./types.js";

export interface DifferOptions {
  /**
   * The Error_Map rows for the Unit (its own rows first). A source kind matches
   * its exact row, else the row of its nearest ancestor (`./error-hierarchy.ts`).
   */
  errorMap: readonly ErrorMapRow[];
  /** Match a subclass to its ancestor's row (default true); false keeps exact-name matching only (scorer v2). */
  errorHierarchy?: boolean;
  policy: NumericPolicy;
  /** Message matching set for the Unit in the run configuration (Requirement 9.4). */
  messageMatching: boolean;
}

/** Differ options for one Unit from its Adapter_Pair and the run configuration. */
export function differOptions(pair: Pick<AdapterPair, "typeMap" | "errorMap">, config: RunConfig, unit: string): DifferOptions {
  const t = config.floatTolerance[unit];
  const intBounds = intBoundsFromTypeMap(pair.typeMap);
  return {
    errorMap: errorRowsFor(pair.errorMap, unit, config.errorMap?.[unit]),
    policy: {
      ...(t === undefined ? {} : { tolerance: { kind: t.kind, value: t.value } }),
      ...(intBounds === undefined ? {} : { intBounds }),
    },
    messageMatching: matchesMessages(config, unit),
  };
}

/** One replayed Case: the recorded source Observation and what the target gave. */
export interface CaseComparison {
  case: Canonical[];
  origin: CaseOrigin;
  zone: string;
  locale: string;
  source: Observation;
  target: ObservationView;
  shrunkFrom?: Canonical[];
}

/** Requirement 5.2: each "\r\n" becomes "\n"; no trimming and no other change. */
export function normalizeStdout(s: string): string {
  return s.replace(/\r\n/g, "\n");
}

/** Target kind the Error_Map gives for a source kind (exact row, then the nearest mapped ancestor), or undefined when unmapped. */
export function expectedTargetKind(errorMap: readonly ErrorMapRow[], sourceKind: string, bases?: readonly string[]): string | undefined {
  return matchErrorKind(errorMap, sourceKind, bases)?.target;
}

/** Trace_Codec text of a value (Requirement 8.9). */
function codecText(c: Canonical | undefined): string {
  if (c === undefined) return "none";
  try {
    return encodeCanonical(c);
  } catch {
    // Over a codec limit; still printable for the report.
    return JSON.stringify(c);
  }
}

function valueDetail(d: ValueDiff, policy: NumericPolicy): NonNullable<DivergenceDetail["value"]> {
  return {
    path: d.path,
    sourceType: d.source.t,
    targetType: d.target?.t ?? "none",
    sourceText: codecText(d.source),
    targetText: codecText(d.target),
    ...(d.kind === "overflow" && policy.intBounds !== undefined ? { targetIntType: policy.intBounds.targetType } : {}),
  };
}

function mutationDiffs(c: CaseComparison, target: Observation, policy: NumericPolicy): NonNullable<DivergenceDetail["mutated"]> {
  const byPos = (xs: readonly MutatedArg[]) => new Map(xs.map((m) => [m.position, m]));
  const src = byPos(c.source.mutated);
  const tgt = byPos(target.mutated);
  const positions = [...new Set([...src.keys(), ...tgt.keys()])].sort((a, b) => a - b);
  const out: NonNullable<DivergenceDetail["mutated"]> = [];
  for (const pos of positions) {
    const s = src.get(pos);
    const t = tgt.get(pos);
    const differs = s === undefined || t === undefined || diffValues(s.value, t.value, policy, `mutated[${pos}]`) !== undefined;
    if (!differs) continue;
    out.push({
      position: pos,
      name: (s ?? t)!.name,
      ...(c.case[pos] === undefined ? {} : { pre: c.case[pos] }),
      ...(s === undefined ? {} : { source: s.value }),
      ...(t === undefined ? {} : { target: t.value }),
    });
  }
  return out;
}

/** Compare one Case. Returns its one Divergence, or undefined when the Observations agree. */
export function compareCase(c: CaseComparison, opts: DifferOptions): Divergence | undefined {
  const src = c.source;
  const tgt = c.target;
  const fields: string[] = [];
  const detail: DivergenceDetail = {};
  // Checks run in precedence order, so the first kind set is the one reported.
  const found: { kind?: DivergenceKind } = {};
  const hit = (field: string, k: DivergenceKind): void => {
    fields.push(field);
    found.kind ??= k;
  };

  // Outcome (Requirements 9.2, 5.10).
  if (tgt.kind === "missing" || tgt.kind !== src.kind) hit("outcome", "outcome");

  // Errors (Requirements 9.3-9.5).
  const expected =
    src.kind !== "throw"
      ? undefined
      : opts.errorHierarchy === false
        ? opts.errorMap.find((r) => r.source === src.error.kind)?.target
        : expectedTargetKind(opts.errorMap, src.error.kind, src.error.bases);
  if (src.kind === "throw" && tgt.kind === "throw") {
    if (expected === undefined) hit("error kind", "unmapped error");
    else if (expected !== tgt.error.kind) hit("error kind", "error kind");
    else if (opts.messageMatching && src.error.message !== tgt.error.message) hit("error message", "error message");
  }

  // Returned value (Requirements 8.1-8.5, 8.8).
  let valueDiff: ValueDiff | undefined;
  if (src.kind === "return" && tgt.kind === "return") {
    valueDiff = diffValues(src.value, tgt.value, opts.policy, "value");
    if (valueDiff !== undefined) hit("value", valueDiff.kind);
  }

  if (tgt.kind !== "missing") {
    // Stdout (Requirement 5.2).
    if (normalizeStdout(src.stdout) !== normalizeStdout(tgt.stdout)) hit("stdout", "value");
    // Mutable-argument post-call state (Requirement 36.2).
    const mutated = mutationDiffs(c, tgt, opts.policy);
    for (const m of mutated) hit(`mutated[${m.position}]`, "mutation");
    if (mutated.length > 0) detail.mutated = mutated;
  }

  const kind = found.kind;
  if (kind === undefined) return undefined;

  if (src.kind === "throw" || tgt.kind !== "return") {
    // Requirement 9.7 (also given whenever either side threw or the target is missing).
    detail.error = {
      sourceKind: src.kind === "throw" ? src.error.kind : "none",
      expectedTargetKind: expected ?? "none",
      targetOutcome: tgt.kind,
      targetKind: tgt.kind === "throw" ? tgt.error.kind : "none",
      ...(src.kind === "throw" ? { sourceMessage: src.error.message } : {}),
      ...(tgt.kind === "throw" ? { targetMessage: tgt.error.message } : {}),
    };
  }
  if (valueDiff !== undefined) detail.value = valueDetail(valueDiff, opts.policy);

  return {
    case: c.case,
    origin: c.origin,
    zone: c.zone,
    locale: c.locale,
    kind,
    fields,
    source: src,
    target: tgt,
    ...(c.shrunkFrom === undefined ? {} : { shrunkFrom: c.shrunkFrom }),
    detail,
  };
}

/** Compare every Case (Requirement 5.3) and return every Divergence in Case order, no cap (Requirement 5.4). */
export function compareCases(cases: Iterable<CaseComparison>, opts: DifferOptions): Divergence[] {
  const out: Divergence[] = [];
  for (const c of cases) {
    const d = compareCase(c, opts);
    if (d !== undefined) out.push(d);
  }
  return out;
}
