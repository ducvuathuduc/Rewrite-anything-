// Correct TypeScript port of rounding.py#round_half_even (task 13.6).
// Math.round sends a tie up (toward +Infinity); the tie correction moves an odd
// result back down by one, which gives Python's half-even rounding. `r - x` is
// exact here, so the tie test is exact. A zero result is returned as +0, like
// Python's float(round(-0.4)) == 0.0.

export function round_half_even(x: number): number {
  if (!Number.isFinite(x)) return x;
  let r = Math.round(x);
  if (r - x === 0.5 && r % 2 !== 0) r -= 1;
  return r === 0 ? 0 : r;
}
