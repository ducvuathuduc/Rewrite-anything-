/**
 * Port pipeline for one Unit (task 20.1; Requirements 2.3, 5.6, 10.4, 10.7,
 * 10.8, 10.10).
 *
 * Runs `runPort` with the real javascript->typescript adapters from the
 * default registry on the fixture Unit tests/fixtures/pairs/js-ts (offline: no
 * network, no key). The LLM is a MockLLMClient that returns the fixture's
 * correct or mutant TypeScript port; the SIE client, where used, is an
 * in-process fake.
 */
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { JS_TS_PAIR, type DefaultRegistry, createDefaultRegistry } from "../../src/adapters/index.js";
import { ToolchainMissingError } from "../../src/adapters/registry.js";
import { MockLLMClient } from "../../src/analyst/llm.js";
import { portTargetFor, typescriptPortFile } from "../../src/analyst/prompts.js";
import { AuditLog } from "../../src/audit.js";
import { KEY_ENV_NAMES } from "../../src/config.js";
import { GATE_ENGINE } from "../../src/engine/parity-gate.js";
import { type PortSie, runPort } from "../../src/engine/port.js";
import type { RunConfig } from "../../src/engine/run-config.js";
import { Sandbox } from "../../src/engine/sandbox.js";
import { MissingToolchainError, requireToolchain } from "../helpers/toolchains.js";

const FIXTURE = fileURLToPath(new URL("../fixtures/pairs/js-ts/", import.meta.url));
const UNIT = { file: "src/pricing.js", symbol: "lineTotal" };
const CORRECT = readFileSync(join(FIXTURE, "port-correct", "pricing.ts"), "utf8");
const MUTANT = readFileSync(join(FIXTURE, "port-mutant", "pricing.ts"), "utf8");

const CONFIG: RunConfig = {
  pinned: { instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: 1, vars: {}, defaults: ["instant", "seed", "vars"] },
  caseBudget: 12,
  fuzzSeed: 13,
  floatTolerance: {},
  messageMatching: [],
};

let root: string;
let registry: DefaultRegistry;
let runs = 0;
const savedKeys: Record<string, string | undefined> = {};

beforeAll(() => {
  for (const k of KEY_ENV_NAMES) {
    savedKeys[k] = process.env[k];
    delete process.env[k];
  }
  root = mkdtempSync(join(tmpdir(), "twinport-port-"));
  cpSync(join(FIXTURE, "source"), join(root, "source"), { recursive: true });
  mkdirSync(join(root, "runs"));
  mkdirSync(join(root, "dest"));
  registry = createDefaultRegistry();
});

afterAll(() => {
  registry?.disposeAll();
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
  for (const k of KEY_ENV_NAMES) {
    if (savedKeys[k] === undefined) delete process.env[k];
    else process.env[k] = savedKeys[k];
  }
});

const fence = (code: string) => `Here is the port.\n\n\`\`\`ts\n${code}\`\`\`\n`;

function fakeLlm(code: string) {
  return new MockLLMClient(() => ({ text: fence(code), usage: { inputTokens: 1200, outputTokens: 300 }, requestedModel: "fake-model", providerModel: "fake-model" }));
}

function open(): Sandbox {
  const runId = `port-${++runs}`;
  return Sandbox.open({
    runId,
    runsDir: join(root, "runs"),
    sourceDir: join(root, "source"),
    allowedHosts: [],
    approved: true,
    dryRun: false,
    audit: new AuditLog(join(root, "runs", runId, "audit.jsonl"), runId, []),
  });
}

async function port(llm: MockLLMClient, extra: { sie?: PortSie; unit?: typeof UNIT; checkToolchains?: () => Promise<never> } = {}) {
  const pair = registry.get(JS_TS_PAIR);
  const sandbox = open();
  const r = await runPort({
    unit: extra.unit ?? UNIT,
    repoRoot: join(root, "source"),
    pair,
    checkToolchains: extra.checkToolchains ?? ((audit) => registry.checkToolchains(JS_TS_PAIR, { audit })),
    destPortDir: join(root, "dest"),
    config: CONFIG,
    sandbox,
    commit: "0".repeat(40),
    llm: () => ({ client: llm, label: "fake/fake-model" }),
    ...(extra.sie === undefined ? {} : { sie: extra.sie }),
    keyValues: [],
    shrink: { maxCases: 1, maxSteps: 20 },
  });
  return { r, sandbox, events: AuditLog.readAll(sandbox.audit.filePath) };
}

describe("porting prompts (src/analyst/prompts.ts)", () => {
  it("has a prompt for the go and typescript targets and none for others", () => {
    expect(portTargetFor("go").fences).toContain("go");
    expect(portTargetFor("typescript").fences).toContain("ts");
    expect(() => portTargetFor("cobol")).toThrow(/no porting prompt for target language "cobol"; supported: go, typescript/);
  });

  it("names the TypeScript port file after the Unit's path", () => {
    expect(typescriptPortFile("src/pricing.js")).toBe("src/pricing.ts");
    expect(typescriptPortFile("lib/a.b/c")).toBe("lib/a.b/c.ts");
  });

  it("go target writes <name>.go and a go.mod when the port directory has none, and reuses the file that defines the function", () => {
    const go = portTargetFor("go");
    const input = {
      unitId: "src/a.ts#isValid", symbol: "isValid", sourceLang: "typescript", targetLang: "go", sourceFile: "src/a.ts", sourceText: "",
      params: [], returns: { t: "bool" }, typeMap: [], errorMap: [], traceSample: [], traceTotal: 0,
    };
    const out = "```go\npackage port\n\nfunc IsValid() bool { return true }\n```";
    expect(Object.keys(go.files(out, { ...input, existing: {} })).sort()).toEqual(["go.mod", "isvalid.go"]);
    const existing = { "go.mod": "module m\n", "isValid.go": "package datefns\n\nfunc IsValid(d any) bool { return false }\n" };
    expect(Object.keys(go.files(out, { ...input, existing }))).toEqual(["isValid.go"]);
    expect(go.build({ ...input, existing }).system).toContain("package `datefns`");
    expect(() => go.files("no code here", { ...input, existing: {} })).toThrow(/no ```go block/);
  });
});

describe("runPort on javascript->typescript (offline, fake LLM)", () => {
  requireToolchain(() => {
    for (const tc of registry.get(JS_TS_PAIR).toolchains) {
      const { command, args } = tc.versionQuery;
      const res = spawnSync(command, args, { encoding: "utf8", windowsHide: true, timeout: 30_000 });
      if (res.status !== 0) throw new MissingToolchainError(tc.name, [[command, ...args].join(" ")]);
    }
  });

  it("correct port from the LLM -> parity, one Patch_Artifact, tokens in the Cost_Ledger, \"no SIE\"", async () => {
    const llm = fakeLlm(CORRECT);
    const { r, events, sandbox } = await port(llm);
    expect(r.result).toMatchObject({ status: "verdict", verdict: "parity", exitCode: 0 });
    if (r.result.status !== "verdict") throw new Error(r.result.message);
    expect(llm.calls).toBe(1);
    expect(r).toMatchObject({ llmCalls: 1, sieCalls: 0, context: "no SIE", portFiles: ["src/pricing.ts"] });
    expect(readFileSync(join(sandbox.dir, "port", "src", "pricing.ts"), "utf8")).toBe(`${CORRECT.replace(/\s+$/, "")}\n`);
    expect(existsSync(join(root, "dest", "src"))).toBe(false);

    // The prompt carries the source, the recorded behaviour and "no SIE".
    const seen = llm.seen[0];
    expect(seen.system).toContain("export function lineTotal");
    expect(seen.user).toContain("Context: no SIE");
    expect(seen.user).toContain("Recorded behaviour (");
    expect(seen.user).toContain("return qty >= 10 ? gross * 0.9 : gross;");

    // Patch against the (empty) destination; Parity_Report summary in the PR body.
    expect(r.result.files.patch).toBeDefined();
    expect(readFileSync(r.result.files.patch!.patchPath, "utf8")).toContain("src/pricing.ts");

    // Cost_Ledger per Unit: the LLM tokens, zero SIE calls, labelled "no SIE".
    const ledger = JSON.parse(readFileSync(r.result.files.costLedger, "utf8"));
    expect(ledger).toMatchObject({ context: "no SIE", run: { llmInputTokens: 1200, llmOutputTokens: 300 } });
    expect(ledger.units[0]).toMatchObject({ unit: "src/pricing.js#lineTotal", llm: [{ model: "fake-model", calls: 1, inputTokens: 1200, outputTokens: 300 }] });
    expect(Object.values(ledger.units[0].sieCalls)).toEqual([0, 0, 0, 0, 0]);

    // Toolchain queries come before the LLM call; the verdict entry after it; chain intact.
    const idx = (pred: (e: (typeof events)[number]) => boolean) => events.findIndex(pred);
    const toolchain = idx((e) => e.type === "tool_call" && (e.detail as { step?: string }).step === "toolchain_version");
    const llmCall = idx((e) => e.type === "llm_call");
    const verdict = idx((e) => e.type === "verdict" && e.engine === GATE_ENGINE);
    const recorded = idx((e) => e.type === "verdict" && (e.detail as { stage?: string }).stage === "record");
    expect(toolchain).toBeGreaterThanOrEqual(0);
    expect(toolchain).toBeLessThan(recorded);
    expect(recorded).toBeLessThan(llmCall);
    expect(llmCall).toBeLessThan(verdict);
    expect(events.some((e) => e.type === "sie_call" && (e.detail as { context?: string }).context === "no SIE")).toBe(true);
    expect(AuditLog.verifyChain(sandbox.audit.filePath).ok).toBe(true);
  });

  it("mutant port from the LLM -> failed (divergence), no Patch_Artifact", async () => {
    const { r } = await port(fakeLlm(MUTANT));
    expect(r.result).toMatchObject({ status: "verdict", verdict: "failed", failingCheck: "divergence", exitCode: 1 });
    if (r.result.status !== "verdict") throw new Error(r.result.message);
    expect(r.result.files.patch).toBeUndefined();
    expect(r.result.report.divergenceCount).toBeGreaterThanOrEqual(1);
  });

  it("with SIE configured: SIE_Context in the prompt, each SIE call audited and costed", async () => {
    const calls: string[] = [];
    const sie: PortSie = {
      endpoint: "https://sie.invalid",
      client: {
        rerank: async (req) => {
          calls.push("rerank");
          return { ranked: req.chunks.map((c, i) => ({ ...c, score: 1 - i / 10 })) };
        },
        extract: async () => {
          calls.push("extract");
          return { purpose: "Price of qty items with a bulk discount", signature: "lineTotal(unit, qty)", edgeCases: ["qty = 10"] };
        },
      },
    };
    const llm = fakeLlm(CORRECT);
    // The Guard checks the SIE endpoint: allow its host for this run.
    const pair = registry.get(JS_TS_PAIR);
    const runId = `port-sie-${++runs}`;
    const sandbox = Sandbox.open({ runId, runsDir: join(root, "runs"), sourceDir: join(root, "source"), allowedHosts: ["sie.invalid"], approved: true, dryRun: false, audit: new AuditLog(join(root, "runs", runId, "audit.jsonl"), runId, []) });
    const r = await runPort({
      unit: UNIT, repoRoot: join(root, "source"), pair, checkToolchains: (audit) => registry.checkToolchains(JS_TS_PAIR, { audit }),
      destPortDir: join(root, "dest"), config: CONFIG, sandbox, commit: "0".repeat(40), llm: () => ({ client: llm, label: "fake/fake-model" }), sie, keyValues: [],
    });
    expect(r.result).toMatchObject({ status: "verdict", verdict: "parity" });
    if (r.result.status !== "verdict") throw new Error(r.result.message);
    expect(calls).toEqual(["rerank", "extract"]);
    expect(r).toMatchObject({ context: "SIE", sieCalls: 2 });
    expect(llm.seen[0].user).toContain("SIE context (ranked, most relevant first):");
    expect(llm.seen[0].user).toContain("Edge cases: qty = 10");
    const events = AuditLog.readAll(sandbox.audit.filePath).filter((e) => e.type === "sie_call");
    expect(events.map((e) => [(e.detail as { capability?: string }).capability, (e.detail as { outcome?: string }).outcome])).toEqual([["rerank", "success"], ["extract", "success"]]);
    const ledger = JSON.parse(readFileSync(r.result.files.costLedger, "utf8"));
    expect(ledger.context).toBe("SIE");
    expect(ledger.units[0].sieCalls).toMatchObject({ rerank: 1, extract: 1 });
    expect(r.result.report.context).toBe("SIE");
  });

  it("a Unit with a Nondeterminism_Signal is refused before any LLM call", async () => {
    writeFileSync(
      join(root, "source", "src", "tick.js"),
      "/**\n * @param {number} n\n * @returns {number}\n */\nexport function tick(n) {\n  return Number(process.hrtime.bigint() % 7n) + n;\n}\n",
    );
    const llm = fakeLlm(CORRECT);
    const { r } = await port(llm, { unit: { file: "src/tick.js", symbol: "tick" } });
    expect(r.result).toMatchObject({ status: "verdict", verdict: "refused", exitCode: 1 });
    if (r.result.status !== "verdict") throw new Error(r.result.message);
    expect(llm.calls).toBe(0);
    expect(r.llmCalls).toBe(0);
    const ledger = JSON.parse(readFileSync(r.result.files.costLedger, "utf8"));
    expect(ledger.run).toMatchObject({ llmInputTokens: 0, llmOutputTokens: 0, costUsd: "0.000000" });
  });

  it("a missing toolchain stops before any LLM call and writes no Trace_File", async () => {
    const llm = fakeLlm(CORRECT);
    const missing = () => Promise.reject(new ToolchainMissingError([{ pair: JS_TS_PAIR, adapter: "target", language: "typescript", toolchain: "tsc", status: "not found", version: "", detail: '"tsc" not found', installHint: "npm install typescript" }]));
    const { r, sandbox } = await port(llm, { checkToolchains: missing });
    expect(r.result).toMatchObject({ status: "error", exitCode: 1 });
    expect(r.result.status === "error" && r.result.message).toContain('missing toolchain "tsc"');
    expect(r.result.status === "error" && r.result.message).toContain("Install hint: npm install typescript");
    expect(llm.calls).toBe(0);
    expect(existsSync(join(sandbox.dir, "traces"))).toBe(false);
  });

  it("LLM output without a code block stops with an error and records the call's tokens", async () => {
    const llm = new MockLLMClient(() => ({ text: "I cannot do that.", usage: { inputTokens: 10, outputTokens: 5 }, providerModel: "fake-model" }));
    const { r } = await port(llm);
    expect(r.result).toMatchObject({ status: "error", exitCode: 1 });
    expect(r.result.status === "error" && r.result.message).toContain("no ```ts block");
    expect(r.costLedger).toBeDefined();
    const ledger = JSON.parse(readFileSync(r.costLedger!, "utf8"));
    expect(ledger.run).toMatchObject({ llmInputTokens: 10, llmOutputTokens: 5 });
  });
});
