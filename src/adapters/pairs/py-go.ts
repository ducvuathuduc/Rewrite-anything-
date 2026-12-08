// Python -> Go Adapter_Pair (task 13.1; Requirements 2.6, 9.1, 11.1;
// design "Type_Map and Error_Map for the four P0 pairs").
//
// Source: the Python adapter (harness/python). Target: the Go adapter.
//
// Error kinds as the harnesses report them: the Python runner names an exception
// by its class name; the Go runner names a returned error by the first matching
// sentinel from this Error_Map that the port declares ("ErrValue", ...), and a
// panic as "panic <name>".

import { createGoTargetAdapter, goToolchain } from "../lang/go.js";
import { createPythonSource, pythonToolchain } from "../lang/python.js";
import type { AdapterPair, ErrorMapRow, TypeMapRow } from "../types.js";
import { GO_INT64_RANGE, pythonScanner } from "./shared.js";

export const PY_GO_PAIR = "python->go";

/** One row per Canonical_Value type, in CANONICAL_TAGS order. */
export const PY_GO_TYPE_MAP: readonly TypeMapRow[] = [
  { canonical: "null", source: "None", target: "nil" },
  { canonical: "undefined", source: "unsupported", target: "unsupported" },
  { canonical: "bool", source: "bool", target: "bool" },
  { canonical: "int", source: "int", target: "int64", targetIntRange: GO_INT64_RANGE },
  { canonical: "float", source: "float", target: "float64" },
  { canonical: "decimal", source: "decimal.Decimal", target: "string" },
  { canonical: "str", source: "str", target: "string" },
  { canonical: "bytes", source: "bytes", target: "[]byte" },
  { canonical: "datetime", source: "datetime.datetime", target: "time.Time" },
  { canonical: "list", source: "list[T]", target: "[]T" },
  { canonical: "set", source: "set[T]", target: "map[T]struct{}" },
  { canonical: "map", source: "dict[K, V]", target: "map[K]V" },
];

export const PY_GO_ERROR_MAP: readonly ErrorMapRow[] = [
  { source: "ValueError", target: "ErrValue" },
  { source: "TypeError", target: "ErrType" },
  { source: "KeyError", target: "ErrKey" },
  { source: "ZeroDivisionError", target: "panic ErrDivByZero" },
  { source: "timeout", target: "timeout" },
];

/** A fresh Python -> Go Adapter_Pair; toolchain paths are read now (TWINPORT_PYTHON, GO_BIN). */
export function pyGoPair(): AdapterPair {
  const errorMap = PY_GO_ERROR_MAP.map((r) => ({ ...r }));
  return {
    pair: PY_GO_PAIR,
    sourceLang: "python",
    targetLang: "go",
    source: () => createPythonSource(),
    target: () => createGoTargetAdapter({ errorMap }),
    typeMap: PY_GO_TYPE_MAP.map((r) => ({ ...r })),
    errorMap,
    toolchains: [pythonToolchain(), goToolchain()],
    scanner: pythonScanner,
  };
}
