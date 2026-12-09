/**
 * Toolkit_CLI `--help` coverage (task 20.3; Requirements 18.1, 18.4).
 *
 * For every command in the dispatch table (`COMMANDS` in src/toolkit-cli.ts),
 * `<command> --help` exits 0 and prints every flag the command defines, each
 * on its own row with a one-line description and an `Example:` token that
 * uses the flag, plus at least one full example invocation. The flag list
 * comes from the command specs themselves, so a flag added to a spec but
 * missing from its help text fails this test (Requirement 18.4).
 *
 * The top-level `--help` lists every registered command. EXPECTED_COMMANDS is
 * the registered set today; task 23.8 adds `bench` and updates it to 11.
 */
import { describe, expect, it } from "vitest";
import { PRODUCT } from "../../src/product.js";
import { COMMANDS, run } from "../../src/toolkit-cli.js";

const CLI = PRODUCT.cliName;

/** Registered commands, in dispatch-table order. Task 23.8 adds "bench" (Requirement 18.1: 11 commands). */
const EXPECTED_COMMANDS = ["init", "pairs", "plan", "record", "replay", "fuzz", "gate", "port", "bench", "report", "audit verify"];

function cli(argv: string[]): { code: number; out: string; err: string } {
  let out = "";
  let err = "";
  const code = run(argv, { out: (t) => (out += t), err: (t) => (err += t) }, PRODUCT, () => "0.0.0");
  if (typeof code !== "number") throw new Error(`${argv.join(" ")} started a command run instead of printing help`);
  return { code, out, err };
}

const escape = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const cliText = (s: string): string => s.split("{cli}").join(CLI);

describe("top-level --help", () => {
  it("the dispatch table holds the expected commands", () => {
    expect(COMMANDS.map((c) => c.name)).toEqual(EXPECTED_COMMANDS);
  });

  it.each(["--help", "-h"])("%s exits 0 and lists every registered command with its summary", (flag) => {
    const r = cli([flag]);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    const lines = r.out.split("\n");
    const start = lines.indexOf("Commands:");
    expect(start).toBeGreaterThan(-1);
    const rows: string[] = [];
    for (const line of lines.slice(start + 1)) {
      if (line.trim() === "") break;
      rows.push(line);
    }
    expect(rows).toHaveLength(EXPECTED_COMMANDS.length);
    for (const c of COMMANDS) {
      expect(rows.some((row) => new RegExp(`^  ${escape(c.name)}\\s+${escape(c.summary)}$`).test(row)), c.name).toBe(true);
    }
  });
});

describe.each(COMMANDS.map((c) => [c.name, c] as const))("%s --help", (name, spec) => {
  const words = name.split(" ");

  it("exits 0 with the help on stdout only", () => {
    const r = cli([...words, "--help"]);
    expect(r.code).toBe(0);
    expect(r.err).toBe("");
    expect(r.out.startsWith(`${CLI} ${name}: `)).toBe(true);
    expect(r.out).toContain(`Usage: ${CLI} ${name}`);
    // -h gives the same text, also after other flags.
    expect(cli([...words, "-h"]).out).toBe(r.out);
    expect(cli([...words, "--bogus", "--help"]).out).toBe(r.out);
  });

  it.each(spec.flags.map((f) => [f.name, f] as const))("prints --%s with a one-line description and an example", (flagName, f) => {
    const { out } = cli([...words, "--help"]);
    const rows = out.split("\n").filter((line) => new RegExp(`^  --${escape(flagName)}(\\s|$)`).test(line));
    expect(rows, `no help row for --${flagName}`).toHaveLength(1);
    const row = rows[0];
    expect(f.description.trim()).not.toBe("");
    expect(f.description).not.toContain("\n");
    expect(row).toContain(cliText(f.description));
    const example = /Example: (.+)$/.exec(row)?.[1];
    expect(example, `no Example: on the --${flagName} row`).toBeDefined();
    expect(example!.startsWith(`--${flagName}`)).toBe(true);
    if (f.kind !== "boolean") expect(example!.length).toBeGreaterThan(`--${flagName} `.length);
    if (f.required === true) expect(row).toContain("Required.");
    // The flag is also on the usage line.
    const usage = out.split("\n").find((line) => line.startsWith("Usage: "))!;
    expect(usage).toMatch(new RegExp(`--${escape(flagName)}(\\s|\\]|$)`));
  });

  it("prints at least one full example invocation", () => {
    const { out } = cli([...words, "--help"]);
    const lines = out.split("\n");
    const start = lines.indexOf("Examples:");
    expect(start).toBeGreaterThan(-1);
    const examples = lines.slice(start + 1).filter((line) => line.startsWith(`  ${CLI} ${name}`));
    expect(examples.length).toBeGreaterThanOrEqual(1);
    expect(examples.length).toBe(spec.examples.length);
  });

  it("every required flag appears in every example invocation", () => {
    for (const example of spec.examples) {
      for (const f of spec.flags.filter((g) => g.required === true)) {
        expect(example, `example ${JSON.stringify(example)} lacks --${f.name}`).toMatch(new RegExp(`--${escape(f.name)}(\\s|=|$)`));
      }
    }
  });
});
