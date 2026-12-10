// Error kinds matched by class hierarchy (src/engine/error-hierarchy.ts) through the Differ.

import { describe, expect, it } from "vitest";
import { PY_GO_ERROR_MAP } from "../../src/adapters/pairs/py-go.js";
import { int } from "../../src/engine/canonical.js";
import { compareCase, differOptions } from "../../src/engine/differ.js";
import { errorAncestors, errorRowsFor, matchErrorKind } from "../../src/engine/error-hierarchy.js";
import { createSecretTest } from "../../src/engine/pinned-env.js";
import { loadRunConfig } from "../../src/engine/run-config.js";
import type { Observation, ObservationView } from "../../src/engine/types.js";

const UNIT = "calendar.py#monthrange";
const throwObs = (kind: string, bases?: string[]): Observation => ({ kind: "throw", error: { kind, ...(bases === undefined ? {} : { bases }), message: "bad month number 0; must be 1-12" }, stdout: "", mutated: [] });
const goThrow = (kind: string): ObservationView => ({ kind: "throw", error: { kind, message: "x" }, stdout: "", mutated: [] });
const config = (raw: unknown = undefined) =>
  loadRunConfig(raw, { support: [{ adapter: "a", zones: ["UTC"], locales: ["en-US"] }], secret: createSecretTest([]), units: [UNIT] });
const pair = { typeMap: [], errorMap: PY_GO_ERROR_MAP.map((r) => ({ ...r })) };
const cmp = (source: Observation, target: ObservationView, raw?: unknown) =>
  compareCase({ case: [int(2004n), int(0n)], origin: "real", zone: "UTC", locale: "en-US", source, target }, differOptions(pair, config(raw), UNIT));

describe("error hierarchy", () => {
  it("maps a subclass to its nearest mapped ancestor (IllegalMonthError -> ValueError -> ErrValue)", () => {
    expect(matchErrorKind(PY_GO_ERROR_MAP, "IllegalMonthError")).toEqual({ target: "ErrValue", via: "ValueError" });
    expect(matchErrorKind(PY_GO_ERROR_MAP, "MyCustomError", ["ValueError", "Exception"])).toEqual({ target: "ErrValue", via: "ValueError" });
    expect(matchErrorKind(PY_GO_ERROR_MAP, "ValueError")).toEqual({ target: "ErrValue", via: "ValueError" });
    expect(matchErrorKind(PY_GO_ERROR_MAP, "OverflowError")).toBeUndefined();
    expect(errorAncestors("UnicodeDecodeError")).toEqual(["UnicodeError", "ValueError", "Exception"]);
  });

  it("no longer reports an unmapped error when the port returns the ancestor's sentinel", () => {
    expect(cmp(throwObs("IllegalMonthError"), goThrow("ErrValue"))).toBeUndefined();
    expect(cmp(throwObs("IllegalMonthError", ["ValueError", "Exception"]), goThrow("ErrValue"))).toBeUndefined();
    expect(cmp(throwObs("IllegalMonthError"), goThrow("ErrType"))?.kind).toBe("error kind");
    expect(cmp(throwObs("OverflowError"), goThrow("ErrValue"))?.kind).toBe("unmapped error");
  });

  it("lets a per-Unit row override the hierarchy (run configuration and pair rows)", () => {
    const raw = { errorMap: { [UNIT]: [{ source: "IllegalMonthError", target: "ErrMonth" }] } };
    expect(cmp(throwObs("IllegalMonthError"), goThrow("ErrMonth"), raw)).toBeUndefined();
    expect(cmp(throwObs("IllegalMonthError"), goThrow("ErrValue"), raw)?.kind).toBe("error kind");
    const rows = errorRowsFor([...PY_GO_ERROR_MAP, { source: "OverflowError", target: "ErrRange", unit: UNIT }, { source: "OverflowError", target: "ErrOther", unit: "other#f" }], UNIT);
    expect(matchErrorKind(rows, "OverflowError")?.target).toBe("ErrRange");
    expect(rows.some((r) => r.target === "ErrOther")).toBe(false);
  });

  it("keeps exact matching when the hierarchy is off (scorer v2)", () => {
    const opts = { ...differOptions(pair, config(), UNIT), errorHierarchy: false };
    const d = compareCase({ case: [int(1n)], origin: "real", zone: "UTC", locale: "en-US", source: throwObs("IllegalMonthError"), target: goThrow("ErrValue") }, opts);
    expect(d?.kind).toBe("unmapped error");
  });
});
