// Nondeterminism_Signal scanner for Python Units (task 12.4; Requirements 6.5, 10.4).
//
// The scan itself is `harness/python/twinport_scan.py` (stdlib `ast`, static, the
// scanned code is never imported); its docstring lists the heuristics. This module
// runs it in a child process with the request on stdin and validates the JSON it
// prints.

import { join } from "node:path";
import { PROJECT_ROOT } from "../../config.js";
import { runChild } from "../../engine/child-runner.js";
import type { UnitRef } from "../../engine/types.js";
import { PYTHON_ENV_VARS } from "../lang/python.js";
import { normalizeSignals, ScanError, SIGNAL_KINDS, type NondeterminismSignal, type SignalKind } from "./signal.js";

export const PYTHON_SCAN_SCRIPT: string = join(PROJECT_ROOT, "harness", "python", "twinport_scan.py");

export interface PythonScanOptions {
  /** Python 3 executable: an absolute path or a real executable on PATH (no shell). */
  python: string;
  /** Extra arguments before the script, for example ["-3"] for the `py` launcher. */
  pythonArgs?: string[];
  /** Wall-clock limit for the scan (default 60 s). */
  timeoutMs?: number;
  /** Environment of the child; defaults to `scanChildEnv()`. */
  env?: Record<string, string>;
  /** Script path override, for tests. */
  script?: string;
}

const KINDS = new Set<string>(SIGNAL_KINDS);
const PASS_VARS = ["PATH", "Path", "SYSTEMROOT", "SystemRoot", "PYTHONHOME", "PYTHONPATH", "TEMP", "TMP", "HOME", "USERPROFILE"];
const SCAN_ENV_VARS = new Set<string>([...PYTHON_ENV_VARS, ...PASS_VARS]);

/** Environment of a Python scanner child: the fixed variables plus the allow-listed parent ones. */
export function scanChildEnv(parent: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const env: Record<string, string> = { PYTHONIOENCODING: "utf-8", PYTHONDONTWRITEBYTECODE: "1" };
  for (const name of SCAN_ENV_VARS) {
    const v = parent[name];
    if (v !== undefined) env[name] = v;
  }
  return env;
}

/** Parses and validates the scanner's stdout. Exported for tests. */
export function parseScanOutput(stdout: string): NondeterminismSignal[] {
  let doc: unknown;
  try {
    doc = JSON.parse(stdout);
  } catch {
    throw new ScanError(`python scanner printed invalid JSON: ${stdout.slice(0, 200)}`);
  }
  if (typeof doc !== "object" || doc === null) throw new ScanError("python scanner output is not an object");
  const o = doc as { ok?: unknown; error?: unknown; signals?: unknown };
  if (o.ok !== true) throw new ScanError(typeof o.error === "string" ? o.error : "python scanner failed");
  if (!Array.isArray(o.signals)) throw new ScanError("python scanner output has no signals array");
  return normalizeSignals(
    o.signals.map((s: unknown, i): NondeterminismSignal => {
      const r = s as Record<string, unknown>;
      if (
        typeof r !== "object" ||
        r === null ||
        typeof r.kind !== "string" ||
        !KINDS.has(r.kind) ||
        typeof r.file !== "string" ||
        typeof r.line !== "number" ||
        !Number.isInteger(r.line) ||
        r.line < 1 ||
        typeof r.source !== "string"
      ) {
        throw new ScanError(`python scanner signal ${i} is malformed`);
      }
      return { kind: r.kind as SignalKind, file: r.file, line: r.line, source: r.source };
    }),
  );
}

/**
 * Scans a Python Unit and its repo-defined callees. `unit.file` is relative to
 * `repoRoot`; `unit.symbol` is a top-level name or `Class.method`. Rejects with
 * ScanError when the file or symbol is missing, a reached file does not parse,
 * or the scanner cannot run.
 */
export async function scanPythonUnit(repoRoot: string, unit: UnitRef, opts: PythonScanOptions): Promise<NondeterminismSignal[]> {
  const request = JSON.stringify({ repoRoot, file: unit.file, symbol: unit.symbol });
  const run = await runChild(
    { command: opts.python, args: [...(opts.pythonArgs ?? []), opts.script ?? PYTHON_SCAN_SCRIPT], cwd: repoRoot },
    { stdin: request, env: opts.env ?? scanChildEnv(), timeoutMs: opts.timeoutMs ?? 60_000 },
  );
  if (run.kind === "spawn error") throw new ScanError(`python scanner did not start (${opts.python}): ${run.message}`);
  if (run.kind !== "exited") throw new ScanError(`python scanner stopped: ${run.kind}`);
  const stdout = run.stdout.toString("utf8").trim();
  if (run.code !== 0 && run.code !== 2) {
    throw new ScanError(`python scanner exited ${run.code}: ${run.stderr.trim().split("\n").slice(-3).join(" | ")}`);
  }
  return parseScanOutput(stdout);
}
