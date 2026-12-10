// Run configuration: Pinned_Environment, case budget, Fuzzer seed, float
// tolerances and message matching (task 4.1; Requirements 6.1, 6.2, 6.8, 7.6,
// 7.10, 8.7, 9.4; design "Run configuration").
//
// `resolveRunConfig` validates the whole file and collects every issue; the
// CLI calls it before any adapter runs a Case, before any recording and before
// any LLM call, and stops with exit code 1 on the first failed validation
// (throw `ConfigError`). Secret-flagged values are never printed (Requirement 6.8).
//
// File shape (JSON):
//   {
//     "pinned": { "instant": "...", "zones": ["UTC"], "locales": ["en-US"], "seed": 1, "vars": {} },
//     "caseBudget": 200,
//     "fuzzSeed": 1,
//     "floatTolerance": { "src/a.ts#f": { "absolute": 1e-9, "reason": "..." } },
//     "messageMatching": ["src/a.ts#f"],
//     "contracts": { "src/a.py#f": { "preserveTypes": true } },          (optional)
//     "errorMap": { "src/a.py#f": [{ "source": "MyError", "target": "ErrValue" }] }  (optional)
//   }

import { ConfigError, type ConfigIssue, type EnvSupport, type SecretTest, isValidSeed, resolvePinnedEnv, showValue, SEED_MAX } from "./pinned-env.js";
import type { ErrorMapRow } from "../adapters/types.js";
import { CANONICAL_TAGS, type CanonicalTag } from "./canonical.js";
import type { ContractConfig } from "./contract.js";
import type { PinnedEnv, UnitRef } from "./types.js";

export const CASE_BUDGET_MIN = 0;
export const CASE_BUDGET_MAX = 100_000;
export const DEFAULT_CASE_BUDGET = 200;
export const TOLERANCE_REASON_MAX_CHARS = 500;

const RUN_FIELDS = ["pinned", "caseBudget", "fuzzSeed", "floatTolerance", "messageMatching", "contracts", "errorMap"] as const;

/** Unit identifier used in the run configuration and reports: `<file>#<symbol>`. */
export function unitId(ref: UnitRef): string {
  return `${ref.file}#${ref.symbol}`;
}

export interface FloatTolerance {
  kind: "absolute" | "relative";
  /** Finite and > 0; at most 1 when relative. */
  value: number;
  /** User-written reason, trimmed, 1 to 500 characters (Requirement 8.6, 8.7). */
  reason: string;
}

export interface RunConfig {
  pinned: PinnedEnv;
  /** Random Cases per Unit, 0 to 100,000 (Requirement 7.6). */
  caseBudget: number;
  /** Fuzzer seed, 0 to 4,294,967,295; defaults to the pinned seed. */
  fuzzSeed: number;
  /** Declared float tolerances by Unit identifier. */
  floatTolerance: Record<string, FloatTolerance>;
  /** Unit identifiers whose error messages are compared (Requirement 9.4). */
  messageMatching: string[];
  /** Input contract settings by Unit identifier (`./contract.ts`); absent = inferred. */
  contracts?: Record<string, ContractConfig>;
  /** Extra Error_Map rows by Unit identifier; they win over the pair's rows (`./error-hierarchy.ts`). */
  errorMap?: Record<string, ErrorMapRow[]>;
}

export interface RunConfigOptions {
  /** One entry per adapter of the Language_Pair (Requirement 6.8). */
  support: readonly EnvSupport[];
  secret: SecretTest;
  /** Unit identifiers in the run; a tolerance or matching entry for any other Unit is rejected (Requirement 8.7). */
  units: readonly string[];
  /** CLI overrides (`--cases`, `--seed`), validated by the same rules as the file values. */
  overrides?: { caseBudget?: unknown; fuzzSeed?: unknown; strictTypes?: boolean };
}

export type RunConfigResult = { ok: true; config: RunConfig } | { ok: false; issues: ConfigIssue[] };

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

function checkTolerances(
  raw: unknown,
  units: ReadonlySet<string>,
  secret: SecretTest,
  issues: ConfigIssue[],
): Record<string, FloatTolerance> | undefined {
  if (raw === undefined) return {};
  if (!isPlainObject(raw)) {
    issues.push({ field: "floatTolerance", rule: "must be an object of Unit identifiers to tolerances", ...showValue(raw, secret) });
    return undefined;
  }
  const out: Record<string, FloatTolerance> = {};
  let ok = true;
  for (const [id, entry] of Object.entries(raw)) {
    const field = `floatTolerance[${JSON.stringify(id)}]`;
    const bad = (rule: string, value?: unknown, hasValue = false): void => {
      issues.push({ field, rule: `Unit ${id}: ${rule}`, ...(hasValue ? showValue(value, secret) : {}) });
      ok = false;
    };
    if (!units.has(id)) bad("matches no Unit in the run");
    if (!isPlainObject(entry)) {
      bad("tolerance must be an object with absolute or relative, and reason", entry, true);
      continue;
    }
    for (const k of Object.keys(entry)) {
      if (k !== "absolute" && k !== "relative" && k !== "reason") bad(`unknown field ${JSON.stringify(k)}; allowed fields are absolute, relative, reason`);
    }
    const hasAbs = entry.absolute !== undefined;
    const hasRel = entry.relative !== undefined;
    let kind: FloatTolerance["kind"] | undefined;
    if (hasAbs && hasRel) bad("declares both an absolute and a relative tolerance; declare one");
    else if (!hasAbs && !hasRel) bad("declares neither an absolute nor a relative tolerance");
    else kind = hasAbs ? "absolute" : "relative";
    const value = hasAbs ? entry.absolute : entry.relative;
    if (kind !== undefined) {
      if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) bad(`${kind} tolerance must be a finite number greater than 0`, value, true);
      else if (kind === "relative" && value > 1) bad("relative tolerance must not be greater than 1", value, true);
    }
    const reason = entry.reason;
    let trimmed: string | undefined;
    if (reason === undefined) bad("reason is missing");
    else if (typeof reason !== "string") bad("reason must be a string", reason, true);
    else {
      trimmed = reason.trim();
      if (trimmed === "") bad("reason is empty");
      else if (codePoints(trimmed) > TOLERANCE_REASON_MAX_CHARS) bad(`reason is longer than ${TOLERANCE_REASON_MAX_CHARS} characters (${codePoints(trimmed)})`);
      else if (secret(trimmed)) {
        issues.push({ field, rule: `Unit ${id}: reason is flagged by the Secret_Scan rules`, hidden: true });
        ok = false;
      }
    }
    if (ok && kind !== undefined && typeof value === "number" && trimmed !== undefined) out[id] = { kind, value, reason: trimmed };
  }
  return ok ? out : undefined;
}

function checkMessageMatching(raw: unknown, units: ReadonlySet<string>, secret: SecretTest, issues: ConfigIssue[]): string[] | undefined {
  if (raw === undefined) return [];
  if (!Array.isArray(raw)) {
    issues.push({ field: "messageMatching", rule: "must be a list of Unit identifiers", ...showValue(raw, secret) });
    return undefined;
  }
  let ok = true;
  const seen = new Set<string>();
  raw.forEach((id, i) => {
    const field = `messageMatching[${i}]`;
    if (typeof id !== "string" || id === "") {
      issues.push({ field, rule: "must be a Unit identifier (<file>#<symbol>)", ...showValue(id, secret) });
      ok = false;
    } else if (!units.has(id)) {
      issues.push({ field, rule: `Unit ${id}: matches no Unit in the run` });
      ok = false;
    } else if (seen.has(id)) {
      issues.push({ field, rule: `Unit ${id}: listed twice` });
      ok = false;
    } else seen.add(id);
  });
  return ok ? [...seen] : undefined;
}

const isObj = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);

function checkContracts(raw: unknown, units: ReadonlySet<string>, issues: ConfigIssue[]): Record<string, ContractConfig> {
  const out: Record<string, ContractConfig> = {};
  if (raw === undefined) return out;
  if (!isObj(raw)) {
    issues.push({ field: "contracts", rule: "must be an object of Unit identifiers to contract settings" });
    return out;
  }
  for (const [id, v] of Object.entries(raw)) {
    const field = `contracts[${JSON.stringify(id)}]`;
    if (!units.has(id)) continue; // settings for other Units of a shared file are ignored
    if (!isObj(v)) {
      issues.push({ field, rule: "must be an object with preserveTypes and/or params" });
      continue;
    }
    const c: ContractConfig = {};
    if (v.preserveTypes !== undefined) {
      if (typeof v.preserveTypes !== "boolean") issues.push({ field: `${field}.preserveTypes`, rule: "must be true or false" });
      else c.preserveTypes = v.preserveTypes;
    }
    if (v.params !== undefined) {
      if (!isObj(v.params)) issues.push({ field: `${field}.params`, rule: "must map parameter names to lists of Canonical types" });
      else {
        const params: Record<string, CanonicalTag[]> = {};
        for (const [name, tags] of Object.entries(v.params)) {
          if (!Array.isArray(tags) || tags.some((t) => !(CANONICAL_TAGS as readonly string[]).includes(t as string))) {
            issues.push({ field: `${field}.params.${name}`, rule: `must be a list of Canonical types (${CANONICAL_TAGS.join(", ")})` });
          } else params[name] = tags as CanonicalTag[];
        }
        c.params = params;
      }
    }
    out[id] = c;
  }
  return out;
}

function checkErrorMap(raw: unknown, units: ReadonlySet<string>, issues: ConfigIssue[]): Record<string, ErrorMapRow[]> {
  const out: Record<string, ErrorMapRow[]> = {};
  if (raw === undefined) return out;
  if (!isObj(raw)) {
    issues.push({ field: "errorMap", rule: "must be an object of Unit identifiers to lists of {source, target} rows" });
    return out;
  }
  for (const [id, rows] of Object.entries(raw)) {
    if (!units.has(id)) continue;
    const field = `errorMap[${JSON.stringify(id)}]`;
    if (!Array.isArray(rows) || rows.some((r) => !isObj(r) || typeof r.source !== "string" || typeof r.target !== "string" || r.source === "" || r.target === "")) {
      issues.push({ field, rule: "must be a list of {source, target} rows with non-empty strings" });
      continue;
    }
    out[id] = rows.map((r) => ({ source: (r as { source: string }).source, target: (r as { target: string }).target }));
  }
  return out;
}

/** Validates a parsed run configuration file (undefined when there is none) and fills defaults. */
export function resolveRunConfig(raw: unknown, opts: RunConfigOptions): RunConfigResult {
  if (raw !== undefined && !isPlainObject(raw)) {
    return { ok: false, issues: [{ field: "(run configuration)", rule: "must be a JSON object", ...showValue(raw, opts.secret) }] };
  }
  const input: Record<string, unknown> = raw ?? {};
  const issues: ConfigIssue[] = [];
  for (const k of Object.keys(input)) {
    if (!(RUN_FIELDS as readonly string[]).includes(k)) issues.push({ field: k, rule: `unknown field; allowed fields are ${RUN_FIELDS.join(", ")}` });
  }

  const pinned = resolvePinnedEnv(input.pinned, { support: opts.support, secret: opts.secret });
  if (!pinned.ok) issues.push(...pinned.issues);

  const budgetSource = opts.overrides?.caseBudget !== undefined ? "--cases" : "caseBudget";
  const caseBudget = opts.overrides?.caseBudget ?? input.caseBudget ?? DEFAULT_CASE_BUDGET;
  const budgetOk = typeof caseBudget === "number" && Number.isInteger(caseBudget) && caseBudget >= CASE_BUDGET_MIN && caseBudget <= CASE_BUDGET_MAX;
  if (!budgetOk) {
    issues.push({
      field: budgetSource,
      rule: `must be an integer from ${CASE_BUDGET_MIN} to ${CASE_BUDGET_MAX.toLocaleString("en-US")}`,
      ...showValue(caseBudget, opts.secret),
    });
  }

  const seedSource = opts.overrides?.fuzzSeed !== undefined ? "--seed" : "fuzzSeed";
  const fuzzSeed = opts.overrides?.fuzzSeed ?? input.fuzzSeed ?? (pinned.ok ? pinned.env.seed : undefined);
  if (fuzzSeed !== undefined && !isValidSeed(fuzzSeed)) {
    issues.push({ field: seedSource, rule: `must be an integer from 0 to ${SEED_MAX}`, ...showValue(fuzzSeed, opts.secret) });
  }

  const units = new Set(opts.units);
  const floatTolerance = checkTolerances(input.floatTolerance, units, opts.secret, issues);
  const messageMatching = checkMessageMatching(input.messageMatching, units, opts.secret, issues);

  const contracts = checkContracts(input.contracts, units, issues);
  const errorMap = checkErrorMap(input.errorMap, units, issues);
  if (opts.overrides?.strictTypes === true) {
    for (const id of units) contracts[id] = { ...(contracts[id] ?? {}), preserveTypes: true };
  }

  if (issues.length > 0 || !pinned.ok || floatTolerance === undefined || messageMatching === undefined) return { ok: false, issues };
  return {
    ok: true,
    config: {
      pinned: pinned.env,
      caseBudget: caseBudget as number,
      fuzzSeed: fuzzSeed as number,
      floatTolerance,
      messageMatching,
      ...(Object.keys(contracts).length === 0 ? {} : { contracts }),
      ...(Object.keys(errorMap).length === 0 ? {} : { errorMap }),
    },
  };
}

/** `resolveRunConfig` for the CLI: returns the config or throws `ConfigError` (exit code 1) listing every issue. */
export function loadRunConfig(raw: unknown, opts: RunConfigOptions): RunConfig {
  const r = resolveRunConfig(raw, opts);
  if (!r.ok) throw new ConfigError(r.issues);
  return r.config;
}

/** Numeric policy text for the Parity_Report and the Audit_Log (Requirement 8.6). */
export function numericPolicy(config: RunConfig, id: string): { kind: "exact" | "absolute" | "relative"; tolerance?: string; reason?: string } {
  const t = config.floatTolerance[id];
  return t === undefined ? { kind: "exact" } : { kind: t.kind, tolerance: String(t.value), reason: t.reason };
}

/** True when the run configuration sets message matching for the Unit (Requirement 9.4). */
export function matchesMessages(config: RunConfig, id: string): boolean {
  return config.messageMatching.includes(id);
}
