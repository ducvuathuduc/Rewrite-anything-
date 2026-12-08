/**
 * Evidence layer primitives (Requirement 1.2, 1.7, 1.10).
 *
 * - EvidenceEntry / EvidenceIndex: the shape of docs/evidence/evidence-index.json.
 * - parsePublished / numbersEqual: numeric comparison that ignores thousands
 *   separators and the unit suffixes "ms", "s" and "tokens", and nothing else.
 * - extractAnchors: reads every `<value><!--@id-->` tag from a markdown file.
 * - resolveField: reads the cited field from a file under docs/evidence/.
 */
import { existsSync, readFileSync, statSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

export interface EvidenceEntry {
  id: string;                 // stable key, e.g. "isValid.with-sie.tests-passed"
  number: string;             // the value as the README prints it, e.g. "5" or "3,248"
  runId: string;              // run id whose directory is mirrored under docs/evidence/
  file: string;               // path relative to docs/evidence/, e.g. "run-xxx/results.json"
  field: string;              // dotted field path inside that file, e.g. "verdict.testsPassed"
  llmLabel?: "live LLM" | "mock LLM";
  unresolved?: boolean;       // set when Secret_Scan flagged the cited file
}
export interface EvidenceIndex { entries: EvidenceEntry[]; }

// ---------------------------------------------------------------------------
// Number parsing and comparison
// ---------------------------------------------------------------------------

/** Unit suffixes the comparison ignores. Longest first so "tokens" wins over "s". */
const UNIT_SUFFIX = /\s*(?:tokens|ms|s)$/;
/** Plain number: optional minus, digits, optional decimal part. */
const PLAIN = /^-?\d+(?:\.\d+)?$/;
/** Grouped number: comma every three digits in the integer part. */
const GROUPED = /^-?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/;

/**
 * Parses a number as the README prints it. Accepts an optional unit suffix
 * (`ms`, `s`, `tokens`, with or without a space before it) and comma thousands
 * separators in correct groups of three. Returns `null` for anything else,
 * including empty strings, other units, malformed grouping and non-finite values.
 */
export function parsePublished(text: string): number | null {
  if (typeof text !== "string") return null;
  let t = text.trim();
  t = t.replace(UNIT_SUFFIX, "");
  if (!PLAIN.test(t) && !GROUPED.test(t)) return null;
  const n = Number(t.replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Turns a README string or a JSON field value into a number, or `null`. */
function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") return parsePublished(v);
  return null;
}

/**
 * Numeric equality after `parsePublished`. Either side may be a string as the
 * README prints it or a number read from a JSON file. Returns false when either
 * side does not parse.
 */
export function numbersEqual(a: unknown, b: unknown): boolean {
  const x = toNumber(a);
  const y = toNumber(b);
  return x !== null && y !== null && x === y;
}

// ---------------------------------------------------------------------------
// Anchor extraction
// ---------------------------------------------------------------------------

export interface Anchor {
  /** Anchor id, the text after `@` in `<!--@id-->`. */
  id: string;
  /** The value printed immediately before the anchor, e.g. "3,248" or "120 ms". Empty if none. */
  value: string;
  /** 1-based line number in the markdown source. */
  line: number;
}

const ANCHOR = /<!--@([^\s>]+?)\s*-->/g;
/** Number (with optional grouping, decimals and unit) at the end of the text before an anchor. */
const VALUE_BEFORE = /-?\d[\d,]*(?:\.\d+)?(?:\s?(?:tokens|ms|s))?$/;

/**
 * Returns every `<value><!--@id-->` pair in the markdown with its 1-based line.
 * Markdown emphasis or code marks directly around the value (`**5**<!--@id-->`)
 * are skipped. An anchor with no number before it is still returned, with the
 * non-space text before it (possibly "") as its value, so the checker can report it.
 * Anchors inside fenced code blocks (``` or ~~~) are ignored: GitHub renders them
 * as visible text, so they are documentation, not published-number tags.
 */
export function extractAnchors(markdown: string): Anchor[] {
  const out: Anchor[] = [];
  const lines = markdown.split(/\r?\n/);
  let fence: string | null = null;
  lines.forEach((text, i) => {
    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})/.exec(text);
    if (fenceMatch) {
      const mark = fenceMatch[1]!;
      if (fence === null) {
        fence = mark;
        return;
      }
      if (mark[0] === fence[0] && mark.length >= fence.length) {
        fence = null;
        return;
      }
    }
    if (fence !== null) return;
    for (const m of text.matchAll(ANCHOR)) {
      const before = text.slice(0, m.index).replace(/[*_`]+$/, "");
      const num = VALUE_BEFORE.exec(before);
      const value = num ? num[0] : (/\S*$/.exec(before)?.[0] ?? "");
      out.push({ id: m[1]!, value, line: i + 1 });
    }
  });
  return out;
}

// ---------------------------------------------------------------------------
// Field resolution
// ---------------------------------------------------------------------------

export type ResolveFailure =
  | "missing-file"   // file does not exist (or is not a regular file)
  | "missing-field"  // path does not lead to a defined value / no such event
  | "bad-path"       // file escapes the evidence directory, or field syntax is invalid
  | "bad-json";      // file (or a JSONL line) is not valid JSON

export type ResolveResult =
  | { ok: true; value: unknown }
  | { ok: false; reason: ResolveFailure; detail: string };

type Segment = string | number;

/** Parses `a.b[2].c` into ["a", "b", 2, "c"]. Returns null on bad syntax. */
function parsePath(path: string): Segment[] | null {
  if (path === "") return [];
  const segs: Segment[] = [];
  for (const part of path.split(".")) {
    const m = /^([^[\]]*)((?:\[\d+\])*)$/.exec(part);
    if (!m) return null;
    const [, key, idx] = m;
    if (key === "" && idx === "") return null;
    if (key !== "") segs.push(key!);
    for (const i of idx!.matchAll(/\[(\d+)\]/g)) segs.push(Number(i[1]));
  }
  return segs;
}

function walk(root: unknown, segs: Segment[]): { found: boolean; value: unknown } {
  let cur: unknown = root;
  for (const s of segs) {
    if (cur === null || typeof cur !== "object") return { found: false, value: undefined };
    if (typeof s === "number") {
      if (!Array.isArray(cur) || s >= cur.length) return { found: false, value: undefined };
      cur = cur[s];
    } else {
      if (!Object.prototype.hasOwnProperty.call(cur, s)) return { found: false, value: undefined };
      cur = (cur as Record<string, unknown>)[s];
    }
  }
  return { found: cur !== undefined, value: cur };
}

function stripBom(s: string): string {
  return s.charCodeAt(0) === 0xfeff ? s.slice(1) : s;
}

/**
 * Reads the cited field from a file under `evidenceDir`.
 *
 * - JSON files: `field` is a dotted path, with `[n]` for array items, e.g.
 *   `verdict.testsPassed` or `functions[3].tokens`.
 * - `.jsonl` files (the audit log): `field` is `<event-name>[<n>].<dotted.path>`,
 *   selecting the n-th event (0-based) whose `type` equals `<event-name>`, then
 *   walking the dotted path inside it, e.g. `verdict[0].detail.testsPassed`.
 *   The same selector may be written on the file instead:
 *   `file = "run-x/audit.jsonl#verdict[0]"`, `field = "detail.testsPassed"`.
 *
 * `file` must be relative and stay inside `evidenceDir`. Never throws.
 */
export function resolveField(evidenceDir: string, file: string, field: string): ResolveResult {
  let filePart = file;
  let fieldPart = field;
  const hash = file.indexOf("#");
  if (hash >= 0) {
    filePart = file.slice(0, hash);
    const sel = file.slice(hash + 1);
    fieldPart = field ? `${sel}.${field}` : sel;
  }

  if (filePart === "" || isAbsolute(filePart)) {
    return { ok: false, reason: "bad-path", detail: `file must be a relative path: ${file}` };
  }
  const base = resolve(evidenceDir);
  const full = resolve(base, filePart);
  const rel = relative(base, full);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) {
    return { ok: false, reason: "bad-path", detail: `file escapes the evidence directory: ${file}` };
  }
  if (!existsSync(full) || !statSync(full).isFile()) {
    return { ok: false, reason: "missing-file", detail: `no such file: ${filePart}` };
  }

  let raw: string;
  try {
    raw = stripBom(readFileSync(full, "utf8"));
  } catch {
    return { ok: false, reason: "missing-file", detail: `cannot read file: ${filePart}` };
  }

  if (filePart.toLowerCase().endsWith(".jsonl")) {
    const m = /^([^.[\]]+)\[(\d+)\](?:\.(.+))?$/.exec(fieldPart);
    if (!m) {
      return {
        ok: false,
        reason: "bad-path",
        detail: `JSONL field must be <event-name>[<n>].<path>: ${fieldPart}`,
      };
    }
    const [, eventName, nStr, rest] = m;
    const segs = parsePath(rest ?? "");
    if (segs === null) return { ok: false, reason: "bad-path", detail: `bad field path: ${fieldPart}` };
    const want = Number(nStr);
    let seen = 0;
    const lines = raw.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i]!.trim();
      if (line === "") continue;
      let ev: unknown;
      try {
        ev = JSON.parse(line);
      } catch {
        return { ok: false, reason: "bad-json", detail: `${filePart}: line ${i + 1} is not valid JSON` };
      }
      if (ev && typeof ev === "object" && (ev as { type?: unknown }).type === eventName) {
        if (seen === want) {
          const r = walk(ev, segs);
          return r.found
            ? { ok: true, value: r.value }
            : { ok: false, reason: "missing-field", detail: `${filePart}: no field ${fieldPart}` };
        }
        seen++;
      }
    }
    return {
      ok: false,
      reason: "missing-field",
      detail: `${filePart}: only ${seen} "${eventName}" event(s), wanted index ${want}`,
    };
  }

  const segs = parsePath(fieldPart);
  if (segs === null || segs.length === 0) {
    return { ok: false, reason: "bad-path", detail: `bad field path: ${fieldPart}` };
  }
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return { ok: false, reason: "bad-json", detail: `${filePart} is not valid JSON` };
  }
  const r = walk(json, segs);
  return r.found
    ? { ok: true, value: r.value }
    : { ok: false, reason: "missing-field", detail: `${filePart}: no field ${fieldPart}` };
}
