import { runApprovedBenchmark } from "../../bench/harness.js";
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
  ],
  examples: ["bench --task tsgo-datefns-isvalid --repetitions 1", "bench --split dev"],
  async run(flags, ctx) {
    const split = flags.split;
    if (split !== undefined && split !== "dev" && split !== "test") {
      throw new CliStop(EXIT_USAGE, "--split must be dev or test", true);
    }
    const repetitions = flags.repetitions as number | undefined;
    if (repetitions !== undefined && repetitions < 1) {
      throw new CliStop(EXIT_USAGE, "--repetitions must be positive", true);
    }
    const result = await runApprovedBenchmark({
      repoRoot: ctx.cwd, taskId: flags.task as string | undefined, split, repetitions,
    });
    const { records, ...summary } = result;
    ctx.io.out(JSON.stringify({ ...summary, runs: records.length }, null, 2) + "\n");
    const invalid = records.some(record =>
      record.reason === "transcript redaction" || record.reason === "arm configuration mismatch");
    return result.stopped || result.unpaired.length > 0 || invalid ? 1 : 0;
  },
};
