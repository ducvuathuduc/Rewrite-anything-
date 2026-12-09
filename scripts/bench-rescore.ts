/**
 * bench-rescore: score the kept final ports of one Iteration again with the
 * current scorer version, both arms alike (task 23.4 follow-up; Requirement 20.3).
 *
 * Usage: node dist-scripts/scripts/bench-rescore.js --iteration <n> [--root <dir>]
 *
 * No Coding_Agent runs: each run's final port was copied to the private run
 * directory when the run ended, and the Toolkit_Arm's gate reports were copied
 * to `<bench home>/private/gate-copies/`. For every run record of the
 * Iteration the previous score is kept as `scoreHistory[]`, the new score
 * replaces `score` and `scorerVersion`. Refuses while any benchmark agent
 * (a Codex process started under the agent root) is alive.
 */
import { cpSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createDefaultRegistry } from "../src/adapters/index.js";
import { benchPaths, fileDigest, fixtureFile, parseManifest } from "../src/bench/held-out.js";
import { HELDOUT_KEY_ENV, isCodexProcess, parseHeldOutKey, readEnvFileValue, systemProcesses } from "../src/bench/held-out-vault.js";
import { collectToolkitGateReports, parseSourceTests, runPortedSourceTests, SOURCE_TESTS_PATH } from "../src/bench/measurements.js";
import { readRunRecords, saveRunRecord, type RunRecord } from "../src/bench/run-record.js";
import { SCORER_VERSION, portPresent, scoreRun, type ScoreRecord, type ToolkitGateReport } from "../src/bench/scorer.js";
import { validateTaskSet } from "../src/bench/task-set.js";

type Rescored = RunRecord & { scoreHistory?: { scorerVersion: string; score?: ScoreRecord; scoreError?: string }[] };

export async function main(argv: readonly string[]): Promise<number> {
  let root = ".";
  let iteration = NaN;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--root") root = argv[++i]!;
    else if (argv[i] === "--iteration") iteration = Number(argv[++i]);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  root = resolve(root);
  const paths = benchPaths();
  const agentRoot = process.env.TWINPORT_AGENT_ROOT?.trim() || join(tmpdir(), "tpw");
  const agents = () => systemProcesses().filter((p) => isCodexProcess(p) && p.commandLine.toLowerCase().includes(agentRoot.toLowerCase()));
  if (agents().length > 0) throw new Error("benchmark agents are still running; rescore after the harness stops");
  const tasks = validateTaskSet(JSON.parse(readFileSync(join(root, "bench", "task-set.json"), "utf8"))).taskSet!.tasks;
  const manifest = parseManifest(readFileSync(join(root, "bench", "held-out-manifest.json"), "utf8"));
  const digests = new Map(manifest.tasks.flatMap((e) => "digest" in e ? [[e.id, e.digest] as const] : []));
  const suites = parseSourceTests(readFileSync(join(root, SOURCE_TESTS_PATH), "utf8"), tasks.filter((t) => digests.has(t.id)), { optional: true });
  const common = join(root, ".env");
  const raw = process.env[HELDOUT_KEY_ENV]?.trim() || readEnvFileValue(common, HELDOUT_KEY_ENV)
    || readEnvFileValue(join(root, "..", "..", "inferathon-migration-agent", ".env"), HELDOUT_KEY_ENV);
  if (!raw) throw new Error(`${HELDOUT_KEY_ENV} is unavailable`);
  const key = parseHeldOutKey(raw);
  const ledger = join(paths.runs, "run-records.jsonl");
  const records = readRunRecords(ledger).filter((r) => r.iteration === iteration) as Rescored[];
  let n = 0;
  try {
    for (const r of records) {
      if (r.scorerVersion === SCORER_VERSION && r.score) continue;
      const task = tasks.find((t) => t.id === r.taskId)!;
      const dir = join(r.split === "test" ? paths.testSplit : paths.runs, r.runId);
      const portDir = join(dir, "port");
      const m = /^https:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?$/.exec(task.repo)!;
      const source = join(paths.cache, `${m[1]}-${m[2]}-${task.commit.slice(0, 12)}`);
      let reports: ToolkitGateReport[] | undefined;
      if (r.arm === "toolkit" && r.status === "completed") {
        // Put the copied gate directory back where its audit's report paths point, read it, remove it.
        const stage = r.args.find((a) => a.includes(`${join(agentRoot, "w")}`))?.split(/[\\/]/).slice(-2, -1)[0];
        const staging = stage ? join(agentRoot, "w", stage) : undefined;
        const cell = staging ? fileDigest(`${staging}\n${task.id}\ntoolkit\n${r.repetition}`).slice(0, 16) : undefined;
        const copy = stage && cell ? join(paths.private, "gate-copies", stage, `g-${cell}`) : undefined;
        const original = stage && cell ? join(agentRoot, "h", stage, `g-${cell}`) : undefined;
        if (copy && original && existsSync(copy)) {
          const restored = !existsSync(original);
          if (restored) cpSync(copy, original, { recursive: true });
          try {
            reports = collectToolkitGateReports(original, task);
          } finally {
            if (restored) rmSync(join(agentRoot, "h", stage!), { recursive: true, force: true });
          }
        } else {
          reports = [];
        }
      }
      const suite = suites.get(task.id);
      const history = r.scoreHistory ?? [];
      history.push({ scorerVersion: r.scorerVersion, score: r.score, scoreError: r.scoreError });
      try {
        const score = await scoreRun({
          runId: r.runId, taskId: task.id, arm: r.arm, pair: task.pair, unit: task, repoRoot: source,
          fixtureText: r.status === "completed" && existsSync(fixtureFile(paths, task.id)) ? readFileSync(fixtureFile(paths, task.id)) : undefined,
          portDir: portPresent(portDir) ? portDir : undefined, runStatus: r.status, claimedDone: r.exitCode === 0,
          testsTotal: suite?.tests.length ?? 0, toolkitGateReports: reports, heldOutDigest: digests.get(task.id)!,
        }, { vault: { paths, key, liveProcesses: agents } });
        if (score.build === "passed" && suite) {
          const registry = createDefaultRegistry();
          try {
            const pair = registry.get(task.pair);
            const cases = suite.tests.flatMap(({ assertions }) => assertions.map(({ args }) => ({ origin: "real" as const, args })));
            const signature = await pair.source().readSignature(source, task, cases);
            score.tests = { passed: await runPortedSourceTests(suite, portDir, signature, pair.target()), total: suite.tests.length, source: "run" };
          } finally {
            registry.disposeAll();
          }
        }
        r.score = score;
        delete r.scoreError;
      } catch (error) {
        r.scoreError = error instanceof Error ? error.message : String(error);
        delete r.score;
      }
      r.scoreHistory = history;
      r.scorerVersion = SCORER_VERSION;
      saveRunRecord(ledger, r);
      n++;
      process.stdout.write(`${r.taskId} ${r.arm} ${basename(r.runId)}: ${r.score ? `parity ${r.score.atParity}, build ${r.score.build}, divergences ${r.score.heldOutDivergences}` : `not scored: ${r.scoreError}`}\n`);
    }
  } finally {
    key.fill(0);
  }
  process.stdout.write(`bench-rescore: ${n} runs of iteration ${iteration} scored with ${SCORER_VERSION}\n`);
  return 0;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => { process.exitCode = c; }, (e) => {
    process.stderr.write(`bench-rescore: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 1;
  });
}
