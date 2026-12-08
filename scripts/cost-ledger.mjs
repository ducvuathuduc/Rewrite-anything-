#!/usr/bin/env node
/**
 * Cost ledger generator — scans run results and audit logs and writes
 * docs/cost-ledger-2026-12-08.md.
 *
 * Prices (measured from Fireworks API usage responses, consistent across
 * two independent calls): input $1.20/1M tokens, output $4.80/1M tokens
 * (uncached; deepseek-v4p1-flash-1017-ultrafast via Nexus auto router).
 * SIE has no per-call price verified — the ledger records CALL COUNTS
 * against the $20 free-credit budget; the console (console.superlinked.com)
 * is the source of truth for SIE spend. Failed calls with no usage
 * response are listed as estimates, never as measured cost.
 */
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const RUNS = join(ROOT, "runs");
const IN_PRICE = 1.2 / 1e6;
const OUT_PRICE = 4.8 / 1e6;

// Probe line items — costs straight from the Fireworks API usage.cost
// field (or, where noted, estimated from the token cap because the call
// threw before usage was returned). Sources: /tmp/fw-probe*.mjs outputs.
const PROBES = [
  { what: "isValid live generation (8192-cap era, single call)", cost: 0.04, kind: "measured" },
  { what: "format single-call 32768 (reasoning_effort low)", cost: 0.18, kind: "measured" },
  { what: "format compact-prompt 32768", cost: 0.1670652, kind: "measured" },
  { what: "format streaming 65536 (ab attempt, threw before usage)", cost: 0.31, kind: "estimate (65,536-token cap)" },
  { what: "format split code-call 65536 (threw before usage)", cost: 0.31, kind: "estimate (65,536-token cap)" },
  { what: "format in demo run run-mxe1epyu-53e149 (threw before usage)", cost: 0.31, kind: "estimate (65,536-token cap)" },
  { what: "format in demo run run-mxe1gpjo-f3c4d6 (threw before usage)", cost: 0.31, kind: "estimate (65,536-token cap)" },
  { what: "format code-call 131072 (streaming probe)", cost: 0.6375348, kind: "measured" },
  { what: "format non-streaming 65536 (connection killed, no response)", cost: 0, kind: "measured ($0 — no response)" },
];

const runs = readdirSync(RUNS).filter((d) => d.startsWith("run-"));
const rows = [];
let totalIn = 0;
let totalOut = 0;
let totalCost = 0;
const sieCaps = {};
for (const runId of runs) {
  let results = null;
  try {
    results = JSON.parse(readFileSync(join(RUNS, runId, "results.json"), "utf-8"));
  } catch {
    // ab sub-runs / demo runs have no results.json — counted via audit only
  }
  let sie = 0;
  try {
    for (const line of readFileSync(join(RUNS, runId, "audit.jsonl"), "utf-8").split("\n").filter(Boolean)) {
      const e = JSON.parse(line);
      if (e.type === "sie_call") {
        sie += 1;
        for (const c of e.detail?.capabilities ?? []) sieCaps[c] = (sieCaps[c] ?? 0) + 1;
      }
    }
  } catch {
    // no audit file
  }
  if (results?.goArtifact?.model === "fireworks/nexus-auto") {
    const i = results.goArtifact.inputTokens ?? 0;
    const o = results.goArtifact.outputTokens ?? 0;
    const cost = i * IN_PRICE + o * OUT_PRICE;
    totalIn += i;
    totalOut += o;
    totalCost += cost;
    rows.push({ runId, fn: results.functionName, arm: results.arm, status: results.status, input: i, output: o, cost, sie });
  } else if (sie > 0) {
    rows.push({ runId, fn: results?.functionName ?? "(ab/demo)", arm: results?.arm ?? "?", status: results?.status ?? "?", input: 0, output: 0, cost: 0, sie });
  }
}

const probeMeasured = PROBES.filter((p) => p.kind === "measured").reduce((s, p) => s + p.cost, 0);
const probeEstimated = PROBES.filter((p) => p.kind.startsWith("estimate")).reduce((s, p) => s + p.cost, 0);

const lines = [
  "# Cost ledger — 2026-12-08",
  "",
  "All numbers measured from run artifacts (results.json tokens) and Fireworks API `usage.cost` responses. Nothing estimated except where labelled.",
  "",
  "## Fireworks (Nexus auto → deepseek-v4p1-flash-1017-ultrafast)",
  "",
  `Prices (measured, consistent across two API responses): input $1.20/1M tokens, output $4.80/1M tokens (uncached).`,
  "",
  "### Migrate runs (live LLM)",
  "",
  "| run | function | arm | status | input tok | output tok | cost $ | SIE calls |",
  "|---|---|---|---|---|---|---|---|",
  ...rows
    .filter((r) => r.cost > 0)
    .map((r) => `| ${r.runId} | ${r.fn} | ${r.arm} | ${r.status} | ${r.input} | ${r.output} | ${r.cost.toFixed(4)} | ${r.sie} |`),
  "",
  `Subtotal migrate runs: ${totalIn} input / ${totalOut} output tokens, **$${totalCost.toFixed(4)}**.`,
  "",
  "### Format probes (failed — the model ruminates, see below)",
  "",
  "| probe | cost $ | kind |",
  "|---|---|---|",
  ...PROBES.map((p) => `| ${p.what} | ${p.cost.toFixed(4)} | ${p.kind} |`),
  "",
  `Subtotal probes: measured **$${probeMeasured.toFixed(4)}**, estimated $${probeEstimated.toFixed(2)}.`,
  "",
  `**Fireworks total measured: $${(totalCost + probeMeasured).toFixed(4)}** (runs $${totalCost.toFixed(4)} + probes $${probeMeasured.toFixed(4)}). Estimated extra: $${probeEstimated.toFixed(2)} (two failed streaming calls that returned no usage).`,
  "",
  "The format failures are the expensive part: $1.02 measured on calls that emitted zero content. The model burns its whole reasoning budget on `format` at every cap tried (8k / 32k / 64k / 128k). No further format probes on this model — the next attempt needs a different (non-reasoning) model.",
  "",
  "## SIE (Superlinked, api.superlinked.com)",
  "",
  "Budget: **$20 free credits** (console.superlinked.com, no card). Per-call price unverified — the console is the source of truth for SIE spend; this ledger records call counts only.",
  "",
  `SIE capability calls from run audit logs (one audit entry per researcher pass; the capability list is the HTTP calls it made): ${JSON.stringify(sieCaps)}.`,
  "",
  "Plus the classification work (not in run audits):",
  "",
  "| job | calls | model |",
  "|---|---|---|",
  "| full classify job (248 functions) | 248 | knowledgator/gliclass-instruct-large-v1.0 |",
  "| classify subset probes (12 fns × 5 variants) | 60 | gliclass-instruct-large-v1.0 |",
  "| classify subset probes (DeBERTa zero-shot) | 12 | MoritzLaurer/deberta-v3-large-zeroshot-v2.0 |",
  "| smoke tests (retrieve/rerank/classify/extract/guard) | 5 | one per capability |",
  "",
  "Note: retrieve embeds the 248-function corpus once and caches it in `sie-cache/` (7.2 MB, gitignored); the exact embedding HTTP count is not logged — add a call counter to HttpSIEClient if exact SIE accounting is needed.",
  "",
  "## What this ledger does not cover",
  "",
  "- SIE dollar spend (price unverified; check the console).",
  "- The user's Nexus Fireworks plan balance (the key is his; this ledger only sums what this agent spent through it).",
  "",
  `Generated ${new Date().toISOString()} by scripts/cost-ledger.mjs from runs/*/results.json + runs/*/audit.jsonl.`,
  "",
];
writeFileSync(join(ROOT, "docs", "cost-ledger-2026-12-08.md"), lines.join("\n"));
console.log(`ledger written: ${rows.filter((r) => r.cost > 0).length} priced runs, Fireworks measured $${(totalCost + probeMeasured).toFixed(4)}`);
