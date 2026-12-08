// `pairs`: list the registered Language_Pairs, or print one pair's Type_Map
// and Error_Map (task 20.2; Requirements 2.5, 2.6, 18.8).
//
// Mirrors the MCP `list_pairs` tool without the Evidence_Directory counting.
// An unknown `--pair` stops with exit 1 listing every registered pair before
// any toolchain query (Requirement 2.5). Never calls `checkToolchains`, makes
// no LLM or SIE call and writes no file.

import { P0_PAIR_NAMES, type DefaultRegistry } from "../../adapters/index.js";
import type { CommandSpec } from "../command.js";
import { lookupPair } from "../shared.js";

export const PAIRS_COMMAND = "pairs";

/** One aligned line per registered pair: name, languages, priority, toolchains. */
export function pairRows(registry: DefaultRegistry): string[] {
  const rows = registry.names().map((name) => {
    const p = registry.get(name);
    return [name, `${p.sourceLang} -> ${p.targetLang}`, P0_PAIR_NAMES.includes(name) ? "P0" : "P1", `toolchains: ${p.toolchains.map((t) => t.name).join(", ")}`];
  });
  const widths = [0, 1, 2].map((i) => Math.max(0, ...rows.map((r) => r[i].length)));
  return rows.map((r) => r.map((c, i) => (i === r.length - 1 ? c : c.padEnd(widths[i]))).join("  "));
}

export const pairsCommand: CommandSpec = {
  name: PAIRS_COMMAND,
  summary: "list the registered Language_Pairs, or print a pair's Type_Map and Error_Map",
  usesLlm: false,
  flags: [
    {
      name: "pair",
      kind: "string",
      value: "<source->target>",
      description: 'Language_Pair whose Type_Map and Error_Map to print, e.g. "typescript->go". Default: list every registered pair.',
      example: '--pair "typescript->go"',
    },
  ],
  examples: ["pairs", 'pairs --pair "typescript->go"'],
  async run(flags, ctx) {
    const registry = ctx.registry();
    const name = flags.pair as string | undefined;
    if (name === undefined) {
      ctx.io.out(`${pairRows(registry).join("\n")}\n`);
      return 0;
    }
    const pair = lookupPair(registry, name);
    ctx.io.out(registry.tables(pair.pair));
    return 0;
  },
};
