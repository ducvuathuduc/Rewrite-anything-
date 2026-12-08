// Counter-based splitmix64 PRNG for the Fuzzer (task 9.1; Requirement 7.9;
// design "Fuzzer").
//
// Output number k (0-based) of the stream seeded with s is
//   mix64(s + (k + 1) * GAMMA mod 2^64)
// with the splitmix64 finaliser of Steele, Lea and Flood (the reference
// `splitmix64.c` by Vigna). All arithmetic is BigInt modulo 2^64, so the same
// seed gives the same numbers on every machine and in every harness that
// implements the same three lines. Being counter-based, any output can be
// computed directly (`splitmix64(seed, k)`), and the Fuzzer derives one
// independent stream per Case from (run seed, Case index).
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

const MASK64 = (1n << 64n) - 1n;
const TWO_64 = 1n << 64n;

/** The splitmix64 increment (golden ratio). */
export const GAMMA = 0x9e3779b97f4a7c15n;

/** The splitmix64 output finaliser. Input and output are unsigned 64-bit. */
export function mix64(z: bigint): bigint {
  z = BigInt.asUintN(64, z);
  z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
  z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
  return z ^ (z >> 31n);
}

/** Output number `counter` (0-based) of the splitmix64 stream seeded with `seed`. */
export function splitmix64(seed: bigint, counter: bigint): bigint {
  return mix64((BigInt.asUintN(64, seed) + (counter + 1n) * GAMMA) & MASK64);
}

/** A splitmix64 stream with its own counter. */
export class Prng {
  readonly seed: bigint;
  private counter = 0n;

  constructor(seed: bigint | number) {
    if (typeof seed === "number" && !Number.isSafeInteger(seed)) throw new RangeError(`Prng seed must be an integer: ${seed}`);
    this.seed = BigInt.asUintN(64, BigInt(seed));
  }

  /** Stream for one sub-key, for example the Case index; independent of this stream's counter. */
  derive(key: bigint | number): Prng {
    return new Prng(splitmix64(this.seed ^ mix64(BigInt(key)), 0n));
  }

  /** Numbers drawn so far. */
  get drawn(): bigint {
    return this.counter;
  }

  /** Next unsigned 64-bit value. */
  nextU64(): bigint {
    return splitmix64(this.seed, this.counter++);
  }

  /** Uniform in [0, n) for n >= 1, by rejection (no modulo bias). */
  below(n: bigint): bigint {
    if (n < 1n) throw new RangeError(`below(${n}): n must be at least 1`);
    if (n > TWO_64) {
      // Wider than one draw: concatenate draws, then reject.
      let bits = 0n;
      while (1n << bits < n) bits += 64n;
      const limit = (1n << bits) - ((1n << bits) % n);
      for (;;) {
        let u = 0n;
        for (let b = 0n; b < bits; b += 64n) u = (u << 64n) | this.nextU64();
        if (u < limit) return u % n;
      }
    }
    const limit = TWO_64 - (TWO_64 % n);
    for (;;) {
      const u = this.nextU64();
      if (u < limit) return u % n;
    }
  }

  /** Uniform integer in [lo, hi], inclusive. */
  bigIntIn(lo: bigint, hi: bigint): bigint {
    if (lo > hi) throw new RangeError(`bigIntIn(${lo}, ${hi}): lo > hi`);
    return lo + this.below(hi - lo + 1n);
  }

  /** Uniform integer in [lo, hi], inclusive, for safe-integer bounds. */
  intIn(lo: number, hi: number): number {
    return Number(this.bigIntIn(BigInt(lo), BigInt(hi)));
  }

  /** Uniform float in [0, 1) with 53 random bits. */
  nextDouble(): number {
    return Number(this.nextU64() >> 11n) / 2 ** 53;
  }

  nextBool(): boolean {
    return (this.nextU64() & 1n) === 1n;
  }

  /** True with probability num/den. */
  chance(num: number, den: number): boolean {
    return this.intIn(0, den - 1) < num;
  }

  pick<T>(items: readonly T[]): T {
    if (items.length === 0) throw new RangeError("pick: empty list");
    return items[this.intIn(0, items.length - 1)];
  }
}
