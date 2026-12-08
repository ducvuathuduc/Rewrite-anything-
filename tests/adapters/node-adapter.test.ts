/**
 * Node adapter (task 12.1; Requirements 2.1, 3.3, 3.4).
 *
 * Tiny fixture projects written to a temp directory: a TypeScript source, a
 * JavaScript source typed with JSDoc, and TypeScript ports (one that builds,
 * one with a type error). Units run through the real harness/node/runner.mjs.
 */
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { spawnSync } from "node:child_process";
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  NodeSourceAdapter,
  NodeTargetAdapter,
  SignatureError,
  isTestPath,
  nodeToolchain,
  retag,
  tscToolchain,
} from "../../src/adapters/lang/node.js";
import type { CaseEnv } from "../../src/adapters/types.js";
import { type Canonical, float, int, str } from "../../src/engine/canonical.js";
import type { CanonicalType, UnitSignature } from "../../src/engine/types.js";

const ENV: CaseEnv = { instant: "2026-01-15T12:00:00.000Z", zone: "UTC", locale: "en-US", seed: 1, vars: {} };

let base: string;
let tsRoot: string;
let jsRoot: string;
let portOk: string;
let portBad: string;
let work: string;

function write(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, ...rel.split("/"));
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, "utf-8");
  }
}

/** Every file under `root` with its mtime, to prove a checkout is left unchanged. */
function snapshot(root: string): string[] {
  const out: string[] = [];
  const visit = (d: string): void => {
    for (const n of readdirSync(d).sort()) {
      const p = join(d, n);
      const st = statSync(p);
      if (st.isDirectory()) visit(p);
      else out.push(`${relative(root, p)}:${st.size}:${st.mtimeMs}`);
    }
  };
  visit(root);
  return out;
}

beforeAll(() => {
  base = mkdtempSync(join(tmpdir(), "twinport-node-adapter-"));
  tsRoot = join(base, "ts-src");
  jsRoot = join(base, "js-src");
  portOk = join(base, "port-ok");
  portBad = join(base, "port-bad");
  work = join(base, "work");

  write(tsRoot, {
    "src/util.ts": "export const twice = (n: number): number => n * 2;\n",
    "src/math.ts": [
      'import { twice } from "./util.js";',
      "export function add(a: number, b: number): number { return a + b; }",
      "export function half(n: bigint): bigint { return n / 2n; }",
      'export function greet(name: string, loud?: boolean): string { console.log("hi " + name); return loud ? name.toUpperCase() : name; }',
      "export async function later(x: number): Promise<number> { return twice(x); }",
      'export function boom(s: string): never { throw new RangeError("bad " + s); }',
      "export const scale = (xs: number[], k: number): number[] => xs.map((x) => x * k);",
      "function hidden(): number { return 1; }",
      "export const VERSION = 3;",
      "export function bag(o: { a: number }): number { return o.a + hidden(); }",
      "",
    ].join("\n"),
    "src/index.ts": 'export { add } from "./math.js";\n',
    "test/math.test.ts": [
      'import { add, greet as hello } from "../src/math.js";',
      "const x = 4;",
      "add(1, 2);",
      "add(0.5, -3);",
      "add(x, 1);",
      'hello("an");',
      'hello("bo", true);',
      "",
    ].join("\n"),
    "src/__tests__/m.spec.ts": [
      'import * as m from "../math";',
      "m.add(2, 2);",
      "m.add(...[1, 2]);",
      "m.scale([1, 2.5], 2);",
      "",
    ].join("\n"),
  });

  write(jsRoot, {
    "lib/calc.js": [
      "/**",
      " * @param {number[]} xs",
      " * @returns {number}",
      " */",
      "export function sum(xs) { return xs.reduce((a, b) => a + b, 0); }",
      "/**",
      " * @param {string} s",
      " * @returns {Map<string, number>}",
      " */",
      "export function counts(s) { const m = new Map(); for (const c of s) m.set(c, (m.get(c) ?? 0) + 1); return m; }",
      "export function noDoc(x) { return x; }",
      "",
    ].join("\n"),
    "__tests__/calc.test.js": [
      'import { sum, counts } from "../lib/calc.js";',
      "sum([1, 2.5]);",
      "sum(new Set([1]));",
      'counts("aab");',
      "counts(String(1));",
      "",
    ].join("\n"),
  });

  write(portOk, {
    "math.ts": [
      "export function add(a: number, b: number): number { return a + b; }",
      "export function half(n: bigint): bigint { return n / 2n; }",
      "",
    ].join("\n"),
  });
  write(portBad, { "math.ts": 'export function add(a: number, b: number): number { const s: number = "x"; return a + b + s; }\n' });
});

afterAll(() => {
  rmSync(base, { recursive: true, force: true });
});

const sigOf = (file: string, symbol: string, params: Array<[string, CanonicalType]>, returns: CanonicalType): UnitSignature => ({
  unit: { file, symbol },
  params: params.map(([name, type]) => ({ name, type })),
  returns,
});

describe("TypeScript source", () => {
  it("discovers exported functions declared in each file, skipping tests, constants and re-exports", async () => {
    const a = new NodeSourceAdapter();
    const units = await a.discoverUnits(tsRoot);
    expect(units).toEqual([
      { file: "src/math.ts", symbol: "add" },
      { file: "src/math.ts", symbol: "bag" },
      { file: "src/math.ts", symbol: "boom" },
      { file: "src/math.ts", symbol: "greet" },
      { file: "src/math.ts", symbol: "half" },
      { file: "src/math.ts", symbol: "later" },
      { file: "src/math.ts", symbol: "scale" },
      { file: "src/util.ts", symbol: "twice" },
    ]);
  });

  it("reads signatures with the compiler API", async () => {
    const a = new NodeSourceAdapter();
    expect(await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "add" })).toEqual(
      sigOf("src/math.ts", "add", [["a", { t: "float" }], ["b", { t: "float" }]], { t: "float" }),
    );
    expect((await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "half" })).returns).toEqual({ t: "int" });
    const greet = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "greet" });
    expect(greet.params[1]).toEqual({ name: "loud", type: { t: "union", of: [{ t: "undefined" }, { t: "bool" }] } });
    expect((await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "later" })).returns).toEqual({ t: "float" });
    expect((await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "scale" })).params[0].type).toEqual({ t: "list", of: { t: "float" } });
    await expect(a.readSignature(tsRoot, { file: "src/math.ts", symbol: "bag" })).rejects.toThrow(SignatureError);
    await expect(a.readSignature(tsRoot, { file: "src/math.ts", symbol: "nope" })).rejects.toThrow(/exports no function nope/);
  });

  it("harvests all-literal calls from test files and counts the rest as skipped", async () => {
    const a = new NodeSourceAdapter();
    const add = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "add" });
    const r = await a.harvestRealInputs(tsRoot, add);
    // src/__tests__/m.spec.ts sorts before test/math.test.ts.
    expect(r.cases.map((c) => c.args)).toEqual([
      [float(2), float(2)],
      [float(1), float(2)],
      [float(0.5), float(-3)],
    ]);
    expect(r.cases.every((c) => c.origin === "real")).toBe(true);
    expect(r.skipped).toBe(2);

    const greet = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "greet" });
    const g = await a.harvestRealInputs(tsRoot, greet);
    expect(g.cases.map((c) => c.args)).toEqual([
      [str("an"), { t: "undefined" }],
      [str("bo"), { t: "bool", v: true }],
    ]);
    expect(g.skipped).toBe(0);
  });

  it("runs Cases through the Node runner, retags numbers and leaves the checkout unchanged", async () => {
    const a = new NodeSourceAdapter({ workDir: work });
    const before = snapshot(tsRoot);
    try {
      const add = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "add" });
      expect(await a.runCase(tsRoot, add, { origin: "real", args: [float(1), float(2)] }, ENV)).toEqual({
        kind: "return",
        value: float(3),
        stdout: "",
        mutated: [],
      });
      const half = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "half" });
      expect(await a.runCase(tsRoot, half, { origin: "generated", args: [int(5)] }, ENV)).toMatchObject({ kind: "return", value: int(2) });
      const greet = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "greet" });
      expect(await a.runCase(tsRoot, greet, { origin: "real", args: [str("an"), { t: "bool", v: true }] }, ENV)).toEqual({
        kind: "return",
        value: str("AN"),
        stdout: "hi an\n",
        mutated: [],
      });
      const later = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "later" });
      expect(await a.runCase(tsRoot, later, { origin: "generated", args: [float(4)] }, ENV)).toMatchObject({ kind: "return", value: float(8) });
      const boom = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "boom" });
      expect(await a.runCase(tsRoot, boom, { origin: "generated", args: [str("z")] }, ENV)).toMatchObject({
        kind: "throw",
        error: { kind: "RangeError", message: "bad z" },
      });
      const scale = await a.readSignature(tsRoot, { file: "src/math.ts", symbol: "scale" });
      expect(await a.runCase(tsRoot, scale, { origin: "real", args: [{ t: "list", v: [float(1), float(2.5)] }, float(2)] }, ENV)).toMatchObject({
        kind: "return",
        value: { t: "list", v: [float(2), float(5)] },
      });
    } finally {
      a.dispose();
    }
    expect(snapshot(tsRoot)).toEqual(before);
  });
});

describe("JavaScript source with JSDoc", () => {
  it("reads JSDoc types, harvests literal calls and runs a Case", async () => {
    const a = new NodeSourceAdapter({ workDir: work });
    try {
      expect(await a.discoverUnits(jsRoot)).toEqual([
        { file: "lib/calc.js", symbol: "counts" },
        { file: "lib/calc.js", symbol: "noDoc" },
        { file: "lib/calc.js", symbol: "sum" },
      ]);
      const sum = await a.readSignature(jsRoot, { file: "lib/calc.js", symbol: "sum" });
      expect(sum).toEqual(sigOf("lib/calc.js", "sum", [["xs", { t: "list", of: { t: "float" } }]], { t: "float" }));
      const counts = await a.readSignature(jsRoot, { file: "lib/calc.js", symbol: "counts" });
      expect(counts.returns).toEqual({ t: "map", key: { t: "str" }, value: { t: "float" } });
      await expect(a.readSignature(jsRoot, { file: "lib/calc.js", symbol: "noDoc" })).rejects.toThrow(/JSDoc/);

      const h = await a.harvestRealInputs(jsRoot, sum);
      expect(h.cases.map((c) => c.args)).toEqual([[{ t: "list", v: [float(1), float(2.5)] }], [{ t: "set", v: [float(1)] }]]);
      expect(h.skipped).toBe(0);
      const hc = await a.harvestRealInputs(jsRoot, counts);
      expect(hc.cases.map((c) => c.args)).toEqual([[str("aab")]]);
      expect(hc.skipped).toBe(1);

      expect(await a.runCase(jsRoot, sum, h.cases[0], ENV)).toMatchObject({ kind: "return", value: float(3.5) });
      expect(await a.runCase(jsRoot, counts, hc.cases[0], ENV)).toMatchObject({
        kind: "return",
        value: { t: "map", v: [[str("a"), float(2)], [str("b"), float(1)]] },
      });
    } finally {
      a.dispose();
    }
  });
});

describe("TypeScript target", () => {
  const addSig = sigOf("src/math.ts", "add", [["a", { t: "float" }], ["b", { t: "float" }]], { t: "float" });

  it("builds a port with tsc --noEmit and runs Cases against it", async () => {
    const t = new NodeTargetAdapter({ workDir: work });
    try {
      const b = await t.build(portOk);
      expect(b.exitCode, b.output).toBe(0);
      expect(await t.runCase(portOk, addSig, { origin: "real", args: [float(1), float(2)] }, ENV)).toMatchObject({ kind: "return", value: float(3) });
      // A Python int parameter typed int in the signature stays int.
      const halfSig = sigOf("src/math.py", "half", [["n", { t: "int" }]], { t: "int" });
      expect(await t.runCase(portOk, halfSig, { origin: "generated", args: [int(9)] }, ENV)).toMatchObject({ kind: "return", value: int(4) });
    } finally {
      t.dispose();
    }
  });

  it("reports a failing build with the tsc diagnostics", async () => {
    const t = new NodeTargetAdapter({ workDir: work });
    const b = await t.build(portBad);
    expect(b.exitCode).not.toBe(0);
    expect(b.output).toMatch(/TS2322/);
  });

  it("names a missing port file", async () => {
    const t = new NodeTargetAdapter({ workDir: work });
    const empty = join(base, "port-empty");
    mkdirSync(empty, { recursive: true });
    expect(await t.runCase(empty, addSig, { origin: "real", args: [float(1), float(2)] }, ENV)).toMatchObject({ kind: "missing" });
  });
});

describe("toolchains and helpers", () => {
  it("declares node and tsc as absolute executables that answer a version query without a shell", () => {
    for (const tc of [nodeToolchain("source"), tscToolchain("target")]) {
      expect(tc.versionQuery.command).toBe(process.execPath);
      const r = spawnSync(tc.versionQuery.command, tc.versionQuery.args, { shell: false, encoding: "utf-8" });
      expect(r.status, tc.name).toBe(0);
      expect(r.stdout).toMatch(/\d+\.\d+\.\d+/);
    }
  });

  it("classifies test paths", () => {
    expect(["a.test.ts", "x/a.spec.js", "test/a.ts", "src/__tests__/b.js", "fn/test.ts", "tests/c.mjs"].every(isTestPath)).toBe(true);
    expect(["src/a.ts", "src/testing.ts", "contest/a.ts"].some(isTestPath)).toBe(false);
  });

  it("retags int as float where only float is declared, at any depth", () => {
    fc.assert(
      fc.property(fc.maxSafeInteger(), (n) => {
        const v: Canonical = { t: "list", v: [int(n)] };
        expect(retag(v, { t: "list", of: { t: "float" } })).toEqual({ t: "list", v: [float(n)] });
        // Declared int, or both, leaves the value alone.
        expect(retag(int(n), { t: "int" })).toEqual(int(n));
        expect(retag(int(n), { t: "union", of: [{ t: "int" }, { t: "float" }] })).toEqual(int(n));
        // An integral float where only int is declared becomes int.
        expect(retag(float(n), { t: "int" })).toEqual(int(n));
      }),
    );
    expect(retag(float(0.5), { t: "int" })).toEqual(float(0.5));
    expect(retag(float(NaN), { t: "int" })).toEqual(float(NaN));
  });
});
