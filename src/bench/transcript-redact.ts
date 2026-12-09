/**
 * Benchmark transcript redaction (task 23.2; Requirements 32.3, 32.8).
 *
 * Before a Coding_Agent transcript of either arm is written, every
 * authorization header value, every API-key header value and every key value
 * read from the environment or `.env` is replaced with "[redacted]". The
 * redacted text is then scanned again with the Secret_Scan checks; when the
 * redaction throws or the scan still finds a match, no transcript file is
 * written and the caller records the task and arm as failed with the reason
 * "transcript redaction".
 *
 * Nothing here logs, prints or returns a key value. Findings carry the file
 * label, the 1-based line number and the check name only.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { KEY_ENV_NAMES } from "../config.js";
import { REDACTED, redact } from "../redact.js";

export const TRANSCRIPT_REDACTION_REASON = "transcript redaction";

/** Key variables whose values are redacted: the provider keys Secret_Scan
 *  reads (src/config.ts KEY_ENV_NAMES) plus the Coding_Agent's own keys. */
export const TRANSCRIPT_KEY_ENV_NAMES: readonly string[] = [...KEY_ENV_NAMES, "OPENAI_API_KEY", "CODEX_API_KEY"];

/**
 * The Secret_Scan key patterns. They mirror PATTERN_CHECKS in
 * scripts/secret-scan.ts (src/ cannot import from scripts/);
 * tests/bench/codex-driver.test.ts fails when the two drift apart.
 */
export const TRANSCRIPT_PATTERN_CHECKS: readonly { name: string; js: RegExp }[] = [
  { name: "pattern sk-", js: /sk-[A-Za-z0-9]{20,}/ },
  { name: "pattern fw_", js: /fw_[A-Za-z0-9]{20,}/ },
  { name: "pattern Bearer", js: /Bearer\s+[A-Za-z0-9._-]{20,}/ },
  { name: "pattern key assignment", js: /(api[_-]?key|secret|token)\s*[:=]\s*["']?(?!process\.env\.)[A-Za-z0-9._-]{24,}/i },
];

/** Pattern replacements applied after the key values and headers, so a key
 *  the environment does not hold (a key the agent found in a repo, say) is
 *  still replaced rather than failing the run. JSON-escaped quotes (`\"`)
 *  count as quotes, since transcripts are JSONL. */
const PATTERN_REPLACEMENTS: readonly { re: RegExp; keep: number }[] = [
  { re: /(sk-)[A-Za-z0-9]{20,}/g, keep: 1 },
  { re: /(fw_)[A-Za-z0-9]{20,}/g, keep: 1 },
  { re: /(Bearer\s+)[A-Za-z0-9._~+/-]{20,}=*/g, keep: 1 },
  { re: /((?:api[_-]?key|secret|token)(?:\\?["'])?\s*[:=]\s*(?:\\?["'])?)(?!process\.env\.)[A-Za-z0-9._-]{24,}/gi, keep: 1 },
];

export interface TranscriptFinding {
  /** The file label (its path) the finding belongs to. */
  file: string;
  line: number;
  check: string;
}

export class TranscriptRedactionError extends Error {
  constructor(
    message: string,
    readonly findings: readonly TranscriptFinding[] = [],
  ) {
    super(message);
    this.name = "TranscriptRedactionError";
  }
}

/** `KEY=value` lines of a `.env` file, parsed the way src/config.ts
 *  loadDotEnv parses them, without touching process.env. */
export function parseDotEnv(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !out.has(m[1])) out.set(m[1], m[2].trim().replace(/^["']|["']$/g, ""));
  }
  return out;
}

export interface KeyValueSourceOptions {
  /** Directory holding `.env`; omit to read the environment only. */
  root?: string;
  env?: NodeJS.ProcessEnv;
  /** Further values to redact (for example the arm's Codex auth tokens). */
  extra?: readonly string[];
}

/** Every non-blank key value from the environment and `.env` (both are read;
 *  a value set in both places is listed once), plus `extra`. Never log it. */
export function collectKeyValues(opts: KeyValueSourceOptions = {}): string[] {
  const env = opts.env ?? process.env;
  const values = new Set<string>();
  const add = (v: string | undefined) => {
    const t = (v ?? "").trim();
    if (t !== "") values.add(t);
  };
  for (const name of TRANSCRIPT_KEY_ENV_NAMES) add(env[name]);
  if (opts.root !== undefined) {
    const p = join(opts.root, ".env");
    if (existsSync(p)) {
      const dot = parseDotEnv(readFileSync(p, "utf-8"));
      for (const name of TRANSCRIPT_KEY_ENV_NAMES) add(dot.get(name));
    }
  }
  for (const v of opts.extra ?? []) add(v);
  return [...values];
}

/** The key values plus their JSON-escaped forms (a key holding `/` or `"`
 *  appears escaped inside a JSONL line). */
function keyForms(keys: readonly string[]): string[] {
  const out = new Set<string>();
  for (const k of keys) {
    if (k.trim() === "") continue;
    out.add(k);
    out.add(JSON.stringify(k).slice(1, -1));
  }
  return [...out];
}

/** Redact one transcript text: key values, authorization and API-key header
 *  values, Bearer tokens, then the Secret_Scan key patterns. */
export function redactTranscript(text: string, keys: readonly string[]): string {
  let out = redact(text, keyForms(keys));
  for (const { re } of PATTERN_REPLACEMENTS) out = out.replace(re, (_m, kept: string) => `${kept}${REDACTED}`);
  return out;
}

/** Secret_Scan over one redacted text: line numbers and check names only. */
export function scanTranscript(file: string, text: string, keys: readonly string[]): TranscriptFinding[] {
  const out: TranscriptFinding[] = [];
  const forms = keyForms(keys);
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (forms.some((k) => line.includes(k))) out.push({ file, line: i + 1, check: "key value" });
    for (const p of TRANSCRIPT_PATTERN_CHECKS) if (p.js.test(line)) out.push({ file, line: i + 1, check: p.name });
  }
  return out;
}

export interface TranscriptFile {
  path: string;
  text: string;
}

export type TranscriptWriteResult =
  | { ok: true; paths: string[] }
  | { ok: false; reason: typeof TRANSCRIPT_REDACTION_REASON; detail: string; findings: TranscriptFinding[] };

export interface WriteTranscriptOptions {
  /** Replaces redactTranscript (tests use it to simulate a failing redaction). */
  redactFn?: (text: string, keys: readonly string[]) => string;
}

/**
 * Redact and scan every file in memory; write all of them only when every
 * one redacts and scans clean, otherwise write none (and remove any partial
 * write). The error detail never holds matched text.
 */
export function writeRedactedTranscripts(
  files: readonly TranscriptFile[],
  keys: readonly string[],
  opts: WriteTranscriptOptions = {},
): TranscriptWriteResult {
  const redactFn = opts.redactFn ?? redactTranscript;
  const ready: TranscriptFile[] = [];
  const findings: TranscriptFinding[] = [];
  try {
    for (const f of files) {
      const text = redactFn(f.text, keys);
      if (typeof text !== "string") throw new TranscriptRedactionError("redaction returned no text");
      findings.push(...scanTranscript(f.path, text, keys));
      ready.push({ path: f.path, text });
    }
  } catch (e) {
    const detail = e instanceof TranscriptRedactionError ? e.message : "redaction failed";
    return { ok: false, reason: TRANSCRIPT_REDACTION_REASON, detail, findings };
  }
  if (findings.length > 0) {
    return { ok: false, reason: TRANSCRIPT_REDACTION_REASON, detail: `${findings.length} Secret_Scan match(es) after redaction`, findings };
  }
  const written: string[] = [];
  try {
    for (const f of ready) {
      mkdirSync(dirname(f.path), { recursive: true });
      const tmp = `${f.path}.tmp-${process.pid}`;
      writeFileSync(tmp, f.text, "utf-8");
      renameSync(tmp, f.path);
      written.push(f.path);
    }
  } catch {
    for (const p of written) rmSync(p, { force: true });
    for (const f of ready) rmSync(`${f.path}.tmp-${process.pid}`, { force: true });
    return { ok: false, reason: TRANSCRIPT_REDACTION_REASON, detail: "transcript write failed", findings: [] };
  }
  return { ok: true, paths: written };
}
