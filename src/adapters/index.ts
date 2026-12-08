// Default adapter registry: the four P0 Adapter_Pairs (task 13.1; Requirements 2.6,
// 9.1, 11.1; design "Adapter registry and the no-language-branch rule").
//
// The CLI, the MCP server and the benchmark get their registry here. Every
// adapter the registry's factories create is tracked, so one `disposeAll()` call
// at the end of a run removes the temp transpile trees and Go build directories
// of all of them.

import { type Registry, createRegistry } from "./registry.js";
import type { AdapterPair, SourceAdapter, TargetAdapter } from "./types.js";
import { JS_TS_PAIR, jsTsPair } from "./pairs/js-ts.js";
import { PY_GO_PAIR, pyGoPair } from "./pairs/py-go.js";
import { PY_TS_PAIR, pyTsPair } from "./pairs/py-ts.js";
import { TS_GO_PAIR, tsGoPair } from "./pairs/ts-go.js";

export { JS_TS_PAIR, PY_GO_PAIR, PY_TS_PAIR, TS_GO_PAIR, jsTsPair, pyGoPair, pyTsPair, tsGoPair };

/** The four P0 Language_Pairs, in the order Requirement 11.1 lists them. */
export const P0_PAIR_NAMES: readonly string[] = [TS_GO_PAIR, PY_GO_PAIR, JS_TS_PAIR, PY_TS_PAIR];

/** Fresh Adapter_Pair records of the four P0 pairs, in P0_PAIR_NAMES order. */
export function defaultPairs(): AdapterPair[] {
  return [tsGoPair(), pyGoPair(), jsTsPair(), pyTsPair()];
}

export interface DefaultRegistry extends Registry {
  /**
   * Calls `dispose()` on every adapter created through this registry's
   * factories since the last call, then forgets them. A failing dispose does
   * not stop the others; the first error is rethrown at the end.
   */
  disposeAll(): void;
}

/**
 * The registry of the given pairs (default: the four P0 pairs) whose `source`
 * and `target` factories record each adapter they create for `disposeAll()`.
 */
export function createDefaultRegistry(pairs: readonly AdapterPair[] = defaultPairs()): DefaultRegistry {
  const created: (SourceAdapter | TargetAdapter)[] = [];
  const track = <A extends SourceAdapter | TargetAdapter>(a: A): A => {
    created.push(a);
    return a;
  };
  const registry = createRegistry(
    pairs.map((p) => ({ ...p, source: () => track(p.source()), target: () => track(p.target()) })),
  );
  return {
    ...registry,
    disposeAll() {
      const all = created.splice(0);
      let first: unknown;
      let failed = false;
      for (const a of all) {
        try {
          a.dispose?.();
        } catch (err) {
          if (!failed) first = err;
          failed = true;
        }
      }
      if (failed) throw first;
    },
  };
}
