/**
 * Change-step handoff of the Improvement_Loop (task 25.2; Requirements 38.1,
 * 38.2, 38.8, 38.9).
 *
 * After the analysis step the loop writes `runs/loop/change-request-<n>.json`
 * (findings path, allowed and forbidden paths) and waits for
 * `runs/loop/change-done-<n>.json` (commit SHAs and a summary). The agent
 * doing the change follows bench/loop-change-brief.md. `checkChangedPaths`
 * is the gate the loop applies to the commits it is handed.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

/** Paths the change step may edit (Requirement 38.1). */
export const ALLOWED_CHANGE_PATHS: readonly string[] = [
  "templates/skills/**", "templates/agents/**", "src/adapters/**",
  "src/engine/fuzzer.ts", "src/engine/edge-set.ts", "src/bench/**",
  // Generated from the templates by `npm run catalog-gen`; never edited by hand.
  "plugins/**", "catalog/**",
];
export const CHANGE_TIMEOUT_MS = 45 * 60_000;

export interface ChangeRequest {
  iteration: number;
  findings: string;
  allowed: readonly string[];
  forbidden: readonly string[];
  requestedAt: string;
}

export interface ChangeDone {
  iteration: number;
  commits: string[];
  summary: string;
}

function globToRegExp(glob: string): RegExp {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*\*/g, "\u0000").replace(/\*/g, "[^/]*").replace(/\u0000/g, ".*");
  return new RegExp(`^${esc}$`);
}

/** Changed paths outside the allowed set or under a forbidden prefix; empty when the change may land. */
export function checkChangedPaths(changed: readonly string[], forbidden: readonly string[], allowed: readonly string[] = ALLOWED_CHANGE_PATHS): string[] {
  const ok = allowed.map(globToRegExp);
  const norm = (p: string) => p.replace(/\\/g, "/").replace(/^\.\//, "");
  const bad = forbidden.map((f) => norm(f).toLowerCase());
  return changed.map(norm).filter((p) => !ok.some((r) => r.test(p)) || bad.some((f) => p.toLowerCase().startsWith(f)));
}

export function writeChangeRequest(loopDir: string, req: ChangeRequest): string {
  const file = join(loopDir, `change-request-${req.iteration}.json`);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify(req, null, 2) + "\n");
  return file;
}

/** The change-done file of Iteration n, or undefined while it is absent. */
export function readChangeDone(loopDir: string, iteration: number): ChangeDone | undefined {
  const file = join(loopDir, `change-done-${iteration}.json`);
  if (!existsSync(file)) return undefined;
  const raw = JSON.parse(readFileSync(file, "utf8")) as ChangeDone;
  if (raw.iteration !== iteration || !Array.isArray(raw.commits) || raw.commits.some((c) => !/^[0-9a-f]{40}$/.test(c)) || typeof raw.summary !== "string") {
    throw new Error(`invalid change-done file for iteration ${iteration}`);
  }
  return raw;
}

/** Waits for the change-done file; "no change: timeout" after `timeoutMs`. */
export async function awaitChange(loopDir: string, iteration: number, timeoutMs = CHANGE_TIMEOUT_MS, pollMs = 15_000, now = () => Date.now()): Promise<ChangeDone> {
  const end = now() + timeoutMs;
  for (;;) {
    const done = readChangeDone(loopDir, iteration);
    if (done) return done;
    if (now() >= end) return { iteration, commits: [], summary: "no change: timeout" };
    await new Promise((r) => setTimeout(r, pollMs));
  }
}
