// Adapter registry (task 3.2; Requirements 2.2, 2.3, 2.4, 2.5, 2.6; design "Adapter registry").
//
// The registry maps a Language_Pair name to its Adapter_Pair. It is the only
// engine-side module allowed to name or inspect a language (Requirement 2.2);
// the concrete pairs are passed in by `src/adapters/index.ts` (task 13.1).
//
// Order of checks for a run: lookup first (an unknown pair stops before any
// toolchain query, Requirement 2.5), then one version query per required
// toolchain with a 10 s limit, each result recorded in the Audit_Log
// (Requirement 2.3), and a stop naming every failed toolchain with its install
// hint (Requirement 2.4).

import { spawn } from "node:child_process";
import type { AuditLog } from "../audit.js";
import { CANONICAL_TAGS } from "../engine/canonical.js";
import { UNSUPPORTED, type AdapterPair, type IntRange, type ToolchainReq, type TypeMapRow } from "./types.js";

/** Wall-clock limit of one toolchain version query (Requirement 2.4). */
export const VERSION_QUERY_TIMEOUT_MS = 10_000;

/** Longest version text kept in the Audit_Log. */
const VERSION_TEXT_MAX = 1000;
/** Bytes of query output kept per stream. */
const OUTPUT_MAX = 64 * 1024;

/** Parent variables a version query may see besides the toolchain's declared ones. Keys never pass. */
const BASE_ENV_VARS = [
  "PATH",
  "PATHEXT",
  "SystemRoot",
  "SystemDrive",
  "ComSpec",
  "WINDIR",
  "TEMP",
  "TMP",
  "TMPDIR",
  "HOME",
  "USERPROFILE",
  "LOCALAPPDATA",
  "APPDATA",
  "LANG",
];

/** A Language_Pair record that breaks a registry rule (a programming error in a pair module). */
export class InvalidPairError extends Error {
  constructor(readonly pair: string, reason: string) {
    super(`invalid Adapter_Pair "${pair}": ${reason}`);
    this.name = "InvalidPairError";
  }
}

/** The requested Language_Pair is not registered (Requirement 2.5). */
export class UnknownPairError extends Error {
  readonly exitCode = 1;
  constructor(readonly requested: string, readonly registered: readonly string[]) {
    super(
      `unknown Language_Pair "${requested}". Registered Language_Pairs: ${
        registered.length > 0 ? registered.join(", ") : "(none)"
      }`,
    );
    this.name = "UnknownPairError";
  }
}

export type ToolchainStatus = "ok" | "not found" | "exit code" | "timeout";

export interface ToolchainResult {
  pair: string;
  adapter: "source" | "target";
  /** Language of that adapter. */
  language: string;
  toolchain: string;
  status: ToolchainStatus;
  /** Version text the query printed (stdout, or stderr when stdout is empty), trimmed. */
  version: string;
  exitCode?: number;
  /** Why the query failed, for status other than "ok". */
  detail?: string;
  installHint: string;
}

/** One or more required toolchains are missing or did not answer (Requirement 2.4). */
export class ToolchainMissingError extends Error {
  readonly exitCode = 1;
  constructor(readonly failures: readonly ToolchainResult[]) {
    super(
      failures
        .map((f) => `missing toolchain "${f.toolchain}" (${f.adapter} ${f.language}): ${f.detail}. Install hint: ${f.installHint}`)
        .join("\n"),
    );
    this.name = "ToolchainMissingError";
  }
}

export interface ToolchainCheckOptions {
  audit: AuditLog;
  /** Defaults to VERSION_QUERY_TIMEOUT_MS. */
  timeoutMs?: number;
  /** Parent environment to pick allowed variables from. Defaults to `process.env`. */
  env?: NodeJS.ProcessEnv;
}

export interface Registry {
  /** Registered Language_Pair names in registration order. */
  names(): string[];
  has(name: string): boolean;
  /** Throws UnknownPairError listing every registered pair. */
  get(name: string): AdapterPair;
  /**
   * Looks the pair up (UnknownPairError before any query), runs every version
   * query of its adapters, appends one Audit_Log event per toolchain, and
   * throws ToolchainMissingError when any query failed.
   */
  checkToolchains(name: string, opts: ToolchainCheckOptions): Promise<ToolchainResult[]>;
  /** Type_Map and Error_Map of the pair as text, every row. Throws UnknownPairError. */
  tables(name: string): string;
}

// ---------------------------------------------------------------------------
// Validation

const INT_TEXT = /^-?\d+$/;

function validateIntRange(pair: string, r: IntRange | "unbounded"): void {
  if (r === "unbounded") return;
  if (!INT_TEXT.test(r.min) || !INT_TEXT.test(r.max)) {
    throw new InvalidPairError(pair, `int range must be decimal digit strings, got ${r.min}..${r.max}`);
  }
  if (BigInt(r.min) > BigInt(r.max)) throw new InvalidPairError(pair, `int range min ${r.min} exceeds max ${r.max}`);
}

function validatePair(p: AdapterPair): void {
  const id = p.pair;
  if (!p.sourceLang || !p.targetLang) throw new InvalidPairError(id, "sourceLang and targetLang must be non-empty");
  if (id !== `${p.sourceLang}->${p.targetLang}`) {
    throw new InvalidPairError(id, `name must be "${p.sourceLang}->${p.targetLang}"`);
  }

  const seen = new Set<string>();
  for (const row of p.typeMap) {
    if (!(CANONICAL_TAGS as readonly string[]).includes(row.canonical)) {
      throw new InvalidPairError(id, `Type_Map row for unknown Canonical_Value type "${row.canonical}"`);
    }
    if (seen.has(row.canonical)) throw new InvalidPairError(id, `Type_Map has two rows for "${row.canonical}"`);
    seen.add(row.canonical);
    if (!row.source || !row.target) {
      throw new InvalidPairError(id, `Type_Map row "${row.canonical}" needs a source and a target type (or "${UNSUPPORTED}")`);
    }
    if (row.canonical === "int") {
      if (row.target !== UNSUPPORTED && row.targetIntRange === undefined) {
        throw new InvalidPairError(id, `Type_Map row "int" needs the target integer width`);
      }
      if (row.targetIntRange !== undefined) validateIntRange(id, row.targetIntRange);
    } else if (row.targetIntRange !== undefined) {
      throw new InvalidPairError(id, `Type_Map row "${row.canonical}" is not an integer type and takes no integer width`);
    }
  }
  const missing = CANONICAL_TAGS.filter((t) => !seen.has(t));
  if (missing.length > 0) throw new InvalidPairError(id, `Type_Map has no row for ${missing.join(", ")}`);

  const sources = new Set<string>();
  for (const row of p.errorMap) {
    if (!row.source || !row.target) throw new InvalidPairError(id, "Error_Map rows need a source and a target kind");
    if (sources.has(row.source)) throw new InvalidPairError(id, `Error_Map maps "${row.source}" twice`);
    sources.add(row.source);
  }
  if (!p.errorMap.some((r) => r.source === "timeout" && r.target === "timeout")) {
    throw new InvalidPairError(id, 'Error_Map must map "timeout" to "timeout"');
  }

  for (const tc of p.toolchains) {
    if (!tc.name || !tc.versionQuery.command || !tc.installHint) {
      throw new InvalidPairError(id, "each toolchain needs a name, a version query command and an install hint");
    }
  }
}

// ---------------------------------------------------------------------------
// Version query

interface QueryOutcome {
  status: ToolchainStatus;
  stdout: string;
  stderr: string;
  exitCode?: number;
  detail?: string;
}

function queryEnv(parent: NodeJS.ProcessEnv, extra: string[]): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const name of [...BASE_ENV_VARS, ...extra]) {
    // Windows variable names are case-insensitive; match either spelling.
    const key = Object.keys(parent).find((k) => k === name || k.toUpperCase() === name.toUpperCase());
    if (key !== undefined && parent[key] !== undefined) out[key] = parent[key];
  }
  return out;
}

function killTree(pid: number | undefined): void {
  if (pid === undefined) return;
  try {
    if (process.platform === "win32") {
      spawn("taskkill", ["/PID", String(pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => {});
    } else {
      process.kill(-pid, "SIGKILL");
    }
  } catch {
    // Already exited.
  }
}

function runVersionQuery(tc: ToolchainReq, timeoutMs: number, parentEnv: NodeJS.ProcessEnv): Promise<QueryOutcome> {
  return new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let settled = false;
    const finish = (o: QueryOutcome): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(o);
    };

    const child = spawn(tc.versionQuery.command, tc.versionQuery.args, {
      env: queryEnv(parentEnv, tc.envVars),
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      // A process group on POSIX so a timeout kills the whole tree.
      detached: process.platform !== "win32",
    });
    const timer = setTimeout(() => {
      killTree(child.pid);
      finish({ status: "timeout", stdout, stderr, detail: `no answer within ${timeoutMs / 1000} s` });
    }, timeoutMs);

    child.stdout?.on("data", (d: Buffer) => {
      if (stdout.length < OUTPUT_MAX) stdout += d.toString("utf-8");
    });
    child.stderr?.on("data", (d: Buffer) => {
      if (stderr.length < OUTPUT_MAX) stderr += d.toString("utf-8");
    });
    child.on("error", (err: NodeJS.ErrnoException) => {
      finish(
        err.code === "ENOENT"
          ? { status: "not found", stdout, stderr, detail: `"${tc.versionQuery.command}" not found` }
          : { status: "not found", stdout, stderr, detail: `"${tc.versionQuery.command}" did not start: ${err.message}` },
      );
    });
    child.on("close", (code, signal) => {
      if (code === 0) finish({ status: "ok", stdout, stderr, exitCode: 0 });
      else
        finish({
          status: "exit code",
          stdout,
          stderr,
          exitCode: code ?? undefined,
          detail: code === null ? `version query ended by signal ${signal}` : `version query exited with code ${code}`,
        });
    });
  });
}

function versionText(o: QueryOutcome): string {
  const text = o.stdout.trim() || o.stderr.trim();
  return text.length > VERSION_TEXT_MAX ? text.slice(0, VERSION_TEXT_MAX) : text;
}

// ---------------------------------------------------------------------------
// Table printing

function textTable(header: string[], rows: string[][]): string {
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (cells: string[]): string => cells.map((c, i) => c.padEnd(widths[i])).join("  ").trimEnd();
  return [line(header), line(widths.map((w) => "-".repeat(w))), ...rows.map(line)].join("\n");
}

function intRangeText(row: TypeMapRow): string {
  const r = row.targetIntRange;
  if (r === undefined) return "";
  return r === "unbounded" ? "unbounded" : `${r.min}..${r.max}`;
}

function formatTables(p: AdapterPair): string {
  const byTag = new Map(p.typeMap.map((r) => [r.canonical, r]));
  const typeRows = CANONICAL_TAGS.map((t) => {
    const r = byTag.get(t)!;
    return [t, r.source, r.target, intRangeText(r)];
  });
  const errorRows = p.errorMap.map((r) => [r.source, r.target]);
  return [
    `Language_Pair ${p.pair}`,
    "",
    "Type_Map",
    textTable(["canonical", `source (${p.sourceLang})`, `target (${p.targetLang})`, "target integer range"], typeRows),
    "",
    "Error_Map",
    textTable([`source kind (${p.sourceLang})`, `target kind (${p.targetLang})`], errorRows),
    "",
  ].join("\n");
}

// ---------------------------------------------------------------------------

/** Builds a registry from Adapter_Pair records. Throws InvalidPairError on a rule break or a duplicate name. */
export function createRegistry(pairs: readonly AdapterPair[]): Registry {
  const byName = new Map<string, AdapterPair>();
  for (const p of pairs) {
    if (byName.has(p.pair)) throw new InvalidPairError(p.pair, "registered twice");
    validatePair(p);
    byName.set(p.pair, p);
  }

  const get = (name: string): AdapterPair => {
    const p = byName.get(name);
    if (p === undefined) throw new UnknownPairError(name, [...byName.keys()]);
    return p;
  };

  return {
    names: () => [...byName.keys()],
    has: (name) => byName.has(name),
    get,
    tables: (name) => formatTables(get(name)),
    async checkToolchains(name, opts) {
      const p = get(name);
      const timeoutMs = opts.timeoutMs ?? VERSION_QUERY_TIMEOUT_MS;
      const env = opts.env ?? process.env;
      const outcomes = await Promise.all(p.toolchains.map((tc) => runVersionQuery(tc, timeoutMs, env)));
      const results: ToolchainResult[] = p.toolchains.map((tc, i) => {
        const o = outcomes[i];
        return {
          pair: p.pair,
          adapter: tc.adapter,
          language: tc.adapter === "source" ? p.sourceLang : p.targetLang,
          toolchain: tc.name,
          status: o.status,
          version: versionText(o),
          ...(o.exitCode !== undefined ? { exitCode: o.exitCode } : {}),
          ...(o.detail !== undefined ? { detail: o.detail } : {}),
          installHint: tc.installHint,
        };
      });
      for (const r of results) {
        opts.audit.append("registry", "tool_call", {
          step: "toolchain_version",
          pair: r.pair,
          adapter: r.adapter,
          language: r.language,
          toolchain: r.toolchain,
          status: r.status,
          version: r.version,
          ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}),
          ...(r.detail !== undefined ? { detail: r.detail } : {}),
        });
      }
      const failures = results.filter((r) => r.status !== "ok");
      if (failures.length > 0) throw new ToolchainMissingError(failures);
      return results;
    },
  };
}
