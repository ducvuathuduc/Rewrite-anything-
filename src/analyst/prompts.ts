/**
 * Prompt builders for the Analyst. The prompt includes the SIE-ranked
 * context, the TS source, and the TS test cases as the behaviour oracle.
 * It forbids changing behaviour to make tests pass. The generated Go test
 * file is a table test built from the TS test cases, not new tests
 * invented by the model.
 */
import type { FunctionUnit, SIEContext } from "../types.js";

export const GENERATE_SYSTEM = [
  "You port TypeScript date functions to Go. Output exactly two fenced ```go blocks and nothing else outside them.",
  "Block 1: the Go implementation. Package name must be `datefns`. Standard library only, no third-party imports.",
  "Block 2: the Go test file. A table test built from the TypeScript test cases given. Do not invent new test cases.",
  "Rules: preserve behaviour exactly — do not change behaviour to make tests pass. Go has no JavaScript Date; represent dates as time.Time and invalid dates as a zero time.Time plus a boolean validity result where the original returns a Date. Keep exported names in Go PascalCase matching the original function name.",
].join(" ");

export function buildGeneratePrompt(unit: FunctionUnit, context: SIEContext, source: string, tests: string): string {
  const contextBlock =
    context.contextSource === "sie"
      ? [
          "SIE context (ranked, most relevant first):",
          ...context.rankedChunks.map((c, i) => `[${i + 1}] (score ${c.score.toFixed(2)}, ${c.source})\n${c.text}`),
          "",
          `Extracted purpose: ${context.extracted.purpose}`,
          `Signature: ${context.extracted.signature}`,
          `Edge cases: ${context.extracted.edgeCases.length > 0 ? context.extracted.edgeCases.join("; ") : "(none listed)"}`,
          `Callers: ${context.callers.length > 0 ? context.callers.join(", ") : "(none in repo)"}`,
        ].join("\n")
      : context.contextSource === "none"
        ? "Context: none (without-SIE arm — TypeScript source and tests only, no retrieval, reranking, or extraction)."
        : [
            "Context source: LOCAL SCAFFOLD (not SIE — SIE unavailable for this run).",
            `Extracted purpose: ${context.extracted.purpose}`,
            `Signature: ${context.extracted.signature}`,
          ].join("\n");

  return [
    `Port the TypeScript function ${unit.name} to Go.`,
    "",
    contextBlock,
    "",
    "TypeScript source:",
    "```ts",
    source,
    "```",
    "",
    "TypeScript tests (behaviour oracle — every case below must appear as a table entry in the Go test file, or be listed as skipped with a reason):",
    "```ts",
    tests,
    "```",
  ].join("\n");
}

export function buildRepairPrompt(
  unit: FunctionUnit,
  context: SIEContext,
  source: string,
  tests: string,
  previousCode: string,
  previousTests: string,
  failureText: string,
): string {
  return [
    buildGeneratePrompt(unit, context, source, tests),
    "",
    "Your previous attempt failed verification. Fix ONLY the failure below. Do not change behaviour, do not drop test cases.",
    "",
    "Previous Go implementation:",
    "```go",
    previousCode,
    "```",
    "",
    "Previous Go tests:",
    "```go",
    previousTests,
    "```",
    "",
    "Verifier failure:",
    failureText,
  ].join("\n");
}

/** Extract the two ```go blocks from a completion. Throws when the shape
 *  is wrong — a malformed generation is an error, never a silent partial. */
export function parseGoArtifact(text: string): { code: string; tests: string } {
  const blocks = [...text.matchAll(/```go\s*\n([\s\S]*?)```/g)].map((m) => m[1].trim());
  if (blocks.length < 2) {
    throw new Error(`expected two \`\`\`go blocks in completion, got ${blocks.length}`);
  }
  return { code: blocks[0], tests: blocks[1] };
}

// ---------------------------------------------------------------------------
// Twinport porting prompts, one per target language (task 20.1; Requirements
// 10.8, 10.10; design "Control flow of one port/gate run").
//
// `src/engine/port.ts` asks `portTargetFor(targetLang)` for the target's
// prompt builder and output parser; the engine itself never names a language
// (Requirement 2.2), so the per-language rules live here. Each prompt carries
// the source Unit, its Unit_Signature, the Type_Map and Error_Map rows of the
// Adapter_Pair, a sample of the recorded Trace_File entries as the behaviour
// oracle, and either the SIE_Context (Requirement 10.8) or the line "no SIE"
// (Requirement 10.10). The parity verdict never reads the model's output text
// (Requirement 5.6): the files it returns are built, replayed and fuzzed.

/** Canonical type as the porting prompt names it: `int`, `list<str>`, `map<str, int>`, `int | null`. */
export interface PortTypeText {
  t: string;
  of?: PortTypeText | PortTypeText[];
  key?: PortTypeText;
  value?: PortTypeText;
}

/** SIE_Context added to a porting prompt (Requirement 10.8). */
export interface PortSieContext {
  rankedChunks: { text: string; score: number; source: string }[];
  purpose: string;
  signature: string;
  edgeCases: string[];
}

export interface PortPromptInput {
  /** `<file>#<symbol>`. */
  unitId: string;
  symbol: string;
  sourceLang: string;
  targetLang: string;
  /** Source file, relative to the source checkout, "/" separators. */
  sourceFile: string;
  sourceText: string;
  params: { name: string; type: PortTypeText }[];
  returns: PortTypeText;
  typeMap: readonly { canonical: string; source: string; target: string }[];
  errorMap: readonly { source: string; target: string }[];
  /** Trace_File entry lines shown to the model (already redacted). */
  traceSample: readonly string[];
  /** Entries in the Trace_File. */
  traceTotal: number;
  /** Present only when an SIE key is configured. */
  sie?: PortSieContext;
  /** Files already in the destination port directory: relative path -> text. */
  existing: Readonly<Record<string, string>>;
}

export interface PortPrompt {
  system: string;
  user: string;
}

export interface PortTarget {
  /** Fence info strings accepted for the code block, first one asked for. */
  fences: readonly string[];
  build(input: PortPromptInput): PortPrompt;
  /** Files to write into the port directory (relative path -> text). Throws PortOutputError when the completion has no code block of the target. */
  files(completion: string, input: PortPromptInput): Record<string, string>;
}

/** The completion did not hold the code block the prompt asked for. */
export class PortOutputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortOutputError";
  }
}

/** The target language has no porting prompt. */
export class UnsupportedPortTargetError extends Error {
  constructor(readonly targetLang: string) {
    super(`no porting prompt for target language "${targetLang}"; supported: ${PORT_TARGET_LANGUAGES.join(", ")}`);
    this.name = "UnsupportedPortTargetError";
  }
}

export function typeText(t: PortTypeText): string {
  switch (t.t) {
    case "list":
    case "set":
      return `${t.t}<${typeText(t.of as PortTypeText)}>`;
    case "map":
      return `map<${typeText(t.key as PortTypeText)}, ${typeText(t.value as PortTypeText)}>`;
    case "union":
      return (t.of as PortTypeText[]).map(typeText).join(" | ");
    default:
      return t.t;
  }
}

/** The first fenced block whose info string is one of `fences`; undefined when none. */
export function firstFence(text: string, fences: readonly string[]): string | undefined {
  for (const m of text.matchAll(/```([A-Za-z0-9_+-]*)[^\n]*\n([\s\S]*?)```/g)) {
    if (fences.includes(m[1].toLowerCase())) return `${m[2].replace(/\s+$/, "")}\n`;
  }
  return undefined;
}

function sharedSections(input: PortPromptInput, fence: string): string[] {
  const sig = `${input.symbol}(${input.params.map((p) => `${p.name}: ${typeText(p.type)}`).join(", ")}) -> ${typeText(input.returns)}`;
  const context =
    input.sie === undefined
      ? ["Context: no SIE (no SIE key configured; local source and the recorded trace only)."]
      : [
          "SIE context (ranked, most relevant first):",
          ...input.sie.rankedChunks.map((c, i) => `[${i + 1}] (score ${c.score.toFixed(2)}, ${c.source})\n${c.text}`),
          `Extracted purpose: ${input.sie.purpose}`,
          `Extracted signature: ${input.sie.signature}`,
          `Edge cases: ${input.sie.edgeCases.length > 0 ? input.sie.edgeCases.join("; ") : "(none listed)"}`,
        ];
  const existing = Object.keys(input.existing).sort();
  return [
    `Port the ${input.sourceLang} Unit ${input.unitId} to ${input.targetLang}.`,
    "",
    `Unit_Signature (Canonical_Value types): ${sig}`,
    "",
    "Type_Map (Canonical_Value type: source type -> target type):",
    ...input.typeMap.map((r) => `- ${r.canonical}: ${r.source} -> ${r.target}`),
    "",
    "Error_Map (a source error kind must become this target error kind):",
    ...input.errorMap.map((r) => `- ${r.source} -> ${r.target}`),
    "",
    ...context,
    "",
    `Source file ${input.sourceFile}:`,
    "```" + fence,
    input.sourceText.replace(/\s+$/, ""),
    "```",
    "",
    `Recorded behaviour (${input.traceSample.length} of ${input.traceTotal} Trace_File entries, one JSON object per line: args, then the outcome the port must reproduce exactly):`,
    "```jsonl",
    ...input.traceSample,
    "```",
    "",
    existing.length === 0 ? "The port directory is empty." : `Files already in the port directory (keep them working): ${existing.join(", ")}`,
  ];
}

const COMMON_RULES = [
  "Preserve behaviour exactly: the same return values, the same error kinds and the same printed output for every input, including the odd ones in the recorded behaviour.",
  "Every recorded Case is replayed against your port and random inputs are fuzzed; one changed answer fails the port.",
  "Never leave a placeholder, a TODO body or a not-implemented error: the stub gate fails the port.",
  "No network, file system, environment or clock access unless the source does the same.",
].join(" ");

function exportedGoName(symbol: string): string {
  const base = symbol.includes(".") ? symbol.slice(symbol.lastIndexOf(".") + 1) : symbol;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

function goPackage(existing: Readonly<Record<string, string>>): string {
  for (const [name, text] of Object.entries(existing).sort(([a], [b]) => a.localeCompare(b))) {
    if (!name.endsWith(".go") || name.endsWith("_test.go") || name.includes("/")) continue;
    const m = /^package\s+([A-Za-z_][A-Za-z0-9_]*)/m.exec(text);
    if (m !== null) return m[1];
  }
  return "port";
}

/** Go module written when the port directory has no go.mod yet. */
export const GO_PORT_MODULE = "module twinport-port\n\ngo 1.23\n";

const GO_TARGET: PortTarget = {
  fences: ["go", "golang"],
  build(input) {
    const fn = exportedGoName(input.symbol);
    const pkg = goPackage(input.existing);
    return {
      system: [
        "You port one function to Go. Output exactly one fenced ```go block holding one complete Go source file, and nothing else outside it.",
        `The file is in package \`${pkg}\` at the root of the port module. Standard library only.`,
        `Export the ported function as \`${fn}\`. Map each parameter and the result through the Type_Map.`,
        'Errors: an Error_Map target "error" means return a non-nil error as the last result; "panic <Name>" means declare `var <Name> = errors.New("...")` at top level and `panic(<Name>)`.',
        "If the source reads the clock, randomness or the locale, declare `var Now = time.Now`, `var Rand *rand.Rand` or `var Locale string` at top level and use them; the harness pins them.",
        COMMON_RULES,
      ].join(" "),
      user: sharedSections(input, input.sourceLang).join("\n"),
    };
  },
  files(completion, input) {
    const code = firstFence(completion, GO_TARGET.fences);
    if (code === undefined) throw new PortOutputError("the completion has no ```go block");
    const fn = exportedGoName(input.symbol);
    // Replace the file that already defines the function, so the package keeps one definition.
    const defines = new RegExp(`^func\\s+${fn}\\s*[\\[(]`, "m");
    const current = Object.keys(input.existing)
      .sort()
      .find((name) => name.endsWith(".go") && !name.endsWith("_test.go") && !name.includes("/") && defines.test(input.existing[name]));
    const files: Record<string, string> = { [current ?? `${fn.toLowerCase()}.go`]: code };
    if (input.existing["go.mod"] === undefined) files["go.mod"] = GO_PORT_MODULE;
    return files;
  },
};

/** Port file of a Unit in a TypeScript port directory: the Unit's path with a `.ts` extension (what the Node Target_Adapter looks up first). */
export function typescriptPortFile(sourceFile: string): string {
  const slash = sourceFile.lastIndexOf("/");
  const dot = sourceFile.lastIndexOf(".");
  const stem = dot > slash ? sourceFile.slice(0, dot) : sourceFile;
  return `${stem}.ts`;
}

const TYPESCRIPT_TARGET: PortTarget = {
  fences: ["ts", "typescript"],
  build(input) {
    const file = typescriptPortFile(input.sourceFile);
    return {
      system: [
        "You port one function to TypeScript. Output exactly one fenced ```ts block holding one complete TypeScript module, and nothing else outside it.",
        `The module is written to \`${file}\` in the port directory and must compile under \`tsc --strict\` (ES2022, ES modules).`,
        `Export the ported function as \`export function ${input.symbol}\`. Map each parameter and the result through the Type_Map.`,
        "Import nothing outside the port directory; a relative import must end in `.ts`.",
        "Errors: throw an Error whose `name` is the Error_Map target kind (RangeError, TypeError or Error).",
        COMMON_RULES,
      ].join(" "),
      user: sharedSections(input, input.sourceLang).join("\n"),
    };
  },
  files(completion, input) {
    const code = firstFence(completion, TYPESCRIPT_TARGET.fences);
    if (code === undefined) throw new PortOutputError("the completion has no ```ts block");
    return { [typescriptPortFile(input.sourceFile)]: code };
  },
};

const PORT_TARGETS: Readonly<Record<string, PortTarget>> = {
  go: GO_TARGET,
  typescript: TYPESCRIPT_TARGET,
};

/** Target languages that have a porting prompt. */
export const PORT_TARGET_LANGUAGES: readonly string[] = Object.keys(PORT_TARGETS);

/** The porting prompt and output parser of a target language. Throws UnsupportedPortTargetError. */
export function portTargetFor(targetLang: string): PortTarget {
  const t = Object.prototype.hasOwnProperty.call(PORT_TARGETS, targetLang) ? PORT_TARGETS[targetLang] : undefined;
  if (t === undefined) throw new UnsupportedPortTargetError(targetLang);
  return t;
}
