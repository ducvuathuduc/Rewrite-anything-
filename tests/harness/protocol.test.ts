// Task 4.5 (Requirements 2.7, 6.3, 6.9, 11.7): each runner harness (Node,
// Python, Go) runs a fixture Unit over the harness protocol under a pinned
// instant, zone, locale and seed, and the Unit observes exactly those values.
// A missing toolchain fails the checks with its name; nothing is skipped.

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { CaseEnv } from "../../src/adapters/types.js";
import { type ChildCommand, runCaseInChild } from "../../src/engine/child-runner.js";
import { findGo, findPython, requireToolchain } from "../helpers/toolchains.js";

const root = join(__dirname, "..", "..");
const fixtures = join(root, "tests", "fixtures", "protocol");

const INSTANT = "2026-03-01T05:30:00.000Z";
const INSTANT_MS = Date.parse(INSTANT);
// Etc/GMT-7 is UTC+07:00; it needs no IANA zone data on Windows Python.
const PINNED: CaseEnv = { instant: INSTANT, zone: "Etc/GMT-7", locale: "vi-VN", seed: 42, vars: {} };
const OTHER: CaseEnv = { instant: INSTANT, zone: "UTC", locale: "en-US", seed: 43, vars: {} };

interface Runner {
  cmd: ChildCommand;
  toolchainVars: string[];
  vars?: Record<string, string>;
}

/** Runs the fixture Unit once in a fresh child and parses the JSON string it returns. */
async function observe(r: Runner, file: string, symbol: string, env: CaseEnv): Promise<Record<string, unknown>> {
  const obs = await runCaseInChild(
    r.cmd,
    { unit: { file, symbol }, params: [], returns: { t: "str" } },
    { origin: "generated", seed: env.seed, args: [] },
    { ...env, vars: { ...env.vars, ...r.vars } },
    { toolchainVars: r.toolchainVars },
  );
  if (obs.kind !== "return" || obs.value.t !== "str") throw new Error(`unexpected Observation ${JSON.stringify(obs)}`);
  expect(obs.stdout).toBe("");
  return JSON.parse(obs.value.v) as Record<string, unknown>;
}

/** The first values of the preamble's own self-test under `env` (the seeded sequence). */
function selftestRandom(cmd: string, script: string, env: CaseEnv): number {
  const childEnv: NodeJS.ProcessEnv = { PYTHONHASHSEED: "0", PYTHONIOENCODING: "utf-8" };
  for (const n of ["PATH", "Path", "SystemRoot", "SYSTEMROOT"]) if (process.env[n] !== undefined) childEnv[n] = process.env[n];
  const { vars: _vars, ...pinned } = env;
  const res = spawnSync(cmd, [script, JSON.stringify(pinned)], { env: childEnv, encoding: "utf8", timeout: 30_000 });
  expect(res.status, res.stderr).toBe(0);
  return (JSON.parse(res.stdout.trim()) as { first: { random: number[] } }).first.random[0]!;
}

// ---------------------------------------------------------------------------

describe("Node runner under the Pinned_Environment", () => {
  const node: Runner = {
    cmd: { command: process.execPath, args: [join(root, "harness", "node", "runner.mjs"), join(fixtures, "node")], cwd: fixtures },
    toolchainVars: [],
  };

  it("observes the pinned instant, zone, locale and seed", async () => {
    const seen = await observe(node, "units.mjs", "observe", PINNED);
    expect(seen.nowMs).toBe(INSTANT_MS);
    expect(seen.localHour).toBe(12);
    expect(seen.zone).toBe("Etc/GMT-7");
    expect(seen.locale).toBe("vi-VN");
    expect(seen.decimal).toBe(",");
    expect(seen.random).toBe(selftestRandom(process.execPath, join(root, "harness", "node", "selftest.mjs"), PINNED));
  });

  it("gives the same Observation for the same env and follows a changed env", async () => {
    const a = await observe(node, "units.mjs", "observe", PINNED);
    const b = await observe(node, "units.mjs", "observe", OTHER);
    expect(b).toMatchObject({ nowMs: INSTANT_MS, localHour: 5, zone: "UTC", locale: "en-US", decimal: "." });
    expect(b.random).not.toBe(a.random);
    expect(await observe(node, "units.mjs", "observe", PINNED)).toEqual(a);
  });
});

// ---------------------------------------------------------------------------

describe("Python runner under the Pinned_Environment", () => {
  const py: Runner = {
    cmd: { command: "", args: [join(root, "harness", "python", "twinport_runner.py"), join(fixtures, "python")], cwd: fixtures },
    toolchainVars: ["SYSTEMROOT", "PATH"],
    vars: { PYTHONHASHSEED: "0", PYTHONIOENCODING: "utf-8" },
  };
  requireToolchain(() => {
    py.cmd.command = findPython();
  });

  it("observes the pinned instant, zone, locale and seed", async () => {
    const seen = await observe(py, "units.py", "observe", PINNED);
    expect(seen.nowMs).toBe(INSTANT_MS);
    expect(seen.localHour).toBe(12);
    expect(seen.offsetMin).toBe(420);
    expect(seen.decimal).toBe(",");
    expect(seen.random).toBe(selftestRandom(py.cmd.command, join(root, "harness", "python", "selftest.py"), PINNED));
  });

  it("gives the same Observation for the same env and follows a changed env", async () => {
    const a = await observe(py, "units.py", "observe", PINNED);
    const b = await observe(py, "units.py", "observe", OTHER);
    expect(b).toMatchObject({ nowMs: INSTANT_MS, localHour: 5, offsetMin: 0, decimal: "." });
    expect(b.random).not.toBe(a.random);
    expect(await observe(py, "units.py", "observe", PINNED)).toEqual(a);
  });
});

// ---------------------------------------------------------------------------

/** Renders main.go.tmpl; every {{.Field}} must be given. */
function renderTemplate(fields: Record<string, string>): string {
  const tmpl = readFileSync(join(root, "harness", "go", "runner", "main.go.tmpl"), "utf8");
  return tmpl.replace(/\{\{\.(\w+)\}\}/g, (_, name: string) => {
    if (!(name in fields)) throw new Error(`template field ${name} not given`);
    return fields[name]!;
  });
}

describe("Go runner under the Pinned_Environment", () => {
  const dir = mkdtempSync(join(tmpdir(), "twinport-go-protocol-"));
  const exe = join(dir, process.platform === "win32" ? "runner.exe" : "runner");
  const gor: Runner = { cmd: { command: exe, args: [], cwd: dir }, toolchainVars: ["SYSTEMROOT"] };
  const F = "protounit/protounit.go";

  requireToolchain(() => {
    const go = findGo();
    cpSync(join(fixtures, "go", "protounit"), join(dir, "protounit"), { recursive: true });
    const harness = join(root, "harness", "go").replace(/\\/g, "/");
    writeFileSync(join(dir, "go.mod"), `module twinport/protocoltest\n\ngo 1.23\n\nrequire twinport/harness v0.0.0\n\nreplace twinport/harness => ${harness}\n`);
    writeFileSync(
      join(dir, "main.go"),
      renderTemplate({
        UnitImport: `protounit "twinport/protocoltest/protounit"`,
        Units: `"Observe": protounit.Observe,`,
        ErrorSentinels: "",
        PinHook: "protounit.Now = pinned.Now\n\tprotounit.Locale = pinned.Locale\n\tprotounit.Rand = pinned.Rand\n\tprotounit.Seed = pinned.Seed",
      }),
    );
    const build = spawnSync(go, ["build", "-o", exe, "."], {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, GOFLAGS: "-mod=mod", GOWORK: "off", GOTOOLCHAIN: "local" },
      timeout: 170_000,
    });
    expect(build.status, `${build.stderr}${build.error?.message ?? ""}`).toBe(0);
  }, 180_000);

  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it("observes the pinned instant, zone, locale and seed", async () => {
    const seen = await observe(gor, F, "Observe", PINNED);
    expect(seen).toMatchObject({ nowMs: INSTANT_MS, localHour: 12, zone: "Etc/GMT-7", tz: "Etc/GMT-7", offsetMin: 420, locale: "vi-VN" });
    expect(seen.random).toBe(seen.freshRandom);
  });

  it("gives the same Observation for the same env and follows a changed env", async () => {
    const a = await observe(gor, F, "Observe", PINNED);
    const b = await observe(gor, F, "Observe", OTHER);
    expect(b).toMatchObject({ nowMs: INSTANT_MS, localHour: 5, zone: "UTC", tz: "UTC", offsetMin: 0, locale: "en-US" });
    expect(b.random).not.toBe(a.random);
    expect(await observe(gor, F, "Observe", PINNED)).toEqual(a);
  });
});
