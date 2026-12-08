// Pinned_Environment: defaults, validation and the zone x locale cross product
// (task 4.1; Requirements 6.1, 6.2, 6.4, 6.8, 6.9; design "Run configuration").
//
// Validation collects every issue instead of stopping at the first one, so the
// CLI can print them all before any recording and any LLM call. A rejected
// value is printed with its field name, except a value the Secret_Scan rules
// flag: that one is never printed (Requirement 6.8).
//
// Key values are passed in by the caller (`currentKeyValues()` from
// `src/config.ts` in the CLI); this module never reads `.env` itself.

import type { CaseEnv } from "../adapters/types.js";
import { KEY_ENV_NAMES } from "../config.js";
import type { PinnedEnv } from "./types.js";

export const SEED_MAX = 4_294_967_295;
export const MAX_ZONES = 5;
export const MAX_LOCALES = 5;
export const MAX_VARS = 50;
export const VAR_VALUE_MAX_CHARS = 1024;
/** Zones x locales; 5 x 5 at most (Requirement 6.4). */
export const MAX_COMBINATIONS = 25;

export const DEFAULT_INSTANT = "2026-01-15T12:00:00.000Z";
export const DEFAULT_ZONE = "UTC";
export const DEFAULT_LOCALE = "en-US";
export const DEFAULT_SEED = 1;

type PinnedField = PinnedEnv["defaults"][number];
const PINNED_FIELDS: readonly PinnedField[] = ["instant", "zones", "locales", "seed", "vars"];

// ---------------------------------------------------------------------------
// Secret_Scan rules

/**
 * The key patterns of Secret_Scan (`PATTERN_CHECKS[].js` in
 * `scripts/secret-scan.ts`, which `src/` cannot import). A unit test keeps the
 * two lists equal.
 */
export const SECRET_PATTERNS: readonly RegExp[] = [
  /sk-[A-Za-z0-9]{20,}/,
  /fw_[A-Za-z0-9]{20,}/,
  /Bearer\s+[A-Za-z0-9._-]{20,}/,
  /(api[_-]?key|secret|token)\s*[:=]\s*["']?(?!process\.env\.)[A-Za-z0-9._-]{24,}/i,
];

/** True when Secret_Scan would flag the text. */
export type SecretTest = (text: string) => boolean;

/** Secret_Scan's checks: any current key value inside the text, or any key pattern. */
export function createSecretTest(keyValues: readonly string[]): SecretTest {
  const values = keyValues.map((v) => v.trim()).filter((v) => v !== "");
  return (text) => values.some((v) => text.includes(v)) || SECRET_PATTERNS.some((p) => p.test(text));
}

// ---------------------------------------------------------------------------
// Issues

/** One rejected configuration value. `value` is absent when nothing is printed for it. */
export interface ConfigIssue {
  /** Field path, for example `pinned.zones[1]` or `floatTolerance["src/a.ts#f"]`. */
  field: string;
  /** The rule that failed, in words. */
  rule: string;
  /** The rejected value as printable text; absent when hidden or when there is no value. */
  value?: string;
  /** The value was flagged by the Secret_Scan rules and is not printed. */
  hidden?: boolean;
}

const SHOW_MAX = 200;

/** Printable text of a rejected value, or `hidden` when the Secret_Scan rules flag it. */
export function showValue(raw: unknown, secret: SecretTest): Pick<ConfigIssue, "value" | "hidden"> {
  let text: string;
  if (typeof raw === "number" || typeof raw === "bigint" || typeof raw === "boolean") text = String(raw);
  else if (raw === undefined) text = "undefined";
  else {
    try {
      text = JSON.stringify(raw) ?? String(raw);
    } catch {
      text = String(raw);
    }
  }
  if (secret(text) || (typeof raw === "string" && secret(raw))) return { hidden: true };
  const cps = [...text];
  return { value: cps.length > SHOW_MAX ? `${cps.slice(0, SHOW_MAX).join("")}...` : text };
}

export function formatIssue(i: ConfigIssue): string {
  const tail = i.hidden ? " (value not printed: flagged as a secret)" : i.value !== undefined ? `; rejected value: ${i.value}` : "";
  return `${i.field}: ${i.rule}${tail}`;
}

/** Thrown before any recording when the run configuration is invalid; exit code 1. */
export class ConfigError extends Error {
  readonly exitCode = 1;
  constructor(readonly issues: readonly ConfigIssue[]) {
    super(`invalid run configuration:\n${issues.map((i) => `  ${formatIssue(i)}`).join("\n")}`);
    this.name = "ConfigError";
  }
}

// ---------------------------------------------------------------------------
// Validation

const INSTANT_TEXT = /^(\d{4})-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** ISO 8601 UTC with milliseconds, a real calendar instant, from 1970-01-01 to 9999-12-31 (Requirement 6.1). */
export function isValidInstant(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const m = INSTANT_TEXT.exec(s);
  if (m === null || Number(m[1]) < 1970) return false;
  const d = new Date(s);
  return !Number.isNaN(d.getTime()) && d.toISOString() === s;
}

export function isValidSeed(n: unknown): n is number {
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= SEED_MAX;
}

/** Zones and locales one adapter of the Language_Pair can apply. */
export interface EnvSupport {
  /** Label used in messages, for example "source adapter". */
  adapter: string;
  zones: readonly string[];
  locales: readonly string[];
}

export interface PinnedEnvOptions {
  /** One entry per adapter of the pair; a zone or locale must be in every list (Requirement 6.8). */
  support: readonly EnvSupport[];
  secret: SecretTest;
}

export type PinnedEnvResult = { ok: true; env: PinnedEnv } | { ok: false; issues: ConfigIssue[] };

const VAR_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function codePoints(s: string): number {
  let n = 0;
  for (const _ of s) n++;
  return n;
}

function checkTagList(
  field: "zones" | "locales",
  raw: unknown,
  max: number,
  noun: string,
  opts: PinnedEnvOptions,
  issues: ConfigIssue[],
): string[] | undefined {
  const at = `pinned.${field}`;
  if (!Array.isArray(raw)) {
    issues.push({ field: at, rule: `must be a list of 1 to ${max} ${noun}s`, ...showValue(raw, opts.secret) });
    return undefined;
  }
  if (raw.length < 1 || raw.length > max) {
    issues.push({ field: at, rule: `must list 1 to ${max} ${noun}s, got ${raw.length}` });
  }
  const seen = new Set<string>();
  let ok = raw.length >= 1 && raw.length <= max;
  raw.forEach((item, i) => {
    const f = `${at}[${i}]`;
    if (typeof item !== "string" || item === "") {
      issues.push({ field: f, rule: `must be a non-empty ${noun}`, ...showValue(item, opts.secret) });
      ok = false;
      return;
    }
    if (seen.has(item)) {
      issues.push({ field: f, rule: `duplicate ${noun}`, ...showValue(item, opts.secret) });
      ok = false;
      return;
    }
    seen.add(item);
    for (const s of opts.support) {
      const list = field === "zones" ? s.zones : s.locales;
      if (!list.includes(item)) {
        issues.push({ field: f, rule: `${noun} is not in the list the ${s.adapter} can apply`, ...showValue(item, opts.secret) });
        ok = false;
      }
    }
  });
  return ok ? (raw as string[]) : undefined;
}

function checkVars(raw: unknown, opts: PinnedEnvOptions, issues: ConfigIssue[]): Record<string, string> | undefined {
  if (!isPlainObject(raw)) {
    issues.push({ field: "pinned.vars", rule: "must be an object of variable names to string values", ...showValue(raw, opts.secret) });
    return undefined;
  }
  const entries = Object.entries(raw);
  let ok = true;
  if (entries.length > MAX_VARS) {
    issues.push({ field: "pinned.vars", rule: `must declare at most ${MAX_VARS} variables, got ${entries.length}` });
    ok = false;
  }
  const keyNames = new Set(KEY_ENV_NAMES.map((n) => n.toUpperCase()));
  const folded = new Set<string>();
  for (const [name, value] of entries) {
    const f = `pinned.vars.${name}`;
    // The secret check comes first: a flagged value is never printed, whatever else is wrong with it.
    const flagged =
      (typeof value === "string" && (opts.secret(value) || opts.secret(`${name}=${value}`))) || opts.secret(name);
    if (flagged) {
      issues.push({ field: opts.secret(name) ? "pinned.vars.(name hidden)" : f, rule: "value is flagged by the Secret_Scan rules", hidden: true });
      ok = false;
      continue;
    }
    if (!VAR_NAME.test(name)) {
      issues.push({ field: f, rule: "variable name must match [A-Za-z_][A-Za-z0-9_]*" });
      ok = false;
    } else if (keyNames.has(name.toUpperCase())) {
      issues.push({ field: f, rule: "variable name is a provider key variable and never reaches the child" });
      ok = false;
    } else if (folded.has(name.toUpperCase())) {
      issues.push({ field: f, rule: "variable declared twice (names are compared without case)" });
      ok = false;
    }
    folded.add(name.toUpperCase());
    if (typeof value !== "string") {
      issues.push({ field: f, rule: "value must be a string", ...showValue(value, opts.secret) });
      ok = false;
      continue;
    }
    const n = codePoints(value);
    if (n < 1 || n > VAR_VALUE_MAX_CHARS) {
      issues.push({ field: f, rule: `value must be 1 to ${VAR_VALUE_MAX_CHARS} characters, got ${n}`, ...showValue(value, opts.secret) });
      ok = false;
    } else if (value.includes("\0")) {
      issues.push({ field: f, rule: "value must not contain a NUL character" });
      ok = false;
    }
  }
  return ok ? (Object.fromEntries(entries) as Record<string, string>) : undefined;
}

/**
 * Validates the `pinned` section of a run configuration and fills defaults
 * (Requirements 6.1, 6.2, 6.8). `raw` is the parsed JSON value, or undefined
 * when the section is absent.
 */
export function resolvePinnedEnv(raw: unknown, opts: PinnedEnvOptions): PinnedEnvResult {
  const issues: ConfigIssue[] = [];
  if (raw !== undefined && !isPlainObject(raw)) {
    return { ok: false, issues: [{ field: "pinned", rule: "must be an object", ...showValue(raw, opts.secret) }] };
  }
  const input: Record<string, unknown> = raw ?? {};
  for (const k of Object.keys(input)) {
    if (!(PINNED_FIELDS as readonly string[]).includes(k)) {
      issues.push({ field: `pinned.${k}`, rule: `unknown field; allowed fields are ${PINNED_FIELDS.join(", ")}` });
    }
  }

  const defaults: PinnedField[] = PINNED_FIELDS.filter((f) => input[f] === undefined);

  const instant = input.instant ?? DEFAULT_INSTANT;
  if (!isValidInstant(instant)) {
    issues.push({
      field: "pinned.instant",
      rule: "must be ISO 8601 UTC with millisecond precision, from 1970-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z",
      ...showValue(instant, opts.secret),
    });
  }
  const zones = checkTagList("zones", input.zones ?? [DEFAULT_ZONE], MAX_ZONES, "IANA time zone", opts, issues);
  const locales = checkTagList("locales", input.locales ?? [DEFAULT_LOCALE], MAX_LOCALES, "BCP 47 locale tag", opts, issues);
  const seed = input.seed ?? DEFAULT_SEED;
  if (!isValidSeed(seed)) {
    issues.push({ field: "pinned.seed", rule: `must be an integer from 0 to ${SEED_MAX}`, ...showValue(seed, opts.secret) });
  }
  const vars = checkVars(input.vars ?? {}, opts, issues);

  if (issues.length > 0 || zones === undefined || locales === undefined || vars === undefined) {
    return { ok: false, issues };
  }
  return {
    ok: true,
    env: { instant: instant as string, zones: [...zones], locales: [...locales], seed: seed as number, vars, defaults },
  };
}

/**
 * Every (zone, locale) combination of the cross product, zone-major in the
 * configured order, each as the CaseEnv one Case runs under (Requirement 6.4).
 */
export function combinations(env: PinnedEnv): CaseEnv[] {
  const out: CaseEnv[] = [];
  for (const zone of env.zones)
    for (const locale of env.locales) out.push({ instant: env.instant, zone, locale, seed: env.seed, vars: { ...env.vars } });
  if (out.length < 1 || out.length > MAX_COMBINATIONS) {
    throw new RangeError(`Pinned_Environment has ${out.length} zone x locale combinations; allowed 1 to ${MAX_COMBINATIONS}`);
  }
  return out;
}
