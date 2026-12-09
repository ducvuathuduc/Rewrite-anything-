/**
 * Owner approval record and per-token price table of the benchmark
 * (task 23.1; Requirements 20.5, 20.10).
 *
 * `bench/owner-approval.json` names the Coding_Agent, model id, reasoning
 * effort, Merge_Gate deadline and a spending cap (a total cost cap in USD
 * greater than 0, or a subscription plan name with a Run-count cap greater
 * than 0). `bench/prices.json` holds the per-token prices labelled
 * "estimated", or null prices labelled "not published".
 *
 * The validators are pure and return one message per broken field; an empty
 * list means the record is valid. `approvalMatches` is the check the
 * Benchmark_Harness runs before the first scored run.
 */
import { readFileSync } from "node:fs";

/** Owner approval record, as stored in bench/owner-approval.json. */
export interface OwnerApproval {
  schemaVersion: 1;
  codingAgent: { name: string; version: string; versionOutput?: string };
  model: string;
  reasoningEffort: string;
  spendingCap: {
    kind: "subscription" | "cost";
    plan: string | null;
    planSource?: string;
    runCountCap: number | null;
    costCapUsd: number | null;
  };
  /** UTC instant, `YYYY-MM-DDTHH:MM:SSZ`, earlier than 9 Dec 2026. */
  mergeGateDeadline: string;
  priceTable: string;
  modelCheck?: { returnedModel: string; [k: string]: unknown };
  approval: { approvedBy: "Owner"; date: string; channel?: string; request?: string; quote: string };
  /**
   * Later Owner decisions, oldest first. Each one restates the agent, model,
   * effort and cap (they must equal the original record) and moves the
   * deadline for starting new runs. The latest amendment's deadline is the
   * effective one (`effectiveApproval`).
   */
  amendments?: ApprovalAmendment[];
}

/** One Owner amendment of the approval record. */
export interface ApprovalAmendment {
  date: string;
  approvedBy: "Owner";
  channel?: string;
  reason?: string;
  /** The Owner's words, verbatim; at least one. */
  quotes: string[];
  /** New deadline for starting runs, UTC `YYYY-MM-DDTHH:MM:SSZ`. */
  mergeGateDeadline: string;
  deadlineMeaning?: string;
  codingAgent: { name: string; version: string };
  model: string;
  reasoningEffort: string;
  spendingCap: OwnerApproval["spendingCap"];
}

/** Configured benchmark driver that the approval must match. */
export interface DriverConfig {
  codingAgent: string;
  model: string;
  reasoningEffort: string;
}

/** Project deadline; the Merge_Gate deadline must be earlier. */
export const PROJECT_DEADLINE_UTC = "2026-12-09T00:00:00Z";
/**
 * Hackathon end (9 Dec 2026, end of day IST = 18:30 UTC). An amendment may
 * move the deadline for starting runs, but never to this instant or later.
 */
export const HACKATHON_END_UTC = "2026-12-09T18:30:00Z";

const UTC_INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
function nonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim().length > 0;
}
function positiveNumber(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v) && v > 0;
}

/** Validates a parsed owner-approval record. Returns error messages; empty when valid. */
export function validateOwnerApproval(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ["approval record must be a JSON object"];
  if (raw.schemaVersion !== 1) errors.push("schemaVersion must be 1");

  const agent = raw.codingAgent;
  if (!isObj(agent) || !nonEmpty(agent.name) || !nonEmpty(agent.version)) errors.push("codingAgent needs a name and a version");
  if (!nonEmpty(raw.model)) errors.push("model id is missing");
  if (!nonEmpty(raw.reasoningEffort)) errors.push("reasoningEffort is missing");

  const cap = raw.spendingCap;
  if (!isObj(cap)) {
    errors.push("spendingCap is missing");
  } else if (cap.kind === "subscription") {
    if (!nonEmpty(cap.plan)) errors.push("subscription spendingCap needs a plan name");
    if (!(Number.isSafeInteger(cap.runCountCap) && (cap.runCountCap as number) > 0)) errors.push("subscription spendingCap needs a Run-count cap greater than 0");
  } else if (cap.kind === "cost") {
    if (!positiveNumber(cap.costCapUsd)) errors.push("cost spendingCap needs costCapUsd greater than 0");
  } else {
    errors.push('spendingCap.kind must be "subscription" or "cost"');
  }

  const deadline = raw.mergeGateDeadline;
  if (typeof deadline !== "string" || !UTC_INSTANT.test(deadline) || Number.isNaN(Date.parse(deadline))) {
    errors.push("mergeGateDeadline must be a UTC instant YYYY-MM-DDTHH:MM:SSZ");
  } else if (Date.parse(deadline) >= Date.parse(PROJECT_DEADLINE_UTC)) {
    errors.push(`mergeGateDeadline must be earlier than ${PROJECT_DEADLINE_UTC}`);
  }
  if (!nonEmpty(raw.priceTable)) errors.push("priceTable path is missing");

  const ap = raw.approval;
  if (!isObj(ap)) {
    errors.push("approval is missing");
  } else {
    if (ap.approvedBy !== "Owner") errors.push('approval.approvedBy must be "Owner"');
    if (!nonEmpty(ap.quote)) errors.push("approval.quote is missing");
    if (typeof ap.date !== "string" || !ISO_DATE.test(ap.date)) errors.push("approval.date must be YYYY-MM-DD");
  }
  if (raw.amendments !== undefined) errors.push(...validateAmendments(raw));
  return errors;
}

function sameCap(a: unknown, b: unknown): boolean {
  if (!isObj(a) || !isObj(b)) return false;
  return a.kind === b.kind && a.plan === b.plan && a.costCapUsd === b.costCapUsd;
}

/**
 * Amendments: a non-empty array, each with the Owner's verbatim quotes and
 * date, the same agent, model, effort and cap kind/plan as the original
 * record, a Run-count cap no higher than the original, and a deadline later
 * than the one it replaces and earlier than HACKATHON_END_UTC.
 */
function validateAmendments(raw: Record<string, unknown>): string[] {
  const errors: string[] = [];
  const list = raw.amendments;
  if (!Array.isArray(list) || list.length === 0) return ["amendments must be a non-empty array when present"];
  const agent = isObj(raw.codingAgent) ? raw.codingAgent : {};
  const cap = isObj(raw.spendingCap) ? raw.spendingCap : {};
  let previous = typeof raw.mergeGateDeadline === "string" ? Date.parse(raw.mergeGateDeadline) : Number.NaN;
  list.forEach((am: unknown, i) => {
    const at = `amendments[${i}]`;
    if (!isObj(am)) {
      errors.push(`${at} must be an object`);
      return;
    }
    if (am.approvedBy !== "Owner") errors.push(`${at}.approvedBy must be "Owner"`);
    if (typeof am.date !== "string" || !ISO_DATE.test(am.date)) errors.push(`${at}.date must be YYYY-MM-DD`);
    if (!Array.isArray(am.quotes) || am.quotes.length === 0 || !am.quotes.every(nonEmpty)) errors.push(`${at}.quotes must hold at least one verbatim Owner quote`);
    const ag = am.codingAgent;
    if (!isObj(ag) || ag.name !== agent.name || ag.version !== agent.version) errors.push(`${at}.codingAgent must equal the approved Coding_Agent name and version`);
    if (am.model !== raw.model) errors.push(`${at}.model must equal the approved model`);
    if (am.reasoningEffort !== raw.reasoningEffort) errors.push(`${at}.reasoningEffort must equal the approved reasoning effort`);
    const c = am.spendingCap;
    if (!sameCap(c, cap)) errors.push(`${at}.spendingCap must keep the approved cap kind, plan and cost cap`);
    else if (cap.kind === "subscription") {
      const n = (c as Record<string, unknown>).runCountCap;
      if (!(Number.isSafeInteger(n) && (n as number) > 0 && (n as number) <= (cap.runCountCap as number))) errors.push(`${at}.spendingCap.runCountCap must be greater than 0 and at most the approved cap`);
    }
    const d = am.mergeGateDeadline;
    if (typeof d !== "string" || !UTC_INSTANT.test(d) || Number.isNaN(Date.parse(d))) {
      errors.push(`${at}.mergeGateDeadline must be a UTC instant YYYY-MM-DDTHH:MM:SSZ`);
      return;
    }
    const t = Date.parse(d);
    if (!(t > previous)) errors.push(`${at}.mergeGateDeadline must be later than the deadline it replaces`);
    if (t >= Date.parse(HACKATHON_END_UTC)) errors.push(`${at}.mergeGateDeadline must be earlier than ${HACKATHON_END_UTC}`);
    previous = t;
  });
  return errors;
}

/**
 * The approval in force: the original record with the latest amendment's
 * deadline and Run-count cap. Call only on a record that validated.
 */
export function effectiveApproval(a: OwnerApproval): OwnerApproval {
  const last = a.amendments?.at(-1);
  if (!last) return a;
  return { ...a, mergeGateDeadline: last.mergeGateDeadline, spendingCap: { ...a.spendingCap, runCountCap: last.spendingCap.runCountCap } };
}

/**
 * Checks that a valid approval names the configured driver (Requirement
 * 20.5). Returns error messages; empty when the record is valid and matches.
 */
export function approvalMatches(raw: unknown, config: DriverConfig): string[] {
  const errors = validateOwnerApproval(raw);
  if (errors.length > 0) return errors;
  const a = raw as OwnerApproval;
  if (a.codingAgent.name !== config.codingAgent) errors.push(`approval names Coding_Agent ${a.codingAgent.name}; configured ${config.codingAgent}`);
  if (a.model !== config.model) errors.push(`approval names model ${a.model}; configured ${config.model}`);
  if (a.reasoningEffort !== config.reasoningEffort) errors.push(`approval names reasoning effort ${a.reasoningEffort}; configured ${config.reasoningEffort}`);
  return errors;
}

/** Prices of one model, USD per 1M tokens; all null when "not published". */
export interface ModelPrice {
  label: "estimated" | "not published";
  inputPerMTok: number | null;
  cachedInputPerMTok: number | null;
  cacheWrite30mPerMTok?: number | null;
  outputPerMTok: number | null;
}

/** Per-token price table, as stored in bench/prices.json. */
export interface PriceTable {
  schemaVersion: 1;
  label: "estimated";
  currency: "USD";
  unit: "per 1M tokens";
  source: { url: string; fetchedAt: string; tier?: string };
  note?: string;
  models: Record<string, ModelPrice>;
}

const PRICE_FIELDS = ["inputPerMTok", "cachedInputPerMTok", "outputPerMTok"] as const;

/** Validates a parsed price table (Requirement 20.10). Returns error messages; empty when valid. */
export function validatePriceTable(raw: unknown): string[] {
  const errors: string[] = [];
  if (!isObj(raw)) return ["price table must be a JSON object"];
  if (raw.schemaVersion !== 1) errors.push("schemaVersion must be 1");
  if (raw.label !== "estimated") errors.push('price table label must be "estimated"');
  if (raw.currency !== "USD") errors.push('currency must be "USD"');
  if (raw.unit !== "per 1M tokens") errors.push('unit must be "per 1M tokens"');
  const src = raw.source;
  if (!isObj(src) || typeof src.url !== "string" || !src.url.startsWith("https://") || typeof src.fetchedAt !== "string" || !ISO_DATE.test(src.fetchedAt)) {
    errors.push("source needs an https url and a fetchedAt date YYYY-MM-DD");
  }
  if (!isObj(raw.models) || Object.keys(raw.models).length === 0) {
    errors.push("models must list at least one model");
    return errors;
  }
  for (const [id, p] of Object.entries(raw.models)) {
    if (!isObj(p)) {
      errors.push(`model ${id}: price entry must be an object`);
      continue;
    }
    if (p.label === "estimated") {
      for (const f of PRICE_FIELDS) {
        const v = p[f];
        if (!(typeof v === "number" && Number.isFinite(v) && v >= 0)) errors.push(`model ${id}: ${f} must be a number >= 0`);
      }
    } else if (p.label === "not published") {
      for (const f of PRICE_FIELDS) if (p[f] !== null) errors.push(`model ${id}: ${f} must be null when not published`);
    } else {
      errors.push(`model ${id}: label must be "estimated" or "not published"`);
    }
  }
  return errors;
}

/** Reads and validates a JSON file; throws with every error message when invalid. */
function loadJson<T>(path: string, validate: (raw: unknown) => string[], what: string): T {
  const raw: unknown = JSON.parse(readFileSync(path, "utf8"));
  const errors = validate(raw);
  if (errors.length > 0) throw new Error(`${what} ${path} is invalid: ${errors.join("; ")}`);
  return raw as T;
}

export function loadOwnerApproval(path: string): OwnerApproval {
  return loadJson<OwnerApproval>(path, validateOwnerApproval, "owner approval");
}

export function loadPriceTable(path: string): PriceTable {
  return loadJson<PriceTable>(path, validatePriceTable, "price table");
}
