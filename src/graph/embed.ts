// Keyless local embedding for the optional vector index on Lesson and
// Divergence text. It is NOT a language model: it hashes character trigrams
// and word tokens into a fixed 64-dimension vector (signed feature hashing,
// L2-normalised). No model download, no API key, fully deterministic. It is a
// lexical "find similar text" entry point only; the graph traversals do the
// real work (root cause, blast radius, lesson pack).

import { createHash } from "node:crypto";

export const EMBED_DIM = 64;

export function embed(text: string, dim = EMBED_DIM): number[] {
  const v = new Array<number>(dim).fill(0);
  const s = ` ${text.toLowerCase()} `;
  const grams: string[] = [];
  for (let i = 0; i < s.length - 2; i++) grams.push(s.slice(i, i + 3));
  for (const tok of s.split(/[^a-z0-9.+:<>=|^-]+/)) if (tok) grams.push(`#${tok}`);
  for (const g of grams) {
    const h = createHash("md5").update(g).digest();
    v[h[0] % dim] += h[1] & 1 ? 1 : -1;
  }
  const n = Math.hypot(...v) || 1;
  return v.map((x) => Math.round((x / n) * 1e6) / 1e6);
}
