// JavaScript -> TypeScript Adapter_Pair (task 13.1; Requirements 2.6, 9.1, 11.1;
// design "Type_Map and Error_Map for the four P0 pairs").
//
// Source: the Node adapter reading JSDoc types. Target: the Node adapter
// (`tsc --noEmit`, then the port transpiled and run through harness/node).
//
// Both sides name an Error by its `name`; a rejected promise reports its
// reason's kind, so "rejected promise -> rejected promise" is covered by the
// identity rows below.

import { NodeSourceAdapter, NodeTargetAdapter, nodeToolchain, tscToolchain } from "../lang/node.js";
import type { AdapterPair, ErrorMapRow, TypeMapRow } from "../types.js";
import { TS_SAFE_INT_RANGE, nodeScanner } from "./shared.js";

export const JS_TS_PAIR = "javascript->typescript";

/** One row per Canonical_Value type, in CANONICAL_TAGS order. */
export const JS_TS_TYPE_MAP: readonly TypeMapRow[] = [
  { canonical: "null", source: "null", target: "null" },
  { canonical: "undefined", source: "undefined", target: "undefined" },
  { canonical: "bool", source: "boolean", target: "boolean" },
  { canonical: "int", source: "bigint", target: "number/bigint", targetIntRange: TS_SAFE_INT_RANGE },
  { canonical: "float", source: "number", target: "number" },
  { canonical: "decimal", source: "unsupported", target: "string" },
  { canonical: "str", source: "string", target: "string" },
  { canonical: "bytes", source: "Uint8Array", target: "Uint8Array" },
  { canonical: "datetime", source: "Date", target: "Date (+ zone)" },
  { canonical: "list", source: "T[]", target: "T[]" },
  { canonical: "set", source: "Set<T>", target: "Set<T>" },
  { canonical: "map", source: "Map<K, V>", target: "Map<K, V>" },
];

export const JS_TS_ERROR_MAP: readonly ErrorMapRow[] = [
  { source: "RangeError", target: "RangeError" },
  { source: "TypeError", target: "TypeError" },
  { source: "Error", target: "Error" },
  { source: "timeout", target: "timeout" },
];

/** A fresh JavaScript -> TypeScript Adapter_Pair. */
export function jsTsPair(): AdapterPair {
  return {
    pair: JS_TS_PAIR,
    sourceLang: "javascript",
    targetLang: "typescript",
    source: () => new NodeSourceAdapter(),
    target: () => new NodeTargetAdapter(),
    typeMap: JS_TS_TYPE_MAP.map((r) => ({ ...r })),
    errorMap: JS_TS_ERROR_MAP.map((r) => ({ ...r })),
    toolchains: [nodeToolchain("source"), nodeToolchain("target"), tscToolchain("target")],
    scanner: nodeScanner,
  };
}
