// Error kinds matched by class hierarchy.
//
// The Error_Map names base error kinds ("ValueError" -> "ErrValue"). A source
// that throws a subclass ("IllegalMonthError", a ValueError) used to be an
// "unmapped error" that no port could ever match. Now the Differ looks the
// kind up in this order:
//
//   1. a row for exactly this kind (Unit rows first, then pair-wide rows);
//   2. the kind's ancestors as the harness reported them (`ObservedError.bases`,
//      nearest first: the Python runner sends the exception's MRO);
//   3. the ancestors in KNOWN_ERROR_PARENTS, for traces recorded before the
//      harness reported bases.
//
// The first ancestor with a row decides. Per-Unit overrides are Error_Map rows
// with a `unit` field (pair modules) or the run configuration's `errorMap`.

import type { ErrorMapRow } from "../adapters/types.js";

/**
 * Parent of well-known error classes of standard libraries (builtin
 * exceptions and common standard-library subclasses). Only used when a trace
 * carries no `bases`.
 */
export const KNOWN_ERROR_PARENTS: Readonly<Record<string, string>> = {
  // builtins
  ArithmeticError: "Exception",
  AssertionError: "Exception",
  AttributeError: "Exception",
  BufferError: "Exception",
  EOFError: "Exception",
  ImportError: "Exception",
  LookupError: "Exception",
  MemoryError: "Exception",
  NameError: "Exception",
  OSError: "Exception",
  ReferenceError: "Exception",
  RuntimeError: "Exception",
  StopIteration: "Exception",
  SyntaxError: "Exception",
  SystemError: "Exception",
  TypeError: "Exception",
  ValueError: "Exception",
  FloatingPointError: "ArithmeticError",
  OverflowError: "ArithmeticError",
  ZeroDivisionError: "ArithmeticError",
  ModuleNotFoundError: "ImportError",
  IndexError: "LookupError",
  KeyError: "LookupError",
  UnboundLocalError: "NameError",
  FileNotFoundError: "OSError",
  FileExistsError: "OSError",
  PermissionError: "OSError",
  TimeoutError: "OSError",
  NotImplementedError: "RuntimeError",
  RecursionError: "RuntimeError",
  UnicodeError: "ValueError",
  UnicodeDecodeError: "UnicodeError",
  UnicodeEncodeError: "UnicodeError",
  UnicodeTranslateError: "UnicodeError",
  // standard-library subclasses
  IllegalMonthError: "ValueError",
  IllegalWeekdayError: "ValueError",
  JSONDecodeError: "ValueError",
  InvalidOperation: "ArithmeticError",
  DivisionByZero: "ZeroDivisionError",
  DecimalException: "ArithmeticError",
  UnsupportedOperation: "OSError",
  "binascii.Error": "ValueError",
  "re.error": "Exception",
};

/** Ancestors of an error kind, nearest first: the reported bases, then the known chain of the kind and of each base. */
export function errorAncestors(kind: string, bases?: readonly string[]): string[] {
  const out: string[] = [];
  const add = (k: string): void => {
    if (k !== kind && !out.includes(k)) out.push(k);
  };
  for (const b of bases ?? []) add(b);
  const walk = (k: string): void => {
    let cur = KNOWN_ERROR_PARENTS[k];
    let guard = 0;
    while (cur !== undefined && guard++ < 16) {
      add(cur);
      cur = KNOWN_ERROR_PARENTS[cur];
    }
  };
  walk(kind);
  for (const b of bases ?? []) walk(b);
  return out;
}

/** Rows that apply to a Unit: its own rows first, then the pair-wide rows. */
export function errorRowsFor(rows: readonly ErrorMapRow[], unit: string | undefined, overrides: readonly ErrorMapRow[] = []): ErrorMapRow[] {
  const own = [...overrides.map((r) => ({ source: r.source, target: r.target, ...(unit === undefined ? {} : { unit }) })), ...rows.filter((r) => r.unit !== undefined && r.unit === unit)];
  return [...own, ...rows.filter((r) => r.unit === undefined)];
}

/** How a source error kind maps: the target kind and the kind whose row matched. */
export interface ErrorMatch {
  target: string;
  /** The source kind itself, or the ancestor whose row decided. */
  via: string;
}

/** The target kind for a source error kind, by exact row, then by hierarchy; undefined when nothing maps. */
export function matchErrorKind(rows: readonly ErrorMapRow[], kind: string, bases?: readonly string[]): ErrorMatch | undefined {
  const exact = rows.find((r) => r.source === kind);
  if (exact !== undefined) return { target: exact.target, via: kind };
  for (const a of errorAncestors(kind, bases)) {
    const row = rows.find((r) => r.source === a);
    if (row !== undefined) return { target: row.target, via: a };
  }
  return undefined;
}
