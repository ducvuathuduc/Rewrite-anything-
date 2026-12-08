// Task 12.2 (Requirements 2.1, 3.4): the Python Source_Adapter discovers Units,
// reads Unit_Signatures from type hints, harvests literal test calls and runs
// Cases through harness/python/twinport_runner.py, against the fixture project
// under tests/fixtures/python-adapter/. A missing Python fails these tests with
// the toolchain name (Requirement 11.7).

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  PYTHON_ANY,
  PythonSignatureError,
  type PythonSourceAdapter,
  createPythonSource,
  pythonCommand,
  pythonToolchain,
} from "../../src/adapters/lang/python.js";
import type { CaseEnv } from "../../src/adapters/types.js";
import type { Canonical } from "../../src/engine/canonical.js";
import type { UnitSignature } from "../../src/engine/types.js";
import { findPython, requireToolchain } from "../helpers/toolchains.js";

const root = join(__dirname, "..", "fixtures", "python-adapter");
const OPS = "calc/ops.py";
const env: CaseEnv = { instant: "2026-01-15T12:00:00.000Z", zone: "UTC", locale: "en-US", seed: 1, vars: {} };

const int = (v: number): Canonical => ({ t: "int", v: String(v) });
const float = (v: string): Canonical => ({ t: "float", v });
const str = (v: string): Canonical => ({ t: "str", v });

/** Relative path -> SHA-256 of every file under `dir`. */
function snapshot(dir: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(dir, p)] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(dir);
  return out;
}

describe("Python Source_Adapter", () => {
  let py: PythonSourceAdapter;
  let before: Record<string, string>;
  requireToolchain(() => {
    py = createPythonSource({ python: findPython() });
    before = snapshot(root);
  }, 60_000);

  it("discovers public top-level functions outside test files", async () => {
    const units = await py.discoverUnits(root);
    expect(units).toEqual(["add", "scale", "greet", "price", "apply", "total"].map((symbol) => ({ file: OPS, symbol })));
  });

  it("reads type hints into a Unit_Signature", async () => {
    expect(await py.readSignature(root, { file: OPS, symbol: "add" })).toEqual({
      unit: { file: OPS, symbol: "add" },
      params: [
        { name: "a", type: { t: "int" } },
        { name: "b", type: { t: "int" } },
      ],
      returns: { t: "int" },
    });
    const price = await py.readSignature(root, { file: OPS, symbol: "price" });
    expect(price.params.map((p) => p.type)).toEqual([{ t: "decimal" }, { t: "map", key: { t: "str" }, value: { t: "int" } }]);
    expect(price.returns).toEqual({ t: "decimal" });
  });

  it("gives an un-annotated parameter the ANY type and lists it as untyped", async () => {
    const d = await py.readSignatureDetail(root, { file: OPS, symbol: "greet" });
    expect(d.params.map((p) => p.type)).toEqual([PYTHON_ANY, { t: "union", of: [{ t: "str" }, { t: "null" }] }]);
    expect(d.untyped).toEqual(["name"]);
  });

  it("marks a container parameter the body changes in place as mutable", async () => {
    const s = await py.readSignature(root, { file: OPS, symbol: "scale" });
    expect(s.params).toEqual([
      { name: "xs", type: { t: "list", of: { t: "float" } }, mutable: true },
      { name: "k", type: { t: "float" } },
    ]);
    expect(s.returns).toEqual({ t: "null" });
  });

  it("refuses a hint with no Canonical_Value type and *args", async () => {
    await expect(py.readSignature(root, { file: OPS, symbol: "apply" })).rejects.toThrow(PythonSignatureError);
    await expect(py.readSignature(root, { file: OPS, symbol: "apply" })).rejects.toThrow(/cb \(Callable\[\[int\], int\]\)/);
    await expect(py.readSignature(root, { file: OPS, symbol: "total" })).rejects.toThrow(/\*args/);
    await expect(py.readSignature(root, { file: OPS, symbol: "missing" })).rejects.toThrow(/no top-level function missing/);
  });

  it("harvests all-literal calls from pytest and unittest files and counts the skipped ones", async () => {
    const add = await py.readSignature(root, { file: OPS, symbol: "add" });
    const h = await py.harvestDetail(root, add);
    expect(h.cases).toEqual([
      { origin: "real", args: [int(1), int(2)] },
      { origin: "real", args: [int(-5), int(10)] },
      { origin: "real", args: [int(0), int(0)] },
    ]);
    // add(x, 1), add(a=1, b=2) and ops.add(2**3, 1).
    expect(h.skipped).toBe(3);
    expect(h.files).toEqual(["tests/test_ops.py", "tests/test_unit.py"]);

    const greet = await py.readSignature(root, { file: OPS, symbol: "greet" });
    expect(await py.harvestRealInputs(root, greet)).toEqual({ cases: [{ origin: "real", args: [str("Lan")] }], skipped: 0 });
  });

  it("runs a Case and captures the return value and stdout", async () => {
    const add = await py.readSignature(root, { file: OPS, symbol: "add" });
    expect(await py.runCase(root, add, { origin: "real", args: [int(1), int(2)] }, env)).toEqual({
      kind: "return",
      value: int(3),
      stdout: "add 1 2\n",
      mutated: [],
    });
  });

  it("reports an exception as a throw Observation and keeps Vietnamese text", async () => {
    const greet = await py.readSignature(root, { file: OPS, symbol: "greet" });
    const ok = await py.runCase(root, greet, { origin: "real", args: [str("Lan"), str("!")] }, env);
    expect(ok).toEqual({ kind: "return", value: str("Xin chào, Lan!"), stdout: "", mutated: [] });
    const err = await py.runCase(root, greet, { origin: "generated", args: [str("")] }, env);
    expect(err).toEqual({ kind: "throw", error: { kind: "ValueError", message: "empty name" }, stdout: "", mutated: [] });
  });

  it("records the post-call state of a mutable argument", async () => {
    const scale = await py.readSignature(root, { file: OPS, symbol: "scale" });
    const obs = await py.runCase(root, scale, { origin: "real", args: [{ t: "list", v: [float("1.0"), float("2.5")] }, float("2.0")] }, env);
    expect(obs).toEqual({
      kind: "return",
      value: { t: "null" },
      stdout: "",
      mutated: [{ position: 0, name: "xs", value: { t: "list", v: [float("2"), float("5")] } }],
    });
  });

  it("reports a Unit that is not in the file as missing", async () => {
    const sig: UnitSignature = { unit: { file: OPS, symbol: "nope" }, params: [], returns: PYTHON_ANY };
    const obs = await py.runCase(root, sig, { origin: "generated", args: [] }, env);
    expect(obs.kind).toBe("missing");
  });

  it("leaves the checkout unchanged (no __pycache__, no edits)", () => {
    expect(snapshot(root)).toEqual(before);
  });
});

describe("Python toolchain entry", () => {
  it("names python with an install hint and a version query that runs", () => {
    const python = findPython();
    const tc = pythonToolchain(python);
    expect(tc).toMatchObject({ adapter: "source", name: "python", versionQuery: { command: python, args: ["--version"] } });
    expect(tc.installHint).toMatch(/python\.org/);
    expect(tc.envVars).toContain("PATH");
    const r = spawnSync(tc.versionQuery.command, tc.versionQuery.args, { encoding: "utf8", windowsHide: true });
    expect(r.status).toBe(0);
    expect(`${r.stdout}${r.stderr}`).toMatch(/^Python 3\./);
  });

  it("picks TWINPORT_PYTHON, else the platform default", () => {
    expect(pythonCommand({ TWINPORT_PYTHON: " C:\\Py\\python.exe " }, "win32")).toBe("C:\\Py\\python.exe");
    expect(pythonCommand({}, "win32")).toBe("python");
    expect(pythonCommand({}, "linux")).toBe("python3");
  });
});
