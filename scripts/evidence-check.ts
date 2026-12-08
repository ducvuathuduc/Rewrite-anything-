/**
 * evidence-check: Evidence_Index <-> README consistency, plus audit-chain
 * verification (Requirement 1.6, 1.7, 1.8, 1.10, 5.6).
 *
 * Pass 1 (consistency). Loads docs/evidence/evidence-index.json and README.md
 * (plus every `--file <md>`), extracts every `<value><!--@id-->` anchor, and
 * fails on:
 *   - an anchor with no index entry;
 *   - an index entry with no anchor in any checked file;
 *   - an anchor whose value differs from the entry's `number`;
 *   - an entry whose cited file or field is missing, or whose value differs
 *     from the README value (numeric comparison, see scripts/lib/numbers.ts);
 *   - an entry marked `unresolved`;
 *   - a "mock LLM" entry whose anchor line lacks the text "mock LLM".
 *
 * Pass 2 (audit chains). Runs AuditLog.verifyChain on every audit.jsonl under
 * the evidence directory and reports each chain as intact or broken at the
 * first broken 1-based line.
 *
 * Output: one problem per line (run id, file, field, file value, README value)
 * and exit 1; on success, entry, anchor and chain counts and exit 0.
 *
 * Options:
 *   --root <dir>          repository root (default: process.cwd())
 *   --index <path>        index file (default: <root>/docs/evidence/evidence-index.json)
 *   --evidence-dir <dir>  evidence directory (default: <root>/docs/evidence)
 *   --file <md>           extra markdown file to check, repeatable (README.md is always checked)
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { AuditLog } from "../src/audit.js";
import {
  type Anchor,
  type EvidenceEntry,
  extractAnchors,
  numbersEqual,
  resolveField,
} from "./lib/numbers.js";

export interface CheckOptions {
  root: string;
  index: string;
  evidenceDir: string;
  /** Markdown files to check; README.md is always first. */
  files: string[];
}

export interface CheckResult {
  ok: boolean;
  problems: string[];
  /** Informational lines (chain status, counts). */
  info: string[];
  entries: number;
  anchors: number;
  chains: number;
}

interface LocatedAnchor extends Anchor {
  file: string;     // path as shown to the user (relative to root when inside it)
  lineText: string;
}

const MOCK_TEXT = "mock LLM";
const MAX_SHOWN = 80;

/** Renders a value for a problem line; never longer than MAX_SHOWN characters. */
function show(v: unknown): string {
  let s: string;
  if (v === undefined) s = "-";
  else if (typeof v === "string") s = JSON.stringify(v);
  else {
    try {
      s = JSON.stringify(v) ?? String(v);
    } catch {
      s = String(v);
    }
  }
  return s.length > MAX_SHOWN ? `${s.slice(0, MAX_SHOWN - 3)}...` : s;
}

function problemLine(
  kind: string,
  p: { runId?: string; file?: string; field?: string; fileValue?: string; readmeValue?: string; where?: string; detail?: string },
): string {
  const parts = [
    `FAIL ${kind}:`,
    `run=${p.runId ?? "-"}`,
    `file=${p.file ?? "-"}`,
    `field=${p.field ?? "-"}`,
    `fileValue=${p.fileValue ?? "-"}`,
    `readmeValue=${p.readmeValue ?? "-"}`,
  ];
  if (p.where) parts.push(`at=${p.where}`);
  if (p.detail) parts.push(`(${p.detail})`);
  return parts.join(" ");
}

function displayPath(root: string, p: string): string {
  const rel = relative(root, p);
  return rel !== "" && !rel.startsWith("..") && !/^[a-zA-Z]:/.test(rel) ? rel.split("\\").join("/") : p;
}

const ENTRY_STRING_KEYS = ["id", "number", "runId", "file", "field"] as const;

/** Validates one raw index entry; returns the missing/invalid key names. */
function entryShapeErrors(e: unknown): string[] {
  if (e === null || typeof e !== "object" || Array.isArray(e)) return ["<entry is not an object>"];
  const r = e as Record<string, unknown>;
  const bad: string[] = ENTRY_STRING_KEYS.filter((k) => typeof r[k] !== "string" || r[k] === "");
  if (r.llmLabel !== undefined && r.llmLabel !== "live LLM" && r.llmLabel !== "mock LLM") bad.push("llmLabel");
  if (r.unresolved !== undefined && typeof r.unresolved !== "boolean") bad.push("unresolved");
  return bad;
}

/** Every file named audit.jsonl under `dir`, sorted. Symlinks are not followed. */
function findAuditLogs(dir: string): string[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) return [];
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const ent of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, ent.name);
      if (ent.isDirectory()) walk(p);
      else if (ent.isFile() && ent.name === "audit.jsonl") out.push(p);
    }
  };
  walk(dir);
  return out.sort();
}

/** 1-based number of the first line (as verifyChain counts them) that is not valid JSON. */
function firstUnparsableLine(path: string): number | null {
  const lines = readFileSync(path, "utf-8").trim().split("\n");
  for (let i = 0; i < lines.length; i++) {
    try {
      JSON.parse(lines[i]!);
    } catch {
      return i + 1;
    }
  }
  return null;
}

export function runEvidenceCheck(opts: CheckOptions): CheckResult {
  const problems: string[] = [];
  const info: string[] = [];
  const root = resolve(opts.root);
  const evidenceDir = resolve(opts.evidenceDir);
  const indexPath = resolve(opts.index);
  const result = (entries: number, anchors: number, chains: number): CheckResult => ({
    ok: problems.length === 0,
    problems,
    info,
    entries,
    anchors,
    chains,
  });

  // --- Load the index ------------------------------------------------------
  if (!existsSync(indexPath)) {
    problems.push(
      `FAIL index: ${displayPath(root, indexPath)} does not exist. ` +
        `Create it (task 3.5 seeds docs/evidence/evidence-index.json with {"entries": []}) or pass --index <path>.`,
    );
    return result(0, 0, 0);
  }
  let rawIndex: unknown;
  try {
    const text = readFileSync(indexPath, "utf-8");
    rawIndex = JSON.parse(text.charCodeAt(0) === 0xfeff ? text.slice(1) : text);
  } catch {
    problems.push(`FAIL index: ${displayPath(root, indexPath)} is not valid JSON.`);
    return result(0, 0, 0);
  }
  const rawEntries = (rawIndex as { entries?: unknown } | null)?.entries;
  if (!Array.isArray(rawEntries)) {
    problems.push(`FAIL index: ${displayPath(root, indexPath)} has no "entries" array.`);
    return result(0, 0, 0);
  }

  const entries: EvidenceEntry[] = [];
  const byId = new Map<string, EvidenceEntry>();
  rawEntries.forEach((e, i) => {
    const bad = entryShapeErrors(e);
    if (bad.length > 0) {
      const r = (e ?? {}) as Partial<Record<string, unknown>>;
      problems.push(
        problemLine("index-entry-malformed", {
          runId: typeof r.runId === "string" ? r.runId : undefined,
          file: typeof r.file === "string" ? r.file : undefined,
          field: typeof r.field === "string" ? r.field : undefined,
          detail: `entry ${i} missing or invalid: ${bad.join(", ")}`,
        }),
      );
      return;
    }
    const entry = e as EvidenceEntry;
    if (byId.has(entry.id)) {
      problems.push(
        problemLine("index-duplicate-id", {
          runId: entry.runId,
          file: entry.file,
          field: entry.field,
          detail: `id "${entry.id}" appears more than once in the index`,
        }),
      );
      return;
    }
    byId.set(entry.id, entry);
    entries.push(entry);
  });

  // --- Extract anchors from README.md and every --file ---------------------
  const anchors: LocatedAnchor[] = [];
  for (const f of opts.files) {
    const full = resolve(root, f);
    const shown = displayPath(root, full);
    if (!existsSync(full) || !statSync(full).isFile()) {
      problems.push(`FAIL checked-file: ${shown} does not exist.`);
      continue;
    }
    const md = readFileSync(full, "utf-8");
    const lines = md.split(/\r?\n/);
    for (const a of extractAnchors(md)) {
      anchors.push({ ...a, file: shown, lineText: lines[a.line - 1] ?? "" });
    }
  }

  const anchorsById = new Map<string, LocatedAnchor[]>();
  for (const a of anchors) {
    const list = anchorsById.get(a.id) ?? [];
    list.push(a);
    anchorsById.set(a.id, list);
    if (!byId.has(a.id)) {
      problems.push(
        problemLine("anchor-without-entry", {
          readmeValue: show(a.value),
          where: `${a.file}:${a.line}`,
          detail: `anchor @${a.id} has no Evidence_Index entry`,
        }),
      );
    }
  }

  // --- Check every entry ---------------------------------------------------
  for (const e of entries) {
    const base = { runId: e.runId, file: e.file, field: e.field };
    const found = anchorsById.get(e.id) ?? [];

    if (e.unresolved === true) {
      problems.push(
        problemLine("unresolved", {
          ...base,
          readmeValue: show(e.number),
          detail: `entry ${e.id} is marked unresolved (Secret_Scan flagged the cited file)`,
        }),
      );
    }

    const r = resolveField(evidenceDir, e.file, e.field);
    const fileValue = r.ok ? show(r.value) : `<${r.reason}>`;
    if (!r.ok) {
      problems.push(
        problemLine(r.reason, { ...base, fileValue, readmeValue: show(e.number), detail: `entry ${e.id}: ${r.detail}` }),
      );
    } else if (!numbersEqual(e.number, r.value)) {
      problems.push(
        problemLine("index-mismatch", {
          ...base,
          fileValue,
          readmeValue: show(e.number),
          detail: `entry ${e.id}: index number differs from the cited field`,
        }),
      );
    }

    if (found.length === 0) {
      problems.push(
        problemLine("entry-not-published", {
          ...base,
          fileValue,
          readmeValue: show(e.number),
          detail: `entry ${e.id} has no <!--@${e.id}--> anchor in ${opts.files.map((f) => displayPath(root, resolve(root, f))).join(", ")}`,
        }),
      );
      continue;
    }

    for (const a of found) {
      const where = `${a.file}:${a.line}`;
      if (!numbersEqual(a.value, e.number)) {
        problems.push(
          problemLine("mismatch", {
            ...base,
            fileValue,
            readmeValue: show(a.value),
            where,
            detail: `entry ${e.id}: printed value differs from index number ${show(e.number)}`,
          }),
        );
      }
      // When the printed value equals the index number but the index number differs
      // from the cited field, the index-mismatch line above already reports it.
      if (e.llmLabel === "mock LLM" && !a.lineText.includes(MOCK_TEXT)) {
        problems.push(
          problemLine("mock-label-missing", {
            ...base,
            fileValue,
            readmeValue: show(a.value),
            where,
            detail: `entry ${e.id} is a mock LLM number but its line does not print "${MOCK_TEXT}"`,
          }),
        );
      }
    }
  }

  // --- Pass 2: audit chains -------------------------------------------------
  const logs = findAuditLogs(evidenceDir);
  for (const log of logs) {
    const rel = relative(evidenceDir, log).split("\\").join("/");
    const runId = basename(dirname(log));
    let brokenLine: number | null = null;
    let lines = 0;
    try {
      const v = AuditLog.verifyChain(log);
      brokenLine = v.ok ? null : v.brokenLine;
      lines = v.lines;
    } catch {
      brokenLine = firstUnparsableLine(log) ?? 1;
    }
    if (brokenLine === null) {
      info.push(`chain intact: ${rel} (${lines} lines)`);
    } else {
      problems.push(
        problemLine("chain-broken", {
          runId,
          file: rel,
          field: "hash",
          fileValue: `broken at line ${brokenLine}`,
          detail: `first broken line ${brokenLine}`,
        }),
      );
    }
  }

  return result(entries.length, anchors.length, logs.length);
}

export interface Args {
  root?: string;
  index?: string;
  evidenceDir?: string;
  files: string[];
}

export function parseArgs(argv: string[]): Args {
  const a: Args = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${t} needs a value`);
      i++;
      return v;
    };
    if (t === "--root") a.root = next();
    else if (t === "--index") a.index = next();
    else if (t === "--evidence-dir") a.evidenceDir = next();
    else if (t === "--file") a.files.push(next());
    else throw new Error(`unknown argument: ${t}`);
  }
  return a;
}

/** Builds the options from parsed arguments. README.md is always checked, once. */
export function toOptions(a: Args, cwd: string = process.cwd()): CheckOptions {
  const root = resolve(cwd, a.root ?? ".");
  const evidenceDir = resolve(root, a.evidenceDir ?? join("docs", "evidence"));
  const index = resolve(root, a.index ?? join("docs", "evidence", "evidence-index.json"));
  const files: string[] = [];
  const seen = new Set<string>();
  for (const f of ["README.md", ...a.files]) {
    const full = resolve(root, f);
    const key = process.platform === "win32" ? full.toLowerCase() : full;
    if (seen.has(key)) continue;
    seen.add(key);
    files.push(full);
  }
  return { root, index, evidenceDir, files };
}

export function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
): number {
  let opts: CheckOptions;
  try {
    opts = toOptions(parseArgs(argv));
  } catch (e) {
    err(`evidence-check: ${(e as Error).message}`);
    err("usage: evidence-check [--root <dir>] [--index <path>] [--evidence-dir <dir>] [--file <md>]...");
    return 1;
  }
  const r = runEvidenceCheck(opts);
  for (const line of r.info) out(line);
  if (!r.ok) {
    for (const p of r.problems) err(p);
    err(`evidence-check: FAILED with ${r.problems.length} problem(s).`);
    return 1;
  }
  out(
    `evidence-check: OK. ${r.entries} entries, ${r.anchors} anchors in ${opts.files.length} file(s), ` +
      `${r.chains} audit chain(s) intact.`,
  );
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
