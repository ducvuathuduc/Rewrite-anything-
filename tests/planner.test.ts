import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { plan, scanFunctionDirs } from "../src/planner/index.js";

const MINI_SRC = fileURLToPath(new URL("./fixtures/mini-src", import.meta.url));
const REAL_SRC = fileURLToPath(new URL("../vendor/date-fns/pkgs/core/src", import.meta.url));

describe("planner (AST dep graph)", () => {
  it("parses a fixture module: deps, callers, line counts", () => {
    const p = plan(MINI_SRC, "test/mini", "testsha");
    expect(p.functions.map((f) => f.name)).toEqual(["alpha", "beta", "gamma"]);
    const alpha = p.functions.find((f) => f.name === "alpha")!;
    const beta = p.functions.find((f) => f.name === "beta")!;
    const gamma = p.functions.find((f) => f.name === "gamma")!;
    expect(alpha.internalDeps).toEqual([]);
    expect(alpha.callers).toEqual(["beta", "gamma"]);
    expect(beta.internalDeps).toEqual(["alpha"]);
    expect(gamma.internalDeps).toEqual(["alpha", "beta"]);
    expect(gamma.externalDeps).toEqual(["lodash"]);
    expect(alpha.sourceLines).toBeGreaterThan(0);
    expect(alpha.testLines).toBeGreaterThan(0);
    // Difficulty is never guessed by the planner.
    expect(p.functions.every((f) => f.difficulty === "pending")).toBe(true);
    expect(p.ambiguous).toEqual([]);
  });

  it("orders pure-logic before dependency-heavy", () => {
    const p = plan(MINI_SRC, "test/mini", "testsha");
    expect(p.order).toEqual(["alpha", "beta", "gamma"]);
  });

  it("real date-fns checkout: function count and demo-case facts", () => {
    const dirs = scanFunctionDirs(REAL_SRC);
    // 248 function directories with index.ts under pkgs/core/src.
    // The Dec 3 "253" counted all 250 top-level entries (incl. _lib and
    // tp containers) plus the 3 top-level files — corrected here on the
    // pinned commit.
    expect(dirs.length).toBe(248);
    const p = plan(REAL_SRC, "date-fns/date-fns", "testsha");
    const byName = new Map(p.functions.map((f) => [f.name, f]));

    const isValid = byName.get("isValid")!;
    expect(isValid.sourceLines).toBe(37);
    expect(isValid.testLines).toBe(24);
    expect(isValid.internalDeps).toEqual(["isDate", "toDate"]);

    const format = byName.get("format")!;
    expect(format.sourceLines).toBe(452);
    expect(format.testLines).toBe(1022);
    expect(format.internalDeps.length).toBeGreaterThan(5);
    expect(format.internalDeps.some((d) => d.startsWith("_lib/"))).toBe(true);

    const parse = byName.get("parse")!;
    expect(parse.sourceLines).toBe(536);
    expect(parse.testLines).toBe(2554);

    // isValid (0 internal deps) precedes format (many deps) in the order.
    expect(p.order.indexOf("isValid")).toBeLessThan(p.order.indexOf("format"));
    // Every function starts pending — classification is SIE's job.
    expect(p.functions.every((f) => f.difficulty === "pending")).toBe(true);
  });
});
