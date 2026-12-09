import { expect, it } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { runEvidenceCheck, toOptions } from "../src/evidence/check.js";

it("checks numbers in the built site, benchmark table and demo inputs against their cited fields", () => {
  const root = mkdtempSync(join(tmpdir(), "published-evidence-"));
  const put = (path: string, content: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  };
  try {
    put("README.md", "# Example");
    put("docs/evidence/catalog/counts.json", '{"count":3}');
    put("docs/evidence/evidence-index.json", JSON.stringify({ entries: [
      { id: "count", number: "3", runId: "catalog", file: "catalog/counts.json", field: "count" },
    ] }));
    const paths = ["site/index.html", "site/docs/benchmark/index.html", "docs/evidence/bench/benchmark-table.md", "demo/cards/headline.html"];
    for (const path of paths) put(path, 'total <span data-ev="count">3</span><!--@count-->');
    const check = () => runEvidenceCheck(toOptions({ root, files: [] }));
    expect(check().problems).toEqual([]);
    expect(check().anchors).toBe(4);
    put(paths[1], '\n<span data-ev="count">4</span><!--@count-->');
    expect(check().problems.join("\n")).toContain("site/docs/benchmark/index.html:2");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
