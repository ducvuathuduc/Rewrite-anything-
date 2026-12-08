import { describe, expect, it } from "vitest";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ABArmMismatchError,
  type ABRow,
  MODEL_MISMATCH,
  abCaption,
  abTable,
  emptySieCalls,
  formatSieCredit,
  orderAbRows,
  parseAbTable,
  runAB,
} from "../src/ab.js";
import { LebrelError, MockLLMClient } from "../src/analyst/llm.js";
import { AuditLog } from "../src/audit.js";
import { Guard } from "../src/guard.js";
import type { RunDeps } from "../src/run.js";
import { RecordedSIEClient } from "../src/sie/client.js";
import type { Arm, FunctionUnit } from "../src/types.js";
import { extractAnchors } from "../scripts/lib/numbers.js";

const MINI_SRC = fileURLToPath(new URL("./fixtures/mini-src", import.meta.url));

function row(over: Partial<ABRow> = {}): ABRow {
  return {
    functionName: "isValid",
    arm: "with-sie",
    model: "deepseek-v4p1-flash",
    compile: "pass",
    testsPassed: 5,
    testsTotal: 5,
    inputTokens: 3248,
    outputTokens: 912,
    timeMs: 1840,
    repairs: 0,
    runId: "run-abc-111111",
    n: 1,
    sieCredit: formatSieCredit("with-sie", { ...emptySieCalls(), retrieve: 1, rerank: 1, extract: 1 }),
    templateId: "tpl-0123456789ab",
    temperature: 0,
    outputTokenLimit: 65536,
    contextSource: "sie",
    ...over,
  };
}

const without = (over: Partial<ABRow> = {}) =>
  row({ arm: "without-sie", sieCredit: "0", contextSource: "none", runId: "run-abc-222222", ...over });

const FORBIDDEN = ["significant", "consistent", "consistently", "on average", "reliably", "proves"];

describe("abTable / parseAbTable", () => {
  it("round-trips every rendered field, failed and lower with-SIE rows included", () => {
    const rows: ABRow[] = [
      row({ testsPassed: 3 }), // with-SIE lower than without-SIE: kept as measured
      without(),
      row({
        functionName: "format",
        compile: "failed",
        finishReason: "length",
        testsPassed: null,
        testsTotal: null,
        inputTokens: 14000,
        outputTokens: null,
        timeMs: null,
        runId: "run-fmt-333333",
        sieCredit: "$0.001250",
      }),
      without({ functionName: "format", compile: "fail", testsPassed: 80, testsTotal: 105, repairs: 3, runId: "run-fmt-444444" }),
      row({ functionName: "format", outputTokenLimit: 32768, runId: "run-fmt-555555", compile: "refused", testsPassed: null, testsTotal: null, timeMs: null }),
    ];
    expect(parseAbTable(abTable(rows))).toEqual(orderAbRows(rows));
  });

  it("renders a failed row with its finish reason and empty compile, test and time cells", () => {
    const failed = row({ compile: "failed", finishReason: "http-500", testsPassed: null, testsTotal: null, timeMs: null, inputTokens: null, outputTokens: null });
    const line = abTable([failed]).split("\n").find((l) => l.startsWith("| isValid"))!;
    const cells = line.split(" | ");
    expect(cells[4]).toBe("failed: http-500");
    expect(cells[5]).toBe(""); // tests
    expect(cells[8]).toBe(""); // verify time
    expect(cells[6]).toBe("not reported");
  });

  it("caption calls N < 5 rows single observations and uses none of the forbidden words", () => {
    const caption = abCaption([row(), without()]).toLowerCase();
    expect(caption).toContain("single observation");
    for (const w of FORBIDDEN) expect(caption).not.toContain(w);
    const table = abTable([row(), without()]).toLowerCase();
    for (const w of FORBIDDEN) expect(table).not.toContain(w);
  });

  it("marks a function whose arms report different models as not comparable", () => {
    const table = abTable([row(), without({ model: "other-model" })]);
    expect(table.split("\n").filter((l) => l.includes(`| ${MODEL_MISMATCH} |`))).toHaveLength(2);
    expect(abTable([row(), without()])).toContain("| comparable |");
  });

  it("puts rows run under different shared settings in separate tables", () => {
    const rows = [row(), without({ outputTokenLimit: 8192 }), without()];
    const md = abTable(rows);
    const groups = md.split(/^Settings group /m).slice(1);
    expect(groups).toHaveLength(2);
    expect(parseAbTable(groups[0]!).map((r) => r.outputTokenLimit)).toEqual([65536, 65536]);
    expect(parseAbTable(groups[1]!).map((r) => r.outputTokenLimit)).toEqual([8192]);
  });

  it("anchors every numeric cell in the format extractAnchors reads", () => {
    const anchors = extractAnchors(abTable([row(), without()]));
    const byId = new Map(anchors.map((a) => [a.id, a.value]));
    expect(byId.get("ab-isValid-with-sie-run-abc-111111-tests-passed")).toBe("5");
    expect(byId.get("ab-isValid-with-sie-run-abc-111111-input-tokens")).toBe("3248");
    expect(byId.get("ab-isValid-with-sie-run-abc-111111-time-ms")).toBe("1840 ms");
    expect(byId.get("ab-isValid-with-sie-run-abc-111111-sie-retrieve")).toBe("1");
    expect(byId.get("ab-isValid-without-sie-run-abc-222222-sie-calls")).toBe("0");
    expect(byId.get("ab-isValid-without-sie-run-abc-222222-token-limit")).toBe("65536");
  });
});

describe("runAB", () => {
  const unit: FunctionUnit = {
    name: "alpha",
    sourcePath: "alpha",
    sourceLines: 3,
    testLines: 3,
    internalDeps: [],
    externalDeps: [],
    callers: [],
    difficulty: "trivial",
  };

  function recordedSie(): RecordedSIEClient {
    const dir = mkdtempSync(join(tmpdir(), "sie-ab-unit-"));
    const chunk = { text: "alpha helper", score: 0.9, source: "alpha/index.ts" };
    writeFileSync(join(dir, "retrieve--alpha.json"), JSON.stringify({ chunks: [chunk] }));
    writeFileSync(join(dir, "rerank--alpha.json"), JSON.stringify({ ranked: [chunk] }));
    writeFileSync(join(dir, "extract--alpha.json"), JSON.stringify({ purpose: "p", signature: "alpha(): number", edgeCases: [] }));
    return new RecordedSIEClient(dir);
  }

  function makeDeps(llm: MockLLMClient, models: Record<Arm, string>) {
    const sie = recordedSie();
    const dirs: Partial<Record<Arm, string>> = {};
    const make = (arm: Arm): RunDeps & { runDir: string } => {
      const base = mkdtempSync(join(tmpdir(), `ab-unit-${arm}-`));
      dirs[arm] = base;
      return {
        llm,
        llmModel: models[arm],
        sie: arm === "with-sie" ? sie : null,
        guard: new Guard({
          sourceDir: MINI_SRC,
          sandboxDir: join(base, "output"),
          allowedHosts: ["api.superlinked.com"],
          approved: true,
          dryRun: false,
        }),
        audit: new AuditLog(join(base, "audit.jsonl"), `run-${arm}`),
        goBin: "go",
        arm,
        localContext: false,
        sourceDir: MINI_SRC,
        sandboxDir: join(base, "output"),
        runDir: base,
      };
    };
    return { make, dirs };
  }

  it("records a provider error as failed, with shared settings in each arm's results.json", async () => {
    const llm = new MockLLMClient(() => {
      throw new LebrelError(500, "HTTP 500: upstream");
    });
    const { make, dirs } = makeDeps(llm, { "with-sie": "m", "without-sie": "m" });
    const { withSie, withoutSie } = await runAB(unit, make, { temperature: 0, outputTokenLimit: 8192 });
    for (const r of [withSie, withoutSie]) {
      expect(r.compile).toBe("failed");
      expect(r.finishReason).toBe("http-500");
      expect(r.testsPassed).toBeNull();
      expect(r.timeMs).toBeNull();
    }
    expect(withSie.sieCredit).toBe("credit not reported; retrieve 1, rerank 1, classify 0, extract 1, guard check 0");
    expect(withoutSie.sieCredit).toBe("0");
    const a = JSON.parse(readFileSync(join(dirs["with-sie"]!, "results.json"), "utf-8"));
    const b = JSON.parse(readFileSync(join(dirs["without-sie"]!, "results.json"), "utf-8"));
    expect(a.settings).toEqual({ ...b.settings, contextBlock: "sie" });
    expect(b.settings).toMatchObject({ model: "m", temperature: 0, outputTokenLimit: 8192, contextBlock: "none" });
    expect(a.abRow).toEqual(withSie);
    expect(b.status).toBe("failed");
  });

  it("stops before any LLM call when the arms would use different models", async () => {
    const llm = new MockLLMClient(() => ({ text: "", usage: {} }));
    const { make } = makeDeps(llm, { "with-sie": "m1", "without-sie": "m2" });
    await expect(runAB(unit, make)).rejects.toBeInstanceOf(ABArmMismatchError);
    expect(llm.calls).toBe(0);
  });
});
