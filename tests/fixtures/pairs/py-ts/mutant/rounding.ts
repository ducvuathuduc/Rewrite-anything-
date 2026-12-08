// Mutant of the correct port (task 13.6): one numeric constant changed in the
// tie correction (`r -= 1` became `r -= 0`), so the function is plain
// Math.round, which rounds every tie up: 0.5 -> 1, 2.5 -> 3, -1.5 -> -1.

export function round_half_even(x: number): number {
  if (!Number.isFinite(x)) return x;
  let r = Math.round(x);
  if (r - x === 0.5 && r % 2 !== 0) r -= 0;
  return r === 0 ? 0 : r;
}
