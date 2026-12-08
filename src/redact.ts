/**
 * Key redaction (Requirement 15.9).
 *
 * Every log writer (audit log, run report, terminal error output, provider
 * error bodies) passes its text through `redact` before writing it, so an
 * SIE, Fireworks or Lebrel key value never lands on disk or in a terminal.
 *
 * What is replaced with "[redacted]":
 * - every occurrence of each non-empty key value passed in;
 * - the value of an `Authorization` header, in header form
 *   (`Authorization: Bearer abc`) or JSON form (`"authorization":"Bearer abc"`);
 * - the value of an `x-api-key` / `api-key` header, in the same forms;
 * - the token after `Bearer `.
 * Header names match case-insensitively. All other text is left unchanged.
 *
 * Shared with the scripts build through scripts/lib/redact.ts.
 */

export const REDACTED = "[redacted]";

/** `<name><sep><value>` where sep is an optional quote, then `:` or `=`,
 *  then an optional quote. The value runs to the end of the line, a quote,
 *  a comma, a semicolon or a closing brace. */
const HEADER_RE = /\b((?:x-)?api-key|authorization)(["']?[ \t]*[:=][ \t]*["']?)([^"'\r\n,;}]+)/gi;

/** `Bearer <token>` (RFC 6750 b64token characters). */
const BEARER_RE = /\b(bearer)([ \t]+)([A-Za-z0-9\-._~+/]+=*)/gi;

/** Non-empty key values, deduplicated, longest first so a key that contains
 *  another key is replaced whole. Whitespace-only values are ignored. */
function usableKeys(keyValues: readonly string[]): string[] {
  const set = new Set<string>();
  for (const k of keyValues) {
    if (typeof k === "string" && k.trim() !== "") set.add(k);
  }
  return [...set].sort((a, b) => b.length - a.length);
}

export function redact(text: string, keyValues: string[]): string {
  let out = text;
  for (const key of usableKeys(keyValues)) {
    out = out.split(key).join(REDACTED);
  }
  out = out.replace(HEADER_RE, (_m, name: string, sep: string) => `${name}${sep}${REDACTED}`);
  out = out.replace(BEARER_RE, (_m, word: string, space: string) => `${word}${space}${REDACTED}`);
  return out;
}

/** Redact every string inside a JSON-like value (strings, arrays, plain
 *  objects; object keys included). Numbers, booleans and null pass through.
 *  Used for structured records (audit detail, results.json) so the output
 *  stays valid JSON after redaction. */
export function redactValue<T>(value: T, keyValues: string[]): T {
  const keys = usableKeys(keyValues);
  const walk = (v: unknown): unknown => {
    if (typeof v === "string") return redact(v, keys);
    if (Array.isArray(v)) return v.map(walk);
    if (v !== null && typeof v === "object") {
      // Match JSON.stringify: Date and other toJSON objects serialise first.
      const toJSON = (v as { toJSON?: () => unknown }).toJSON;
      if (typeof toJSON === "function") return walk(toJSON.call(v));
      const out: Record<string, unknown> = {};
      for (const [k, inner] of Object.entries(v as Record<string, unknown>)) {
        out[redact(k, keys)] = walk(inner);
      }
      return out;
    }
    return v;
  };
  return walk(value) as T;
}
