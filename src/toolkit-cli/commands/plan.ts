// `plan`: discover the Units of a source checkout and print their signatures
// (task 20.2; Requirements 2.5, 18.8).
//
// Mirrors the MCP `plan` tool. The pair is looked up first (an unknown pair
// stops before any adapter runs, Requirement 2.5). A signature error is
// printed on that Unit's line, not a stop. `--json` prints the same object the
// MCP tool returns. No sandbox, no writes, no toolchain query, no LLM or SIE
// call.

import { typeText } from "../../analyst/prompts.js";
import type { AdapterPair } from "../../adapters/types.js";
import { unitId } from "../../engine/run-config.js";
import type { CanonicalType, ParamSignature } from "../../engine/types.js";
import type { CommandSpec } from "../command.js";
import { lookupPair } from "../shared.js";

export const PLAN_COMMAND = "plan";

/** One Unit row, with its signature or the error `readSignature` gave. */
export interface PlanUnit {
  order: number;
  unit: string;
  file: string;
  symbol: string;
  signature?: { params: ParamSignature[]; returns: CanonicalType };
  error?: string;
}

export interface PlanResult {
  pair: string;
  repoRoot: string;
  order: string;
  units: PlanUnit[];
}

/** Discovery order and every Unit's signature; a failed signature is a row, not a stop. */
export async function discoverPlan(pair: AdapterPair, repoRoot: string): Promise<PlanResult> {
  const source = pair.source();
  const refs = await source.discoverUnits(repoRoot);
  const units: PlanUnit[] = [];
  for (const [i, ref] of refs.entries()) {
    const row = { order: i + 1, unit: unitId(ref), file: ref.file, symbol: ref.symbol };
    try {
      const sig = await source.readSignature(repoRoot, ref);
      units.push({ ...row, signature: { params: sig.params, returns: sig.returns } });
    } catch (e) {
      units.push({ ...row, error: (e as Error).message });
    }
  }
  return { pair: pair.pair, repoRoot, order: "discovery order (the Source_Adapter reports no call graph)", units };
}

export const planCommand: CommandSpec = {
  name: PLAN_COMMAND,
  summary: "list the Units of a source checkout for a Language_Pair, with their signatures",
  usesLlm: false,
  flags: [
    {
      name: "pair",
      kind: "string",
      value: "<source->target>",
      description: 'Language_Pair, as `pairs` lists it, e.g. "typescript->go".',
      required: true,
      example: '--pair "typescript->go"',
    },
    {
      name: "repo",
      kind: "dir",
      value: "<dir>",
      description: "Source checkout root; only read. Default: the current directory.",
      example: "--repo .",
    },
    { name: "json", kind: "boolean", description: "Print the plan as the MCP `plan` tool returns it, as pretty JSON.", example: "--json" },
  ],
  examples: ['plan --pair "typescript->go" --repo .', 'plan --pair "javascript->typescript" --repo . --json'],
  async run(flags, ctx) {
    const registry = ctx.registry();
    const pair = lookupPair(registry, flags.pair as string);
    const repoRoot = (flags.repo as string | undefined) ?? ctx.cwd;
    const plan = await discoverPlan(pair, repoRoot);
    if (flags.json === true) {
      ctx.io.out(`${JSON.stringify(plan, null, 2)}\n`);
      return 0;
    }
    const lines = [`pair: ${plan.pair}`, `repo: ${plan.repoRoot}`, `order: ${plan.order}`];
    if (plan.units.length === 0) lines.push("units: 0");
    for (const u of plan.units) {
      if (u.error !== undefined) {
        lines.push(`${u.order}. ${u.unit}  error: ${u.error}`);
        continue;
      }
      const params = (u.signature?.params ?? []).map((p) => `${p.name}: ${typeText(p.type)}`).join(", ");
      const returns = u.signature === undefined ? "?" : typeText(u.signature.returns);
      lines.push(`${u.order}. ${u.unit}(${params}) -> ${returns}`);
    }
    ctx.io.out(`${lines.join("\n")}\n`);
    return 0;
  },
};
