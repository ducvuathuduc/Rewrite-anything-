/**
 * Recording converter fallback (task 15.2; Requirement 5.3).
 *
 * Converts a util-linux `script` recording (a typescript file plus its timing
 * file, e.g. docs/demo-recording/demo-session.typescript + .timing) to an
 * asciicast v2 file that `agg` can render to the Demo_GIF.
 *
 * Usage:
 *   node dist-scripts/scripts/typescript-to-cast.js <typescript> <timing> <out.cast>
 *        --cols <n> --rows <n> [--no-dotenv]
 *
 *   --cols <n>    terminal width written to the cast header, 1..100
 *                 (Requirement 5.3: the terminal is no wider than 100 columns);
 *                 a larger value is rejected with exit code 2
 *   --rows <n>    terminal height written to the cast header, 1..500
 *   --no-dotenv   read key values from the process environment only, not from
 *                 `<repo>/.env`
 *
 * Timing formats accepted, one entry per line:
 *   classic (`script -t`):     "<delay-seconds> <byte-count>"
 *   advanced (`--log-timing`): "O <delay> <byte-count>" (output, converted);
 *                              "I <delay> <byte-count>" (input), "S <delay> ..."
 *                              (signal) and "H <delay> ..." (header info) add
 *                              their delay to the clock and emit nothing. Input
 *                              bytes are assumed to be logged to a separate
 *                              file (the default), not interleaved in the
 *                              typescript as `--log-io` to one file would do.
 * Each delay is the time since the previous entry, so event times are the
 * running sum of delays.
 *
 * The typescript's first line ("Script started on ... [COMMAND=...]") is not
 * covered by the timing file and is dropped; so are the bytes after the last
 * timed chunk (the "Script done on ..." trailer). A trailer that a timing
 * entry does cover is stripped from the last event as well. The header line's
 * date becomes the cast `timestamp`; its COMMAND is not copied.
 *
 * Bytes are decoded as a UTF-8 stream, so a multi-byte character split across
 * two chunks is emitted whole in the later event. Every event's text passes
 * through redact() with currentKeyValues() before it is written; events are
 * merged where a line that needs redaction spans more than one event, so a
 * key split across chunks is still caught. The output is checked once more
 * before writing and the converter refuses to write a cast that would still
 * change under redact().
 *
 * Exit codes: 0 written; 1 conversion failed (bad input, read or write
 * error); 2 usage error (including --cols > 100).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { KEY_ENV_NAMES, currentKeyValues } from "../src/config.js";
import { redact } from "./lib/redact.js";

export const MAX_COLS = 100;
export const MAX_ROWS = 500;

export interface TimingEntry {
  /** Seconds since the previous entry. */
  delay: number;
  /** Bytes of the typescript this entry covers (0 for I, S and H entries). */
  bytes: number;
}

export interface CastHeader {
  version: 2;
  width: number;
  height: number;
  timestamp?: number;
}

/** asciicast v2 output event: [seconds since start, "o", text]. */
export type CastEvent = [number, "o", string];

export interface ConvertOptions {
  cols: number;
  rows: number;
  /** Key values to redact (currentKeyValues() in the CLI). */
  keys: readonly string[];
}

export interface ConvertResult {
  header: CastHeader;
  events: CastEvent[];
  warnings: string[];
}

export class ConvertError extends Error {}
export class UsageError extends Error {}

const CLASSIC_RE = /^(\d+(?:\.\d+)?)\s+(\d+)$/;
const ADVANCED_RE = /^([OISH])\s+(\d+(?:\.\d+)?)(?:\s+(.*))?$/;
const HEADER_LINE_RE = /^Script started on (\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})([+-]\d{2}:?\d{2}|Z)?/;
const TRAILER_RE = /(?:\r?\n)?Script done on [^\n]*\n?$/;

/** Parse a classic or advanced timing file. Blank lines are skipped. */
export function parseTiming(text: string): TimingEntry[] {
  const out: TimingEntry[] = [];
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line === "") continue;
    let m = CLASSIC_RE.exec(line);
    if (m) {
      out.push({ delay: Number(m[1]), bytes: Number(m[2]) });
      continue;
    }
    m = ADVANCED_RE.exec(line);
    if (m) {
      const delay = Number(m[2]);
      if (m[1] === "O") {
        const rest = (m[3] ?? "").trim();
        if (!/^\d+$/.test(rest)) throw new ConvertError(`timing line ${i + 1}: "O" entry needs a byte count`);
        out.push({ delay, bytes: Number(rest) });
      } else {
        out.push({ delay, bytes: 0 });
      }
      continue;
    }
    throw new ConvertError(`timing line ${i + 1}: not "<delay> <bytes>" or "O|I|S|H <delay> ..."`);
  }
  return out;
}

/** Unix seconds from the "Script started on <date> <time><offset>" line, or
 *  undefined when the line has no parsable date. */
export function headerTimestamp(firstLine: string): number | undefined {
  const m = HEADER_LINE_RE.exec(firstLine);
  if (!m) return undefined;
  let off = m[3] ?? "Z";
  if (off !== "Z" && !off.includes(":")) off = `${off.slice(0, 3)}:${off.slice(3)}`;
  const ms = Date.parse(`${m[1]}T${m[2]}${off}`);
  return Number.isNaN(ms) ? undefined : Math.floor(ms / 1000);
}

function round6(n: number): number {
  return Math.round(n * 1e6) / 1e6;
}

/** Merge events so that every line of the joined text that redact() would
 *  change lies inside one event. The merged event takes the time of the last
 *  event it absorbs, so no text appears before it was recorded. */
function mergeForRedaction(events: CastEvent[], keys: readonly string[]): CastEvent[] {
  if (events.length < 2) return events;
  const starts: number[] = [];
  let pos = 0;
  for (const e of events) {
    starts.push(pos);
    pos += e[2].length;
  }
  const joined = events.map((e) => e[2]).join("");
  /** Index of the event holding character offset `off`. */
  const eventAt = (off: number): number => {
    let lo = 0;
    let hi = events.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= off) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  // groupEnd[i] = last event index that event i must be merged with.
  const groupEnd = events.map((_, i) => i);
  let lineStart = 0;
  while (lineStart < joined.length) {
    const nl = joined.indexOf("\n", lineStart);
    const lineEnd = nl < 0 ? joined.length : nl + 1;
    const line = joined.slice(lineStart, lineEnd);
    if (redact(line, [...keys]) !== line) {
      const a = eventAt(lineStart);
      const b = eventAt(lineEnd - 1);
      if (b > a) groupEnd[a] = Math.max(groupEnd[a], b);
    }
    lineStart = lineEnd;
  }
  const out: CastEvent[] = [];
  let i = 0;
  while (i < events.length) {
    let end = groupEnd[i];
    let j = i;
    while (j < end) {
      j++;
      end = Math.max(end, groupEnd[j]);
    }
    if (end === i) out.push(events[i]);
    else {
      const text = events
        .slice(i, end + 1)
        .map((e) => e[2])
        .join("");
      out.push([events[end][0], "o", text]);
    }
    i = end + 1;
  }
  return out;
}

/** Convert a typescript (raw bytes) and its timing file text to an asciicast
 *  v2 header and redacted output events. */
export function convert(typescript: Uint8Array, timingText: string, opts: ConvertOptions): ConvertResult {
  checkSize("cols", opts.cols, MAX_COLS);
  checkSize("rows", opts.rows, MAX_ROWS);
  const warnings: string[] = [];
  const keys = [...opts.keys];

  // Drop the "Script started on ..." header line (not covered by timing).
  let offset = 0;
  let timestamp: number | undefined;
  const firstNl = typescript.indexOf(0x0a);
  const firstLine = Buffer.from(typescript.subarray(0, firstNl < 0 ? typescript.length : firstNl)).toString("utf8");
  if (firstLine.startsWith("Script started on")) {
    offset = firstNl < 0 ? typescript.length : firstNl + 1;
    timestamp = headerTimestamp(firstLine);
  }

  const entries = parseTiming(timingText);
  const decoder = new TextDecoder("utf-8", { fatal: false });
  let raw: CastEvent[] = [];
  let clock = 0;
  for (const entry of entries) {
    clock += entry.delay;
    if (entry.bytes === 0) continue;
    if (offset + entry.bytes > typescript.length) {
      throw new ConvertError(
        `timing covers ${offset + entry.bytes - typescript.length} byte(s) more than the typescript holds; is this the matching timing file?`,
      );
    }
    const text = decoder.decode(typescript.subarray(offset, offset + entry.bytes), { stream: true });
    offset += entry.bytes;
    // A chunk that ends inside a multi-byte character yields its complete
    // characters now; the rest arrives with the next chunk.
    if (text !== "") raw.push([round6(clock), "o", text]);
  }
  const tail = decoder.decode();
  if (tail !== "") {
    warnings.push("the last timed chunk ends inside a UTF-8 character; replaced with U+FFFD");
    if (raw.length > 0) raw[raw.length - 1][2] += tail;
    else raw.push([round6(clock), "o", tail]);
  }

  // Bytes after the last timed chunk are the "Script done on ..." trailer.
  const left = Buffer.from(typescript.subarray(offset)).toString("utf8");
  if (left.trim() !== "" && !/Script done on /.test(left)) {
    warnings.push(`${typescript.length - offset} byte(s) after the last timed chunk were dropped and do not look like a "Script done" trailer`);
  }
  // A trailer that the timing does cover.
  if (raw.length > 0) {
    const last = raw[raw.length - 1];
    const stripped = last[2].replace(TRAILER_RE, "");
    if (stripped !== last[2]) {
      if (stripped === "") raw.pop();
      else last[2] = stripped;
    }
  }

  raw = mergeForRedaction(raw, keys);
  const events: CastEvent[] = raw.map(([t, k, d]) => [t, k, redact(d, keys)]);
  const joined = events.map((e) => e[2]).join("");
  if (redact(joined, keys) !== joined) {
    throw new ConvertError("redaction check failed: the cast would still contain text that redact() replaces; not written");
  }

  const header: CastHeader = { version: 2, width: opts.cols, height: opts.rows };
  if (timestamp !== undefined) header.timestamp = timestamp;
  return { header, events, warnings };
}

/** asciicast v2 text: the header line, then one JSON array per event. */
export function toCastText(r: ConvertResult): string {
  return [JSON.stringify(r.header), ...r.events.map((e) => JSON.stringify(e))].join("\n") + "\n";
}

function checkSize(name: string, n: number, max: number): void {
  if (!Number.isInteger(n) || n < 1) throw new UsageError(`--${name} must be a whole number of at least 1`);
  if (n > max) throw new UsageError(`--${name} ${n} is over the limit of ${max}`);
}

export interface Args {
  typescript: string;
  timing: string;
  out: string;
  cols: number;
  rows: number;
  noDotEnv: boolean;
}

const USAGE = "usage: typescript-to-cast <typescript> <timing> <out.cast> --cols <n<=100> --rows <n> [--no-dotenv]";

export function parseArgs(argv: string[]): Args {
  const pos: string[] = [];
  let cols: number | undefined;
  let rows: number | undefined;
  let noDotEnv = false;
  const num = (flag: string, v: string | undefined): number => {
    if (v === undefined || !/^\d+$/.test(v)) throw new UsageError(`${flag} needs a whole number\n${USAGE}`);
    return Number(v);
  };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i];
    if (t === "--cols") cols = num(t, argv[++i]);
    else if (t === "--rows") rows = num(t, argv[++i]);
    else if (t === "--no-dotenv") noDotEnv = true;
    else if (t.startsWith("--")) throw new UsageError(`unknown option: ${t}\n${USAGE}`);
    else pos.push(t);
  }
  if (pos.length !== 3) throw new UsageError(`expected 3 paths, got ${pos.length}\n${USAGE}`);
  if (cols === undefined) throw new UsageError(`--cols is required\n${USAGE}`);
  if (rows === undefined) throw new UsageError(`--rows is required\n${USAGE}`);
  checkSize("cols", cols, MAX_COLS);
  checkSize("rows", rows, MAX_ROWS);
  return { typescript: pos[0], timing: pos[1], out: pos[2], cols, rows, noDotEnv };
}

/** The repo root: the nearest directory above this file holding package.json
 *  (works for scripts/*.ts and dist-scripts/scripts/*.js alike). */
function repoRoot(): string {
  let dir = dirname(fileURLToPath(import.meta.url));
  for (;;) {
    if (existsSync(join(dir, "package.json"))) return dir;
    const up = dirname(dir);
    if (up === dir) return process.cwd();
    dir = up;
  }
}

/** Key values from the process environment only (--no-dotenv). */
function envKeyValues(): string[] {
  return KEY_ENV_NAMES.map((n) => (process.env[n] ?? "").trim()).filter((v) => v !== "");
}

/** Runs the conversion and returns the exit code. */
export function main(argv: string[]): number {
  const err = (s: string) => process.stderr.write(`typescript-to-cast: ${s}\n`);
  let args: Args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    err(e instanceof Error ? e.message : String(e));
    return 2;
  }
  let keys: string[] = [];
  try {
    keys = args.noDotEnv ? envKeyValues() : currentKeyValues(repoRoot());
    const ts = readFileSync(resolve(args.typescript));
    const timing = readFileSync(resolve(args.timing), "utf8");
    const result = convert(ts, timing, { cols: args.cols, rows: args.rows, keys });
    const out = resolve(args.out);
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, toCastText(result), "utf8");
    for (const w of result.warnings) err(`warning: ${w}`);
    const last = result.events.length > 0 ? result.events[result.events.length - 1][0] : 0;
    err(`wrote ${args.out}: ${result.events.length} events, ${last.toFixed(1)} s, ${args.cols}x${args.rows}`);
    return 0;
  } catch (e) {
    const ne = e as NodeJS.ErrnoException;
    const msg =
      e instanceof Error ? (ne.code && ne.path ? `${ne.code}: ${ne.path}` : e.message) : String(e);
    err(`ERROR ${redact(msg, keys)}`);
    return e instanceof UsageError ? 2 : 1;
  }
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
