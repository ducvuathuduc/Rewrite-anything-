// Measures the input contract (scorer v3 rule) on the committed held-out traces:
// how many held-out Case runs fall outside the contract inferred from each
// trace's Real_Input entries (port signature unknown: the ports are not committed).
// Usage: npx tsx scripts/contract-heldout.ts [--json]
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { inferContract, outsideContract, contractText } from "../src/engine/contract.js";
import { errorAncestors, matchErrorKind } from "../src/engine/error-hierarchy.js";
import { PY_GO_ERROR_MAP } from "../src/adapters/pairs/py-go.js";
import { PY_TS_ERROR_MAP } from "../src/adapters/pairs/py-ts.js";
import { TS_GO_ERROR_MAP } from "../src/adapters/pairs/ts-go.js";
import { parseTrace } from "../src/engine/trace-codec.js";
import type { CanonicalType, UnitSignature } from "../src/engine/types.js";

const dir = "docs/evidence/bench/held-out";
const ANY: CanonicalType = { t: "union", of: [{ t: "null" }, { t: "bool" }, { t: "int" }, { t: "float" }, { t: "str" }] };
const rows = [];
for (const f of readdirSync(dir).filter((x) => x.endsWith(".trace")).sort()) {
  const p = parseTrace(readFileSync(join(dir, f), "utf8"));
  if (!p.ok) throw new Error(`${f}: ${p.error.message}`);
  const obs = p.entries.filter((e) => "obs" in e);
  const arity = Math.max(...p.entries.map((e) => e.args.length));
  // Every source here is treated as untyped (contract from Real_Inputs only): exact for the Python tasks,
  // an approximation for the TypeScript sources (whose typed signatures are not available offline).
  const sig: UnitSignature = { unit: { file: "x", symbol: "x" }, params: Array.from({ length: arity }, (_, i) => ({ name: `p${i}`, type: ANY })), returns: ANY, untyped: Array.from({ length: arity }, (_, i) => `p${i}`) };
  const real = p.entries.filter((e) => e.origin === "real").map((e) => e.args);
  const c = inferContract({ signature: sig, realCases: real });
  const outside = obs.filter((e) => outsideContract(c, e.args) !== undefined).length;
  const errs = new Map<string, number>();
  const pair = f.slice(0, 4);
  const emap = pair === "pygo" ? PY_GO_ERROR_MAP : pair === "pyts" ? PY_TS_ERROR_MAP : pair === "tsgo" ? TS_GO_ERROR_MAP : [];
  let unmappedExact = 0, unmappedHier = 0;
  for (const e of obs) {
    if (!("obs" in e) || e.obs.kind !== "throw" || outsideContract(c, e.args) !== undefined) continue;
    const k = e.obs.error.kind;
    errs.set(k, (errs.get(k) ?? 0) + 1);
    if (emap.length > 0 && !emap.some((r) => r.source === k)) unmappedExact++;
    if (emap.length > 0 && matchErrorKind(emap, k, e.obs.error.bases) === undefined) unmappedHier++;
  }
  rows.push({ trace: f.replace(".trace", ""), recorded: obs.length, real: real.length, outside, inside: obs.length - outside, contract: contractText(c), inContractErrors: Object.fromEntries(errs), unmappedExact, unmappedHier });
}
if (process.argv.includes("--json")) console.log(JSON.stringify(rows, null, 2));
else for (const r of rows) console.log(`${r.trace.padEnd(42)} recorded ${String(r.recorded).padStart(4)}  outside ${String(r.outside).padStart(4)}  in-contract errors ${JSON.stringify(r.inContractErrors)}  unmapped exact/hier ${r.unmappedExact}/${r.unmappedHier}  | ${r.contract}`);
void errorAncestors;
