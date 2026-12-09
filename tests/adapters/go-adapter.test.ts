// Task 12.3 (Requirements 2.1, 5.9): the Go Target_Adapter renders the runner
// template around a port, builds it once, runs Cases through the binary, and
// reports a failed build with its exit code and last 50 lines.

import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  BUILD_LOG_LINES,
  GO_INSTALL_HINT,
  createGoTargetAdapter,
  goToolchain,
  maxGoVersion,
  renderRunnerTemplate,
  resolveGoSymbol,
  runnerFields,
  scanGoFile,
  scanGoPort,
} from "../../src/adapters/lang/go.js";
import type { CaseEnv, ErrorMapRow } from "../../src/adapters/types.js";
import type { Canonical } from "../../src/engine/canonical.js";
import type { CanonicalType, ObservationView, UnitSignature } from "../../src/engine/types.js";
import { findGo, requireToolchain } from "../helpers/toolchains.js";

const fixtures = join(__dirname, "..", "fixtures", "adapters", "go");
const correct = join(fixtures, "correct");
const broken = join(fixtures, "broken");

const INSTANT = "2026-03-01T05:30:00.000Z";
const env: CaseEnv = { instant: INSTANT, zone: "Asia/Ho_Chi_Minh", locale: "vi-VN", seed: 7, vars: {} };
const errorMap: ErrorMapRow[] = [
  { source: "RangeError", target: "ErrDivZero" },
  { source: "TypeError", target: "panic ErrMissing" },
  { source: "timeout", target: "timeout" },
];

const int = (v: string | number): Canonical => ({ t: "int", v: String(v) });
const str = (v: string): Canonical => ({ t: "str", v });
const ANY: CanonicalType = { t: "str" };

function sig(symbol: string, arity: number): UnitSignature {
  return { unit: { file: "src/units.ts", symbol }, params: Array.from({ length: arity }, (_, i) => ({ name: `p${i}`, type: ANY })), returns: ANY };
}

const returns = (value: Canonical, stdout = ""): ObservationView => ({ kind: "return", value, stdout, mutated: [] });

function snapshot(dir: string): string[] {
  return readdirSync(dir)
    .sort()
    .map((f) => `${f}:${statSync(join(dir, f)).mtimeMs}`);
}

// ---------------------------------------------------------------------------

describe("scanning a Go port", () => {
  it("finds exported non-generic functions and top-level variables, ignoring literals and methods", () => {
    const scan = scanGoPort(correct);
    expect(scan.modulePath).toBe("example.com/tinyport");
    expect(scan.packageName).toBe("tinyport");
    expect([...scan.functions.keys()]).toEqual(["Add", "Divide", "IsValid", "Stamp", "Greet", "Sum", "Scale"]);
    expect(scan.functions.get("Add")).toBe("tinyport.go");
    expect([...scan.vars]).toEqual(expect.arrayContaining(["ErrDivZero", "ErrUnmapped", "Now", "Locale"]));
  });

  it("reads var blocks and multi-name declarations", () => {
    const scan = scanGoFile('package p\nvar A, B = 1, 2\nvar (\n\tC = map[string]int{"x": 1}\n\tD, E int\n)\nfunc F() { var inner = 1; _ = inner }\n');
    expect(scan.vars).toEqual(["A", "B", "C", "D", "E"]);
    expect(scan.functions).toEqual(["F"]);
  });

  it("refuses a directory that is not a Go module", () => {
    expect(() => scanGoPort(fixtures)).toThrow(/go\.mod not found/);
  });
});

describe("rendering the runner template", () => {
  it("fills every field from the port and the Error_Map", () => {
    const fields = runnerFields(scanGoPort(correct), errorMap);
    expect(fields.UnitImport).toBe('tpport "example.com/tinyport"');
    expect(fields.Units).toContain('"Add": tpport.Add,');
    expect(fields.Units).not.toContain("Max");
    // ErrMissing is in the Error_Map but not declared; ErrUnmapped is declared but not mapped.
    expect(fields.ErrorSentinels).toBe('{"ErrDivZero", tpport.ErrDivZero},');
    expect(fields.PinHook).toBe("tpport.Now = pinned.Now\n\ttpport.Locale = pinned.Locale");
    expect(renderRunnerTemplate("a {{.X}} b", { X: "1" })).toBe("a 1 b");
    expect(() => renderRunnerTemplate("{{.Y}}", {})).toThrow(/field Y not given/);
  });

  it("maps source symbols to Go names and picks the higher go version", () => {
    const fns = ["Add", "IsValid", "Stamp"];
    expect(resolveGoSymbol("isValid", fns)).toBe("IsValid");
    expect(resolveGoSymbol("is_valid", fns)).toBe("IsValid");
    expect(resolveGoSymbol("Box.add", fns)).toBe("Add");
    expect(resolveGoSymbol("nope", fns)).toBeUndefined();
    expect(maxGoVersion("1.23", "1.24.1")).toBe("1.24.1");
    expect(maxGoVersion("1.23.0", "1.9")).toBe("1.23.0");
  });

  it("declares the go toolchain with its install hint", () => {
    expect(goToolchain("/opt/go/bin/go")).toEqual({
      adapter: "target",
      name: "go",
      versionQuery: { command: "/opt/go/bin/go", args: ["version"] },
      installHint: GO_INSTALL_HINT,
      envVars: ["SYSTEMROOT"],
    });
  });
});

// ---------------------------------------------------------------------------

describe("Go Target_Adapter against a built port", () => {
  const adapter = createGoTargetAdapter({ errorMap, goBin: "go", keyValues: () => [] });
  let before: string[] = [];
  requireToolchain(() => {
    // A missing Go fails every check here with the toolchain name (Requirement 11.7).
    findGo();
  });
  afterAll(() => adapter.dispose());

  it("builds the correct port without writing into it", async () => {
    const real = createGoTargetAdapter({ errorMap, goBin: findGo(), keyValues: () => [] });
    before = snapshot(correct);
    const r = await real.build(correct);
    expect(r.exitCode, r.output).toBe(0);
    expect(snapshot(correct)).toEqual(before);

    expect(await real.runCase(correct, sig("add", 2), { origin: "generated", seed: 1, args: [int(2), int(3)] }, env)).toEqual(returns(int(5)));
    expect(await real.runCase(correct, sig("isValid", 1), { origin: "real", args: [int(-1)] }, env)).toEqual(returns({ t: "bool", v: false }));
    expect(await real.runCase(correct, sig("divide", 2), { origin: "generated", seed: 1, args: [int(7), int(0)] }, env)).toEqual({
      kind: "throw",
      error: { kind: "ErrDivZero", message: "divide 7: division by zero" },
      stdout: "",
      mutated: [],
    });
    expect(await real.runCase(correct, sig("stamp", 0), { origin: "generated", seed: 1, args: [] }, env)).toEqual(returns(int(Date.parse(INSTANT))));
    expect(await real.runCase(correct, sig("greet", 1), { origin: "generated", seed: 1, args: [str("an")] }, env)).toEqual(
      returns(str("AN@vi-VN"), "xin chào an\n"),
    );

    // A variadic function and an absent trailing pointer argument (scorer twinport-scorer/2).
    expect(await real.runCase(correct, sig("sum", 1), { origin: "real", args: [int(4)] }, env)).toEqual(returns(int(4)));
    expect(await real.runCase(correct, sig("sum", 3), { origin: "real", args: [int(4), int(5), int(6)] }, env)).toEqual(returns(int(15)));
    expect(await real.runCase(correct, sig("scale", 1), { origin: "real", args: [int(7)] }, env)).toEqual(returns(int(7)));
    expect((await real.runCase(correct, sig("add", 1), { origin: "real", args: [int(7)] }, env)).kind).toBe("missing");

    const missing = await real.runCase(correct, sig("max", 2), { origin: "generated", seed: 1, args: [int(1), int(2)] }, env);
    expect(missing).toEqual({ kind: "missing", reason: "the Go port has no exported function for max" });
    real.dispose();
    const after = await real.runCase(correct, sig("add", 2), { origin: "generated", seed: 1, args: [int(2), int(3)] }, env);
    expect(after.kind).toBe("missing");
  }, 180_000);

  it("reports a broken build with its exit code and at most the last 50 lines", async () => {
    const real = createGoTargetAdapter({ errorMap, goBin: findGo(), keyValues: () => [] });
    const r = await real.build(broken);
    expect(r.exitCode).not.toBe(0);
    expect(r.output).toMatch(/broken\.go:5/);
    expect(r.output.split("\n").length).toBeLessThanOrEqual(BUILD_LOG_LINES);
    const c = await real.runCase(broken, sig("add", 2), { origin: "generated", seed: 1, args: [int(1), int(2)] }, env);
    expect(c).toEqual({ kind: "missing", reason: expect.stringMatching(/is not built/) });
    real.dispose();
  }, 180_000);

  it("returns a non-zero exit code without running Go when the port is not a module", async () => {
    const r = await adapter.build(fixtures);
    expect(r.exitCode).toBe(1);
    expect(r.output).toMatch(/go\.mod not found/);
  });
});
