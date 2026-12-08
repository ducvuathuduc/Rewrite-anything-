/**
 * Cost_Ledger (Requirement 8): one JSON line per SIE or LLM call in
 * `<runDir>/cost.jsonl`, and the run totals built from those lines.
 *
 * Money rules:
 * - Arithmetic is exact. Prices are decimal strings (USD per 1M tokens) read
 *   from `docs/prices.json` and scaled to integers; costs are integer
 *   micro-dollars (bigint). An entry's cost is rounded once, half up, to
 *   6 decimals and stored as a string ("0.000123"). Totals add those stored
 *   values as integers, so a total always equals the sum of its entries
 *   (Requirement 8.8).
 * - An entry with no published price, or without the token counts its price
 *   needs, costs "unknown", never 0 (Requirement 8.5). Totals that include
 *   one are marked incomplete with the unpriced count.
 * - A cost computed from a published price is labelled "estimated" with the
 *   price source URL and read date (Requirement 8.4).
 * - A Mock_Fixture entry costs "0.000000" labelled "mock LLM" (8.7).
 * - A failed call is still an entry, with the tokens and duration the
 *   provider reported, and counts in the totals (8.6).
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { NOT_REPORTED, type TokenCount } from "./types.js";

export const COST_FILE = "cost.jsonl";
export const UNKNOWN_COST = "unknown" as const;
export const MOCK_LLM_LABEL = "mock LLM" as const;
export const ESTIMATED_LABEL = "estimated" as const;
export const STARTING_BALANCE_USD = "20.000000";
export const BALANCE_LABEL = "estimated, excludes SIE calls made before the Cost_Ledger existed";

const MICRO_PER_USD = 1_000_000n;
const STARTING_BALANCE_MICRO = 20n * MICRO_PER_USD;
/** Price strings may carry up to 9 decimals; they are scaled by 10^9. */
const PRICE_DECIMALS = 9;
const PRICE_SCALE = 10n ** BigInt(PRICE_DECIMALS);
const PRICE_RE = /^\d+(?:\.\d{1,9})?$/;
const USD6_RE = /^(\d+)\.(\d{6})$/;

export type SieCapability = "encode" | "rerank" | "classify" | "extract" | "guard";
export const SIE_CAPABILITIES: readonly SieCapability[] = ["encode", "rerank", "classify", "extract", "guard"];
export type CostOutcome = "success" | "failed";
export type CostLabel = typeof ESTIMATED_LABEL | typeof MOCK_LLM_LABEL | typeof UNKNOWN_COST;

interface CostEntryBase {
  runId: string;
  functionName: string;
  outcome: CostOutcome;
  /** Call duration in milliseconds, as measured or reported. */
  durationMs: number;
  /** US dollars with exactly 6 decimals ("0.000123"), or "unknown". */
  costUsd: string;
  costLabel: CostLabel;
  /** Price source URL; set when costLabel is "estimated". */
  priceSource?: string;
  /** Date the price was read (DD/MM/YYYY); set when costLabel is "estimated". */
  priceReadDate?: string;
  /** Why the cost is "unknown". */
  unpricedReason?: string;
  /** Error text of a failed call. */
  error?: string;
}

export interface SieCostEntry extends CostEntryBase {
  kind: "sie";
  capability: SieCapability;
  model: string;
  /** Metered input tokens from the SIE response. A call the provider did not
   *  bill (e.g. 429, where nothing runs) may pass 0. */
  inputTokens: TokenCount;
  /** Generated tokens; only guard (chat completions) produces them. */
  outputTokens?: TokenCount;
}

export interface LlmCostEntry extends CostEntryBase {
  kind: "llm";
  /** Model name the provider returned (Requirement 8.2). */
  model: string;
  finishReason: string;
  /** Prompt tokens, cached ones included. */
  inputTokens: TokenCount;
  /** Completion tokens; on Fireworks and StepFun they include reasoning. */
  outputTokens: TokenCount;
  /** Recorded for the report; already inside outputTokens, never billed twice. */
  reasoningTokens: TokenCount;
  /** Part of inputTokens served from the prompt cache, when reported. When
   *  absent, all input is billed at the uncached rate (an upper bound). */
  cachedInputTokens?: TokenCount;
}

export type CostEntry = SieCostEntry | LlmCostEntry;

type PriceFields = "costUsd" | "costLabel" | "priceSource" | "priceReadDate" | "unpricedReason";
export type SieCostDraft = Omit<SieCostEntry, PriceFields>;
export type LlmCostDraft = Omit<LlmCostEntry, PriceFields>;
export type CostDraft = SieCostDraft | LlmCostDraft;

// ---------------------------------------------------------------- prices

export interface KnownPrice {
  status: "priced";
  /** The lookup key that matched (capability or normalised model id). */
  key: string;
  provider: string;
  model: string;
  /** USD per 1M uncached input tokens, decimal string. */
  input: string;
  /** USD per 1M cached input tokens, decimal string. */
  cachedInput?: string;
  /** USD per 1M output tokens, decimal string. */
  output?: string;
  sourceUrl: string;
  readDate: string;
  note?: string;
}

export interface UnknownPrice {
  status: "unknown";
  key: string;
  reason: string;
  /** URL checked for a published price, when one was. */
  checkedUrl?: string;
  readDate?: string;
}

export type Price = KnownPrice | UnknownPrice;

type PriceSection = "sie" | "llm";
type RawPrice = Record<string, unknown>;
interface RawPriceFile {
  sie?: Record<string, RawPrice>;
  llm?: Record<string, RawPrice>;
}

/** `docs/prices.json` next to the compiled module: `dist/` and `src/` sit one
 *  level below the repo root, `dist-scripts/src/` two levels. */
export const DEFAULT_PRICES_PATH: string = (() => {
  const here = dirname(fileURLToPath(import.meta.url));
  const candidates = [resolve(here, "..", "docs", "prices.json"), resolve(here, "..", "..", "docs", "prices.json")];
  return candidates.find((p) => existsSync(p)) ?? candidates[0];
})();

/** Lower-case, trimmed, with a Fireworks `accounts/<a>/models/` prefix removed. */
export function normaliseModel(model: string): string {
  return model.trim().toLowerCase().replace(/^accounts\/[^/]+\/models\//, "");
}

function readPriceFile(path: string): RawPriceFile | string {
  let text: string;
  try {
    text = readFileSync(path, "utf-8");
  } catch {
    return `cannot read price file ${path}`;
  }
  try {
    const json: unknown = JSON.parse(text);
    if (typeof json !== "object" || json === null) return `price file ${path} is not a JSON object`;
    return json as RawPriceFile;
  } catch {
    return `price file ${path} is not valid JSON`;
  }
}

function nonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}

function toPrice(key: string, raw: RawPrice): Price {
  const checkedUrl = nonEmpty(raw.sourceUrl) ? raw.sourceUrl : undefined;
  const readDate = nonEmpty(raw.readDate) ? raw.readDate : undefined;
  if (raw.status !== "priced") {
    const note = nonEmpty(raw.note) ? `: ${raw.note}` : "";
    return { status: "unknown", key, reason: `no published price for ${key}${note}`, checkedUrl, readDate };
  }
  const rate = (v: unknown): boolean => v === undefined || (typeof v === "string" && PRICE_RE.test(v));
  if (
    !(typeof raw.input === "string" && PRICE_RE.test(raw.input)) ||
    !rate(raw.cachedInput) ||
    !rate(raw.output) ||
    !checkedUrl ||
    !readDate
  ) {
    return { status: "unknown", key, reason: `malformed price entry for ${key} in prices.json`, checkedUrl, readDate };
  }
  const price: KnownPrice = {
    status: "priced",
    key,
    provider: nonEmpty(raw.provider) ? raw.provider : "unknown provider",
    model: nonEmpty(raw.model) ? raw.model : key,
    input: raw.input,
    sourceUrl: checkedUrl,
    readDate,
  };
  if (typeof raw.cachedInput === "string") price.cachedInput = raw.cachedInput;
  if (typeof raw.output === "string") price.output = raw.output;
  if (nonEmpty(raw.note)) price.note = raw.note;
  return price;
}

function lookupPrice(kindOrModel: string, pricesPath: string, section?: PriceSection): Price {
  const key = kindOrModel.trim();
  const file = readPriceFile(pricesPath);
  if (typeof file === "string") return { status: "unknown", key, reason: file };
  const own = (rec: Record<string, RawPrice> | undefined, k: string): RawPrice | undefined =>
    rec && typeof rec === "object" && Object.prototype.hasOwnProperty.call(rec, k) && typeof rec[k] === "object" && rec[k] !== null
      ? rec[k]
      : undefined;
  const norm = normaliseModel(key);
  if (section !== "llm") {
    const byCapability = own(file.sie, key.toLowerCase());
    if (byCapability) return toPrice(key.toLowerCase(), byCapability);
    for (const [cap, raw] of Object.entries(file.sie ?? {})) {
      if (typeof raw === "object" && raw !== null && typeof raw.model === "string" && normaliseModel(raw.model) === norm) {
        return toPrice(cap, raw);
      }
    }
  }
  if (section !== "sie") {
    const byModel = own(file.llm, norm);
    if (byModel) return toPrice(norm, byModel);
  }
  return { status: "unknown", key, reason: `no published price for ${key} in prices.json` };
}

/** The published price for an SIE capability ("encode", "rerank", ...), an
 *  SIE model id, or an LLM model name. Never throws: a missing file, a
 *  missing key or a malformed entry gives `status: "unknown"`. */
export function priceFor(kindOrModel: string, pricesPath: string = DEFAULT_PRICES_PATH): Price {
  return lookupPrice(kindOrModel, pricesPath);
}

// ---------------------------------------------------------------- money

function scalePrice(s: string): bigint {
  const [int, frac = ""] = s.split(".");
  return BigInt(int) * PRICE_SCALE + BigInt(frac.padEnd(PRICE_DECIMALS, "0"));
}

function isCount(t: TokenCount | undefined): t is number {
  return typeof t === "number" && Number.isSafeInteger(t) && t >= 0;
}

export interface TokenUsage {
  inputTokens: TokenCount;
  outputTokens?: TokenCount;
  cachedInputTokens?: TokenCount;
}

/** Integer micro-dollars for `usage` at `price`, rounded half up once, or
 *  the reason it cannot be priced. tokens x (USD per 1M tokens) is exactly
 *  the cost in micro-dollars. */
export function estimateMicroUsd(price: KnownPrice, usage: TokenUsage): { micro: bigint } | { reason: string } {
  if (!isCount(usage.inputTokens)) return { reason: "input tokens not reported" };
  let uncached = BigInt(usage.inputTokens);
  let scaled = 0n;
  if (price.cachedInput !== undefined && isCount(usage.cachedInputTokens)) {
    const cached = BigInt(usage.cachedInputTokens);
    if (cached > uncached) return { reason: "cached input tokens exceed input tokens" };
    uncached -= cached;
    scaled += cached * scalePrice(price.cachedInput);
  }
  scaled += uncached * scalePrice(price.input);
  if (price.output !== undefined) {
    if (!isCount(usage.outputTokens)) return { reason: "output tokens not reported" };
    scaled += BigInt(usage.outputTokens) * scalePrice(price.output);
  }
  return { micro: (scaled + PRICE_SCALE / 2n) / PRICE_SCALE };
}

/** Signed micro-dollars as US dollars with 6 decimals, without "$". */
export function formatUsd6(micro: bigint): string {
  const neg = micro < 0n;
  const abs = neg ? -micro : micro;
  const frac = (abs % MICRO_PER_USD).toString().padStart(6, "0");
  return `${neg ? "-" : ""}${abs / MICRO_PER_USD}.${frac}`;
}

/** Micro-dollars from a stored "0.000123" cost, or null for anything else. */
export function parseUsd6(s: string): bigint | null {
  const m = USD6_RE.exec(s);
  return m ? BigInt(m[1]) * MICRO_PER_USD + BigInt(m[2]) : null;
}

function unknownCost<T extends CostDraft>(draft: T, reason: string): T & Pick<CostEntry, PriceFields> {
  return { ...draft, costUsd: UNKNOWN_COST, costLabel: UNKNOWN_COST, unpricedReason: reason };
}

/** A complete entry for `draft`: the cost estimated from the published
 *  price, or "unknown" with the reason. An SIE call is priced by its
 *  capability only when the call used the model that price is for. */
export function withCost(draft: SieCostDraft, pricesPath?: string): SieCostEntry;
export function withCost(draft: LlmCostDraft, pricesPath?: string): LlmCostEntry;
export function withCost(draft: CostDraft, pricesPath: string = DEFAULT_PRICES_PATH): CostEntry {
  const price =
    draft.kind === "sie" ? lookupPrice(draft.capability, pricesPath, "sie") : lookupPrice(draft.model, pricesPath, "llm");
  if (price.status === "unknown") {
    const where = price.checkedUrl ? ` (checked ${price.checkedUrl}${price.readDate ? ` on ${price.readDate}` : ""})` : "";
    return unknownCost(draft, `${price.reason}${where}`);
  }
  if (draft.kind === "sie" && normaliseModel(price.model) !== normaliseModel(draft.model)) {
    return unknownCost(draft, `the ${draft.capability} price is for ${price.model}, the call used ${draft.model}`);
  }
  if (draft.kind === "llm" && price.output === undefined) {
    return unknownCost(draft, `price for ${price.key} has no output rate`);
  }
  const usage: TokenUsage = {
    inputTokens: draft.inputTokens,
    outputTokens: draft.outputTokens,
    cachedInputTokens: draft.kind === "llm" ? draft.cachedInputTokens : undefined,
  };
  const est = estimateMicroUsd(price, usage);
  if ("reason" in est) return unknownCost(draft, est.reason);
  return {
    ...draft,
    costUsd: formatUsd6(est.micro),
    costLabel: ESTIMATED_LABEL,
    priceSource: price.sourceUrl,
    priceReadDate: price.readDate,
  };
}

/** The entry for one Mock_Fixture generation: $0.000000, "mock LLM". */
export function mockLlmEntry(args: {
  runId: string;
  functionName: string;
  durationMs?: number;
  outcome?: CostOutcome;
  inputTokens?: TokenCount;
  outputTokens?: TokenCount;
}): LlmCostEntry {
  return {
    kind: "llm",
    runId: args.runId,
    functionName: args.functionName,
    outcome: args.outcome ?? "success",
    durationMs: args.durationMs ?? 0,
    model: "mock",
    finishReason: "mock",
    inputTokens: args.inputTokens ?? NOT_REPORTED,
    outputTokens: args.outputTokens ?? NOT_REPORTED,
    reasoningTokens: NOT_REPORTED,
    costUsd: formatUsd6(0n),
    costLabel: MOCK_LLM_LABEL,
  };
}

// ---------------------------------------------------------------- ledger file

function isTokenCount(v: unknown): boolean {
  return v === NOT_REPORTED || (typeof v === "number" && Number.isFinite(v) && v >= 0);
}

/** Why `e` is not a valid ledger entry, or null when it is. */
export function validateCostEntry(e: unknown): string | null {
  if (typeof e !== "object" || e === null) return "entry is not an object";
  const o = e as Record<string, unknown>;
  if (o.kind !== "sie" && o.kind !== "llm") return "kind must be sie or llm";
  if (typeof o.runId !== "string") return "runId must be a string";
  if (!nonEmpty(o.functionName)) return "functionName must be a non-empty string";
  if (o.outcome !== "success" && o.outcome !== "failed") return "outcome must be success or failed";
  if (typeof o.durationMs !== "number" || !Number.isFinite(o.durationMs) || o.durationMs < 0) {
    return "durationMs must be a non-negative number";
  }
  if (!nonEmpty(o.model)) return "model must be a non-empty string";
  if (!isTokenCount(o.inputTokens)) return "inputTokens must be a count or \"not reported\"";
  if (o.outputTokens !== undefined && !isTokenCount(o.outputTokens)) return "outputTokens must be a count or \"not reported\"";
  if (o.kind === "sie") {
    if (!SIE_CAPABILITIES.includes(o.capability as SieCapability)) return "capability must be one of " + SIE_CAPABILITIES.join(", ");
  } else {
    if (typeof o.finishReason !== "string") return "finishReason must be a string";
    if (!isTokenCount(o.outputTokens)) return "outputTokens must be a count or \"not reported\"";
    if (!isTokenCount(o.reasoningTokens)) return "reasoningTokens must be a count or \"not reported\"";
    if (o.cachedInputTokens !== undefined && !isTokenCount(o.cachedInputTokens)) {
      return "cachedInputTokens must be a count or \"not reported\"";
    }
  }
  const cost = o.costUsd;
  switch (o.costLabel) {
    case UNKNOWN_COST:
      if (cost !== UNKNOWN_COST) return "an unpriced entry must have costUsd \"unknown\"";
      break;
    case ESTIMATED_LABEL:
      if (typeof cost !== "string" || parseUsd6(cost) === null) return "costUsd must have exactly 6 decimals";
      if (!nonEmpty(o.priceSource) || !nonEmpty(o.priceReadDate)) return "an estimated cost needs priceSource and priceReadDate";
      break;
    case MOCK_LLM_LABEL:
      if (o.kind !== "llm" || cost !== "0.000000") return "a mock LLM entry must be an llm entry costing 0.000000";
      break;
    default:
      return "costLabel must be estimated, mock LLM or unknown";
  }
  return null;
}

/** Append one entry to `<runDir>/cost.jsonl`. Throws on an invalid entry so
 *  a bad cost never reaches the ledger. */
export function appendCost(runDir: string, entry: CostEntry): void {
  const problem = validateCostEntry(entry);
  if (problem) throw new Error(`invalid cost entry: ${problem}`);
  mkdirSync(runDir, { recursive: true });
  appendFileSync(join(runDir, COST_FILE), `${JSON.stringify(entry)}\n`, "utf-8");
}

/** Entries of `<runDir>/cost.jsonl` (none when the file is absent) and the
 *  number of lines that are not valid entries. */
export function readCostEntries(runDir: string): { entries: CostEntry[]; unreadableLines: number } {
  const path = join(runDir, COST_FILE);
  if (!existsSync(path)) return { entries: [], unreadableLines: 0 };
  const entries: CostEntry[] = [];
  let unreadableLines = 0;
  for (const line of readFileSync(path, "utf-8").split(/\r?\n/)) {
    if (line.trim() === "") continue;
    try {
      const parsed: unknown = JSON.parse(line);
      if (validateCostEntry(parsed) === null) entries.push(parsed as CostEntry);
      else unreadableLines++;
    } catch {
      unreadableLines++;
    }
  }
  return { entries, unreadableLines };
}

// ---------------------------------------------------------------- totals

export interface CostTotal {
  /** Sum of the priced entries, 6 decimals. Excludes "unknown" entries. */
  usd: string;
  entries: number;
  failed: number;
  /** Entries whose cost is "unknown". */
  unpriced: number;
  /** Ledger lines that could not be read (run totals only). */
  unreadable: number;
  /** True when any entry is unpriced or any line unreadable. */
  incomplete: boolean;
  /** Labels of the priced entries: "estimated", "mock LLM". */
  labels: CostLabel[];
}

export interface FunctionCost {
  functionName: string;
  sie: CostTotal;
  llm: CostTotal;
}

export interface CostBalance {
  startingUsd: string;
  /** Sum of priced SIE entries in every ledger under the runs directory. */
  sieSpentUsd: string;
  /** startingUsd minus sieSpentUsd; negative when overspent. */
  remainingUsd: string;
  ledgersCounted: number;
  unpriced: number;
  unreadableLines: number;
  incomplete: boolean;
  label: typeof BALANCE_LABEL;
}

export interface CostSummary {
  runDir: string;
  functions: FunctionCost[];
  run: { sie: CostTotal; llm: CostTotal };
  unreadableLines: number;
  /** Distinct price sources behind the run's estimated costs. */
  priceSources: { url: string; readDate: string }[];
  balance: CostBalance;
}

class Tally {
  micro = 0n;
  entries = 0;
  failed = 0;
  unpriced = 0;
  labels = new Set<CostLabel>();

  add(e: CostEntry): void {
    this.entries++;
    if (e.outcome === "failed") this.failed++;
    const micro = e.costLabel === UNKNOWN_COST ? null : parseUsd6(e.costUsd);
    if (micro === null) {
      this.unpriced++;
      return;
    }
    this.micro += micro;
    this.labels.add(e.costLabel);
  }

  total(unreadable = 0): CostTotal {
    const order: CostLabel[] = [ESTIMATED_LABEL, MOCK_LLM_LABEL];
    return {
      usd: formatUsd6(this.micro),
      entries: this.entries,
      failed: this.failed,
      unpriced: this.unpriced,
      unreadable,
      incomplete: this.unpriced > 0 || unreadable > 0,
      labels: order.filter((l) => this.labels.has(l)),
    };
  }
}

function listRunDirs(runsDir: string): string[] {
  if (!existsSync(runsDir)) return [];
  return readdirSync(runsDir)
    .map((name) => join(runsDir, name))
    .filter((p) => {
      try {
        return statSync(p).isDirectory();
      } catch {
        return false;
      }
    })
    .sort();
}

/** Per-function and run SIE/LLM totals for `runDir`, and the remaining SIE
 *  balance: $20.00 minus the priced SIE entries of every run directory under
 *  `runsDir` (Requirement 8.3). */
export function summarise(runDir: string, runsDir: string): CostSummary {
  const { entries, unreadableLines } = readCostEntries(runDir);
  const perFunction = new Map<string, { sie: Tally; llm: Tally }>();
  const runSie = new Tally();
  const runLlm = new Tally();
  const sources = new Map<string, { url: string; readDate: string }>();
  for (const e of entries) {
    let f = perFunction.get(e.functionName);
    if (!f) {
      f = { sie: new Tally(), llm: new Tally() };
      perFunction.set(e.functionName, f);
    }
    (e.kind === "sie" ? f.sie : f.llm).add(e);
    (e.kind === "sie" ? runSie : runLlm).add(e);
    if (e.costLabel === ESTIMATED_LABEL && e.priceSource && e.priceReadDate) {
      sources.set(`${e.priceSource}|${e.priceReadDate}`, { url: e.priceSource, readDate: e.priceReadDate });
    }
  }

  const allSie = new Tally();
  let ledgersCounted = 0;
  let balanceUnreadable = 0;
  for (const dir of listRunDirs(runsDir)) {
    if (!existsSync(join(dir, COST_FILE))) continue;
    ledgersCounted++;
    const ledger = readCostEntries(dir);
    balanceUnreadable += ledger.unreadableLines;
    for (const e of ledger.entries) if (e.kind === "sie") allSie.add(e);
  }

  return {
    runDir,
    functions: [...perFunction].map(([functionName, t]) => ({
      functionName,
      sie: t.sie.total(),
      llm: t.llm.total(),
    })),
    run: { sie: runSie.total(unreadableLines), llm: runLlm.total(unreadableLines) },
    unreadableLines,
    priceSources: [...sources.values()],
    balance: {
      startingUsd: STARTING_BALANCE_USD,
      sieSpentUsd: formatUsd6(allSie.micro),
      remainingUsd: formatUsd6(STARTING_BALANCE_MICRO - allSie.micro),
      ledgersCounted,
      unpriced: allSie.unpriced,
      unreadableLines: balanceUnreadable,
      incomplete: allSie.unpriced > 0 || balanceUnreadable > 0,
      label: BALANCE_LABEL,
    },
  };
}

/** One total as report text: "$0.000123 estimated", with an incomplete
 *  mark and counts when it has unpriced entries or unreadable lines. */
export function formatCostTotal(t: CostTotal): string {
  if (t.entries === 0 && t.unreadable === 0) return "$0.000000 (no calls)";
  const parts = [`$${t.usd}`, ...t.labels];
  if (t.incomplete) {
    const why = [`${t.unpriced} unpriced`];
    if (t.unreadable > 0) why.push(`${t.unreadable} unreadable`);
    parts.push(`(incomplete: ${why.join(", ")})`);
  }
  if (t.failed > 0) parts.push(`(${t.failed} failed included)`);
  return parts.join(" ");
}

/** The cost section of a run report, in markdown. */
export function formatCostSummary(s: CostSummary): string {
  const cell = (v: string) => v.replace(/\|/g, "\\|");
  const lines = ["## Cost", "", "| Function | SIE | LLM |", "| --- | --- | --- |"];
  for (const f of s.functions) {
    lines.push(`| ${cell(f.functionName)} | ${formatCostTotal(f.sie)} | ${formatCostTotal(f.llm)} |`);
  }
  lines.push(`| **Run total** | ${formatCostTotal(s.run.sie)} | ${formatCostTotal(s.run.llm)} |`, "");
  const b = s.balance;
  const bIncomplete = b.incomplete
    ? `, incomplete: ${b.unpriced} unpriced SIE entries${b.unreadableLines > 0 ? `, ${b.unreadableLines} unreadable lines` : ""}`
    : "";
  lines.push(
    `Remaining SIE balance: $${b.remainingUsd} of $${b.startingUsd} (${b.label}; ${b.ledgersCounted} run ledgers counted${bIncomplete}).`,
  );
  if (s.priceSources.length > 0) {
    lines.push("", `Prices: ${s.priceSources.map((p) => `${p.url} (read ${p.readDate})`).join(", ")}.`);
  }
  return `${lines.join("\n")}\n`;
}
