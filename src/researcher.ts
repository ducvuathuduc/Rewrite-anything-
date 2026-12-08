/**
 * Researcher — the only caller of SIE besides the classification job.
 *
 * Assembles SIEContext for one function: retrieve callers and
 * already-migrated types, rerank the chunks, extract purpose/signature/
 * edge cases. If SIE is unavailable, this throws the client's typed
 * SIEError and the migration step stops — it never silently falls back
 * to grep and calls that SIE.
 *
 * `LocalContextScaffold` is the explicitly-labelled AST-only fallback for
 * offline development. Its output carries contextSource "local-scaffold"
 * everywhere it appears, and the report must say so. It is a scaffold,
 * not a substitute for real SIE use.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { SIEClient } from "./sie/client.js";
import type { FunctionUnit, SIEContext } from "./types.js";

export async function assembleContext(
  unit: FunctionUnit,
  sourceDir: string,
  sie: SIEClient,
  migratedTypes: string[],
): Promise<SIEContext> {
  const source = readFileSync(join(sourceDir, unit.name, "index.ts"), "utf-8");
  let testText = "";
  try {
    testText = readFileSync(join(sourceDir, unit.name, "test.ts"), "utf-8");
  } catch {
    testText = "";
  }

  const retrieved = await sie.retrieve({
    functionName: unit.name,
    query: `callers and helpers of date-fns function ${unit.name}`,
    topK: 8,
  });
  const reranked = await sie.rerank({
    query: unit.name,
    chunks: retrieved.chunks.map((c) => ({ text: c.text, source: c.source })),
  });
  const extracted = await sie.extract({ functionName: unit.name, source, tests: testText });

  return {
    callers: unit.callers,
    migratedTypes,
    rankedChunks: reranked.ranked,
    extracted,
    contextSource: "sie",
  };
}

/** AST-only context for offline development. Labelled "local-scaffold" in
 *  every output. The planner's dep graph and the raw source are the only
 *  inputs — no embeddings, no reranker, no classifier. */
export function localScaffoldContext(unit: FunctionUnit, sourceDir: string): SIEContext {
  const source = readFileSync(join(sourceDir, unit.name, "index.ts"), "utf-8");
  const firstLine = source.split("\n").find((l) => l.includes("export function") || l.includes("export default")) ?? "";
  return {
    callers: unit.callers,
    migratedTypes: [],
    rankedChunks: [
      {
        text: `Source of ${unit.name} (local scaffold, NOT SIE):\n${source.slice(0, 3000)}`,
        score: 0,
        source: `${unit.sourcePath}/index.ts`,
      },
    ],
    extracted: {
      purpose: `Port ${unit.name} to Go (scaffold extraction — first export line: ${firstLine.trim()})`,
      signature: firstLine.trim(),
      edgeCases: [],
    },
    contextSource: "local-scaffold",
  };
}
