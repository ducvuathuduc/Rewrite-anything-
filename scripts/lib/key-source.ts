/**
 * Key source for Secret_Scan (Requirements 15.1, 15.8).
 *
 * Reads the provider key values the same way the agent does, through
 * `currentKeyValues()` in src/config.ts (env first, then `<root>/.env`), and
 * additionally says, per named key, whether a value could be read. The scan
 * uses the names to label each value check and to name the check that could
 * not run.
 *
 * Never log, print or write a value returned from here.
 */
import { KEY_ENV_NAMES, currentKeyValues } from "../../src/config.js";

export type KeyName = (typeof KEY_ENV_NAMES)[number];

/** Keys whose value check must run for a scan to be reported clean
 *  (Requirement 15.8 names SIE and Fireworks). Other names in KEY_ENV_NAMES
 *  (Lebrel, StepFun) are optional: scanned when set, skipped silently when not. */
export const REQUIRED_KEYS: readonly KeyName[] = ["SIE_API_KEY", "FIREWORKS_API_KEY"];

export interface KeyValue {
  name: KeyName;
  value: string;
}

export interface KeySource {
  /** Keys with a non-empty value. */
  found: KeyValue[];
  /** Required keys whose value could not be read from env or `.env`. */
  missing: KeyName[];
}

export interface KeySourceOptions {
  /** Directory holding `.env` (the repo root). */
  root: string;
  /** Skip `.env` and read the process environment only (test isolation). */
  noDotEnv?: boolean;
}

export function readKeySource(opts: KeySourceOptions): KeySource {
  // Loads `<root>/.env` into process.env (without overriding set variables);
  // the return value is not needed here because the names are read below.
  if (!opts.noDotEnv) currentKeyValues(opts.root);
  const found: KeyValue[] = [];
  const missing: KeyName[] = [];
  for (const name of KEY_ENV_NAMES) {
    const value = (process.env[name] ?? "").trim();
    if (value !== "") found.push({ name, value });
    else if (REQUIRED_KEYS.includes(name)) missing.push(name);
  }
  return { found, missing };
}

/** A copy of `env` with every key variable removed and every variable whose
 *  value equals a key value removed, for spawning child processes: key values
 *  reach a child only through its stdin (design decision, task 2.3). */
export function scrubbedEnv(env: NodeJS.ProcessEnv, keys: KeyValue[]): NodeJS.ProcessEnv {
  const values = new Set(keys.map((k) => k.value));
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if ((KEY_ENV_NAMES as readonly string[]).includes(k)) continue;
    if (v !== undefined && values.has(v.trim())) continue;
    out[k] = v;
  }
  return out;
}
