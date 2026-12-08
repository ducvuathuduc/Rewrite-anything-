import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { findPython, requireToolchain } from "../helpers/toolchains.js";

// Task 4.3 (Req 6.3): the Node and Python harness preambles pin the clock, zone,
// locale and seed, and reapply them per Case. Each check runs the preamble's
// self-test in a child process and reads its one JSON line from stdout.

const root = join(__dirname, "..", "..");
const nodeSelftest = join(root, "harness", "node", "selftest.mjs");
const pySelftest = join(root, "harness", "python", "selftest.py");

const INSTANT = "2026-03-01T05:30:00.000Z";
const INSTANT_MS = Date.parse(INSTANT);

/** Only what the interpreters need to start, plus a host zone the pin must override. */
function childEnv(): NodeJS.ProcessEnv {
  const keep = ["PATH", "Path", "SystemRoot", "SYSTEMROOT", "TEMP", "TMP", "HOME", "USERPROFILE", "LOCALAPPDATA"];
  const env: NodeJS.ProcessEnv = { TZ: "America/New_York", PYTHONHASHSEED: "0", PYTHONIOENCODING: "utf-8" };
  for (const name of keep) if (process.env[name] !== undefined) env[name] = process.env[name];
  return env;
}

function runJson(cmd: string, args: string[]): Record<string, any> {
  const res = spawnSync(cmd, args, { env: childEnv(), encoding: "utf8", timeout: 30_000 });
  if (res.error) throw res.error;
  expect(res.status, res.stderr).toBe(0);
  const lines = res.stdout.trim().split(/\r?\n/);
  expect(lines).toHaveLength(1);
  return JSON.parse(lines[0]!);
}


describe("Node preamble (harness/node/preamble.mjs)", () => {
  const env = { instant: INSTANT, zone: "Asia/Ho_Chi_Minh", locale: "vi-VN", seed: 42 };
  const out = runJson(process.execPath, [nodeSelftest, JSON.stringify(env)]);

  it("pins Date.now, no-arg Date, Date() and performance.now", () => {
    expect(out.applied).toEqual(env);
    expect(out.first.dateNow).toBe(INSTANT_MS);
    expect(out.first.newDateIso).toBe(INSTANT);
    expect(out.first.ctorDateIso).toBe(INSTANT);
    expect(out.first.dateCall).toMatch(/^Sun Mar 01 2026 12:30:00 GMT\+0700/);
    expect(out.first.perfNow).toBe(0);
  });

  it("uses the pinned zone and locale, not the host's", () => {
    expect(out.first.localHour).toBe(12);
    expect(out.first.offsetMinutes).toBe(-420);
    expect(out.first.intlLocale).toBe("vi-VN");
    expect(out.first.localeNumber).toBe("1.234.567,891");
  });

  it("reapplies the seed per Case and rejects an invalid seed without changing state", () => {
    expect(new Set(out.first.random).size).toBe(3);
    expect(out.again).toEqual(out.first);
    expect(out.rejected).toMatch(/seed -1 rejected/);
    expect(out.afterReject).toBe(INSTANT_MS);
  });

  it("gives a different sequence for a different seed", () => {
    const other = runJson(process.execPath, [nodeSelftest, JSON.stringify({ ...env, seed: 43 })]);
    expect(other.first.random).not.toEqual(out.first.random);
  });
});

describe("Python preamble (harness/python/twinport_preamble.py)", () => {
  // Etc/GMT-7 is UTC+07:00 and needs no IANA zone data, which Windows Python lacks
  // unless the tzdata package is installed.
  const env = { instant: INSTANT, zone: "Etc/GMT-7", locale: "vi-VN", seed: 42 };
  let pyCmd = "";
  const run = (e: object) => runJson(pyCmd, [pySelftest, JSON.stringify(e)]);
  let out: Record<string, any> = {};
  requireToolchain(() => {
    // A missing Python fails every check here with the toolchain name (Requirement 11.7).
    pyCmd = findPython();
    out = run(env);
  });

  it("pins time.time, datetime.now/utcnow/today and the monotonic clocks", () => {
    expect(out.applied).toMatchObject(env);
    expect(out.first.time).toBe(INSTANT_MS / 1000);
    expect(out.first.timeNs).toBe(INSTANT_MS * 1_000_000);
    expect(out.first.perfCounter).toBe(0);
    expect(out.first.monotonic).toBe(0);
    expect(out.first.nowIso).toBe("2026-03-01T12:30:00");
    expect(out.first.nowAwareIso).toBe("2026-03-01T05:30:00+00:00");
    expect(out.first.utcnowIso).toBe("2026-03-01T05:30:00");
    expect(out.first.todayIso).toBe("2026-03-01");
    expect(out.first.timestamp).toBe(INSTANT_MS / 1000);
    expect(out.first.isinstanceReal).toBe(true);
  });

  it("uses the pinned zone and locale", () => {
    expect(out.first.localHour).toBe(12);
    expect(out.first.localeConv).toBe(",");
  });

  it("reapplies the seed per Case and rejects an invalid seed without changing state", () => {
    expect(new Set(out.first.random).size).toBe(3);
    expect(out.again).toEqual(out.first);
    expect(out.rejected).toMatch(/seed -1 rejected/);
    expect(out.afterReject).toBe(INSTANT_MS / 1000);
    expect(run({ ...env, seed: 43 }).first.random).not.toEqual(out.first.random);
  });

  it("applies a named IANA zone or rejects it by field name", () => {
    const res = spawnSync(pyCmd, [pySelftest, JSON.stringify({ ...env, zone: "Asia/Ho_Chi_Minh" })], {
      env: childEnv(),
      encoding: "utf8",
      timeout: 30_000,
    });
    if (res.status === 0) {
      expect(JSON.parse(res.stdout.trim()).first.localHour).toBe(12);
    } else {
      expect(res.stderr).toMatch(/Pinned_Environment zone 'Asia\/Ho_Chi_Minh' rejected/);
    }
  });
});
