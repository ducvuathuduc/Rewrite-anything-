import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { writeDevFindings } from "../../src/bench/analysis.js";
import { printTrace } from "../../src/engine/trace-codec.js";

const commit = "a".repeat(40);
const trace = printTrace({
  commit,
  unit: "main.ts#add",
  seed: 1,
  env: { instant: "2026-01-15T12:00:00.000Z", zones: ["UTC"], locales: ["en-US"], seed: 1, vars: {}, defaults: [] },
  toolchain: { name: "node", version: "22.0.0" },
}, [], { keyValues: [] });
const dev = { id: "add", file: "main.ts", symbol: "add", commit, pair: "typescript->go", split: "dev" } as const;
const test = { ...dev, id: "hidden", split: "test" } as const;
const started = { split: "dev", pair: dev.pair, started: true, runId: "r1", taskId: dev.id, status: "completed" } as const;

let dir: string;
let path: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "twinport-findings-"));
  path = join(dir, "analysis", "findings.json");
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

it("reads dev artifacts only and records divergence kinds without serializing trace data", async () => {
  const read = vi.fn(async () => ({ trace, reports: [{ pair: dev.pair, unit: "main.ts#add", divergences: [{ kind: "value" as const }] }] }));
  const findings = await writeDevFindings(path, [dev, test], [started, { ...started, split: "test", runId: "private", taskId: test.id }], read);
  expect(read).toHaveBeenCalledTimes(1);
  expect(read).toHaveBeenCalledWith("r1", "add");
  expect(findings).toEqual([{ runId: "r1", pair: "typescript->go", status: "completed", cases: { real: 0, generated: 0, unrecordable: 0 }, divergences: { value: 1 } }]);
  const file = readFileSync(path, "utf8");
  expect(JSON.parse(file)).toEqual(findings);
  expect(file).not.toMatch(/hidden|private|main\.ts|seed/);
});

it("rejects a mislabeled test run before opening any artifacts", async () => {
  const read = vi.fn();
  await expect(writeDevFindings(path, [dev, test], [{ ...started, taskId: test.id }], read)).rejects.toThrow("Invalid Dev_Split run r1");
  expect(read).not.toHaveBeenCalled();
});
