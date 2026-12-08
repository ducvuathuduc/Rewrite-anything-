// Feature: polyglot-parity-toolkit, 9 - Decimal normalisation
/**
 * Property 9: Decimal normalisation (task 8.5).
 * **Validates: Requirements 8.2**
 *
 * For all decimal strings, the Differ treats two decimals as equal iff their
 * digit strings are equal after removing trailing fractional zeros and any
 * dangling decimal point, keeping the sign: "1.50" = "1.5", "2.0" = "2",
 * "1.5" != "1.50001", "-0" != "0".
 *
 * Each value is built from a normal form ("core": no trailing fractional zero,
 * no dangling point) plus padding (trailing fractional zeros, or a point with
 * zero or more zeros when the core has no point). Equality is checked both with
 * `decimalsEqual` and end to end through `compareCase`.
 *
 * On failure fast-check prints the seed; rerun with DECIMAL_PROP_SEED=<seed>.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { AdapterPair } from "../../src/adapters/types.js";
import { decimal, int } from "../../src/engine/canonical.js";
import { type CaseComparison, compareCase, differOptions } from "../../src/engine/differ.js";
import { decimalsEqual, normalizeDecimal } from "../../src/engine/numeric-policy.js";
import { createSecretTest } from "../../src/engine/pinned-env.js";
import { loadRunConfig, unitId } from "../../src/engine/run-config.js";
import type { Observation } from "../../src/engine/types.js";

const seedEnv = process.env.DECIMAL_PROP_SEED;
const RUNS: fc.Parameters<unknown> = { numRuns: 500, ...(seedEnv === undefined ? {} : { seed: Number(seedEnv) }) };

const UNIT = unitId({ file: "src/money.py", symbol: "split" });
const pair: Pick<AdapterPair, "typeMap" | "errorMap"> = { typeMap: [], errorMap: [] };
const opts = differOptions(
  pair,
  loadRunConfig(undefined, { support: [{ adapter: "source adapter", zones: ["UTC"], locales: ["en-US"] }], secret: createSecretTest([]), units: [UNIT] }),
  UNIT,
);
const ret = (v: string): Observation => ({ kind: "return", value: decimal(v), stdout: "", mutated: [] });
/** True when the Differ reports no Divergence for decimal returns a and b. */
const differEqual = (a: string, b: string): boolean => {
  const c: CaseComparison = { case: [int(1)], origin: "real", zone: "UTC", locale: "en-US", source: ret(a), target: ret(b) };
  return compareCase(c, opts) === undefined;
};

const digit = fc.constantFrom(..."0123456789".split(""));
const nonZeroDigit = fc.constantFrom(..."123456789".split(""));
const digits = (min: number, max: number) => fc.array(digit, { minLength: min, maxLength: max }).map((d) => d.join(""));

/** Integer part: "0" or no leading zero. */
const intPart = fc.oneof(fc.constant("0"), fc.tuple(nonZeroDigit, digits(0, 12)).map(([h, t]) => h + t));
/** Fractional part of a core: empty, or ending in a non-zero digit. */
const fracPart = fc.oneof(fc.constant(""), fc.tuple(digits(0, 12), nonZeroDigit).map(([h, t]) => h + t));

interface Core {
  neg: boolean;
  int: string;
  frac: string;
}
const core: fc.Arbitrary<Core> = fc.record({ neg: fc.boolean(), int: intPart, frac: fracPart });
const show = (c: Core): string => (c.neg ? "-" : "") + c.int + (c.frac === "" ? "" : "." + c.frac);

/** Padding for a core: a number of trailing zeros, and whether a point is added (required when the core has none). */
const padding = fc.record({ zeros: fc.nat({ max: 8 }), point: fc.boolean() });
const pad = (c: Core, p: { zeros: number; point: boolean }): string => {
  const s = show(c);
  if (c.frac !== "") return s + "0".repeat(p.zeros);
  // No point in the core: zeros are only fractional after a point.
  return p.point || p.zeros > 0 ? s + "." + "0".repeat(p.zeros) : s;
};

/** A core with one significant digit (integer or fractional) changed to another digit. */
const coreWithChangedDigit = core.chain((c) => {
  const all = c.int + c.frac;
  return fc.tuple(fc.nat({ max: all.length - 1 }), fc.integer({ min: 1, max: 9 })).map(([i, bump]) => {
    const nd = String((Number(all[i]) + bump) % 10);
    const changed = all.slice(0, i) + nd + all.slice(i + 1);
    return [c, { neg: c.neg, int: changed.slice(0, c.int.length), frac: changed.slice(c.int.length) }] as const;
  });
});

describe("Property 9: Decimal normalisation (Requirement 8.2)", () => {
  it("trailing fractional zeros and a dangling point never change equality", () => {
    fc.assert(
      fc.property(core, padding, padding, (c, p1, p2) => {
        const a = pad(c, p1);
        const b = pad(c, p2);
        expect(normalizeDecimal(a)).toBe(show(c));
        expect(decimalsEqual(a, b)).toBe(true);
        expect(decimalsEqual(a, show(c))).toBe(true);
        expect(differEqual(a, b)).toBe(true);
      }),
      RUNS,
    );
  });

  it("changing any significant digit makes the decimals unequal, with any padding", () => {
    fc.assert(
      fc.property(coreWithChangedDigit, padding, padding, ([c, d], p1, p2) => {
        const a = pad(c, p1);
        const b = pad(d, p2);
        expect(decimalsEqual(a, b)).toBe(false);
        expect(differEqual(a, b)).toBe(false);
      }),
      RUNS,
    );
  });

  it('changing the sign makes the decimals unequal, including "-0" vs "0"', () => {
    fc.assert(
      fc.property(core, padding, padding, (c, p1, p2) => {
        const a = pad(c, p1);
        const b = pad({ ...c, neg: !c.neg }, p2);
        expect(decimalsEqual(a, b)).toBe(false);
        expect(differEqual(a, b)).toBe(false);
      }),
      RUNS,
    );
    for (const [a, b] of [["-0", "0"], ["-0.0", "0"], ["-0.", "0.00"]]) {
      expect(decimalsEqual(a, b)).toBe(false);
      expect(differEqual(a, b)).toBe(false);
    }
  });

  it("normalisation is idempotent", () => {
    const anyDecimal = fc.oneof(
      fc.tuple(core, padding).map(([c, p]) => pad(c, p)),
      fc.stringMatching(/^-?\d{1,6}(\.\d{0,6})?([eE][+-]?\d{1,3})?$/),
    );
    fc.assert(
      fc.property(anyDecimal, (s) => {
        const n = normalizeDecimal(s);
        expect(normalizeDecimal(n)).toBe(n);
        expect(decimalsEqual(s, n)).toBe(true);
      }),
      RUNS,
    );
  });
});
