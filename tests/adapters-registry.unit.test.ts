// Adapter registry mechanism (task 3.2; Requirements 2.3, 2.4, 2.5, 2.6).
// Toolchain queries run the real Node binary; no mocks.
import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AuditLog } from "../src/audit.js";
import { CANONICAL_TAGS } from "../src/engine/canonical.js";
import {
  InvalidPairError,
  ToolchainMissingError,
  UnknownPairError,
  createRegistry,
} from "../src/adapters/registry.js";
import type { AdapterPair, SourceAdapter, TargetAdapter, ToolchainReq, TypeMapRow } from "../src/adapters/types.js";

const noSource = (): SourceAdapter => {
  throw new Error("not used");
};
const noTarget = (): TargetAdapter => {
  throw new Error("not used");
};

function typeMap(): TypeMapRow[] {
  return CANONICAL_TAGS.map((t) =>
    t === "int"
      ? { canonical: t, source: "number", target: "int64", targetIntRange: { min: "-9223372036854775808", max: "9223372036854775807" } }
      : { canonical: t, source: `s_${t}`, target: t === "undefined" ? "unsupported" : `t_${t}` },
  );
}

function pair(sourceLang: string, targetLang: string, toolchains: ToolchainReq[] = []): AdapterPair {
  return {
    pair: `${sourceLang}->${targetLang}`,
    sourceLang,
    targetLang,
    source: noSource,
    target: noTarget,
    typeMap: typeMap(),
    errorMap: [
      { source: "RangeError", target: "ErrRange" },
      { source: "timeout", target: "timeout" },
    ],
    toolchains,
  };
}

function nodeTool(adapter: "source" | "target", name: string, script: string): ToolchainReq {
  return {
    adapter,
    name,
    versionQuery: { command: process.execPath, args: ["-e", script] },
    installHint: `install ${name} from example.test`,
    envVars: [],
  };
}

function tmpAudit(): { audit: AuditLog; path: string } {
  const path = join(mkdtempSync(join(tmpdir(), "registry-")), "audit.jsonl");
  return { audit: new AuditLog(path, "run-registry", []), path };
}

describe("adapter registry", () => {
  it("lists pairs in registration order and looks them up", () => {
    const reg = createRegistry([pair("alpha", "beta"), pair("gamma", "beta")]);
    expect(reg.names()).toEqual(["alpha->beta", "gamma->beta"]);
    expect(reg.has("gamma->beta")).toBe(true);
    expect(reg.get("alpha->beta").targetLang).toBe("beta");
  });

  it("stops on an unknown pair, listing every registered pair, before any toolchain query", async () => {
    const reg = createRegistry([pair("alpha", "beta"), pair("gamma", "beta")]);
    expect(() => reg.get("alpha->delta")).toThrow(UnknownPairError);
    expect(() => reg.tables("alpha->delta")).toThrow(/alpha->beta, gamma->beta/);
    const { audit, path } = tmpAudit();
    const err = await reg.checkToolchains("alpha->delta", { audit }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(UnknownPairError);
    expect((err as UnknownPairError).registered).toEqual(["alpha->beta", "gamma->beta"]);
    expect((err as UnknownPairError).exitCode).not.toBe(0);
    expect(existsSync(path)).toBe(false);
  });

  it("rejects pairs that break the table rules", () => {
    const noInt = { ...pair("a", "b"), typeMap: typeMap().filter((r) => r.canonical !== "set") };
    expect(() => createRegistry([noInt])).toThrow(/no row for set/);
    const noWidth = { ...pair("a", "b"), typeMap: typeMap().map((r) => (r.canonical === "int" ? { ...r, targetIntRange: undefined } : r)) };
    expect(() => createRegistry([noWidth])).toThrow(/integer width/);
    const noTimeout = { ...pair("a", "b"), errorMap: [{ source: "RangeError", target: "ErrRange" }] };
    expect(() => createRegistry([noTimeout])).toThrow(/timeout/);
    expect(() => createRegistry([{ ...pair("a", "b"), pair: "a-b" }])).toThrow(InvalidPairError);
    expect(() => createRegistry([pair("a", "b"), pair("a", "b")])).toThrow(/registered twice/);
  });

  it("prints both tables with every row", () => {
    const text = createRegistry([pair("alpha", "beta")]).tables("alpha->beta");
    for (const t of CANONICAL_TAGS) expect(text).toMatch(new RegExp(`^${t}\\s`, "m"));
    expect(text).toContain("-9223372036854775808..9223372036854775807");
    expect(text).toMatch(/^RangeError\s+ErrRange$/m);
    expect(text).toMatch(/^timeout\s+timeout$/m);
    expect(text).toMatch(/^undefined\s+s_undefined\s+unsupported$/m);
  });

  it("records each toolchain version in the Audit_Log", async () => {
    const reg = createRegistry([
      pair("alpha", "beta", [nodeTool("source", "alphac", "console.log('alphac 1.2.3')"), nodeTool("target", "betac", "console.error('betac 9')")]),
    ]);
    const { audit, path } = tmpAudit();
    const results = await reg.checkToolchains("alpha->beta", { audit });
    expect(results.map((r) => [r.adapter, r.language, r.toolchain, r.status, r.version])).toEqual([
      ["source", "alpha", "alphac", "ok", "alphac 1.2.3"],
      ["target", "beta", "betac", "ok", "betac 9"],
    ]);
    const events = AuditLog.readAll(path);
    expect(events.map((e) => [e.type, e.detail.adapter, e.detail.toolchain, e.detail.version])).toEqual([
      ["tool_call", "source", "alphac", "alphac 1.2.3"],
      ["tool_call", "target", "betac", "betac 9"],
    ]);
    expect(AuditLog.verifyChain(path).ok).toBe(true);
  });

  it("stops on a missing, failing or silent toolchain with its name and install hint", async () => {
    // A 3 s query limit: long enough that a loaded machine still starts `failc`
    // and sees its exit code, short enough that `slowc` times out quickly.
    const missing: ToolchainReq = {
      adapter: "target",
      name: "nosuchc",
      versionQuery: { command: "twinport-no-such-toolchain-3-2", args: ["--version"] },
      installHint: "install nosuchc from example.test",
      envVars: [],
    };
    const reg = createRegistry([
      pair("alpha", "beta", [
        nodeTool("source", "failc", "process.exit(3)"),
        nodeTool("source", "slowc", "setInterval(() => {}, 1000)"),
        missing,
      ]),
    ]);
    const { audit, path } = tmpAudit();
    const started = Date.now();
    const err = await reg.checkToolchains("alpha->beta", { audit, timeoutMs: 3_000 }).catch((e: unknown) => e);
    expect(Date.now() - started).toBeLessThan(20_000);
    expect(err).toBeInstanceOf(ToolchainMissingError);
    const e = err as ToolchainMissingError;
    expect(e.failures.map((f) => [f.toolchain, f.status])).toEqual([
      ["failc", "exit code"],
      ["slowc", "timeout"],
      ["nosuchc", "not found"],
    ]);
    for (const name of ["failc", "slowc", "nosuchc"]) {
      expect(e.message).toContain(`"${name}"`);
      expect(e.message).toContain(`install ${name} from example.test`);
    }
    expect(AuditLog.readAll(path).map((ev) => ev.detail.status)).toEqual(["exit code", "timeout", "not found"]);
  }, 60_000);
});
