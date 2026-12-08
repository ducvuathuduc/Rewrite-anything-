import { describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ABRow, abTable, parseAbTable } from "../src/ab.js";
import { main, readChartData, seconds } from "../scripts/chart-gen.js";

// Synthetic rows for the chart generator only; not real runs.
function row(o: Partial<ABRow> & Pick<ABRow, "functionName" | "arm" | "runId">): ABRow {
  return {
    model: "accounts/fireworks/models/test-model",
    compile: "pass",
    testsPassed: 5,
    testsTotal: 5,
    inputTokens: 3248,
    outputTokens: 812,
    timeMs: 1234,
    repairs: 0,
    n: 1,
    sieCredit: o.arm === "with-sie" ? "$0.001200" : "0",
    templateId: "tpl-test",
    temperature: 0,
    outputTokenLimit: 0,
    contextSource: o.arm === "with-sie" ? "sie" : "none",
    ...o,
  };
}

const ROWS: ABRow[] = [
  row({ functionName: "isValid", arm: "with-sie", runId: "r1" }),
  row({ functionName: "isValid", arm: "without-sie", runId: "r2", testsPassed: 4, inputTokens: 2100, outputTokens: 790, timeMs: 1810 }),
  row({
    functionName: "format",
    arm: "with-sie",
    runId: "r3",
    testsPassed: 105,
    testsTotal: 105,
    inputTokens: 18450,
    outputTokens: 6012,
    timeMs: 12000,
  }),
  row({
    functionName: "format",
    arm: "without-sie",
    runId: "r4",
    compile: "failed",
    finishReason: "length",
    testsPassed: null,
    testsTotal: null,
    inputTokens: null,
    outputTokens: null,
    timeMs: null,
  }),
  row({ functionName: "addDays", arm: "with-sie", runId: "r5", inputTokens: null, timeMs: 640 }),
  row({ functionName: "addDays", arm: "without-sie", runId: "r6", timeMs: 700 }),
];

function setup(rows: ABRow[] | null): { dir: string; table: string; out: string } {
  const dir = mkdtempSync(join(tmpdir(), "chart-gen-"));
  const table = join(dir, "ab-table.md");
  if (rows !== null) writeFileSync(table, abTable(rows) + "\n");
  return { dir, table, out: join(dir, "results-chart.svg") };
}

function gen(table: string, out: string, dir: string): { code: number; err: string } {
  const errs: string[] = [];
  const code = main(["--table", table, "--out", out], () => {}, (s) => errs.push(s), dir);
  return { code, err: errs.join("\n") };
}

describe("chart-gen", () => {
  it("round-trips: every bar's function, arm and value equal the AB table cells", () => {
    const f = setup(ROWS);
    expect(gen(f.table, f.out, f.dir).code).toBe(0);
    const svg = readFileSync(f.out, "utf8");
    const data = readChartData(svg);
    const parsed = parseAbTable(readFileSync(f.table, "utf8"));

    expect(data.rows).toHaveLength(parsed.length);
    expect(data.bars).toHaveLength(parsed.length * 3);
    for (const r of parsed) {
      const meta = data.rows.find((m) => m.runId === r.runId)!;
      expect(meta).toMatchObject({
        functionName: r.functionName,
        arm: r.arm,
        compile: r.compile,
        testsPassed: r.testsPassed,
        testsTotal: r.testsTotal,
        inputTokens: r.inputTokens,
        outputTokens: r.outputTokens,
        timeMs: r.timeMs,
        n: r.n,
      });
      const bar = (metric: string) => data.bars.find((b) => b.runId === r.runId && b.metric === metric)!;
      for (const m of ["tests", "tokens", "verify-time"]) {
        expect(bar(m)).toMatchObject({ functionName: r.functionName, arm: r.arm });
      }
      if (r.compile === "failed") continue;
      expect(bar("tests")).toMatchObject({ status: "ok", value: r.testsPassed, total: r.testsTotal });
      expect(bar("verify-time")).toMatchObject({ status: "ok", value: seconds(r.timeMs!) });
      if (r.inputTokens === null || r.outputTokens === null) {
        expect(bar("tokens")).toMatchObject({ status: "not reported", value: null });
      } else {
        expect(bar("tokens")).toMatchObject({ status: "ok", value: r.inputTokens + r.outputTokens });
      }
    }

    // Regenerating from the same table reproduces the same file.
    const again = join(f.dir, "again.svg");
    expect(gen(f.table, again, f.dir).code).toBe(0);
    expect(readFileSync(again, "utf8")).toBe(svg);

    // Structure: viewBox only, title, desc, no mock badge for live rows.
    expect(svg).toMatch(/<svg [^>]*viewBox="0 0 \d+ \d+"/);
    expect(svg).not.toMatch(/<svg [^>]*\swidth=/);
    expect(svg).toContain("<title");
    expect(svg).toMatch(/<desc id="chart-desc">[^<]*isValid, with SIE: tests passed 5\/5; total tokens 4,060; verify time 1.234 s\./);
    expect(svg).not.toContain("mock LLM");
    expect(Buffer.byteLength(svg)).toBeLessThan(1024 * 1024);
  });

  it("draws the text failed and no bar for a failed row", () => {
    const f = setup(ROWS);
    expect(gen(f.table, f.out, f.dir).code).toBe(0);
    const svg = readFileSync(f.out, "utf8");
    const data = readChartData(svg);
    const failed = data.bars.filter((b) => b.runId === "r4");
    expect(failed.map((b) => b.metric)).toEqual(["tests", "tokens", "verify-time"]);
    for (const b of failed) expect(b).toMatchObject({ status: "failed", value: null, label: "failed" });

    // Bar rects are drawn for every non-failed slot; the failed row adds none.
    const okBars = data.bars.filter((b) => b.status === "ok");
    const fillRects = (svg.match(/<rect [^>]*fill="(url\(#sie-fill\)|#7D8590)"\/>/g) ?? []).length;
    expect(fillRects).toBe(okBars.length + 2); // + the two legend swatches
    for (const panel of ["tests", "tokens", "verify-time"]) {
      const g = /<g id="panel-([a-z-]+)">([\s\S]*?)<\/g>/g;
      let m: RegExpExecArray | null;
      while ((m = g.exec(svg)) !== null) if (m[1] === panel) expect(m[2]).toContain(">failed</text>");
    }
    expect(svg).toMatch(/<desc[^>]*>[^<]*format, without SIE: tests passed failed; total tokens failed; verify time failed\./);
  });

  it("shows mock LLM inside the image when a row is mock", () => {
    const f = setup(ROWS.map((r) => ({ ...r, model: "mock-fixture" })));
    expect(gen(f.table, f.out, f.dir).code).toBe(0);
    const svg = readFileSync(f.out, "utf8");
    expect(readChartData(svg).mock).toBe(true);
    expect(svg).toMatch(/<g id="mock-badge">[\s\S]*>mock LLM<\/text>/);
  });

  it("draws one settings group: --requested-model keeps that group and names it in the footnote", () => {
    const grouped: ABRow[] = [
      ...ROWS.slice(0, 2).map((r) => ({ ...r, requestedModel: "fireworks/nexus-auto", runId: `a-${r.runId}` })),
      ...ROWS.slice(0, 2).map((r) => ({ ...r, requestedModel: "stepfun/step-5", model: "step-5", runId: `b-${r.runId}` })),
    ];
    const f = setup(grouped);
    const errs: string[] = [];
    // Two groups and no filter: exit 1, name both, write nothing.
    expect(main(["--table", f.table, "--out", f.out], () => {}, (s) => errs.push(s), f.dir)).toBe(1);
    expect(errs.join("\n")).toContain("requested models: fireworks/nexus-auto, stepfun/step-5");
    expect(existsSync(f.out)).toBe(false);

    expect(main(["--table", f.table, "--out", f.out, "--requested-model", "stepfun/step-5"], () => {}, () => {}, f.dir)).toBe(0);
    const svg = readFileSync(f.out, "utf8");
    const data = readChartData(svg);
    expect(data.requestedModel).toBe("stepfun/step-5");
    expect(data.rows.map((r) => r.runId)).toEqual(["b-r1", "b-r2"]);
    expect(svg).toContain("Settings group drawn: requested model stepfun/step-5");

    const none: string[] = [];
    expect(main(["--table", f.table, "--out", f.out, "--requested-model", "stepfun/nope"], () => {}, (s) => none.push(s), f.dir)).toBe(1);
    expect(none.join("\n")).toContain("no rows with requested model stepfun/nope");
  });

  it("exits 1, names the problem and leaves an existing chart byte-identical", () => {
    const f = setup(null);
    const existing = Buffer.from("<svg>committed chart \u00e9 bytes</svg>\r\n", "utf8");
    writeFileSync(f.out, existing);

    const missing = gen(f.table, f.out, f.dir);
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("cannot read AB table ab-table.md");
    expect(readFileSync(f.out).equals(existing)).toBe(true);

    writeFileSync(f.table, abTable([...ROWS, row({ functionName: "subDays", arm: "with-sie", runId: "r7", timeMs: null })]) + "\n");
    const noTime = gen(f.table, f.out, f.dir);
    expect(noTime.code).toBe(1);
    expect(noTime.err).toContain("row 7 (subDays, with-sie, run r7): no verify time");
    expect(readFileSync(f.out).equals(existing)).toBe(true);
    expect(readdirSync(f.dir).filter((n) => n.includes(".tmp-"))).toEqual([]);
    expect(existsSync(join(f.dir, "again.svg"))).toBe(false);
  });
});
