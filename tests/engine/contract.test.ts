// Input contract (src/engine/contract.ts) and port signature reading (src/adapters/port-signature.ts).

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { goParams, readGoPortParams, readTsPortParams, tsParams } from "../../src/adapters/port-signature.js";
import { bool, float, int, str, type Canonical } from "../../src/engine/canonical.js";
import { contractText, inferContract, isUntypedParam, outsideContract, splitByContract } from "../../src/engine/contract.js";
import { createSecretTest } from "../../src/engine/pinned-env.js";
import { resolveRunConfig } from "../../src/engine/run-config.js";
import type { CanonicalType, UnitSignature } from "../../src/engine/types.js";

const ANY: CanonicalType = { t: "union", of: [{ t: "null" }, { t: "bool" }, { t: "int" }, { t: "float" }, { t: "str" }] };
const untypedSig: UnitSignature = {
  unit: { file: "calendar.py", symbol: "leapdays" },
  params: [
    { name: "y1", type: ANY },
    { name: "y2", type: ANY },
  ],
  returns: ANY,
  untyped: ["y1", "y2"],
};
const nullv: Canonical = { t: "null" };

describe("inferContract", () => {
  it("restricts an untyped parameter to the types its Real_Inputs use", () => {
    const c = inferContract({ signature: untypedSig, realCases: [[int(2000n), int(2010n)], [int(1n), int(5n)]] });
    expect(c.params.map((p) => p.accepts)).toEqual([["int"], ["int"]]);
    expect(c.params[0].from).toEqual(["real inputs"]);
    expect(outsideContract(c, [int(1n), int(2n)])).toBeUndefined();
    expect(outsideContract(c, [str("a"), int(2n)])).toEqual({ position: 0, name: "y1", got: "str", accepts: ["int"] });
    // bool is not int: Python's (1, False) is outside an int contract.
    expect(outsideContract(c, [int(1n), bool(false)])?.got).toBe("bool");
    expect(outsideContract(c, [nullv, int(2n)])?.got).toBe("null");
  });

  it("uses a typed signature as the contract", () => {
    const sig: UnitSignature = { ...untypedSig, params: [{ name: "x", type: { t: "union", of: [{ t: "int" }, { t: "null" }] } }], untyped: [] };
    const c = inferContract({ signature: sig, realCases: [[str("ignored")]] });
    expect(c.params[0]).toMatchObject({ accepts: ["int", "null"], from: ["signature"] });
  });

  it("widens real-input types by the port signature, and uses the port alone when there is no Real_Input", () => {
    const widened = inferContract({ signature: untypedSig, realCases: [[int(1n), int(2n)]], portParams: [{ name: "a", accepts: ["float"] }, { name: "b", accepts: "any" }] });
    expect(widened.params[0]).toMatchObject({ accepts: ["float", "int"], from: ["real inputs", "port signature"] });
    expect(widened.params[1]).toMatchObject({ accepts: ["int"], from: ["real inputs"] });
    const portOnly = inferContract({ signature: untypedSig, portParams: [{ name: "a", accepts: ["int"] }, { name: "b", accepts: "any" }] });
    expect(portOnly.params[0]).toMatchObject({ accepts: ["int"], from: ["port signature"] });
    expect(portOnly.params[1]).toMatchObject({ accepts: "any", from: ["none"] });
  });

  it("puts every Case in contract when types must be preserved, and lets config name the types", () => {
    const strict = inferContract({ signature: untypedSig, realCases: [[int(1n), int(2n)]], config: { preserveTypes: true } });
    expect(outsideContract(strict, [str("x"), str("y")])).toBeUndefined();
    expect(contractText(strict)).toMatch(/preserved/);
    const configured = inferContract({ signature: untypedSig, realCases: [[int(1n), int(2n)]], config: { params: { y1: ["int", "float"] } } });
    expect(configured.params[0]).toMatchObject({ accepts: ["float", "int"], from: ["config"] });
  });

  it("splits Cases and detects the dynamic scalar union as untyped", () => {
    const c = inferContract({ signature: untypedSig, realCases: [[int(1n), int(2n)]] });
    const cases: Canonical[][] = [[int(1n), int(2n)], [float(1.5), int(2n)], [str("s"), str("t")]];
    const { inside, outside } = splitByContract(c, cases, (x) => x);
    expect(inside).toHaveLength(1);
    expect(outside).toHaveLength(2);
    expect(isUntypedParam({ ...untypedSig, untyped: undefined }, "y1", ANY)).toBe(true);
    expect(isUntypedParam(untypedSig, "z", { t: "int" })).toBe(false);
  });
});

describe("run configuration: contracts and errorMap", () => {
  const opts = { support: [{ adapter: "a", zones: ["UTC"], locales: ["en-US"] }], secret: createSecretTest([]), units: ["calendar.py#leapdays"] };
  it("accepts per-Unit contracts and error rows, and --strict-types", () => {
    const r = resolveRunConfig(
      {
        contracts: { "calendar.py#leapdays": { params: { y1: ["int"] } } },
        errorMap: { "calendar.py#leapdays": [{ source: "IllegalMonthError", target: "ErrMonth" }] },
      },
      { ...opts, overrides: { strictTypes: true } },
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.config.contracts?.["calendar.py#leapdays"]).toEqual({ params: { y1: ["int"] }, preserveTypes: true });
    expect(r.config.errorMap?.["calendar.py#leapdays"]).toEqual([{ source: "IllegalMonthError", target: "ErrMonth" }]);
  });
  it("rejects bad contract types", () => {
    const r = resolveRunConfig({ contracts: { "calendar.py#leapdays": { params: { y1: ["integer"] } } } }, opts);
    expect(r.ok).toBe(false);
  });
});

describe("port signature reader", () => {
  const dir = mkdtempSync(join(tmpdir(), "tp-portsig-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("reads Go parameters with grouped names, pointers and dynamic types", () => {
    expect(goParams("y1, y2 int64")).toEqual([
      { name: "y1", accepts: ["int"] },
      { name: "y2", accepts: ["int"] },
    ]);
    expect(goParams("s string, p *float64, v interface{}, xs []int, m map[string]struct{}")).toEqual([
      { name: "s", accepts: ["str", "decimal"] },
      { name: "p", accepts: ["float", "null"] },
      { name: "v", accepts: "any" },
      { name: "xs", accepts: ["list"] },
      { name: "m", accepts: ["set"] },
    ]);
    writeFileSync(join(dir, "port.go"), "package port\n\nfunc helper(x int) int { return x }\n\nfunc Leapdays(y1, y2 int64) (int64, error) {\n\treturn 0, nil\n}\n");
    expect(readGoPortParams(dir, "leapdays")?.map((p) => p.accepts)).toEqual([["int"], ["int"]]);
    expect(readGoPortParams(dir, "nothere")).toBeUndefined();
  });

  it("reads TypeScript parameters, unions and optional parameters", () => {
    expect(tsParams("r: number, g?: number, label: string | null, rest: unknown")).toEqual([
      { name: "r", accepts: ["float", "int"] },
      { name: "g", accepts: ["float", "int", "undefined"] },
      { name: "label", accepts: ["str", "decimal", "null"] },
      { name: "rest", accepts: "any" },
    ]);
    writeFileSync(join(dir, "hsv.ts"), "export function hsvToRgb(h: number, s: number, v: number): [number, number, number] { return [h, s, v]; }\n");
    expect(readTsPortParams(dir, "hsvToRgb")?.length).toBe(3);
  });
});
