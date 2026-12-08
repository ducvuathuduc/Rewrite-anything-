// Feature: polyglot-parity-toolkit, 10 - Integer overflow detection
/**
 * Property 10: Integer overflow detection (task 8.6).
 * **Validates: Requirements 8.8**
 *
 * For all source integers and target integer widths given by the Type_Map, the
 * Differ reports an "overflow" Divergence naming the source value and target
 * type iff the source value lies outside the target width and the target
 * Observation does not equal the source value exactly.
 *
 * Targets: int32, int64, uint64 and the 2^53 safe-integer range of a JS
 * `number`, plus an unbounded target that never overflows. Source integers are
 * drawn near each bound and across a wide range; target values are the exact
 * source, a wrapped (two's-complement style) value, a clamped value, a float of
 * the same magnitude, a string, or any integer. Each value is compared at the
 * top level and nested inside a list or a map, through `differOptions` and
 * `compareCase` as the CLI does.
 *
 * On failure fast-check prints the seed; rerun with OVERFLOW_PROP_SEED=<seed>.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { AdapterPair, TypeMapRow } from "../../src/adapters/types.js";
import { type Canonical, float, int, list, map, str } from "../../src/engine/canonical.js";
import { type CaseComparison, type DifferOptions, compareCase, differOptions } from "../../src/engine/differ.js";
import { createSecretTest } from "../../src/engine/pinned-env.js";
import { loadRunConfig, unitId } from "../../src/engine/run-config.js";
import { encodeCanonical } from "../../src/engine/trace-codec.js";
import type { Observation } from "../../src/engine/types.js";

const seedEnv = process.env.OVERFLOW_PROP_SEED;
const RUNS: fc.Parameters<unknown> = { numRuns: 300, ...(seedEnv === undefined ? {} : { seed: Number(seedEnv) }) };

const UNIT = unitId({ file: "src/money.py", symbol: "split" });
const config = loadRunConfig(undefined, {
  support: [{ adapter: "source adapter", zones: ["UTC"], locales: ["en-US"] }],
  secret: createSecretTest([]),
  units: [UNIT],
});

interface Width {
  targetType: string;
  min: bigint;
  max: bigint;
}
const WIDTHS: readonly Width[] = [
  { targetType: "int32", min: -(2n ** 31n), max: 2n ** 31n - 1n },
  { targetType: "int64", min: -(2n ** 63n), max: 2n ** 63n - 1n },
  { targetType: "uint64", min: 0n, max: 2n ** 64n - 1n },
  { targetType: "number", min: -(2n ** 53n - 1n), max: 2n ** 53n - 1n },
];

const optionsFor = (row: TypeMapRow): DifferOptions => {
  const pair: Pick<AdapterPair, "typeMap" | "errorMap"> = { typeMap: [row, { canonical: "float", source: "float", target: "float64" }], errorMap: [] };
  return differOptions(pair, config, UNIT);
};
const boundedOptions = (w: Width): DifferOptions =>
  optionsFor({ canonical: "int", source: "int", target: w.targetType, targetIntRange: { min: String(w.min), max: String(w.max) } });
const unboundedOptions = optionsFor({ canonical: "int", source: "int", target: "bigint", targetIntRange: "unbounded" });

const ret = (value: Canonical): Observation => ({ kind: "return", value, stdout: "", mutated: [] });
const run = (s: Canonical, t: Canonical, opts: DifferOptions) => {
  const c: CaseComparison = { case: [int(5)], origin: "real", zone: "UTC", locale: "en-US", source: ret(s), target: ret(t) };
  return compareCase(c, opts);
};

const width = fc.constantFrom(...WIDTHS);

/** Source integers near the bounds of `w` (±4) and across ±2^70. */
const sourceInt = (w: Width): fc.Arbitrary<bigint> =>
  fc.oneof(
    fc.tuple(fc.constantFrom(w.min, w.max, 0n), fc.bigInt({ min: -4n, max: 4n })).map(([e, d]) => e + d),
    fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }),
    fc.bigInt({ min: w.min, max: w.max }),
  );

const wrap = (s: bigint, w: Width): bigint => {
  const span = w.max - w.min + 1n;
  return ((((s - w.min) % span) + span) % span) + w.min;
};
const toFloat = (s: bigint): Canonical => float(Number(s));

/** Target values for source `s`: what a port might return, including the exact source. */
const targetFor = (s: bigint, w: Width): fc.Arbitrary<Canonical> =>
  fc.oneof(
    fc.constant(int(s)),
    fc.constant(int(wrap(s, w))),
    fc.constant(int(s < w.min ? w.min : s > w.max ? w.max : s)),
    fc.constant(int(s + 1n)),
    fc.constant(toFloat(s)),
    fc.constant(str(s.toString())),
    fc.bigInt({ min: -(2n ** 70n), max: 2n ** 70n }).map(int),
  );

/** In-range filler integers, equal on both sides (0..1000 fits every width, uint64 included). */
const filler = fc.bigInt({ min: 0n, max: 1000n }).map(int);

type Nest = { kind: "top" } | { kind: "list"; before: Canonical[]; after: Canonical[] } | { kind: "map"; others: number; at: number };
const nest: fc.Arbitrary<Nest> = fc.oneof(
  fc.constant<Nest>({ kind: "top" }),
  fc.record({ kind: fc.constant("list" as const), before: fc.array(filler, { maxLength: 4 }), after: fc.array(filler, { maxLength: 4 }) }),
  fc.nat({ max: 5 }).chain((others) => fc.record({ kind: fc.constant("map" as const), others: fc.constant(others), at: fc.nat({ max: others }) })),
);

/** Place `v` at the nest position; returns the value and the Differ path of `v`. */
const place = (n: Nest, v: Canonical, fill: Canonical): { value: Canonical; path: string } => {
  switch (n.kind) {
    case "top":
      return { value: v, path: "value" };
    case "list":
      return { value: list([...n.before, v, ...n.after]), path: `value[${n.before.length}]` };
    case "map": {
      // Keys k0..k5 sort in index order, so entry `at` sits at sorted position `at`.
      const entries: [Canonical, Canonical][] = [];
      for (let i = 0; i <= n.others; i++) entries.push([str(`k${i}`), i === n.at ? v : fill]);
      return { value: map(entries), path: `value{${n.at}}[1]` };
    }
  }
};

const isExact = (s: bigint, t: Canonical): boolean => t.t === "int" && BigInt(t.v) === s;

describe("Property 10: Integer overflow detection (Requirement 8.8)", () => {
  it('reports "overflow" naming the value and target type iff the source is out of range and the target differs', () => {
    const arb = width.chain((w) =>
      sourceInt(w).chain((s) => fc.record({ w: fc.constant(w), s: fc.constant(s), t: targetFor(s, w), n: nest, fill: filler })),
    );
    fc.assert(
      fc.property(arb, ({ w, s, t, n, fill }) => {
        const src = place(n, int(s), fill);
        const tgt = place(n, t, fill);
        const d = run(src.value, tgt.value, boundedOptions(w));
        const outside = s < w.min || s > w.max;
        const expectOverflow = outside && !isExact(s, t);
        expect(d?.kind === "overflow").toBe(expectOverflow);
        if (expectOverflow) {
          expect(d!.fields).toEqual(["value"]);
          expect(d!.detail?.value).toMatchObject({
            path: src.path,
            sourceType: "int",
            sourceText: encodeCanonical(int(s)),
            targetIntType: w.targetType,
          });
        } else if (isExact(s, t)) {
          // Exact reproduction, in range or not: no Divergence at all.
          expect(d).toBeUndefined();
        } else {
          // In range and different: an ordinary value or type Divergence.
          expect(d?.kind === "value" || d?.kind === "type").toBe(true);
          expect(d!.detail?.value?.targetIntType).toBeUndefined();
        }
      }),
      RUNS,
    );
  });

  it("never reports overflow for an unbounded target integer", () => {
    const arb = width.chain((w) =>
      sourceInt(w).chain((s) => fc.record({ s: fc.constant(s), t: targetFor(s, w), n: nest, fill: filler })),
    );
    fc.assert(
      fc.property(arb, ({ s, t, n, fill }) => {
        const d = run(place(n, int(s), fill).value, place(n, t, fill).value, unboundedOptions);
        expect(d?.kind).not.toBe("overflow");
        if (isExact(s, t)) expect(d).toBeUndefined();
        else expect(d?.kind === "value" || d?.kind === "type").toBe(true);
      }),
      RUNS,
    );
  });

  it("bound edges: min and max fit, min - 1 and max + 1 overflow unless reproduced exactly", () => {
    for (const w of WIDTHS) {
      const opts = boundedOptions(w);
      for (const s of [w.min, w.max]) expect(run(int(s), int(s), opts)).toBeUndefined();
      for (const s of [w.min - 1n, w.max + 1n]) {
        expect(run(int(s), int(s), opts)).toBeUndefined();
        const d = run(int(s), int(wrap(s, w)), opts)!;
        expect(d.kind).toBe("overflow");
        expect(d.detail?.value).toMatchObject({ sourceText: encodeCanonical(int(s)), targetIntType: w.targetType });
      }
    }
  });
});
