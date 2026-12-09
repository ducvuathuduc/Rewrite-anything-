// Prints the SIE and LLM calls of one Audit_Log, one line per call, for the
// Demo_Video shot (b). Usage: node demo/tools/audit-calls.mjs <audit.jsonl>
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: node demo/tools/audit-calls.mjs <audit.jsonl>");
  process.exit(2);
}
const pad = (s, n) => String(s).padEnd(n);
for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
  if (!line.trim()) continue;
  const e = JSON.parse(line);
  const d = e.detail ?? {};
  if (e.type === "sie_call") {
    console.log(`${pad(e.runId, 28)} ${pad("sie_call", 9)} ${pad(d.capability, 8)} ${pad(d.model, 26)} ${d.outcome}`);
  } else if (e.type === "llm_call") {
    console.log(`${pad(e.runId, 28)} ${pad("llm_call", 9)} ${pad("port", 8)} ${pad(`${d.model} (${d.inputTokens} in, ${d.outputTokens} out)`, 26)} ${d.outcome}`);
  }
}
