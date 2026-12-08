import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { abTable, parseAbTable, runAB } from "../src/ab.js";
import { mockFixtureFor } from "../src/analyst/fixtures.js";
import { MockLLMClient } from "../src/analyst/llm.js";
import { AuditLog } from "../src/audit.js";
import { goBin } from "../src/config.js";
import { Guard } from "../src/guard.js";
import { plan } from "../src/planner/index.js";
import type { RunDeps } from "../src/run.js";
import { RecordedSIEClient } from "../src/sie/client.js";
import type { Arm, FunctionUnit } from "../src/types.js";

const REAL_SRC = fileURLToPath(new URL("../vendor/date-fns/pkgs/core/src", import.meta.url));
const REPO_ROOT = fileURLToPath(new URL("../vendor/date-fns", import.meta.url));

function recordedSie(): RecordedSIEClient {
  const dir = mkdtempSync(join(tmpdir(), "sie-ab-"));
  writeFileSync(
    join(dir, "retrieve--isValid.json"),
    JSON.stringify({ chunks: [{ text: "isDate checks Date instances", score: 0.91, source: "pkgs/core/src/isDate/index.ts" }] }),
  );
  writeFileSync(
    join(dir, "rerank--isValid.json"),
    JSON.stringify({ ranked: [{ text: "isDate checks Date instances", score: 0.91, source: "pkgs/core/src/isDate/index.ts" }] }),
  );
  writeFileSync(
    join(dir, "extract--isValid.json"),
    JSON.stringify({ purpose: "check date validity", signature: "isValid(date: unknown): boolean", edgeCases: ["NaN dates", "null"] }),
  );
  return new RecordedSIEClient(dir);
}

function isValidUnit(): FunctionUnit {
  const p = plan(REAL_SRC, "date-fns/date-fns", "testsha");
  const u = p.functions.find((f) => f.name === "isValid")!;
  return { ...u, difficulty: "trivial" };
}

describe("A/B harness", () => {
  it("runs both arms for isValid and records both rows", async () => {
    const sie = recordedSie();
    const { withSie, withoutSie } = await runAB(isValidUnit(), (arm: Arm) => {
      const base = mkdtempSync(join(tmpdir(), "ab-"));
      const sandbox = join(base, "output");
      const audit = new AuditLog(join(base, "audit.jsonl"), `ab-${arm}`);
      return {
        llm: new MockLLMClient((_s, u) => mockFixtureFor(u)),
        llmModel: "mock-fixture",
        sie: arm === "with-sie" ? sie : null,
        guard: new Guard({
          sourceDir: REPO_ROOT,
          sandboxDir: sandbox,
          allowedHosts: ["api.superlinked.com", "attested.lebrel.ai"],
          approved: true,
          dryRun: false,
        }),
        audit,
        goBin: goBin(),
        arm,
        localContext: false,
        sourceDir: REAL_SRC,
        sandboxDir: sandbox,
      } satisfies RunDeps;
    });
    expect(withSie.arm).toBe("with-sie");
    expect(withoutSie.arm).toBe("without-sie");
    expect(withSie.compile).toBe("pass");
    expect(withoutSie.compile).toBe("pass");
    expect(withSie.testsPassed).toBe(5);
    expect(withoutSie.testsPassed).toBe(5);
    expect(withSie.contextSource).toBe("sie");
    expect(withoutSie.contextSource).toBe("none");
    const table = abTable([withSie, withoutSie]);
    expect(parseAbTable(table)).toEqual([withSie, withoutSie]);
    expect(table).toContain("| comparable |");
  });
});
