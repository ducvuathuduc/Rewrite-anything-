/**
 * Behaviour Graph store: one Relate single-file database, `graph/behaviour.rl`.
 *
 * Why single-file mode (and not a directory store or a server):
 *  - Twinport is a local CLI that runs next to a coding agent; there is no
 *    server to deploy. One `.rl` file travels with the repository, is committed
 *    and reviewed as one artifact, and works on a fresh clone with no setup.
 *  - Any number of readers can open it read-only at the same time (the CLI,
 *    `relate serve --mcp stdio --read-only`, CI, a teammate), and a read-only
 *    open leaves the file byte-for-byte unchanged.
 *  - Relate allows one writer per database. Twinport writes only in two
 *    places, each a short open/write/checkpoint/close: `graph build` and the
 *    write-back at the end of a gate run. Nothing holds the store open, so an
 *    MCP reader is never locked out for long (a reader that hits the lock gets
 *    Relate's "storage locked" error and can retry).
 *  - The file is small (well under 1 MB for the committed evidence), far below
 *    the single-file size limit.
 *
 * Rebuilding is not byte-deterministic (Relate writes fresh page layouts), so
 * determinism is defined and tested on query results, not on bytes.
 */

import { existsSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import type * as RelateTypes from "@relate/relate";

const require = createRequire(import.meta.url);

type RelateModule = typeof RelateTypes;
let relate: RelateModule | undefined;

/** Loads the native binding lazily, so commands that never touch the graph never load it. */
export function relateModule(): RelateModule {
  relate ??= require("@relate/relate") as RelateModule;
  return relate;
}

export type Connection = RelateTypes.Connection;
export type Row = Record<string, unknown>;

/** Default store path for a repository root. `TWINPORT_GRAPH` overrides it; `TWINPORT_GRAPH=off` disables the graph. */
export function defaultStorePath(root: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const v = env.TWINPORT_GRAPH;
  if (v !== undefined && /^(off|0|false|none)$/i.test(v.trim())) return undefined;
  if (v !== undefined && v.trim() !== "") return resolve(root, v);
  return join(root, "graph", "behaviour.rl");
}

/** Plain JSON values: Relate returns int64 beyond 2^53 as bigint; the graph never stores such values, but convert defensively. */
export function plain<T>(v: T): T {
  return JSON.parse(JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? Number(x) : x))) as T;
}

export interface Store {
  conn: Connection;
  query(cypher: string, params?: Record<string, unknown>): Row[];
  close(): void;
}

/** Opens the store; `readOnly` requires it to exist. */
export function openStore(path: string, opts: { readOnly?: boolean } = {}): Store {
  if (opts.readOnly && !existsSync(path)) throw new Error(`behaviour graph not found: ${path} (run: twinport graph build)`);
  const { Database } = relateModule();
  const db = Database.open(path, { readOnly: opts.readOnly === true });
  const conn = db.connect();
  let closed = false;
  return {
    conn,
    query: (cypher, params) => plain(conn.query(cypher, params as never).rows as Row[]),
    close() {
      if (closed) return;
      closed = true;
      try {
        if (!opts.readOnly) db.checkpoint();
        conn.close();
      } finally {
        db.close();
      }
    },
  };
}

/** Runs `fn` with an open store and always closes it. */
export function withStore<T>(path: string, opts: { readOnly?: boolean }, fn: (s: Store) => T): T {
  const s = openStore(path, opts);
  try {
    return fn(s);
  } finally {
    s.close();
  }
}

/** Removes a store and its side files (write-ahead log). */
export function removeStore(path: string): void {
  for (const p of [path, `${path}.wal`, `${path}-wal`, `${path}.lock`]) rmSync(p, { recursive: true, force: true });
}
