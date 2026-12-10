// Parity_Report: what the engine run found for one Unit, as JSON and as
// markdown (task 10.1; Requirements 3.4, 3.7, 5.1, 5.4, 5.5, 5.9, 6.4, 7.6,
// 7.7, 7.8, 8.6, 8.9, 9.7, 10.4, 10.10; design "Data Models / Parity_Report").
//
// `buildParityReport` assembles the report from data the stages returned;
// counts are computed here from the final Trace_File entries and the replayed
// Case runs, so the numbers and the lists cannot disagree. The JSON form is
// the machine-readable record (`parity_report` MCP tool, evidence files); the
// markdown form is for people and lists every Divergence with no cap.
// Values print in Trace_Codec text form (`encodeCanonical`), so -0 prints as
// -0 and two floats that differ in the last binary digit print differently
// (Requirement 8.9). Both forms are redacted before they are returned.
//
// Language-neutral by rule (Requirement 2.2): nothing here names a language.

import { currentKeyValues } from "../config.js";
import { redact, redactValue } from "../redact.js";
import type { Canonical } from "./canonical.js";
import { encodeCanonical } from "./trace-codec.js";
import type {
  CaseOrigin,
  Divergence,
  FailingCheck,
  FuzzSummary,
  NondeterminismRecord,
  ObservationView,
  ParityReport,
  ReportVerdict,
  ReportedCase,
  StubHit,
  TraceEntry,
} from "./types.js";

export type NumericPolicyView = ParityReport["numericPolicy"];

/** Requirement 8.6: the policy as one line, for the report and the Audit_Log. */
export function numericPolicyText(p: NumericPolicyView): string {
  if (p.kind === "exact") return "exact";
  return `${p.kind} float tolerance ${p.tolerance ?? "?"}; reason: ${p.reason ?? ""}`;
}

export interface ReportInput {
  unit: string;
  pair: string;
  verdict: ReportVerdict;
  failingCheck?: FailingCheck;
  reason: string;
  numericPolicy: NumericPolicyView;
  seed: number;
  fuzz?: FuzzSummary;
  /** "" when no Trace_File was written. */
  traceDigest: string;
  /** Entries of the final Trace_File (after any shrunk Case was appended); none when no Trace_File. */
  entries: readonly TraceEntry[];
  /** Every (zone, locale) of the Pinned_Environment, in order. */
  combos: readonly { zone: string; locale: string }[];
  /** One per replayed Case run. */
  replayed: readonly { origin: CaseOrigin; zone: string; locale: string }[];
  skippedRealInputs: number;
  duplicateRealInputs: number;
  unrecordable: readonly ReportedCase[];
  notReplayed: readonly ReportedCase[];
  nondeterminism: readonly NondeterminismRecord[];
  stubHits: readonly StubHit[];
  divergences: readonly Divergence[];
  buildExitCode?: number;
  buildTail?: string;
  tampered?: { expectedDigest: string; computedDigest: string };
  sieConfigured: boolean;
  notes?: readonly string[];
  contract?: ParityReport["contract"];
}

/** Assembles the Parity_Report (see the header). */
export function buildParityReport(input: ReportInput): ParityReport {
  const byCombo = input.combos.map((c) => ({ zone: c.zone, locale: c.locale, real: 0, generated: 0, replayed: 0 }));
  const combo = (zone: string, locale: string) => {
    let c = byCombo.find((x) => x.zone === zone && x.locale === locale);
    if (c === undefined) {
      c = { zone, locale, real: 0, generated: 0, replayed: 0 };
      byCombo.push(c);
    }
    return c;
  };
  let real = 0;
  let generated = 0;
  for (const e of input.entries) {
    if (!("obs" in e)) continue;
    if (e.origin === "real") real++;
    else generated++;
    combo(e.zone, e.locale)[e.origin]++;
  }
  const replayedByOrigin = { real: 0, generated: 0 };
  for (const r of input.replayed) {
    replayedByOrigin[r.origin]++;
    combo(r.zone, r.locale).replayed++;
  }
  return {
    unit: input.unit,
    pair: input.pair,
    verdict: input.verdict,
    ...(input.failingCheck === undefined ? {} : { failingCheck: input.failingCheck }),
    reason: input.reason,
    counts: {
      real,
      generated,
      unrecordable: input.unrecordable.length,
      replayed: input.replayed.length,
      notReplayed: input.notReplayed.length,
    },
    replayedByOrigin,
    byCombo,
    numericPolicy: { ...input.numericPolicy },
    numericPolicyText: numericPolicyText(input.numericPolicy),
    seed: input.seed,
    ...(input.fuzz === undefined ? {} : { fuzz: { ...input.fuzz } }),
    traceDigest: input.traceDigest,
    skippedRealInputs: input.skippedRealInputs,
    duplicateRealInputs: input.duplicateRealInputs,
    unrecordable: [...input.unrecordable],
    notReplayed: [...input.notReplayed],
    nondeterminism: [...input.nondeterminism],
    stubHits: [...input.stubHits],
    divergences: [...input.divergences],
    divergenceCount: input.divergences.length,
    ...(input.buildExitCode === undefined ? {} : { buildExitCode: input.buildExitCode }),
    ...(input.buildTail === undefined ? {} : { buildTail: input.buildTail }),
    ...(input.tampered === undefined ? {} : { tampered: { ...input.tampered } }),
    context: input.sieConfigured ? "SIE" : "no SIE",
    notes: [...(input.notes ?? [])],
    ...(input.contract === undefined ? {} : { contract: input.contract }),
  };
}

// ---------------------------------------------------------------------------
// JSON

/** The report as JSON text (2-space indent, LF, final newline), redacted. */
export function parityReportJson(report: ParityReport, keyValues: readonly string[] = currentKeyValues()): string {
  return `${JSON.stringify(redactValue(report, [...keyValues]), null, 2)}\n`;
}

// ---------------------------------------------------------------------------
// Markdown

/** Values longer than this print shortened in markdown; the JSON form is complete. */
const MD_VALUE_MAX = 1_000;

function text(c: Canonical): string {
  let s: string;
  try {
    s = encodeCanonical(c);
  } catch {
    s = JSON.stringify(c);
  }
  return s.length > MD_VALUE_MAX ? `${s.slice(0, MD_VALUE_MAX)}... (${s.length - MD_VALUE_MAX} more characters; full value in the JSON report)` : s;
}

export function argsText(args: readonly Canonical[]): string {
  return `(${args.map(text).join(", ")})`;
}

function inline(s: string): string {
  // One line, and no backtick can close the code span.
  return s.replace(/\r?\n/g, "\\n").replace(/`/g, "'");
}

function cell(s: string): string {
  return inline(s).replace(/\|/g, "\\|");
}

/** An Observation view in one line. */
export function observationText(o: ObservationView): string {
  if (o.kind === "missing") return `no Observation: ${o.reason}`;
  const stdout = o.stdout === "" ? "" : `, stdout ${JSON.stringify(o.stdout)}`;
  const mutated = o.mutated.length === 0 ? "" : `, mutated ${o.mutated.map((m) => `${m.name}=${text(m.value)}`).join(", ")}`;
  if (o.kind === "return") return `return ${text(o.value)}${stdout}${mutated}`;
  const mapped = o.error.mappedKind === undefined ? "" : ` (mapped ${o.error.mappedKind})`;
  return `throw ${o.error.kind}${mapped}: ${JSON.stringify(o.error.message)}${stdout}${mutated}`;
}

function verdictLine(r: ParityReport): string {
  return r.failingCheck === undefined ? r.verdict : `${r.verdict} (check: ${r.failingCheck})`;
}

function caseRows(cases: readonly ReportedCase[]): string[] {
  return [
    "| # | Origin | Zone | Locale | Input | Reason |",
    "| --- | --- | --- | --- | --- | --- |",
    ...cases.map((c, i) => `| ${i + 1} | ${c.origin} | ${cell(c.zone)} | ${cell(c.locale)} | \`${cell(argsText(c.args))}\` | ${cell(c.reason)} |`),
  ];
}

function divergenceBlock(d: Divergence, n: number): string[] {
  const out = [
    `### Divergence ${n}: ${d.kind}`,
    "",
    `- Input: \`${inline(argsText(d.case))}\``,
    `- Origin: ${d.origin === "real" ? "Real_Input" : "Generated_Input"}`,
    `- Zone / locale: ${inline(d.zone)} / ${inline(d.locale)}`,
    `- Fields that differ: ${d.fields.join(", ")}`,
    `- Source: \`${inline(observationText(d.source))}\``,
    `- Target: \`${inline(observationText(d.target))}\``,
  ];
  if (d.shrunkFrom !== undefined) out.push(`- Shrunk from: \`${inline(argsText(d.shrunkFrom))}\``);
  const e = d.detail?.error;
  if (e !== undefined) {
    out.push(
      `- Source error kind: ${inline(e.sourceKind)}; expected target error kind (Error_Map): ${inline(e.expectedTargetKind)}; ` +
        `observed target outcome: ${e.targetOutcome}, error kind: ${inline(e.targetKind)}`,
      `- Messages: source ${e.sourceMessage === undefined ? "none" : JSON.stringify(e.sourceMessage)}, target ${e.targetMessage === undefined ? "none" : JSON.stringify(e.targetMessage)}`,
    );
  }
  const v = d.detail?.value;
  if (v !== undefined) {
    const width = v.targetIntType === undefined ? "" : `; target integer type ${v.targetIntType}`;
    out.push(`- At \`${inline(v.path)}\`: source ${v.sourceType} \`${inline(v.sourceText)}\`, target ${v.targetType} \`${inline(v.targetText)}\`${width}`);
  }
  for (const m of d.detail?.mutated ?? []) {
    const show = (c: Canonical | undefined) => (c === undefined ? "none" : `\`${inline(text(c))}\``);
    out.push(`- Argument ${m.position} (${inline(m.name)}): before ${show(m.pre)}, source after ${show(m.source)}, target after ${show(m.target)}`);
  }
  const u = d.detail?.unrepresentable;
  if (u !== undefined) {
    out.push(`- Not sent: \`${inline(u.path)}\` (${inline(u.name)}) = \`${inline(u.valueText)}\` (${u.canonicalType}) cannot be represented as target type ${inline(u.targetType)}: ${inline(u.rule)}`);
  }
  out.push("");
  return out;
}

/** The report as markdown, redacted. */
export function renderParityReportMarkdown(report: ParityReport, keyValues: readonly string[] = currentKeyValues()): string {
  const r = report;
  const lines: string[] = [
    `# Parity_Report: ${inline(r.unit)}`,
    "",
    `- Verdict: **${verdictLine(r)}**`,
    `- Reason: ${inline(r.reason)}`,
    `- Language_Pair: ${inline(r.pair)}`,
    `- Numeric policy: ${inline(r.numericPolicyText)}`,
    `- Fuzzer seed: ${r.seed}`,
    `- Trace_File digest: ${r.traceDigest === "" ? "none (no Trace_File written)" : `\`${r.traceDigest}\``}`,
    `- Divergences: ${r.divergenceCount}`,
    `- Context: ${r.context}`,
    "",
    "## Case counts",
    "",
    "| Origin | Recorded | Replayed |",
    "| --- | --- | --- |",
    `| Real_Input | ${r.counts.real} | ${r.replayedByOrigin.real} |`,
    `| Generated_Input | ${r.counts.generated} | ${r.replayedByOrigin.generated} |`,
    `| Unrecordable | ${r.counts.unrecordable} | 0 |`,
    "",
    `Replayed: ${r.counts.replayed}. Not replayed: ${r.counts.notReplayed}. Non-literal test calls skipped: ${r.skippedRealInputs}. Duplicate Real_Inputs dropped: ${r.duplicateRealInputs}.`,
    "",
    "## Counts per zone and locale",
    "",
    "| Zone | Locale | Real_Input | Generated_Input | Replayed |",
    "| --- | --- | --- | --- | --- |",
    ...r.byCombo.map((c) => `| ${cell(c.zone)} | ${cell(c.locale)} | ${c.real} | ${c.generated} | ${c.replayed} |`),
    "",
  ];
  if (r.contract !== undefined) {
    lines.push(
      "## Input contract",
      "",
      `- Contract: ${inline(r.contract.text)}`,
      `- Replayed Case runs outside the contract: ${r.contract.outsideCases} (${r.contract.outsideDiffering} with a different outcome); counted, not gated.`,
      ...r.contract.examples.map((e) => `- Outside: \`${inline(argsText(e.args))}\` (${inline(e.reason)})`),
      "",
    );
  }
  if (r.fuzz !== undefined) {
    lines.push(
      "## Fuzzer",
      "",
      `Seed ${r.fuzz.seed}: ${r.fuzz.edgeCases} Edge_Set Cases (${r.fuzz.tupleCases} integer tuples), ${r.fuzz.randomCases} random Cases, ${r.fuzz.unrepresentable} unrepresentable.`,
      "",
    );
  }
  if (r.tampered !== undefined) {
    lines.push("## Trace tampered", "", `Expected digest \`${r.tampered.expectedDigest}\`, computed digest \`${r.tampered.computedDigest}\`. No Case was replayed.`, "");
  }
  if (r.buildExitCode !== undefined && r.buildExitCode !== 0) {
    lines.push("## Build", "", `Exit code ${r.buildExitCode}. Last lines of output:`, "", "```text", r.buildTail ?? "", "```", "");
  }
  if (r.stubHits.length > 0) {
    lines.push("## Stub_Gate markers", "", ...r.stubHits.map((h) => `- \`${inline(h.marker)}\` at ${inline(h.file)}:${h.line}`), "");
  }
  if (r.nondeterminism.length > 0) {
    lines.push(
      "## Nondeterminism_Signals",
      "",
      ...r.nondeterminism.map((s) => `- ${inline(s.kind)} (${s.side}) at ${inline(s.file)}${s.line > 0 ? `:${s.line}` : " (run time)"}${s.detail === undefined ? "" : `: ${inline(s.detail)}`}`),
      "",
    );
  }
  if (r.unrecordable.length > 0) lines.push("## Unrecordable Cases", "", ...caseRows(r.unrecordable), "");
  if (r.notReplayed.length > 0) lines.push("## Cases not replayed", "", ...caseRows(r.notReplayed), "");
  if (r.notes.length > 0) lines.push("## Notes", "", ...r.notes.map((n) => `- ${inline(n)}`), "");
  lines.push("## Divergences", "");
  if (r.divergences.length === 0) lines.push("None.", "");
  r.divergences.forEach((d, i) => lines.push(...divergenceBlock(d, i + 1)));
  return redact(`${lines.join("\n").replace(/\n+$/, "")}\n`, [...keyValues]);
}

/** The summary the Patch_Artifact's pull-request body carries (Requirement 10.5). */
export function parityReportSummary(report: ParityReport): string[] {
  const r = report;
  return [
    `- Verdict: ${verdictLine(r)}`,
    `- Cases recorded: ${r.counts.real} Real_Input, ${r.counts.generated} Generated_Input, ${r.counts.unrecordable} unrecordable`,
    `- Cases replayed: ${r.counts.replayed} (${r.replayedByOrigin.real} Real_Input, ${r.replayedByOrigin.generated} Generated_Input); not replayed: ${r.counts.notReplayed}`,
    `- Fuzzer seed: ${r.seed}`,
    `- Divergences: ${r.divergenceCount}`,
    `- Numeric policy: ${inline(r.numericPolicyText)}`,
    `- Trace_File digest: ${r.traceDigest}`,
    `- Context: ${r.context}`,
  ];
}
