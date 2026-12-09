/**
 * evidence-check: Evidence_Index <-> README consistency, plus audit-chain
 * verification (Requirement 1.6, 1.7, 1.8, 1.10, 5.6).
 *
 * Pass 1 (consistency). Loads docs/evidence/evidence-index.json and README.md
 * (plus every `--file <md>`), extracts every `<value><!--@id-->` anchor, and
 * fails on:
 *   - an anchor with no index entry;
 *   - an index entry with no anchor in any checked file;
 *   - an anchor whose value differs from the entry's `number`;
 *   - an entry whose cited file or field is missing, or whose value differs
 *     from the README value (numeric comparison, see scripts/lib/numbers.ts);
 *   - an entry marked `unresolved`;
 *   - a "mock LLM" entry whose anchor line lacks the text "mock LLM".
 *
 * Pass 2 (audit chains). Runs AuditLog.verifyChain on every audit.jsonl under
 * the evidence directory and reports each chain as intact or broken at the
 * first broken 1-based line.
 *
 * Output: one problem per line (run id, file, field, file value, README value)
 * and exit 1; on success, entry, anchor and chain counts and exit 0.
 *
 * Options:
 *   --root <dir>          repository root (default: process.cwd())
 *   --index <path>        index file (default: <root>/docs/evidence/evidence-index.json)
 *   --evidence-dir <dir>  evidence directory (default: <root>/docs/evidence)
 *   --file <md>           extra markdown file to check, repeatable (README.md is always checked)
 *
 * Besides README.md and the published pages that toOptions adds, the check always
 * reads DEFAULT_FILES when they exist: the README shows only the strongest
 * numbers, and the rest of the anchored numbers live in these files.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { type Args, type CheckOptions, runEvidenceCheck, toOptions } from "../src/evidence/check.js";

export { type Args, type CheckOptions, type CheckResult, runEvidenceCheck, toOptions } from "../src/evidence/check.js";

export function parseArgs(argv: string[]): Args {
  const a: Args = { files: [] };
  for (let i = 0; i < argv.length; i++) {
    const t = argv[i]!;
    const next = (): string => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith("--")) throw new Error(`${t} needs a value`);
      i++;
      return v;
    };
    if (t === "--root") a.root = next();
    else if (t === "--index") a.index = next();
    else if (t === "--evidence-dir") a.evidenceDir = next();
    else if (t === "--file") a.files.push(next());
    else throw new Error(`unknown argument: ${t}`);
  }
  return a;
}

/** Markdown files that hold Evidence_Index anchors the README no longer prints. */
export const DEFAULT_FILES = ["docs/evidence/README.md", "docs/evidence/ab-table.md"] as const;

export function main(
  argv: string[],
  out: (s: string) => void = (s) => console.log(s),
  err: (s: string) => void = (s) => console.error(s),
): number {
  let opts: CheckOptions;
  try {
    const args = parseArgs(argv);
    const root = resolve(args.root ?? ".");
    args.files.push(...DEFAULT_FILES.filter((f) => existsSync(resolve(root, f))));
    opts = toOptions(args);
  } catch (e) {
    err(`evidence-check: ${(e as Error).message}`);
    err("usage: evidence-check [--root <dir>] [--index <path>] [--evidence-dir <dir>] [--file <md>]...");
    return 1;
  }
  const r = runEvidenceCheck(opts);
  for (const line of r.info) out(line);
  if (!r.ok) {
    for (const p of r.problems) err(p);
    err(`evidence-check: FAILED with ${r.problems.length} problem(s).`);
    return 1;
  }
  out(
    `evidence-check: OK. ${r.entries} entries, ${r.anchors} anchors in ${opts.files.length} file(s), ` +
      `${r.chains} audit chain(s) intact.`,
  );
  return 0;
}

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

if (invokedDirectly()) process.exitCode = main(process.argv.slice(2));
