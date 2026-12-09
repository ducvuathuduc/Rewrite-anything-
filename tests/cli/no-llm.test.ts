/**
 * Toolkit_CLI with no LLM key (task 20.3; Requirement 18.8).
 *
 * `init`, `pairs`, `plan`, `record`, `replay`, `fuzz`, `gate`, `report` and
 * `audit verify` complete (exit 0) with no LLM or SIE key in the environment
 * and make zero LLM calls; `port` refuses before it writes any file.
 *
 * The built CLI runs as a child process in a sandbox root made by
 * scripts/legacy-baseline.ts (`makeSandbox`): a copy of a fresh tsc build of
 * src/ (plus harness/), no .env (so no key can load from a file), a child env
 * with every SIE_, FIREWORKS_, STEPFUN_ and LEBREL_ variable removed, and
 * global fetch (the only network path in src/) replaced by a preload that
 * prints a marker and throws. A run with the marker on stderr made a network
 * call, so any LLM call shows up. A control run gives `port` a fake key
 * (built at runtime) and checks that its LLM call does hit the marker, so the
 * detector is known to work.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JS_TS_PAIR, createDefaultRegistry } from "../../src/adapters/index.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import { COMMANDS } from "../../src/toolkit-cli.js";
import { NETWORK_BLOCKED_MARKER, childEnv, makeSandbox, removeSandbox } from "../../scripts/legacy-baseline.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
const FIXTURE = join(REPO, "tests", "fixtures", "pairs", "js-ts");

/** The commands Requirement 18.8 names. */
const NO_LLM_COMMANDS = ["init", "pairs", "record", "replay", "fuzz", "gate", "report", "audit verify"];

let buildDir = "";
let root = "";
let work = "";

beforeAll(() => {
  const parent = join(REPO, "node_modules", ".cache", "twinport-no-llm");
  mkdirSync(parent, { recursive: true });
  buildDir = mkdtempSync(join(parent, "build-"));
  const tsc = join(REPO, "node_modules", "typescript", "bin", "tsc");
  const r = spawnSync(process.execPath, [tsc, "-p", join(REPO, "tsconfig.json"), "--outDir", buildDir], { cwd: REPO, encoding: "utf-8" });
  if (r.status !== 0) throw new Error(`tsc failed:\n${r.stdout}\n${r.stderr}`);
  root = makeSandbox({ distDir: buildDir, checkout: REPO, miniSrc: join(REPO, "tests", "fixtures", "mini-src") });
  cpSync(join(REPO, "harness"), join(root, "harness"), { recursive: true });
  work = join(root, "work");
  for (const d of ["source", "port-correct"]) cpSync(join(FIXTURE, d), join(work, d), { recursive: true });
}, 180_000);

afterAll(() => {
  if (root) removeSandbox(root);
  if (buildDir) rmSync(buildDir, { recursive: true, force: true });
});

interface Run {
  code: number | null;
  out: string;
  err: string;
  network: boolean;
}

/** Runs the built `twinport` in the sandbox, cwd `work`, with `env` (default: the parent env without any key). */
function twinport(args: string[], env: NodeJS.ProcessEnv = childEnv(process.env)): Run {
  const preload = pathToFileURL(join(root, "no-network.mjs")).href;
  const r = spawnSync(process.execPath, ["--import", preload, join(root, "dist", "toolkit-cli.js"), ...args], {
    cwd: work,
    env,
    encoding: "utf-8",
    timeout: 120_000,
    windowsHide: true,
  });
  if (r.error) throw r.error;
  const err = r.stderr ?? "";
  return { code: r.status, out: r.stdout ?? "", err, network: err.includes(NETWORK_BLOCKED_MARKER) };
}

function expectOk(r: Run): void {
  expect(r.network, `network call made\n${r.err}`).toBe(false);
  expect(r.code, `stdout:\n${r.out}\nstderr:\n${r.err}`).toBe(0);
}

/** Every file under `dir` with its size, relative and sorted. */
function tree(dir: string): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  const walk = (d: string): void => {
    for (const name of readdirSync(d)) {
      const p = join(d, name);
      const st = statSync(p);
      if (st.isDirectory()) walk(p);
      else out.push(`${relative(dir, p)} ${st.size}`);
    }
  };
  walk(dir);
  return out.sort();
}

const UNIT = ["--pair", JS_TS_PAIR, "--unit", "src/pricing.js#lineTotal", "--repo", "source", "--runs-dir", "runs"];

describe("dispatch table", () => {
  it("marks port and bench as making LLM calls", () => {
    expect(COMMANDS.filter((c) => c.usesLlm).map((c) => c.name)).toEqual(["port", "bench"]);
    for (const name of NO_LLM_COMMANDS) expect(COMMANDS.find((c) => c.name === name)?.usesLlm, name).toBe(false);
  });
});

describe("built CLI with no LLM key and the network blocked", () => {
  requireToolchain(() => {
    for (const tc of createDefaultRegistry().get(JS_TS_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it("the sandbox has no .env and the child env holds no key", () => {
    expect(existsSync(join(root, ".env"))).toBe(false);
    const env = childEnv(process.env);
    for (const k of KEY_ENV_NAMES) expect(env[k], k).toBeUndefined();
  });

  let trace = "";
  let report = "";
  let audit = "";

  it("init, pairs and plan complete without a network call", () => {
    expectOk(twinport(["init"]));
    expect(existsSync(join(work, "twinport.config.json"))).toBe(true);
    const pairs = twinport(["pairs"]);
    expectOk(pairs);
    expect(pairs.out).toContain(JS_TS_PAIR);
    expectOk(twinport(["pairs", "--pair", JS_TS_PAIR]));
    const plan = twinport(["plan", "--pair", JS_TS_PAIR, "--repo", "source"]);
    expectOk(plan);
    expect(plan.out).toContain("src/pricing.js#lineTotal");
  });

  it("record, replay, fuzz and gate complete without a network call", () => {
    const rec = twinport(["record", ...UNIT, "--config", "twinport.config.json", "--budget", "4", "--approve"]);
    expectOk(rec);
    trace = /^trace: (.+)$/m.exec(rec.out)![1];
    const rep = twinport(["replay", ...UNIT, "--trace", trace, "--port-dir", "port-correct", "--approve"]);
    expectOk(rep);
    expect(rep.out).toContain("verdict: parity");
    const fz = twinport(["fuzz", ...UNIT, "--port-dir", "port-correct", "--budget", "4", "--approve"]);
    expectOk(fz);
    expect(fz.out).toContain("verdict: parity");
    const g = twinport(["gate", ...UNIT, "--port-dir", "port-correct", "--trace", trace, "--approve"]);
    expectOk(g);
    expect(g.out).toContain("verdict: parity");
    report = /^report: (.+)$/m.exec(g.out)![1];
    audit = /^audit log: (.+)$/m.exec(g.out)![1];
  });

  it("report and audit verify complete without a network call", () => {
    const r = twinport(["report", "--report", report]);
    expectOk(r);
    expect(r.out).toContain("verdict: parity");
    expect(r.out).toContain("context: no SIE");
    const a = twinport(["audit", "verify", "--audit", audit]);
    expectOk(a);
    expect(a.out).toContain("intact: yes");
  });

  it("port refuses before writing any file", () => {
    const before = tree(work);
    const r = twinport(["port", ...UNIT, "--port-dir", "port-correct", "--budget", "4", "--approve"]);
    expect(r.network).toBe(false);
    expect(r.code).toBe(1);
    expect(r.out).toBe("");
    expect(r.err).toContain("port needs an LLM key");
    expect(r.err).toContain("STEPFUN_API_KEY");
    expect(tree(work)).toEqual(before);
  });

  it("control: with a fake key set, port's LLM call reaches the network blocker", () => {
    const fake = ["fake", "stepfun", "key", "for", "no-llm", "test", String(Date.now())].join("-");
    const r = twinport(["port", ...UNIT, "--port-dir", "port-correct", "--budget", "4", "--approve"], { ...childEnv(process.env), STEPFUN_API_KEY: fake });
    expect(r.network, `stdout:\n${r.out}\nstderr:\n${r.err}`).toBe(true);
    expect(r.code).toBe(1);
    expect(r.out + r.err).not.toContain(fake);
  });
});
