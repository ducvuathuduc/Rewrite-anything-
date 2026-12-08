// Nondeterminism_Signal shape shared by the source-language scanners (task 12.4;
// Requirements 6.5, 10.4). A Unit with any signal goes to the Refuse_Path before
// any LLM call; the signal's kind, file and line go to the Audit_Log.

/**
 * Source kinds a scanner reports:
 * - `thread`: threads, worker processes, child processes;
 * - `unawaited-async`: timers, scheduled callbacks and promises or tasks left unawaited;
 * - `network`: sockets, HTTP clients and servers, DNS;
 * - `fs-write`: writes, deletes, renames and permission changes on the filesystem;
 * - `random`: randomness the harness preamble cannot seed;
 * - `clock`: clocks the preamble does not pin, or pinned clocks used for logic;
 * - `locale`: locale or zone sources the preamble does not pin, and locale-dependent parsing.
 */
export type SignalKind = "thread" | "unawaited-async" | "network" | "fs-write" | "random" | "clock" | "locale";

export const SIGNAL_KINDS: readonly SignalKind[] = [
  "thread",
  "unawaited-async",
  "network",
  "fs-write",
  "random",
  "clock",
  "locale",
];

/** One detected use. Structurally compatible with `RunReport.nondeterminism` entries. */
export interface NondeterminismSignal {
  kind: SignalKind;
  /** Path relative to the source checkout root, with "/" separators. */
  file: string;
  /** 1-based line of the use. */
  line: number;
  /** What was matched, for example "worker_threads.Worker" or "open(mode='w')". */
  source: string;
}

/** Drops exact duplicates and sorts by file, line, kind, source. */
export function normalizeSignals(signals: readonly NondeterminismSignal[]): NondeterminismSignal[] {
  const seen = new Map<string, NondeterminismSignal>();
  for (const s of signals) {
    const key = `${s.file}\u0000${s.line}\u0000${s.kind}\u0000${s.source}`;
    if (!seen.has(key)) seen.set(key, s);
  }
  return [...seen.values()].sort(
    (a, b) =>
      (a.file < b.file ? -1 : a.file > b.file ? 1 : 0) ||
      a.line - b.line ||
      (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : 0) ||
      (a.source < b.source ? -1 : a.source > b.source ? 1 : 0),
  );
}

/** A scan that could not finish: missing file or symbol, unparsable source, scanner failure. */
export class ScanError extends Error {
  override name = "ScanError";
}
