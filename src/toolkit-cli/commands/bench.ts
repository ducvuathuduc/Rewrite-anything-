import { runApprovedBenchmark } from "../../bench/harness.js";
import type { Arm } from "../../bench/codex-driver.js";
import { EXIT_USAGE, type CommandSpec } from "../command.js";
import { CliStop } from "../shared.js";

export const benchCommand: CommandSpec = {
  name: "bench",
  summary: "run both approved benchmark arms on the selected tasks",
  usesLlm: true,
  flags: [
    { name: "task", kind: "string", value: "<id>", description: "Run one task by its committed Task_Set id.", example: "--task tsgo-datefns-isvalid" },
    { name: "split", kind: "string", value: "<dev|test>", description: "Select the dev or test split.", example: "--split dev" },
    { name: "repetitions", kind: "int", value: "<N>", description: "Positive number of repetitions per task in each arm.", example: "--repetitions 1" },
    { name: "iteration", kind: "int", value: "<n>", description: "Improvement_Loop Iteration number the runs belong to (default 1; 0 is the smoke run).", example: "--iteration 2" },
    { name: "arms", kind: "string", value: "<both|toolkit|baseline>", description: "Arms to run (default both).", example: "--arms toolkit" },
    { name: "concurrency", kind: "int", value: "<n>", description: "Tasks run at the same time, 1 to 3 (default 1).", example: "--concurrency 3" },
  ],
  examples: ["bench --task tsgo-datefns-isvalid --repetitions 1", "bench --split dev", "bench --iteration 2 --arms toolkit --concurrency 3"],
  async run(flags, ctx) {
    const split = flags.split;
    if (split !== undefined && split !== "dev" && split !== "test") {
      throw new CliStop(EXIT_USAGE, "--split must be dev or test", true);
    }
    const repetitions = flags.repetitions as number | undefined;
    if (repetitions !== undefined && repetitions < 1) {
      throw new CliStop(EXIT_USAGE, "--repetitions must be positive", true);
    }
    const iteration = flags.iteration as number | undefined;
    if (iteration !== undefined && iteration < 0) throw new CliStop(EXIT_USAGE, "--iteration must be 0 (smoke) or more", true);
    const concurrency = flags.concurrency as number | undefined;
    if (concurrency !== undefined && (concurrency < 1 || concurrency > 3)) throw new CliStop(EXIT_USAGE, "--concurrency must be 1 to 3", true);
    const armsFlag = (flags.arms as string | undefined) ?? "both";
    const arms: Arm[] | undefined = armsFlag === "both" ? undefined : armsFlag === "toolkit" || armsFlag === "baseline" ? [armsFlag] : undefined;
    if (armsFlag !== "both" && arms === undefined) throw new CliStop(EXIT_USAGE, "--arms must be both, toolkit or baseline", true);
    const result = await runApprovedBenchmark({
      repoRoot: ctx.cwd, taskId: flags.task as string | undefined, split, repetitions, iteration, arms, concurrency,
      log: (line) => ctx.io.err(`[${new Date().toISOString().slice(0, 19)}Z] ${line}\n`),
    });
    const { records, ...summary } = result;
    ctx.io.out(JSON.stringify({ ...summary, runs: records.length }, null, 2) + "\n");
    const invalid = records.some(record =>
      record.reason === "transcript redaction" || record.reason === "arm configuration mismatch");
    return result.stopped || result.unpaired.length > 0 || invalid ? 1 : 0;
  },
};
