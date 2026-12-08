import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clusterCorpus, initCentroids, kmeans, loadCorpus, type CorpusDoc } from "../src/sie/cluster.js";

const CACHE_DIR = join(__dirname, "..", "sie-cache");

function syntheticDocs(): CorpusDoc[] {
  // Two well-separated groups in 4 dims (unit-normalised by the code).
  const mk = (name: string, dense: number[]): CorpusDoc => ({ name, text: "", source: "", dense });
  return [
    mk("a1", [1, 0, 0, 0]),
    mk("a2", [0.99, 0.01, 0, 0]),
    mk("a3", [0.98, 0.02, 0, 0]),
    mk("b1", [0, 0, 1, 0]),
    mk("b2", [0, 0, 0.99, 0.01]),
    mk("b3", [0, 0, 0.98, 0.02]),
  ];
}

describe("k-means (deterministic, cosine)", () => {
  it("separates two obvious groups and is deterministic", () => {
    const docs = syntheticDocs();
    const vectors = docs.map((d) => {
      const n = Math.sqrt(d.dense.reduce((s, x) => s + x * x, 0));
      return d.dense.map((x) => x / n);
    });
    const first = kmeans(vectors, 2);
    const second = kmeans(vectors, 2);
    expect(first).toEqual(second);
    const sorted = first.map((g) => g.sort()).sort((a, b) => a[0] - b[0]);
    expect(sorted).toEqual([[0, 1, 2], [3, 4, 5]]);
  });

  it("farthest-point init is deterministic and picks spread-out seeds", () => {
    const docs = syntheticDocs();
    const vectors = docs.map((d) => {
      const n = Math.sqrt(d.dense.reduce((s, x) => s + x * x, 0));
      return d.dense.map((x) => x / n);
    });
    const c1 = initCentroids(vectors, 2);
    const c2 = initCentroids(vectors, 2);
    expect(c1).toEqual(c2);
    // The two seeds come from different groups (dot product ~0).
    const dot = c1[0].reduce((s, x, i) => s + x * c1[1][i], 0);
    expect(Math.abs(dot)).toBeLessThan(0.05);
  });

  it("rejects k out of range", () => {
    const vectors = [[1, 0], [0, 1]];
    expect(() => kmeans(vectors, 0)).toThrow();
    expect(() => kmeans(vectors, 3)).toThrow();
  });
});

describe("SIE clustering over the cached corpus", () => {
  it("loads 248 docs with 1024-dim SIE embeddings", () => {
    const docs = loadCorpus(CACHE_DIR);
    expect(docs.length).toBe(248);
    expect(docs.every((d) => d.dense.length === 1024)).toBe(true);
  });

  it("k=12 clusters all 248 functions, deterministically", () => {
    const docs = loadCorpus(CACHE_DIR);
    const a = clusterCorpus(docs, 12);
    const b = clusterCorpus(docs, 12);
    expect(a).toEqual(b);
    expect(a.length).toBe(12);
    expect(a.reduce((s, c) => s + c.members.length, 0)).toBe(248);
    expect(a.every((c) => c.members.length > 0)).toBe(true);
    expect(a.every((c) => c.cohesion > 0.8)).toBe(true);
    expect(new Set(a.flatMap((c) => c.members)).size).toBe(248);
  });

  it("puts the hard parse family in one cluster and the conversion units together", () => {
    const docs = loadCorpus(CACHE_DIR);
    const clusters = clusterCorpus(docs, 12);
    const clusterOf = (name: string): number => clusters.findIndex((c) => c.members.includes(name));
    // format / isMatch / lightFormat / parse: the parsing family, all hard.
    expect(clusterOf("parse")).toBeGreaterThanOrEqual(0);
    expect(clusterOf("isMatch")).toBe(clusterOf("parse"));
    expect(clusterOf("format")).toBe(clusterOf("parse"));
    expect(clusterOf("lightFormat")).toBe(clusterOf("parse"));
    // The 8 duration-unit conversions stay together.
    const conv = ["daysToWeeks", "monthsToQuarters", "monthsToYears", "quartersToMonths", "quartersToYears", "weeksToDays", "yearsToMonths", "yearsToQuarters"];
    const convClusters = new Set(conv.map(clusterOf));
    expect(convClusters.size).toBe(1);
    // fp + locale form their own 2-function cluster (index-like modules).
    expect(clusterOf("fp")).toBe(clusterOf("locale"));
    expect(clusters[clusterOf("fp")].members).toHaveLength(2);
  });
});
