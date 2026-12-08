// TypeScript -> Go Adapter_Pair (task 13.1; Requirements 2.6, 9.1, 11.1;
// design "Type_Map and Error_Map for the four P0 pairs").
//
// Source: the Node adapter (TypeScript compiler API + harness/node). Target: the
// Go adapter (harness/go runner, `go build`).
//
// Error kinds as the harnesses report them: the Node runner names a thrown or
// rejected Error by its `name` (a rejected promise reports its reason's kind, so
// "rejected promise -> returned error" is covered by the `Error` row); the Go
// runner names a returned error by its sentinel (or "error" for errors.New and
// fmt.Errorf values) and a panic as "panic <name>".

import { NodeSourceAdapter, nodeToolchain } from "../lang/node.js";
import { createGoTargetAdapter, goToolchain } from "../lang/go.js";
import type { AdapterPair, ErrorMapRow, TypeMapRow } from "../types.js";
import { GO_INT64_RANGE, nodeScanner } from "./shared.js";

export const TS_GO_PAIR = "typescript->go";

/** One row per Canonical_Value type, in CANONICAL_TAGS order. */
export const TS_GO_TYPE_MAP: readonly TypeMapRow[] = [
  { canonical: "null", source: "null", target: "nil" },
  { canonical: "undefined", source: "undefined", target: "unsupported" },
  { canonical: "bool", source: "boolean", target: "bool" },
  { canonical: "int", source: "bigint", target: "int64", targetIntRange: GO_INT64_RANGE },
  { canonical: "float", source: "number", target: "float64" },
  { canonical: "decimal", source: "unsupported", target: "shopspring/decimal or string" },
  { canonical: "str", source: "string", target: "string" },
  { canonical: "bytes", source: "Uint8Array", target: "[]byte" },
  { canonical: "datetime", source: "Date", target: "time.Time" },
  { canonical: "list", source: "T[]", target: "[]T" },
  { canonical: "set", source: "Set<T>", target: "map[T]struct{}" },
  { canonical: "map", source: "Map<K, V>", target: "map[K]V" },
];

export const TS_GO_ERROR_MAP: readonly ErrorMapRow[] = [
  { source: "RangeError", target: "panic ErrRange" },
  { source: "TypeError", target: "panic ErrType" },
  { source: "Error", target: "error" },
  { source: "timeout", target: "timeout" },
];

/** A fresh TypeScript -> Go Adapter_Pair; toolchain paths are read now (GO_BIN, process.execPath). */
export function tsGoPair(): AdapterPair {
  const errorMap = TS_GO_ERROR_MAP.map((r) => ({ ...r }));
  return {
    pair: TS_GO_PAIR,
    sourceLang: "typescript",
    targetLang: "go",
    source: () => new NodeSourceAdapter(),
    target: () => createGoTargetAdapter({ errorMap }),
    typeMap: TS_GO_TYPE_MAP.map((r) => ({ ...r })),
    errorMap,
    toolchains: [nodeToolchain("source"), goToolchain()],
    scanner: nodeScanner,
  };
}
