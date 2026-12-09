/**
 * Toolkit_CLI core: dispatch, `gate` exit codes and `port` with a stubbed
 * provider (task 20.1; Requirements 2.5, 5.6, 18.2, 18.4, 18.6).
 *
 * Runs `run()` from src/toolkit-cli.ts in-process on the javascript->typescript
 * fixture (tests/fixtures/pairs/js-ts) with a temporary runs directory. No
 * network and no key: `port` gets an in-process MockLLMClient through
 * `ctx.services` and "no SIE".
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JS_TS_PAIR, P0_PAIR_NAMES, createDefaultRegistry } from "../../src/adapters/index.js";
import { MockLLMClient } from "../../src/analyst/llm.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import type { PortLlm } from "../../src/engine/port.js";
import { PORT_LLM_SERVICE, PORT_SIE_SERVICE } from "../../src/toolkit-cli/commands/port.js";
import { COMMANDS, EXIT_USAGE, type RunDeps, helpText, run } from "../../src/toolkit-cli.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const FIXTURE = fileURLToPath(new URL("../fixtures/pairs/js-ts/", import.meta.url));
const CORRECT = readFileSync(join(FIXTURE, "port-correct", "pricing.ts"), "utf8");

let root: string;
let runsDir: string;
let ids = 0;
const savedKeys: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const k of KEY_ENV_NAMES) {
    savedKeys[k] = process.env[k];
    delete process.env[k];
  }
  root = mkdtempSync(join(tmpdir(), "twinport-cli-"));
  for (const d of ["source", "port-correct", "port-mutant"]) cpSync(join(FIXTURE, d), join(root, d), { recursive: true });
  runsDir = join(root, "runs");
  mkdirSync(runsDir);
  mkdirSync(join(root, "dest"));
});

afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  for (const k of KEY_ENV_NAMES) {
    if (savedKeys[k] === undefined) delete process.env[k];
    else process.env[k] = savedKeys[k];
  }
});

const deps = (services: Record<string, unknown> = {}): RunDeps => ({
  context: { cwd: root, runsDir, newRunId: () => `cli-test-${++ids}`, registry: () => createDefaultRegistry(), services },
});

async function cli(argv: string[], services?: Record<string, unknown>) {
  let out = "";
  let err = "";
  const code = await run(argv, { out: (t) => (out += t), err: (t) => (err += t) }, undefined, () => "0.0.0", deps(services));
  return { code, out, err };
}

const GATE = ["gate", "--pair", JS_TS_PAIR, "--unit", "src/pricing.js#lineTotal", "--repo", "source", "--budget", "8"];

describe("dispatch", () => {
  it("top-level help lists the registered commands", () => {
    const text = helpText();
    for (const c of COMMANDS) expect(text).toContain(`  ${c.name}`);
    expect(COMMANDS.map((c) => c.name)).toEqual(["init", "pairs", "plan", "record", "replay", "fuzz", "gate", "port", "bench", "report", "audit verify"]);
  });

  it.each(["gate", "port"])("%s --help exits 0 and prints every flag and an example", async (name) => {
    const r = await cli([name, "--help"]);
    expect(r.code).toBe(0);
    const spec = COMMANDS.find((c) => c.name === name)!;
    for (const f of spec.flags) expect(r.out).toContain(`--${f.name}`);
    expect(r.out).toContain(`twinport ${name} --pair`);
  });

  it.each([
    [["gate", "--bogus"], "unknown flag: --bogus"],
    [["gate", "--unit", "x"], "missing required flag: --pair"],
    [["gate", "--pair"], "missing value for --pair"],
    [[...GATE, "--port-dir", "no-such-dir"], "--port-dir: path does not exist"],
    [[...GATE, "--port-dir", "port-correct", "--seed", "one"], "--seed must be an integer"],
    [["gate", "--pair", JS_TS_PAIR, "--unit", "src/missing.js#f", "--repo", "source", "--port-dir", "port-correct"], "--unit: path does not exist"],
  ])("usage error %j exits 2 with the reason and the usage line on stderr", async (argv, reason) => {
    const r = await cli(argv);
    expect(r.code).toBe(EXIT_USAGE);
    expect(r.out).toBe("");
    expect(r.err).toContain(reason);
    expect(r.err).toContain("Usage: twinport gate");
  });

  it("an unknown Language_Pair exits 1 listing every registered pair", async () => {
    const r = await cli(["gate", "--pair", "cobol->go", "--unit", "src/pricing.js#lineTotal", "--repo", "source", "--port-dir", "port-correct"]);
    expect(r.code).toBe(1);
    for (const p of P0_PAIR_NAMES) expect(r.err).toContain(p);
  });

  it("without --approve the Guard gates the run's writes: exit 1, rule id, no report written", async () => {
    const before = existsSync(runsDir) ? readdirSync(runsDir).length : 0;
    const r = await cli([...GATE, "--port-dir", "port-correct"]);
    expect(r.code).toBe(1);
    expect(r.err).toContain("approval required");
    expect(r.err).toContain("G-GATE-7");
    const runDir = join(runsDir, `cli-test-${ids}`);
    expect(existsSync(join(runDir, "output", "reports"))).toBe(false);
    expect(readdirSync(runsDir).length).toBe(before + 1);
  });
});

describe("gate and port on javascript->typescript (offline)", () => {
  requireToolchain(() => {
    for (const tc of createDefaultRegistry().get(JS_TS_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it('gate on the correct port exits 0 and prints verdict "parity" and the Parity_Report path', async () => {
    const r = await cli([...GATE, "--port-dir", "port-correct", "--approve"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("verdict: parity");
    const report = /^report: (.+)$/m.exec(r.out)?.[1];
    expect(report).toBeDefined();
    expect(JSON.parse(readFileSync(report!, "utf8"))).toMatchObject({ verdict: "parity", unit: "src/pricing.js#lineTotal" });
    expect(r.out).toMatch(/^patch: /m);
  });

  it("gate on the mutant port exits 1 with verdict failed (divergence)", async () => {
    const r = await cli([...GATE, "--port-dir", "port-mutant", "--approve"]);
    expect(r.code).toBe(1);
    expect(r.out).toContain("verdict: failed (divergence)");
    expect(r.out).toMatch(/^report: .+\.parity\.json$/m);
    expect(r.out).not.toMatch(/^patch: /m);
  });

  it("gate against a recorded Trace_File (--trace) gives the same verdict", async () => {
    const first = await cli([...GATE, "--port-dir", "port-correct", "--approve"]);
    const trace = /^trace: (.+)$/m.exec(first.out)?.[1];
    expect(trace).toBeDefined();
    const r = await cli([...GATE, "--port-dir", "port-correct", "--trace", trace!, "--approve"]);
    expect(r.code).toBe(0);
    expect(r.out).toContain("verdict: parity");
  });

  it("port with a stubbed provider returning the correct port exits 0 at parity", async () => {
    const llm = new MockLLMClient(() => ({ text: `\`\`\`ts\n${CORRECT}\`\`\`\n`, usage: { inputTokens: 900, outputTokens: 120 }, providerModel: "fake-model" }));
    const portLlm = (): PortLlm => ({ client: llm, label: "fake/fake-model" });
    const r = await cli(
      ["port", "--pair", JS_TS_PAIR, "--unit", "src/pricing.js#lineTotal", "--repo", "source", "--port-dir", "dest", "--budget", "8", "--approve"],
      { [PORT_LLM_SERVICE]: portLlm, [PORT_SIE_SERVICE]: () => undefined },
    );
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(llm.calls).toBe(1);
    expect(r.out).toContain("verdict: parity");
    expect(r.out).toContain("context: no SIE");
    expect(r.out).toContain("port files: src/pricing.ts");
    // The destination is only read; the port lives in the run's sandbox.
    expect(readdirSync(join(root, "dest"))).toEqual([]);
    const ledger = JSON.parse(readFileSync(/^cost ledger: (.+)$/m.exec(r.out)![1], "utf8"));
    expect(ledger.run).toMatchObject({ llmInputTokens: 900, llmOutputTokens: 120 });
  });
});
