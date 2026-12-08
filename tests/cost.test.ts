import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  appendCost,
  BALANCE_LABEL,
  DEFAULT_PRICES_PATH,
  formatCostSummary,
  mockLlmEntry,
  parseUsd6,
  priceFor,
  readCostEntries,
  SIE_CAPABILITIES,
  summarise,
  withCost,
  type CostEntry,
  type LlmCostDraft,
  type SieCostDraft,
} from "../src/cost.js";

/** Fixed prices so the expected sums below are exact by hand. */
const FIXTURE_PRICES = {
  sie: {
    encode: { provider: "superlinked-sie", model: "BAAI/bge-m3", status: "priced", input: "0.0377", sourceUrl: "https://example.test/sie", readDate: "08/12/2026" },
    guard: { provider: "superlinked-sie", model: "Qwen/Qwen3Guard-Gen-4B", status: "priced", input: "0.05", output: "0.75", sourceUrl: "https://example.test/sie", readDate: "08/12/2026" },
  },
  llm: {
    "deepseek-v4p1-flash": { provider: "fireworks", model: "DeepSeek V4.1 Flash", status: "priced", input: "0.30", cachedInput: "0.006", output: "1.20", sourceUrl: "https://example.test/fw", readDate: "08/12/2026" },
  },
};

let tmp: string;
let prices: string;
let runsDir: string;

beforeEach(() => {
  tmp = mkdtempSync(join(tmpdir(), "cost-test-"));
  prices = join(tmp, "prices.json");
  writeFileSync(prices, JSON.stringify(FIXTURE_PRICES));
  runsDir = join(tmp, "runs");
  mkdirSync(runsDir);
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
});

function sie(runId: string, functionName: string, inputTokens: number, extra: Partial<SieCostDraft> = {}): CostEntry {
  return withCost(
    { kind: "sie", runId, functionName, capability: "encode", model: "BAAI/bge-m3", outcome: "success", durationMs: 120, inputTokens, ...extra },
    prices,
  );
}

function llm(runId: string, functionName: string, extra: Partial<LlmCostDraft> = {}): CostEntry {
  return withCost(
    {
      kind: "llm",
      runId,
      functionName,
      model: "accounts/fireworks/models/deepseek-v4p1-flash",
      finishReason: "stop",
      outcome: "success",
      durationMs: 9000,
      inputTokens: 12000,
      cachedInputTokens: 2000,
      outputTokens: 8000,
      reasoningTokens: 5000,
      ...extra,
    },
    prices,
  );
}

const sumOf = (es: CostEntry[]) => es.reduce((a, e) => a + (parseUsd6(e.costUsd) ?? 0n), 0n);

describe("cost ledger", () => {
  it("prices entries exactly and totals equal the sum of the entries", () => {
    const runDir = join(runsDir, "run-a");
    const entries = [
      sie("run-a", "isValid", 1000), // 1000 x 0.0377 = 37.7 micro -> 0.000038
      sie("run-a", "isValid", 10, { capability: "guard", model: "Qwen/Qwen3Guard-Gen-4B", outputTokens: 0 }), // 0.5 micro -> 0.000001 (half up)
      llm("run-a", "isValid"), // 10000x0.30 + 2000x0.006 + 8000x1.20 = 12612 micro
      sie("run-a", "addDays", 3),
      llm("run-a", "addDays", { inputTokens: 100, cachedInputTokens: undefined, outputTokens: 50 }), // 30 + 60 = 90 micro
    ];
    expect(entries.map((e) => e.costUsd)).toEqual(["0.000038", "0.000001", "0.012612", "0.000000", "0.000090"]);
    expect(entries.every((e) => e.costLabel === "estimated" && e.priceReadDate === "08/12/2026")).toBe(true);
    for (const e of entries) appendCost(runDir, e);

    const s = summarise(runDir, runsDir);
    const back = readCostEntries(runDir).entries;
    expect(back).toEqual(entries);
    for (const f of s.functions) {
      const mine = back.filter((e) => e.functionName === f.functionName);
      expect(parseUsd6(f.sie.usd)).toBe(sumOf(mine.filter((e) => e.kind === "sie")));
      expect(parseUsd6(f.llm.usd)).toBe(sumOf(mine.filter((e) => e.kind === "llm")));
    }
    expect(s.functions.map((f) => [f.functionName, f.sie.usd, f.llm.usd])).toEqual([
      ["isValid", "0.000039", "0.012612"],
      ["addDays", "0.000000", "0.000090"],
    ]);
    expect(s.run.sie).toMatchObject({ usd: "0.000039", entries: 3, incomplete: false, labels: ["estimated"] });
    expect(s.run.llm).toMatchObject({ usd: "0.012702", entries: 2, incomplete: false });
  });

  it("records an unpriced entry as unknown and marks the totals incomplete with the count", () => {
    const runDir = join(runsDir, "run-u");
    const unpricedModel = llm("run-u", "isValid", { model: "lebrel/deepseek-v4.1-flash-uncensored" });
    const noTokens = sie("run-u", "isValid", 0, { inputTokens: "not reported" });
    const otherModel = sie("run-u", "isValid", 500, { model: "Snowflake/snowflake-arctic-embed-l-v2.0" });
    for (const e of [unpricedModel, noTokens, otherModel]) {
      expect(e.costUsd).toBe("unknown");
      expect(e.costLabel).toBe("unknown");
      expect(e.unpricedReason).toBeTruthy();
      appendCost(runDir, e);
    }
    appendCost(runDir, sie("run-u", "isValid", 1000));

    const s = summarise(runDir, runsDir);
    expect(s.run.sie).toMatchObject({ usd: "0.000038", entries: 3, unpriced: 2, incomplete: true });
    expect(s.run.llm).toMatchObject({ usd: "0.000000", entries: 1, unpriced: 1, incomplete: true });
    expect(s.balance).toMatchObject({ unpriced: 2, incomplete: true });
    const text = formatCostSummary(s);
    expect(text).toContain("$0.000038 estimated (incomplete: 2 unpriced)");
    expect(text).toContain("incomplete: 2 unpriced SIE entries");
  });

  it("refuses to write an unpriced entry as 0", () => {
    const e = { ...sie("r", "isValid", 0, { inputTokens: "not reported" }), costUsd: "0.000000" };
    expect(() => appendCost(join(runsDir, "r"), e)).toThrow(/unknown/);
  });

  it("includes a failed call with the tokens and duration it reported", () => {
    const runDir = join(runsDir, "run-f");
    const failed = llm("run-f", "parse", {
      outcome: "failed",
      finishReason: "length",
      durationMs: 61000,
      inputTokens: 1000,
      cachedInputTokens: "not reported",
      outputTokens: 32768,
      reasoningTokens: 32768,
      error: "empty completion",
    });
    // 1000 x 0.30 + 32768 x 1.20 = 300 + 39321.6 -> 39622 micro (half up)
    expect(failed).toMatchObject({ outcome: "failed", costUsd: "0.039622", durationMs: 61000, outputTokens: 32768 });
    appendCost(runDir, failed);
    appendCost(runDir, llm("run-f", "parse"));

    const s = summarise(runDir, runsDir);
    expect(s.run.llm).toMatchObject({ usd: "0.052234", entries: 2, failed: 1 });
    expect(formatCostSummary(s)).toContain("(1 failed included)");
  });

  it("records a mock LLM entry as $0.000000 labelled mock LLM", () => {
    const runDir = join(runsDir, "run-m");
    const m = mockLlmEntry({ runId: "run-m", functionName: "isValid", durationMs: 3 });
    expect(m).toMatchObject({ kind: "llm", costUsd: "0.000000", costLabel: "mock LLM" });
    appendCost(runDir, m);

    const s = summarise(runDir, runsDir);
    expect(s.run.llm).toMatchObject({ usd: "0.000000", entries: 1, incomplete: false, labels: ["mock LLM"] });
    expect(formatCostSummary(s)).toContain("| **Run total** | $0.000000 (no calls) | $0.000000 mock LLM |");
  });

  it("computes the remaining balance from the SIE entries of every run dir", () => {
    const a = join(runsDir, "run-a");
    const b = join(runsDir, "run-b");
    appendCost(a, sie("run-a", "isValid", 1_000_000)); // 0.037700
    appendCost(a, llm("run-a", "isValid")); // LLM: not part of the SIE balance
    appendCost(b, sie("run-b", "addDays", 2_000_000, { capability: "guard", model: "Qwen/Qwen3Guard-Gen-4B", outputTokens: 1000 })); // 0.100000 + 0.000750
    mkdirSync(join(runsDir, "run-without-ledger"));

    const s = summarise(a, runsDir);
    expect(s.run.sie.usd).toBe("0.037700");
    expect(s.balance).toEqual({
      startingUsd: "20.000000",
      sieSpentUsd: "0.138450",
      remainingUsd: "19.861550",
      ledgersCounted: 2,
      unpriced: 0,
      unreadableLines: 0,
      incomplete: false,
      label: BALANCE_LABEL,
    });
    expect(BALANCE_LABEL).toBe("estimated, excludes SIE calls made before the Cost_Ledger existed");
    expect(formatCostSummary(s)).toContain(`Remaining SIE balance: $19.861550 of $20.000000 (${BALANCE_LABEL}; 2 run ledgers counted).`);
  });
});

describe("docs/prices.json", () => {
  it("prices every SIE capability and the listed LLM models with a source URL and read date", () => {
    const keys = [...SIE_CAPABILITIES, "deepseek-v4p1-flash", "accounts/fireworks/models/deepseek-v4p1-flash-1017", "glm-5p3", "glm-5p3-flash", "step-5", "step-3.7-flash"];
    for (const k of keys) {
      const p = priceFor(k, DEFAULT_PRICES_PATH);
      expect(p, k).toMatchObject({ status: "priced", readDate: "08/12/2026" });
      if (p.status === "priced") expect(p.sourceUrl, k).toMatch(/^https:\/\//);
    }
    expect(priceFor("auto", DEFAULT_PRICES_PATH).status).toBe("unknown");
    expect(priceFor("no-such-model", DEFAULT_PRICES_PATH).status).toBe("unknown");
  });
});
