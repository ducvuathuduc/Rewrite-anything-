// Task 4.4 (Requirements 2.1, 3.2, 3.3, 6.3): the Node, Python and Go runner
// harnesses read one Case line, apply the Pinned_Environment, run the Unit once
// and write one Observation line. Each check drives a runner through
// runCaseInChild with a fixture Unit under tests/fixtures/runner/.

import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { CaseEnv } from "../../src/adapters/types.js";
import type { Canonical } from "../../src/engine/canonical.js";
import { type ChildCommand, runCaseInChild } from "../../src/engine/child-runner.js";
import type { CanonicalType, MutatedArg, ObservationView, ParamSignature } from "../../src/engine/types.js";

const root = join(__dirname, "..", "..");
const fixtures = join(root, "tests", "fixtures", "runner");

const INSTANT = "2026-03-01T05:30:00.000Z";
const env: CaseEnv = { instant: INSTANT, zone: "UTC", locale: "en-US", seed: 7, vars: {} };

const int = (v: string | number): Canonical => ({ t: "int", v: String(v) });
const float = (v: string): Canonical => ({ t: "float", v });
const str = (v: string): Canonical => ({ t: "str", v });
const list = (...v: Canonical[]): Canonical => ({ t: "list", v });
const ANY: CanonicalType = { t: "str" };

interface Runner {
  cmd: ChildCommand;
  toolchainVars: string[];
  vars?: Record<string, string>;
}

function run(r: Runner, file: string, symbol: string, args: Canonical[], opts: { mutable?: number[]; timeoutMs?: number; env?: Partial<CaseEnv> } = {}): Promise<ObservationView> {
  const params: ParamSignature[] = args.map((_, i) => ({ name: `p${i}`, type: ANY, mutable: opts.mutable?.includes(i) }));
  return runCaseInChild(
    r.cmd,
    { unit: { file, symbol }, params, returns: ANY },
    { origin: "generated", seed: env.seed, args },
    { ...env, ...opts.env, vars: { ...env.vars, ...r.vars } },
    { toolchainVars: r.toolchainVars, timeoutMs: opts.timeoutMs },
  );
}

const returns = (value: Canonical, stdout = "", mutated: MutatedArg[] = []): ObservationView => ({ kind: "return", value, stdout, mutated });

// ---------------------------------------------------------------------------

describe("Node runner (harness/node/runner.mjs)", () => {
  const node: Runner = {
    cmd: { command: process.execPath, args: [join(root, "harness", "node", "runner.mjs"), fixtures], cwd: fixtures },
    toolchainVars: [],
  };
  const F = "node/units.mjs";

  it("returns a value and keeps import-time output out of stdout", async () => {
    expect(await run(node, F, "add", [int(2), int(3)])).toEqual(returns(int(5)));
    expect(await run(node, F, "add", [float("0.1"), float("0.2")])).toEqual(returns(float("0.30000000000000004")));
    expect(await run(node, F, "Box.times", [int(2)])).toEqual(returns(int(6)));
  });

  it("reports a thrown error by its kind", async () => {
    expect(await run(node, F, "fail", [str("bad")])).toEqual({ kind: "throw", error: { kind: "RangeError", message: "bad" }, stdout: "", mutated: [] });
  });

  it("captures the Unit's stdout and the post-call state of mutable arguments", async () => {
    expect(await run(node, F, "shout", [str("an")])).toEqual(returns(str("AN"), "hi an\nraw\n"));
    expect(await run(node, F, "push", [list(int(1), int(2), int(3))], { mutable: [0] })).toEqual(
      returns(int(4), "", [{ position: 0, name: "p0", value: list(int(1), int(2), int(3), int(4)) }]),
    );
  });

  it("awaits promises: fulfilled returns, rejected throws, unsettled times out", async () => {
    expect(await run(node, F, "later", [int(21)])).toEqual(returns(int(42), "after await\n"));
    expect(await run(node, F, "rejectLater", [str("nope")])).toEqual({ kind: "throw", error: { kind: "TypeError", message: "nope" }, stdout: "", mutated: [] });
    const t = await run(node, F, "never", [], { timeoutMs: 1_500 });
    expect(t.kind).toBe("throw");
    if (t.kind === "throw") expect(t.error.kind).toBe("timeout");
  });

  it("applies the Pinned_Environment and the seed per Case", async () => {
    const a = await run(node, F, "stamp", []);
    const b = await run(node, F, "stamp", []);
    expect(a).toEqual(b);
    if (a.kind !== "return" || a.value.t !== "list") throw new Error(`unexpected ${JSON.stringify(a)}`);
    expect(a.value.v[0]).toEqual(int(Date.parse(INSTANT)));
    const c = await run(node, F, "stamp", [], { env: { seed: 8 } });
    expect(c).not.toEqual(a);
  });

  it("round-trips Canonical_Values", async () => {
    const value: Canonical = list(
      float("-0"),
      float("nan"),
      float("-inf"),
      float("1e21"),
      int("18446744073709551616"),
      { t: "bytes", v: "AQI=" },
      { t: "map", v: [[str("a"), int(1)]] },
      { t: "set", v: [str("x")] },
      { t: "datetime", v: { ms: "1000" } },
      { t: "null" },
      { t: "undefined" },
      { t: "bool", v: true },
    );
    expect(await run(node, F, "echo", [value])).toEqual(returns(value));
  });

  it("reports a missing symbol as a missing Observation", async () => {
    const r = await run(node, F, "nope", []);
    expect(r.kind).toBe("missing");
    if (r.kind === "missing") expect(r.reason).toMatch(/has no symbol nope/);
  });
});

// ---------------------------------------------------------------------------

function findPython(): string | { reason: string } {
  const tried: string[] = [];
  for (const [cmd, pre] of [["python", []], ["py", ["-3"]], ["python3", []]] as const) {
    const res = spawnSync(cmd, [...pre, "-c", "import sys; print(sys.version_info[0], sys.executable)"], { encoding: "utf8" });
    const m = /^3 (.+)$/.exec(res.stdout?.trim() ?? "");
    if (res.status === 0 && m) return m[1]!;
    tried.push(cmd);
  }
  return { reason: `no Python 3 found (tried ${tried.join(", ")})` };
}

describe("Python runner (harness/python/twinport_runner.py)", () => {
  const exe = findPython();
  if (typeof exe !== "string") {
    console.warn(`skipping Python runner checks: ${exe.reason}`);
    it.skip(`Python runner checks (${exe.reason})`, () => {});
    return;
  }
  const py: Runner = {
    cmd: { command: exe, args: [join(root, "harness", "python", "twinport_runner.py"), join(fixtures, "python")], cwd: fixtures },
    toolchainVars: ["SYSTEMROOT", "PATH"],
    vars: { PYTHONHASHSEED: "0", PYTHONIOENCODING: "utf-8" },
  };
  const F = "units.py";

  it("returns a value, including integers beyond 64 bits", async () => {
    expect(await run(py, F, "add", [int(2), int(3)])).toEqual(returns(int(5)));
    expect(await run(py, F, "add", [int("1180591620717411303424"), int(1)])).toEqual(returns(int("1180591620717411303425")));
  });

  it("reports a raised exception by its class name", async () => {
    expect(await run(py, F, "fail", [str("bad")])).toEqual({ kind: "throw", error: { kind: "ValueError", message: "bad" }, stdout: "", mutated: [] });
  });

  it("captures the Unit's stdout and the post-call state of mutable arguments", async () => {
    expect(await run(py, F, "shout", [str("an")])).toEqual(returns(str("AN"), "hi an\n"));
    expect(await run(py, F, "push", [list(int(1), int(2), int(3))], { mutable: [0] })).toEqual(
      returns(int(4), "", [{ position: 0, name: "p0", value: list(int(1), int(2), int(3), int(4)) }]),
    );
  });

  it("applies the Pinned_Environment and the seed per Case", async () => {
    const a = await run(py, F, "stamp", []);
    expect(await run(py, F, "stamp", [])).toEqual(a);
    if (a.kind !== "return" || a.value.t !== "list") throw new Error(`unexpected ${JSON.stringify(a)}`);
    expect(a.value.v[0]).toEqual(int(Date.parse(INSTANT)));
  });

  it("round-trips Canonical_Values", async () => {
    const value: Canonical = list(
      float("-0"),
      float("nan"),
      float("inf"),
      float("1e21"),
      { t: "bytes", v: "AQI=" },
      { t: "decimal", v: "-1.50" },
      { t: "map", v: [[int(1), str("a")]] },
      { t: "set", v: [int(2)] },
      { t: "datetime", v: { ms: "1000" } },
      { t: "null" },
      { t: "bool", v: false },
    );
    expect(await run(py, F, "echo", [value])).toEqual(returns(value));
  });

  it("reports an input Python cannot build as missing", async () => {
    const r = await run(py, F, "echo", [{ t: "map", v: [[list(int(1)), int(2)]] }]);
    expect(r).toEqual({ kind: "missing", reason: expect.stringMatching(/^input cannot be built: map key of type list/) });
    expect((await run(py, F, "echo", [{ t: "undefined" }])).kind).toBe("missing");
  });
});

// ---------------------------------------------------------------------------

function findGo(): string | { reason: string } {
  const configured = (process.env.GO_BIN ?? "").trim();
  const local = join(homedir(), ".local", "go", "bin", process.platform === "win32" ? "go.exe" : "go");
  const candidates = configured !== "" ? [configured] : existsSync(local) ? [local] : ["go"];
  for (const go of candidates) {
    const res = spawnSync(go, ["version"], { encoding: "utf8" });
    if (res.status === 0) return go;
  }
  return { reason: `GO_BIN is not set and no Go toolchain was found (tried ${candidates.join(", ")})` };
}

/** Renders main.go.tmpl; every {{.Field}} must be given. */
function renderTemplate(fields: Record<string, string>): string {
  const tmpl = readFileSync(join(root, "harness", "go", "runner", "main.go.tmpl"), "utf8");
  return tmpl.replace(/\{\{\.(\w+)\}\}/g, (_, name: string) => {
    if (!(name in fields)) throw new Error(`template field ${name} not given`);
    return fields[name]!;
  });
}

describe("Go runner (harness/go/runner/main.go.tmpl)", () => {
  const go = findGo();
  if (typeof go !== "string") {
    console.warn(`skipping Go runner checks: ${go.reason}`);
    it.skip(`Go runner checks (${go.reason})`, () => {});
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "twinport-go-runner-"));
  const exe = join(dir, process.platform === "win32" ? "runner.exe" : "runner");
  const gor: Runner = { cmd: { command: exe, args: [], cwd: dir }, toolchainVars: ["SYSTEMROOT"] };
  const F = "fixunit/fixunit.go";

  beforeAll(() => {
    cpSync(join(fixtures, "go", "fixunit"), join(dir, "fixunit"), { recursive: true });
    const harness = join(root, "harness", "go").replace(/\\/g, "/");
    writeFileSync(join(dir, "go.mod"), `module twinport/runnertest\n\ngo 1.23\n\nrequire twinport/harness v0.0.0\n\nreplace twinport/harness => ${harness}\n`);
    const units = ["Add", "Half", "Fail", "Boom", "Shout", "Push", "Stamp", "Keys", "Small"].map((n) => `"${n}": fixunit.${n},`).join("\n\t");
    writeFileSync(
      join(dir, "main.go"),
      renderTemplate({
        UnitImport: `fixunit "twinport/runnertest/fixunit"`,
        Units: units,
        ErrorSentinels: `{"ErrRange", fixunit.ErrRange},\n\t{"ErrValue", fixunit.ErrValue},`,
        PinHook: "fixunit.Now = pinned.Now",
      }),
    );
    const build = spawnSync(go, ["build", "-o", exe, "."], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GOFLAGS: "-mod=mod", GOWORK: "off", GOTOOLCHAIN: "local" },
      timeout: 170_000,
    });
    expect(build.status, `${build.stderr}${build.error?.message ?? ""}`).toBe(0);
    const vet = spawnSync(go, ["vet", "."], { cwd: dir, encoding: "utf8", env: { ...process.env, GOWORK: "off", GOTOOLCHAIN: "local" }, timeout: 170_000 });
    expect(vet.status, vet.stderr).toBe(0);
  }, 180_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("returns values and reports an out-of-range input as missing", async () => {
    expect(await run(gor, F, "Add", [int(2), int(3)])).toEqual(returns(int(5)));
    expect(await run(gor, F, "Half", [float("1")])).toEqual(returns(float("0.5")));
    expect(await run(gor, F, "Half", [float("-0")])).toEqual(returns(float("-0")));
    expect(await run(gor, F, "Keys", [{ t: "map", v: [[str("a"), int(1)]] }])).toEqual(returns({ t: "set", v: [str("a")] }));
    const big = await run(gor, F, "Add", [int("9223372036854775808"), int(0)]);
    expect(big).toEqual({ kind: "missing", reason: expect.stringMatching(/^input cannot be built: argument 0: int 9223372036854775808 is outside int64/) });
    expect((await run(gor, F, "Small", [int(300)])).kind).toBe("missing");
  });

  it("reports returned errors and panics by sentinel name", async () => {
    expect(await run(gor, F, "Fail", [str("x")])).toEqual({ kind: "throw", error: { kind: "ErrValue", message: "fail: x: bad value" }, stdout: "", mutated: [] });
    expect(await run(gor, F, "Boom", [int(-1)])).toEqual({ kind: "throw", error: { kind: "panic ErrRange", message: "out of range" }, stdout: "", mutated: [] });
  });

  it("captures the Unit's stdout and the post-call state of mutable arguments", async () => {
    expect(await run(gor, F, "Shout", [str("an")])).toEqual(returns(str("an!"), "hi an\n"));
    expect(await run(gor, F, "Push", [list(int(1), int(2), int(3))], { mutable: [0] })).toEqual(
      returns(int(3), "", [{ position: 0, name: "p0", value: list(int(99), int(2), int(3)) }]),
    );
  });

  it("hands the pinned clock to the port through the PinHook", async () => {
    expect(await run(gor, F, "Stamp", [])).toEqual(returns(int(Date.parse(INSTANT))));
  });
});
