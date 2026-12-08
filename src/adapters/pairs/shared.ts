// Pieces shared by the four P0 Adapter_Pairs (task 13.1; Requirements 2.6, 9.1, 11.1;
// design "Type_Map and Error_Map for the four P0 pairs").
//
// Integer widths of the target types and the source scanners, wrapped to the
// engine's Scanner shape (Requirement 6.5). The Type_Map and Error_Map tables
// themselves live in each pair module, one table per pair, as the design lists them.

import type { Scanner } from "../../engine/refuse.js";
import { pythonCommand } from "../lang/python.js";
import { scanNodeUnit } from "../scan/node.js";
import { scanPythonUnit } from "../scan/python.js";
import type { NondeterminismSignal } from "../scan/signal.js";
import type { IntRange } from "../types.js";

/** Go `int64`: -2^63 .. 2^63-1. */
export const GO_INT64_RANGE: IntRange = { min: "-9223372036854775808", max: "9223372036854775807" };

/**
 * A TypeScript integer kept exact as `number`: -(2^53-1) .. 2^53-1. A port that
 * uses `bigint` for wider values still passes, because an integer outside the
 * range is a Divergence only when the target value differs (Requirement 8.8).
 */
export const TS_SAFE_INT_RANGE: IntRange = { min: "-9007199254740991", max: "9007199254740991" };

const toScanSignals = (signals: readonly NondeterminismSignal[]) =>
  signals.map((s) => ({ kind: s.kind, file: s.file, line: s.line, detail: s.source }));

/** Scanner for TypeScript and JavaScript source Units (static, never runs the code). */
export const nodeScanner: Scanner = (repoRoot, signature) => toScanSignals(scanNodeUnit(repoRoot, signature.unit));

/** Scanner for Python source Units; the interpreter is read when the scan runs (TWINPORT_PYTHON, else python/python3). */
export const pythonScanner: Scanner = async (repoRoot, signature) =>
  toScanSignals(await scanPythonUnit(repoRoot, signature.unit, { python: pythonCommand() }));
