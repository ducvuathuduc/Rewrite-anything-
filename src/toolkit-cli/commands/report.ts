// `report`: print a Parity_Report JSON file (task 20.2; Requirements 18.8).
//
// Mirrors the MCP `parity_report` tool. `--json` prints the file's JSON
// re-serialized pretty; the default prints one field per line. A file that is
// not JSON, or not an object with string `unit`, `pair` and `verdict`, stops
// with exit 1. Makes no LLM or SIE call and writes no file.

import { readFileSync } from "node:fs";
import type { CommandSpec } from "../command.js";
import { CliStop } from "../shared.js";

export const REPORT_COMMAND = "report";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function count(v: unknown): number {
  return typeof v === "number" ? v : 0;
}

export const reportCommand: CommandSpec = {
  name: REPORT_COMMAND,
  summary: "print a Parity_Report JSON file",
  usesLlm: false,
  flags: [
    {
      name: "report",
      kind: "file",
      value: "<file>",
      description: "Parity_Report JSON file, reports/<unit>.parity.json in a run's sandbox output directory.",
      required: true,
      example: "--report reports/addDays.parity.json",
    },
    { name: "json", kind: "boolean", description: "Print the file's JSON re-serialized pretty.", example: "--json" },
  ],
  examples: [
    "report --report reports/addDays.parity.json",
    "report --report reports/addDays.parity.json --json",
  ],
  async run(flags, ctx) {
    const path = flags.report as string;
    let text: string;
    try {
      text = readFileSync(path, "utf8");
    } catch (e) {
      throw new CliStop(1, `${path}: ${(e as Error).message}`);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
    } catch (e) {
      throw new CliStop(1, `${path} is not a Parity_Report: ${(e as Error).message}`);
    }
    if (!isRecord(parsed)) throw new CliStop(1, `${path} is not a Parity_Report: not a JSON object`);
    for (const field of ["unit", "pair", "verdict"]) {
      if (typeof parsed[field] !== "string") throw new CliStop(1, `${path} is not a Parity_Report: missing string field "${field}"`);
    }
    if (flags.json === true) {
      ctx.io.out(`${JSON.stringify(parsed, null, 2)}\n`);
      return 0;
    }
    const failing = typeof parsed.failingCheck === "string" ? ` (${parsed.failingCheck})` : "";
    const lines = [
      `unit: ${parsed.unit as string}`,
      `pair: ${parsed.pair as string}`,
      `verdict: ${parsed.verdict as string}${failing}`,
      `reason: ${typeof parsed.reason === "string" ? parsed.reason : ""}`,
      `divergences: ${count(parsed.divergenceCount)}`,
    ];
    if (isRecord(parsed.counts)) {
      const c = parsed.counts;
      lines.push(
        `cases: real ${count(c.real)}, generated ${count(c.generated)}, unrecordable ${count(c.unrecordable)}, replayed ${count(c.replayed)}, not replayed ${count(c.notReplayed)}`,
      );
    }
    if (typeof parsed.numericPolicyText === "string") lines.push(`numeric policy: ${parsed.numericPolicyText}`);
    if (typeof parsed.context === "string") lines.push(`context: ${parsed.context}`);
    lines.push(`report: ${path}`);
    ctx.io.out(`${lines.join("\n")}\n`);
    return 0;
  },
};
