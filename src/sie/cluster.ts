/**
 * SIE clustering — the 6th capability.
 *
 * There is no clustering endpoint on the SIE API; this capability runs
 * k-means LOCALLY over the embeddings the retrieve capability already
 * produced (bge-m3 dense, 1024 dims, cached in sie-cache/). The vectors
 * are SIE's; the grouping algorithm is ours, deterministic, and honest
 * about that split.
 *
 * Use: migration batching — functions in one cluster share vocabulary
 * and structure, so they port together and review together. Each cluster
 * reports its representative (the member nearest the centroid) and its
 * mean within-cluster cosine similarity (cohesion).
 *
 * Init is deterministic farthest-point (no RNG, no seed): the first
 * centroid is the doc nearest the global mean, each next is the doc
 * farthest from the centroids already chosen. Same input → same clusters.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

export interface CorpusDoc {
  name: string;
  text: string;
  source: string;
  dense: number[];
}

export interface ClusterResult {
  id: number;
  representative: string;
  /** Mean cosine similarity of members to the centroid (cohesion). */
  cohesion: number;
  members: string[];
}

export function loadCorpus(cacheDir: string): CorpusDoc[] {
  const files = readdirSync(cacheDir).filter((f) => f.startsWith("corpus--") && f.endsWith(".json"));
  if (files.length === 0) throw new Error(`no corpus cache in ${cacheDir} — run a retrieve first`);
  const parsed = JSON.parse(readFileSync(join(cacheDir, files[0]), "utf-8")) as { docs: CorpusDoc[] };
  return parsed.docs;
}

function normalize(v: number[]): number[] {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0));
  return n === 0 ? v : v.map((x) => x / n);
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // inputs are unit-normalised
}

/** Deterministic farthest-point init over unit-normalised vectors. */
export function initCentroids(vectors: number[][], k: number): number[][] {
  const n = vectors.length;
  const mean = vectors[0].map((_, d) => vectors.reduce((s, v) => s + v[d], 0) / n);
  const meanN = normalize(mean);
  let first = 0;
  let best = -Infinity;
  for (let i = 0; i < n; i++) {
    const c = cosine(vectors[i], meanN);
    if (c > best) {
      best = c;
      first = i;
    }
  }
  const centroids: number[][] = [vectors[first].slice()];
  while (centroids.length < k) {
    let farthest = -1;
    let farthestDist = -Infinity;
    for (let i = 0; i < n; i++) {
      const nearest = Math.max(...centroids.map((c) => cosine(vectors[i], c)));
      const dist = 1 - nearest;
      if (dist > farthestDist) {
        farthestDist = dist;
        farthest = i;
      }
    }
    centroids.push(vectors[farthest].slice());
  }
  return centroids;
}

/**
 * k-means over unit-normalised vectors (cosine = dot product). Runs to
 * convergence or maxIter (default 100). Returns clusters as index lists.
 */
export function kmeans(vectors: number[][], k: number, maxIter = 100): number[][] {
  if (k < 1 || k > vectors.length) throw new Error(`k must be 1..${vectors.length}, got ${k}`);
  let centroids = initCentroids(vectors, k);
  let assign: number[] = new Array(vectors.length).fill(-1);
  for (let iter = 0; iter < maxIter; iter++) {
    const next = vectors.map((v) => {
      let best = 0;
      let bestSim = -Infinity;
      for (let c = 0; c < k; c++) {
        const sim = cosine(v, centroids[c]);
        if (sim > bestSim) {
          bestSim = sim;
          best = c;
        }
      }
      return best;
    });
    if (next.every((a, i) => a === assign[i])) {
      assign = next;
      break;
    }
    assign = next;
    centroids = Array.from({ length: k }, (_, c) => {
      const members = vectors.filter((_, i) => assign[i] === c);
      if (members.length === 0) return centroids[c];
      const sum = members[0].map((_, d) => members.reduce((s, v) => s + v[d], 0) / members.length);
      return normalize(sum);
    });
  }
  return Array.from({ length: k }, (_, c) => vectors.map((_, i) => i).filter((i) => assign[i] === c));
}

/** Cluster corpus docs by their SIE embeddings. */
export function clusterCorpus(docs: CorpusDoc[], k: number): ClusterResult[] {
  const vectors = docs.map((d) => normalize(d.dense));
  const groups = kmeans(vectors, k);
  return groups.map((idxs, id) => {
    const centroid = normalize(
      vectors[0].map((_, d) => idxs.reduce((s, i) => s + vectors[i][d], 0) / idxs.length),
    );
    let rep = idxs[0];
    let repSim = -Infinity;
    let cohesion = 0;
    for (const i of idxs) {
      const sim = cosine(vectors[i], centroid);
      cohesion += sim;
      if (sim > repSim) {
        repSim = sim;
        rep = i;
      }
    }
    return {
      id,
      representative: docs[rep].name,
      cohesion: idxs.length > 0 ? cohesion / idxs.length : 0,
      members: idxs.map((i) => docs[i].name).sort(),
    };
  });
}

export function findCorpusCache(cacheDir: string): string | null {
  if (!existsSync(cacheDir)) return null;
  const f = readdirSync(cacheDir).find((x) => x.startsWith("corpus--") && x.endsWith(".json"));
  return f ? join(cacheDir, f) : null;
}
