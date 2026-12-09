/**
 * Toolkit_CLI `gate` exit codes across verdicts (task 20.3; Requirement 18.2).
 *
 * `gate` prints the verdict and the Parity_Report path on stdout and exits 0
 * only at verdict "parity", 1 at every other verdict. This file drives the
 * verdicts tests/cli/gate-port.test.ts does not ("trace tampered", "failed"
 * at the build check, "refused" from the Refuse_Path) on the
 * javascript->typescript fixture (tests/fixtures/pairs/js-ts), plus one
 * "parity" run against a Trace_File written by `record`, and checks the rule
 * over every run: exit code 0 exactly when the verdict is "parity".
 * In-process, offline, no LLM key: `gate` makes no LLM call.
 */
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JS_TS_PAIR, createDefaultRegistry } from "../../src/adapters/index.js";
import { run } from "../../src/toolkit-cli.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const FIXTURE = fileURLToPath(new URL("../fixtures/pairs/js-ts/", import.meta.url));

/** A JavaScript Unit that schedules a timer: an unawaited-async Nondeterminism_Signal, so the Refuse_Path. */
const SCHEDULING_UNIT = `/**
 * @param {number} n
 * @returns {number}
 */
export function later(n) {
  setTimeout(() => {}, 0);
  return n;
}
`;

/** A port of lineTotal that does not type-check: the build check fails. */
const BROKEN_PORT = `export function lineTotal(unit: number, qty: number): number {
  return "not a number";
}
`;

let root: string;
let runsDir: string;
let ids = 0;
const seen: { verdict: string; code: number }[] = [];

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-gate-exit-"));
  for (const d of ["source", "port-correct"]) cpSync(join(FIXTURE, d), join(root, d), { recursive: true });
  writeFileSync(join(root, "source", "src", "later.js"), SCHEDULING_UNIT);
  mkdirSync(join(root, "port-broken"));
  writeFileSync(join(root, "port-broken", "pricing.ts"), BROKEN_PORT);
  runsDir = join(root, "runs");
  mkdirSync(runsDir);
});

afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

async function cli(argv: string[]) {
  let out = "";
  let err = "";
  const code = await run(argv, { out: (t) => (out += t), err: (t) => (err += t) }, undefined, () => "0.0.0", {
    context: { cwd: root, runsDir, newRunId: () => `gate-exit-${++ids}`, registry: () => createDefaultRegistry() },
  });
  return { code, out, err };
}

const UNIT = ["--pair", JS_TS_PAIR, "--unit", "src/pricing.js#lineTotal", "--repo", "source"];

/** Runs `gate`, checks the verdict and report lines on stdout and records the pair (verdict, exit code). */
async function gate(args: string[]) {
  const r = await cli(["gate", ...args, "--approve"]);
  const verdict = /^verdict: ([a-z ]+?)(?: \(.+\))?$/m.exec(r.out)?.[1];
  expect(verdict, `no verdict line\nstdout:\n${r.out}\nstderr:\n${r.err}`).toBeDefined();
  expect(r.out).toMatch(/^report: .+\.parity\.json$/m);
  seen.push({ verdict: verdict!, code: r.code });
  return { ...r, verdict: verdict! };
}

let tracePath: string;

describe("gate exit code by verdict (javascript->typescript, offline)", () => {
  requireToolchain(() => {
    for (const tc of createDefaultRegistry().get(JS_TS_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it('exits 0 at "parity" against a Trace_File written by record', async () => {
    const rec = await cli(["record", ...UNIT, "--budget", "4", "--approve"]);
    expect(rec.err).toBe("");
    expect(rec.code).toBe(0);
    tracePath = /^trace: (.+)$/m.exec(rec.out)![1];
    const r = await gate([...UNIT, "--port-dir", "port-correct", "--trace", tracePath]);
    expect(r.verdict).toBe("parity");
    expect(r.code).toBe(0);
  });

  it('exits 1 at "trace tampered" when one recorded value is changed', async () => {
    const lines = readFileSync(tracePath, "utf8").split("\n");
    const i = lines.findIndex((l, n) => n > 0 && l.includes('"value":{"t":"float","v":"12"}'));
    expect(i).toBeGreaterThan(0);
    lines[i] = lines[i].replace('"value":{"t":"float","v":"12"}', '"value":{"t":"float","v":"13"}');
    const tampered = join(root, "tampered.trace");
    writeFileSync(tampered, lines.join("\n"));
    const r = await gate([...UNIT, "--port-dir", "port-correct", "--trace", tampered]);
    expect(r.verdict).toBe("trace tampered");
    expect(r.code).toBe(1);
    const report = JSON.parse(readFileSync(/^report: (.+)$/m.exec(r.out)![1], "utf8"));
    expect(report.verdict).toBe("trace tampered");
  });

  it('exits 1 at "failed" when the port does not build', async () => {
    const r = await gate([...UNIT, "--port-dir", "port-broken", "--trace", tracePath]);
    expect(r.verdict).toBe("failed");
    expect(r.out).toContain("verdict: failed (build)");
    expect(r.code).toBe(1);
  });

  it('exits 1 at "refused" for a Unit with a Nondeterminism_Signal', async () => {
    const r = await gate(["--pair", JS_TS_PAIR, "--unit", "src/later.js#later", "--repo", "source", "--port-dir", "port-correct", "--budget", "4"]);
    expect(r.verdict).toBe("refused");
    expect(r.code).toBe(1);
  });

  it('over every run above, the exit code is 0 exactly when the verdict is "parity"', () => {
    expect(seen.map((s) => s.verdict).sort()).toEqual(["failed", "parity", "refused", "trace tampered"]);
    for (const s of seen) expect(s.code, s.verdict).toBe(s.verdict === "parity" ? 0 : 1);
  });
});
