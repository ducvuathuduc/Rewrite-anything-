// Adapter registry with the fixture Adapter_Pair (task 3.3; Requirements 2.4, 2.5, 2.6).
// Version queries run the real Node binary; adapters are the in-memory fixtures.
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../../src/audit.js";
import { CANONICAL_TAGS, canonicalEquals, int } from "../../src/engine/canonical.js";
import type { Case } from "../../src/engine/types.js";
import {
  InvalidPairError,
  ToolchainMissingError,
  UnknownPairError,
  createRegistry,
} from "../../src/adapters/registry.js";
import type { AdapterPair, CaseResult, ToolchainReq } from "../../src/adapters/types.js";
import {
  ALTERNATE_VALUE,
  FIXTURE_PAIR,
  FixtureLog,
  TIMEOUT_MESSAGE,
  addUnit,
  fixtureEnv,
  fixturePair,
  plantedProject,
} from "../helpers/fixture-adapters.js";

function tmpDir(): string {
  return mkdtempSync(join(tmpdir(), "registry-3-3-"));
}

function auditIn(dir: string): { audit: AuditLog; path: string } {
  const path = join(dir, "audit.jsonl");
  return { audit: new AuditLog(path, "run-registry-3-3", []), path };
}

/** A toolchain whose version query is a Node one-liner. */
function nodeTool(adapter: "source" | "target", name: string, script: string, envVars: string[] = []): ToolchainReq {
  return {
    adapter,
    name,
    versionQuery: { command: process.execPath, args: ["-e", script] },
    installHint: `install ${name}: see https://example.test/${name}`,
    envVars,
  };
}

/** A toolchain whose version query creates `marker`, so a test can prove it never ran. */
function markerTool(marker: string): ToolchainReq {
  return nodeTool("source", "markerc", `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "ran"); console.log("markerc 1")`);
}

function otherPair(sourceLang: string, targetLang: string): AdapterPair {
  return { ...fixturePair(), pair: `${sourceLang}->${targetLang}`, sourceLang, targetLang };
}

describe("registry with the fixture Adapter_Pair (Requirement 2.6)", () => {
  it("registers the fixture pair: a Type_Map row per Canonical_Value type and timeout -> timeout", () => {
    const reg = createRegistry([fixturePair()]);
    expect(reg.names()).toEqual([FIXTURE_PAIR]);
    const p = reg.get(FIXTURE_PAIR);
    expect(p.typeMap.map((r) => r.canonical).sort()).toEqual([...CANONICAL_TAGS].sort());
    expect(p.typeMap.find((r) => r.canonical === "int")?.targetIntRange).toEqual({
      min: "-9223372036854775808",
      max: "9223372036854775807",
    });
    expect(p.errorMap).toContainEqual({ source: "timeout", target: "timeout" });
  });

  it("prints every Type_Map row and every Error_Map row", () => {
    const reg = createRegistry([fixturePair()]);
    const text = reg.tables(FIXTURE_PAIR);
    const p = reg.get(FIXTURE_PAIR);
    for (const r of p.typeMap) {
      expect(text).toMatch(new RegExp(`^${r.canonical}\\s+${r.source}\\s+${r.target}`, "m"));
    }
    expect(text).toMatch(/^undefined\s+undefined\s+unsupported$/m);
    expect(text).toContain("-9223372036854775808..9223372036854775807");
    for (const r of p.errorMap) expect(text).toMatch(new RegExp(`^${r.source}\\s+${r.target}$`, "m"));
  });

  it("refuses a fixture pair whose Type_Map lacks a type or whose Error_Map lacks timeout", () => {
    const base = fixturePair();
    expect(() => createRegistry([{ ...base, typeMap: base.typeMap.filter((r) => r.canonical !== "decimal") }])).toThrow(
      /no row for decimal/,
    );
    expect(() => createRegistry([{ ...base, errorMap: base.errorMap.filter((r) => r.source !== "timeout") }])).toThrow(
      InvalidPairError,
    );
    const noWidth = base.typeMap.map((r) => (r.canonical === "int" ? { ...r, targetIntRange: undefined } : r));
    expect(() => createRegistry([{ ...base, typeMap: noWidth }])).toThrow(/integer width/);
  });
});

describe("unknown Language_Pair (Requirement 2.5)", () => {
  it("lists every registered pair and runs no toolchain query", async () => {
    const dir = tmpDir();
    const marker = join(dir, "queried.txt");
    const fx = fixturePair(plantedProject(), { toolchains: [markerTool(marker)] });
    const reg = createRegistry([fx, otherPair("alpha", "beta")]);
    const { audit, path } = auditIn(dir);

    const err = await reg.checkToolchains("fixsrc->nowhere", { audit }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnknownPairError);
    const e = err as UnknownPairError;
    expect(e.exitCode).not.toBe(0);
    expect(e.registered).toEqual([FIXTURE_PAIR, "alpha->beta"]);
    expect(e.message).toContain(`${FIXTURE_PAIR}, alpha->beta`);
    expect(() => reg.tables("fixsrc->nowhere")).toThrow(/fixsrc->fixtgt, alpha->beta/);

    expect(existsSync(marker)).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(fx.log.count()).toBe(0);
  });
});

describe("toolchain check (Requirement 2.4)", () => {
  it("records each version in the Audit_Log and passes only declared variables to the query", async () => {
    const dir = tmpDir();
    const script = 'console.log(JSON.stringify({home: process.env.FIXTGT_HOME ?? null, key: process.env.OPENAI_API_KEY ?? null}))';
    const reg = createRegistry([
      fixturePair(plantedProject(), {
        toolchains: [nodeTool("source", "fixsrcc", "console.log('fixsrcc 1.0.0')"), nodeTool("target", "fixtgtc", script, ["FIXTGT_HOME"])],
      }),
    ]);
    const { audit, path } = auditIn(dir);
    const env = { ...process.env, FIXTGT_HOME: "/opt/fixtgt", OPENAI_API_KEY: "sk-fixture-not-a-key" };

    const results = await reg.checkToolchains(FIXTURE_PAIR, { audit, env });
    expect(results.map((r) => [r.adapter, r.language, r.toolchain, r.status])).toEqual([
      ["source", "fixsrc", "fixsrcc", "ok"],
      ["target", "fixtgt", "fixtgtc", "ok"],
    ]);
    expect(results[0].version).toBe("fixsrcc 1.0.0");
    expect(JSON.parse(results[1].version)).toEqual({ home: "/opt/fixtgt", key: null });

    const events = AuditLog.readAll(path);
    expect(events.map((ev) => [ev.detail.adapter, ev.detail.toolchain, ev.detail.status])).toEqual([
      ["source", "fixsrcc", "ok"],
      ["target", "fixtgtc", "ok"],
    ]);
    expect(AuditLog.verifyChain(path).ok).toBe(true);
  });

  it("stops before any adapter runs, naming each failed toolchain and its install hint", async () => {
    const dir = tmpDir();
    const missing: ToolchainReq = {
      adapter: "target",
      name: "fixtgt-missing",
      versionQuery: { command: "twinport-no-such-toolchain-3-3", args: ["--version"] },
      installHint: "install fixtgt-missing: see https://example.test/fixtgt-missing",
      envVars: [],
    };
    const fx = fixturePair(plantedProject(), {
      toolchains: [nodeTool("source", "fixsrc-fail", "process.exit(2)"), missing],
    });
    const reg = createRegistry([fx]);
    const { audit, path } = auditIn(dir);

    const err = await reg.checkToolchains(FIXTURE_PAIR, { audit }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ToolchainMissingError);
    const e = err as ToolchainMissingError;
    expect(e.exitCode).not.toBe(0);
    expect(e.failures.map((f) => [f.toolchain, f.status])).toEqual([
      ["fixsrc-fail", "exit code"],
      ["fixtgt-missing", "not found"],
    ]);
    for (const f of e.failures) {
      expect(e.message).toContain(`"${f.toolchain}"`);
      expect(e.message).toContain(f.installHint);
    }
    expect(AuditLog.readAll(path).map((ev) => ev.detail.status)).toEqual(["exit code", "not found"]);
    expect(fx.log.count()).toBe(0);
    expect(fx.log.builds).toEqual([]);
  });

  it("stops on a version query with no answer within the limit", async () => {
    const reg = createRegistry([
      fixturePair(plantedProject(), { toolchains: [nodeTool("target", "fixtgt-slow", "setInterval(() => {}, 1000)")] }),
    ]);
    const { audit } = auditIn(tmpDir());
    const started = Date.now();
    const err = await reg.checkToolchains(FIXTURE_PAIR, { audit, timeoutMs: 400 }).catch((e: unknown) => e);
    expect(Date.now() - started).toBeLessThan(5000);
    expect(err).toBeInstanceOf(ToolchainMissingError);
    expect((err as ToolchainMissingError).failures[0].status).toBe("timeout");
    expect((err as ToolchainMissingError).message).toContain("install fixtgt-slow");
  });
});

describe("fixture adapters behind the registry", () => {
  const args = [int(5), int(3)];
  const cs: Case = { origin: "generated", seed: 7, args };
  const env = fixtureEnv();

  async function runBoth(symbol: string, times = 1): Promise<{ source: CaseResult[]; target: CaseResult[] }> {
    const p = createRegistry([fixturePair()]).get(FIXTURE_PAIR);
    const src = p.source();
    const tgt = p.target();
    const [ref] = (await src.discoverUnits("/repo")).filter((u) => u.symbol === symbol);
    const sig = await src.readSignature("/repo", ref);
    expect((await tgt.build("/port")).exitCode).toBe(0);
    const source: CaseResult[] = [];
    const target: CaseResult[] = [];
    for (let i = 0; i < times; i++) {
      source.push(await src.runCase("/repo", sig, cs, env));
      target.push(await tgt.runCase("/port", sig, cs, env));
    }
    return { source, target };
  }

  const value = (r: CaseResult) => (r.kind === "return" ? r.value : undefined);

  it("discovers every planted unit and harvests its Real_Inputs", async () => {
    const src = fixturePair().source();
    const units = await src.discoverUnits("/repo");
    expect(units.map((u) => u.symbol)).toEqual([
      "correct",
      "mutant",
      "alternating",
      "throw",
      "timeout",
      "missing",
      "alternating_source",
      "missing_source",
    ]);
    const sig = await src.readSignature("/repo", units[0]);
    expect(sig.params.map((p) => p.name)).toEqual(["a", "b"]);
    const h = await src.harvestRealInputs("/repo", sig);
    expect(h.cases.map((c) => c.origin)).toEqual(["real", "real"]);
    expect(h.skipped).toBe(0);
  });

  it("correct: target equals source", async () => {
    const { source, target } = await runBoth("correct");
    expect(value(source[0])).toEqual(int(8));
    expect(canonicalEquals(value(target[0])!, value(source[0])!)).toBe(true);
  });

  it("mutant: one operator differs", async () => {
    const { source, target } = await runBoth("mutant");
    expect(value(source[0])).toEqual(int(8));
    expect(value(target[0])).toEqual(int(2));
  });

  it("alternating: the same Case gives two outputs on successive calls", async () => {
    const { target } = await runBoth("alternating", 3);
    expect(target.map(value)).toEqual([int(8), int(2), int(8)]);
  });

  it("alternating without a mutant falls back to a fixed value", async () => {
    const unit = addUnit("alt_plain", { mutant: undefined, source: { kind: "alternating" } });
    const src = fixturePair({ units: [unit] }).source();
    const sig = await src.readSignature("/repo", unit.ref);
    const out = [await src.runCase("/repo", sig, cs, env), await src.runCase("/repo", sig, cs, env)];
    expect(out.map(value)).toEqual([int(8), ALTERNATE_VALUE]);
  });

  it("throw, timeout and missing", async () => {
    expect((await runBoth("throw")).target[0]).toEqual({
      kind: "throw",
      error: { kind: "ErrRange", message: "planted throw" },
      stdout: "",
      mutated: [],
    });
    expect((await runBoth("timeout")).target[0]).toEqual({
      kind: "throw",
      error: { kind: "timeout", message: TIMEOUT_MESSAGE },
      stdout: "",
      mutated: [],
    });
    expect((await runBoth("missing")).target[0]).toEqual({ kind: "missing", reason: "planted: no observation" });
    expect((await runBoth("missing_source")).source[0]).toEqual({ kind: "missing", reason: "planted: unrecordable" });
  });

  it("is deterministic across fresh adapter instances and logs every call", async () => {
    const a = await runBoth("alternating_source", 2);
    const b = await runBoth("alternating_source", 2);
    expect(b).toEqual(a);
    expect(a.source.map(value)).toEqual([int(8), int(2)]);

    const log = new FixtureLog();
    const p = fixturePair(plantedProject(), { log });
    const tgt = p.target();
    const sig = await p.source().readSignature("/repo", { file: "src/math.fx", symbol: "correct" });
    expect(await tgt.runCase("/port", sig, cs, env)).toEqual({ kind: "missing", reason: "port not built" });
    await tgt.build("/port");
    await tgt.runCase("/port", sig, cs, env);
    expect(log.builds).toEqual(["/port"]);
    expect(log.count("target")).toBe(2);
    expect(log.count("source")).toBe(0);
  });

  it("maps an implementation error kind through the Error_Map on the target side", async () => {
    const unit = addUnit("bad_args");
    const p = fixturePair({ units: [unit] });
    const sig = await p.source().readSignature("/repo", unit.ref);
    const bad: Case = { origin: "generated", args: [int(1)] };
    const tgt = p.target();
    await tgt.build("/port");
    expect(await p.source().runCase("/repo", sig, bad, env)).toMatchObject({ kind: "throw", error: { kind: "TypeError" } });
    expect(await tgt.runCase("/port", sig, bad, env)).toMatchObject({ kind: "throw", error: { kind: "ErrType" } });
  });

  it("limits a planted behaviour to the Cases `when` accepts", async () => {
    const unit = addUnit("odd_only", { target: { kind: "timeout", when: (xs) => xs[1]?.t === "int" && BigInt(xs[1].v) % 2n === 1n } });
    const p = fixturePair({ units: [unit] });
    const sig = await p.source().readSignature("/repo", unit.ref);
    const tgt = p.target();
    await tgt.build("/port");
    expect(await tgt.runCase("/port", sig, { origin: "generated", args: [int(1), int(3)] }, env)).toMatchObject({
      error: { kind: "timeout" },
    });
    expect(value(await tgt.runCase("/port", sig, { origin: "generated", args: [int(1), int(2)] }, env))).toEqual(int(3));
  });

  it("a failing build leaves the port unbuilt", async () => {
    const p = fixturePair(plantedProject(), { build: { exitCode: 2, output: "planted build failure" } });
    const tgt = p.target();
    const sig = await p.source().readSignature("/repo", { file: "src/math.fx", symbol: "correct" });
    expect(await tgt.build("/port")).toEqual({ exitCode: 2, output: "planted build failure" });
    expect(await tgt.runCase("/port", sig, cs, env)).toEqual({ kind: "missing", reason: "port not built" });
  });
});
