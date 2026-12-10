// Small, dependency-free statistics used by the graph benchmarks.
import { rng } from "./mutate.js";

/** Wilson score interval (95% by default) for k successes out of n. */
export function wilson(k: number, n: number, z = 1.959964): [number, number] {
  if (n === 0) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n;
  const c = (p + (z * z) / (2 * n)) / d;
  const h = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, c - h), Math.min(1, c + h)];
}

function logC(n: number, k: number): number {
  let s = 0;
  for (let i = 1; i <= k; i++) s += Math.log(n - k + i) - Math.log(i);
  return s;
}
/** Exact two-sided binomial test of b vs c discordant pairs (McNemar exact / sign test). */
export function mcnemarExact(b: number, c: number): number {
  const n = b + c;
  if (n === 0) return 1;
  const k = Math.min(b, c);
  let p = 0;
  for (let i = 0; i <= k; i++) p += Math.exp(logC(n, i) - n * Math.LN2);
  return Math.min(1, 2 * p);
}

/** Paired bootstrap CI for the mean of per-item differences (percentile method). */
export function bootstrapMeanCI(diffs: number[], seed = 20261210, reps = 5000, alpha = 0.05): { mean: number; lo: number; hi: number } {
  const n = diffs.length;
  if (n === 0) return { mean: NaN, lo: NaN, hi: NaN };
  const mean = diffs.reduce((a, b) => a + b, 0) / n;
  const r = rng(seed);
  const ms: number[] = [];
  for (let b = 0; b < reps; b++) {
    let s = 0;
    for (let i = 0; i < n; i++) s += diffs[Math.floor(r() * n)];
    ms.push(s / n);
  }
  ms.sort((a, b) => a - b);
  return { mean, lo: ms[Math.floor((alpha / 2) * reps)], hi: ms[Math.min(reps - 1, Math.floor((1 - alpha / 2) * reps))] };
}

/** Exact sign test p-value on paired differences (zeros dropped). */
export function signTest(diffs: number[]): { pos: number; neg: number; p: number } {
  const pos = diffs.filter((d) => d > 0).length, neg = diffs.filter((d) => d < 0).length;
  return { pos, neg, p: mcnemarExact(pos, neg) };
}

export const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : NaN);
export function quantile(xs: number[], q: number): number {
  if (!xs.length) return NaN;
  const a = [...xs].sort((x, y) => x - y);
  return a[Math.min(a.length - 1, Math.floor(q * a.length))];
}
export const pct = (x: number, d = 1) => (Number.isFinite(x) ? (100 * x).toFixed(d) + "%" : "n/a");
export const fx = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : "n/a");
