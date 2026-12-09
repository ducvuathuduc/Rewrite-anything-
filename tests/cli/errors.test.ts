/**
 * Toolkit_CLI usage errors (task 20.3; Requirement 18.6).
 *
 * An unknown command, an unknown flag, a missing required argument and an
 * input path that does not exist each exit 2, print the reason and the usage
 * line on stderr (nothing on stdout), make no LLM call and write no file.
 * Runs `run()` in-process with a temporary working directory and runs
 * directory; the `port` LLM factory is replaced by a counter that fails the
 * test if it is ever called. tests/cli/gate-port.test.ts covers the `gate`
 * specific cases (bad integer, `--unit` file missing); this file covers every
 * registered command.
 */
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CommandSpec } from "../../src/toolkit-cli/command.js";
import { PORT_LLM_SERVICE, PORT_SIE_SERVICE } from "../../src/toolkit-cli/commands/port.js";
import { COMMANDS, EXIT_USAGE, run } from "../../src/toolkit-cli.js";

let root: string;
let llmCalls = 0;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "twinport-cli-errors-"));
});

afterAll(() => {
  if (root !== undefined) rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
  llmCalls = 0;
});

async function cli(argv: string[]) {
  let out = "";
  let err = "";
  const code = await run(argv, { out: (t) => (out += t), err: (t) => (err += t) }, undefined, () => "0.0.0", {
    context: {
      cwd: root,
      runsDir: join(root, "runs"),
      newRunId: () => "cli-errors",
      services: {
        [PORT_LLM_SERVICE]: () => {
          llmCalls++;
          throw new Error("LLM factory called on a usage error");
        },
        [PORT_SIE_SERVICE]: () => undefined,
      },
    },
  });
  return { code, out, err };
}

/** Runs `argv` and checks the Requirement 18.6 contract; `usage` is the usage line prefix expected on stderr. */
async function expectUsageError(argv: string[], reason: string | RegExp, usage: string) {
  const r = await cli(argv);
  expect(r.code, r.err).toBe(EXIT_USAGE);
  expect(r.out).toBe("");
  if (typeof reason === "string") expect(r.err).toContain(reason);
  else expect(r.err).toMatch(reason);
  expect(r.err).toContain(usage);
  expect(llmCalls).toBe(0);
  expect(readdirSync(root), "a usage error wrote a file").toEqual([]);
}

const words = (c: CommandSpec): string[] => c.name.split(" ");
const usageOf = (c: CommandSpec): string => `Usage: twinport ${c.name}`;
const TOP_USAGE = "Usage: twinport [--help] [--version] <command> [flags]";

describe("unknown command", () => {
  it.each([
    [["frobnicate"], "unknown command: frobnicate"],
    [["audit"], "unknown command: audit"],
    [["Gate"], "unknown command: Gate"],
    [[], "missing command"],
    [["--bogus"], "unknown flag: --bogus"],
  ])("%j exits 2 with the reason and the top-level usage line", async (argv, reason) => {
    await expectUsageError(argv, reason, TOP_USAGE);
  });
});

describe.each(COMMANDS.map((c) => [c.name, c] as const))("%s", (_name, spec) => {
  it("an unknown flag exits 2 with the usage line", async () => {
    await expectUsageError([...words(spec), "--bogus"], "unknown flag: --bogus", usageOf(spec));
  });

  it("a positional argument exits 2 with the usage line", async () => {
    await expectUsageError([...words(spec), "stray"], "unexpected argument: stray", usageOf(spec));
  });

  const required = spec.flags.filter((f) => f.required === true);
  if (required.length > 0) {
    it(`a missing required flag (--${required[0].name}) exits 2 with the usage line`, async () => {
      await expectUsageError(words(spec), `missing required flag: --${required[0].name}`, usageOf(spec));
    });
  }

  const valued = spec.flags.find((f) => f.kind !== "boolean");
  if (valued !== undefined) {
    it(`a flag without its value (--${valued.name}) exits 2 with the usage line`, async () => {
      await expectUsageError([...words(spec), `--${valued.name}`], `missing value for --${valued.name}`, usageOf(spec));
    });
  }

  for (const f of spec.flags.filter((g) => g.kind === "file" || g.kind === "dir")) {
    it(`a --${f.name} path that does not exist exits 2 with the usage line`, async () => {
      await expectUsageError([...words(spec), `--${f.name}`, "no-such-path"], `--${f.name}: path does not exist: ${join(root, "no-such-path")}`, usageOf(spec));
    });
  }
});

describe("init into a directory that does not exist", () => {
  it("exits 2 with the reason and the usage line, writing nothing", async () => {
    await expectUsageError(["init", "--path", join("no-such-dir", "twinport.config.json")], "--path: directory does not exist", "Usage: twinport init");
  });
});
