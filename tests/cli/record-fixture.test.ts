/**
 * `record` reads a fixture file before it plans the Fuzzer (task 20.4;
 * Requirements 11.2, 11.3).
 *
 * Without the fixture, an untyped parameter inferred from the test calls has no
 * datetime member, so the Fuzzer plans no datetime Edge_Set Cases. With a
 * fixture holding a datetime value, the signature, scanner and Recorder see the
 * same type and the plan contains the datetime Edge_Set.
 */
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { TS_GO_PAIR, createDefaultRegistry } from "../../src/adapters/index.js";
import { parseTrace } from "../../src/engine/trace-codec.js";
import { run } from "../../src/toolkit-cli.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const FIXTURE = fileURLToPath(new URL("../fixtures/node-patterns/", import.meta.url));

let root: string;
let runsDir: string;
let fixtureFile: string;
let ids = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-record-fixture-"));
  cpSync(join(FIXTURE, "ts-unknown"), join(root, "source"), { recursive: true });
  runsDir = join(root, "runs");
  mkdirSync(runsDir);
  fixtureFile = join(root, "fixture.json");
  writeFileSync(fixtureFile, '{"origin":"real","args":[{"t":"datetime","v":{"ms":"5"}}]}\n');
});

afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

async function record(extra: string[]): Promise<{ code: number; out: string; err: string }> {
  let out = "";
  let err = "";
  const code = await run(
    [
      "record",
      "--pair",
      TS_GO_PAIR,
      "--unit",
      "src/check.ts#isNumberLike",
      "--repo",
      join(root, "source"),
      "--runs-dir",
      runsDir,
      "--budget",
      "5",
      "--approve",
      ...extra,
    ],
    { out: (t) => (out += t), err: (t) => (err += t) },
    undefined,
    () => "0.0.0",
    { context: { cwd: root, runsDir, newRunId: () => `record-fixture-${++ids}`, registry: () => createDefaultRegistry() } },
  );
  return { code, out, err };
}

function entriesOf(out: string) {
  const trace = /^trace: (.+)$/m.exec(out)?.[1];
  expect(trace).toBeDefined();
  const parsed = parseTrace(readFileSync(trace!, "utf8"));
  expect(parsed.ok).toBe(true);
  return parsed.ok ? parsed.entries : [];
}

describe("record with and without a fixture", () => {
  requireToolchain(() => {
    for (const tc of createDefaultRegistry().get(TS_GO_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it("plans datetime Edge_Set Cases when the fixture shows a datetime", async () => {
    const r = await record(["--fixture", fixtureFile]);
    expect(r.code, r.err).toBe(0);
    const entries = entriesOf(r.out);
    expect(
      entries.some(
        (e) => e.origin === "generated" && JSON.stringify(e.args[0]) === JSON.stringify({ t: "datetime", v: { ms: "1709164800000" } }),
      ),
    ).toBe(true);
  });

  it("plans no datetime Case without the fixture", async () => {
    const r = await record([]);
    expect(r.code, r.err).toBe(0);
    const entries = entriesOf(r.out);
    expect(entries.some((e) => e.origin === "generated" && e.args.some((a) => a.t === "datetime"))).toBe(false);
  });
});
