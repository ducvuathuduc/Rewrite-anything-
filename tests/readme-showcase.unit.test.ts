import { describe, expect, it } from "vitest";
import { resolve } from "node:path";
import { buildShowcaseData, showcaseJobs } from "../scripts/lib/readme-showcase.js";

const root = resolve(".");

describe("README showcase data", () => {
  const d = buildShowcaseData(root);

  it("reads the caught legacy port and the parity port from their reports", () => {
    expect(d.caught).toMatchObject({ verdict: "failed", divergences: 10, replayed: 118, testsPassed: 5, testsTotal: 5, exitCode: 1 });
    expect(d.caught.example).toEqual({ input: "1e21", source: "false", target: "true" });
    expect(d.caught.inputs).toHaveLength(d.caught.divergences);
    expect(d.isValid).toMatchObject({ verdict: "parity", replayed: 126, divergences: 0, model: "step-5", llmCalls: 1 });
    expect(d.isValid.code.join("\n")).toContain("8640000000000000");
  });

  it("reads one parity case per other pair and the benchmark totals", () => {
    expect(d.pairs.map((p) => [p.key, p.unit, p.verdict, p.divergences])).toEqual([
      ["py-go", "dasherize", "parity", 0],
      ["js-ts", "escapeHtml", "parity", 0],
      ["py-ts", "humanize", "parity", 0],
    ]);
    expect(d.pairs.map((p) => p.replayed)).toEqual([106, 135, 106]);
    for (const p of d.pairs) expect(p.cases).toHaveLength(5);
    expect(d.pairs[1].cases[0]).toEqual({ input: '"\\""', output: '"&quot;"' });
    expect(d.bench).toMatchObject({ n: 12, toolkitParity: 7, baselineParity: 4, toolkitEscaped: 610, baselineEscaped: 1191 });
  });

  it("prints evidence values in the pages and writes each image once", () => {
    const jobs = showcaseJobs(root, d);
    expect(new Set(jobs.map((j) => j.out)).size).toBe(jobs.length);
    const hero = jobs.find((j) => j.out.endsWith("/hero.png"))!.html;
    expect(hero).toContain("10 of the 118 replayed cases");
    expect(d.caught.runId).toBe("cli-20261209-013720-5ba510");
    expect(hero).toContain("exit code 1");
  });
});
