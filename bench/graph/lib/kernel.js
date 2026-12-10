// Runs INSIDE a fresh vm context (one per mutant x arm). Host provides:
//   __host.factory(file) -> function(exports, require, module) compiled in this context
//   __host.resolve(fromFile, spec) -> file key | "__vitest__"
// Pinned env mirrors Twinport's Node preamble: fixed clock, seeded Math.random.
// Value encode/decode mirrors harness/node/runner.mjs (Canonical_Value wire form).
"use strict";
(function () {
  const g = globalThis;
  const RealDate = g.Date;
  const PINNED_NOW = 1768478400000; // 2026-01-15T12:00:00Z = Twinport default instant "Thu 2026-01-15 7:00 PM (UTC+07:00)"
  let fakeNow;
  class PinnedDate extends RealDate {
    constructor(...a) {
      if (a.length === 0) super(fakeNow ?? PINNED_NOW);
      else super(...a);
    }
    static now() { return fakeNow ?? PINNED_NOW; }
  }
  g.Date = PinnedDate;
  let seed = 1 >>> 0;
  Math.random = function () { // mulberry32(1), as Twinport's preamble
    seed = (seed + 0x6d2b79f5) >>> 0;
    let t = seed;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  // ---------------- module system ----------------
  const cache = new Map();
  function load(file) {
    if (file === "__vitest__") return vitest;
    if (cache.has(file)) return cache.get(file).exports;
    const module = { exports: {} };
    cache.set(file, module);
    const factory = __host.factory(file);
    factory(module.exports, (spec) => load(__host.resolve(file, spec)), module);
    return module.exports;
  }

  // ---------------- vitest shim (subset) ----------------
  const tests = [];
  const stack = [];
  const hooks = { before: [], after: [] };
  function fullName(n) { return [...stack, n].join(" > "); }
  function describe(name, fn) { stack.push(String(name)); try { fn(); } finally { stack.pop(); } }
  describe.skip = () => {}; describe.only = describe; describe.each = (rows) => (name, fn) => rows.forEach((r) => describe(name, () => fn(...[].concat(r))));
  function it(name, fn) { tests.push({ name: fullName(String(name)), fn, before: [...hooks.before], after: [...hooks.after] }); }
  it.skip = () => {}; it.only = it; it.todo = () => {}; it.each = (rows) => (name, fn) => rows.forEach((r, i) => it(`${name} #${i}`, () => fn(...[].concat(r))));
  const beforeEach = (f) => hooks.before.push(f);
  const afterEach = (f) => hooks.after.push(f);
  class AssertionError extends Error {}
  const isObj = (x) => x !== null && typeof x === "object";
  function deepEq(a, b, strict) {
    if (Object.is(a, b)) return true;
    if (typeof a === "number" && typeof b === "number") return false;
    if (a instanceof RealDate && b instanceof RealDate) return Object.is(a.getTime(), b.getTime()) || (isNaN(a.getTime()) && isNaN(b.getTime()));
    if (!isObj(a) || !isObj(b)) return false;
    if (strict && Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
    if (Array.isArray(a) !== Array.isArray(b)) return false;
    if (a instanceof RealDate || b instanceof RealDate) return false;
    if (a instanceof Map && b instanceof Map) return a.size === b.size && [...a].every(([k, v]) => b.has(k) && deepEq(v, b.get(k), strict));
    if (a instanceof Set && b instanceof Set) return a.size === b.size && [...a].every((v) => b.has(v));
    const ka = Object.keys(a).filter((k) => strict || a[k] !== undefined), kb = Object.keys(b).filter((k) => strict || b[k] !== undefined);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEq(a[k], b[k], strict));
  }
  function matchObj(a, b) {
    if (!isObj(b) || b instanceof RealDate) return deepEq(a, b, false);
    if (!isObj(a)) return false;
    return Object.keys(b).every((k) => matchObj(a[k], b[k]));
  }
  function thrown(fn) { try { fn(); } catch (e) { return { e }; } return undefined; }
  function errMatches(r, exp) {
    if (exp === undefined) return true;
    const e = r.e;
    if (typeof exp === "function") return e instanceof exp;
    if (typeof exp === "string") return String(e && e.message).includes(exp);
    if (exp instanceof RegExp) return exp.test(String(e && e.message));
    if (isObj(exp)) return e && e.message === exp.message;
    return false;
  }
  function expect(actual) {
    const make = (neg) => {
      const check = (ok, what) => { if (ok === neg) throw new AssertionError(`expected ${neg ? "not " : ""}${what}`); };
      const m = {
        toBe: (x) => check(Object.is(actual, x), "toBe"),
        toEqual: (x) => check(deepEq(actual, x, false), "toEqual"),
        toStrictEqual: (x) => check(deepEq(actual, x, true), "toStrictEqual"),
        toBeNaN: () => check(Number.isNaN(actual), "NaN"),
        toBeTruthy: () => check(!!actual, "truthy"),
        toBeFalsy: () => check(!actual, "falsy"),
        toBeNull: () => check(actual === null, "null"),
        toBeUndefined: () => check(actual === undefined, "undefined"),
        toBeDefined: () => check(actual !== undefined, "defined"),
        toBeInstanceOf: (c) => check(actual instanceof c, "instanceOf"),
        toBeGreaterThan: (x) => check(actual > x, ">"),
        toBeGreaterThanOrEqual: (x) => check(actual >= x, ">="),
        toBeLessThan: (x) => check(actual < x, "<"),
        toBeLessThanOrEqual: (x) => check(actual <= x, "<="),
        toBeCloseTo: (x, d = 2) => check(Math.abs(actual - x) < Math.pow(10, -d) / 2, "closeTo"),
        toContain: (x) => check(actual != null && actual.includes(x), "contain"),
        toHaveLength: (n) => check(actual != null && actual.length === n, "length"),
        toMatch: (r) => check(typeof r === "string" ? String(actual).includes(r) : r.test(String(actual)), "match"),
        toMatchObject: (x) => check(matchObj(actual, x), "matchObject"),
        toHaveProperty: (k, v) => check(actual != null && k in Object(actual) && (v === undefined || deepEq(actual[k], v, false)), "property"),
        toThrow: (x) => { const r = thrown(actual); check(!!r && errMatches(r, x), "toThrow"); },
        toThrowError: (x) => { const r = thrown(actual); check(!!r && errMatches(r, x), "toThrowError"); },
      };
      return m;
    };
    const pos = make(false);
    pos.not = make(true);
    return pos;
  }
  expect.soft = expect;
  expect.assertions = () => {};
  const vi = {
    useFakeTimers: (o) => { fakeNow = o && o.now !== undefined ? +new RealDate(o.now) : (fakeNow ?? PINNED_NOW); },
    setSystemTime: (d) => { fakeNow = +new RealDate(d); },
    useRealTimers: () => { fakeNow = undefined; },
    fn: (impl) => { const f = (...a) => { f.mock.calls.push(a); return impl ? impl(...a) : undefined; }; f.mock = { calls: [] }; return f; },
  };
  const vitest = { describe, it, test: it, expect, beforeEach, afterEach, beforeAll: (f) => f(), afterAll: () => {}, vi, assertType: () => {} };

  // ---------------- Canonical values (harness/node/runner.mjs semantics) ----------------
  class NoForm extends Error {}
  function decodeFloat(v) { return v === "nan" ? NaN : v === "inf" ? Infinity : v === "-inf" ? -Infinity : Number(v); }
  function decode(c) {
    switch (c.t) {
      case "null": return null;
      case "undefined": return undefined;
      case "bool": return c.v;
      case "int": { const b = BigInt(c.v); return b >= -9007199254740991n && b <= 9007199254740991n ? Number(b) : b; }
      case "float": return decodeFloat(c.v);
      case "str": case "decimal": return c.v;
      case "list": return c.v.map(decode);
      case "set": return new Set(c.v.map(decode));
      case "map": return new Map(c.v.map(([k, x]) => [decode(k), decode(x)]));
      case "datetime": return new g.Date(Number(BigInt(c.v.ms)));
      default: throw new NoForm("tag " + c.t);
    }
  }
  function floatText(n) { return Number.isNaN(n) ? "nan" : n === Infinity ? "inf" : n === -Infinity ? "-inf" : Object.is(n, -0) ? "-0" : String(n).replace("e+", "e"); }
  function encode(v, d = 1) {
    if (d > 32) throw new NoForm("depth");
    if (v === null) return { t: "null" };
    switch (typeof v) {
      case "undefined": return { t: "undefined" };
      case "boolean": return { t: "bool", v };
      case "bigint": return { t: "int", v: v.toString() };
      case "number": return Number.isSafeInteger(v) && !Object.is(v, -0) ? { t: "int", v: String(v) } : { t: "float", v: floatText(v) };
      case "string": return { t: "str", v };
      case "object": break;
      default: throw new NoForm(typeof v);
    }
    if (Array.isArray(v)) return { t: "list", v: v.map((m) => encode(m, d + 1)) };
    if (v instanceof Set) return { t: "set", v: [...v].map((m) => encode(m, d + 1)) };
    if (v instanceof Map) return { t: "map", v: [...v].map(([k, x]) => [encode(k, d + 1), encode(x, d + 1)]) };
    if (v instanceof RealDate) { const ms = v.getTime(); if (Number.isNaN(ms)) throw new NoForm("invalid Date"); return { t: "datetime", v: { ms: String(ms) } }; }
    throw new NoForm((v.constructor && v.constructor.name) || "object");
  }
  function errorKind(e) {
    if (e !== null && typeof e === "object" && typeof e.message === "string") {
      const ctor = typeof e.constructor?.name === "string" ? e.constructor.name : "";
      const name = typeof e.name === "string" && e.name !== "" ? e.name : "Error";
      return name === "Error" && ctor !== "" && ctor !== "Object" ? ctor : name;
    }
    return "NonError";
  }

  // ---------------- tasks ----------------
  g.__runTests = function (testFile) {
    load(testFile);
    const out = [];
    for (const t of tests) {
      let ok = true, err = "";
      try {
        for (const h of t.before) h();
        const r = t.fn();
        if (r && typeof r.then === "function") { ok = false; err = "async test (not supported by shim)"; }
        for (const h of t.after) h();
      } catch (e) { ok = false; err = String((e && e.message) || e).slice(0, 120); }
      fakeNow = undefined;
      out.push({ name: t.name, ok, err });
    }
    return JSON.stringify(out);
  };
  g.__runCases = function (unitFile, symbol, casesJson) {
    const mod = load(unitFile);
    const fn = symbol === "default" ? mod.default : mod[symbol];
    if (typeof fn !== "function") throw new Error(`${unitFile}#${symbol} is not a function`);
    const cases = JSON.parse(casesJson);
    const out = [];
    for (const args of cases) {
      let obs;
      try {
        const a = args.map(decode);
        let r;
        try { r = fn(...a); } catch (e) { obs = { kind: "throw", error: errorKind(e) }; }
        if (!obs) {
          try { obs = { kind: "return", value: encode(r) }; } catch (e) { obs = { kind: "unrecordable", why: String(e.message) }; }
        }
      } catch (e) { obs = { kind: "unbuildable", why: String(e.message) }; }
      out.push(obs);
    }
    return JSON.stringify(out);
  };
})();
