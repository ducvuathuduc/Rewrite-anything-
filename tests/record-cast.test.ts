import { mkdtempSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  CastRecorder,
  RefusedError,
  assertClean,
  formatCommand,
  main,
  parseArgs,
  record,
  toCrlf,
} from "../scripts/record-cast.js";

const FAKE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
const dir = mkdtempSync(join(tmpdir(), "record-cast-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("CastRecorder", () => {
  it("starts with the command frame and redacts a key split across chunks", () => {
    const rec = new CastRecorder([FAKE], ["node", "dist/cli.js", "migrate", "isValid"]);
    rec.push("stdout", Buffer.from(`key ${FAKE.slice(0, 10)}`), 0.5);
    rec.push("stdout", Buffer.from(`${FAKE.slice(10)} end\nnext`), 1.25);
    rec.push("stderr", Buffer.from("warn\n"), 1.5);
    rec.finish(2);
    expect(rec.events[0]).toEqual([0, "o", "$ node dist/cli.js migrate isValid\r\n"]);
    expect(rec.events.slice(1)).toEqual([
      [1.25, "o", "key [redacted] end\r\n"],
      [1.5, "o", "warn\r\n"],
      [2, "o", "next"],
    ]);
    expect(rec.events.map((e) => e[2]).join("")).not.toContain(FAKE.slice(0, 10));
  });

  it("keeps times monotonic and converts LF to CRLF", () => {
    const rec = new CastRecorder([], ["x"]);
    rec.push("stdout", "a\n", 3);
    rec.push("stderr", "b\r\n", 2);
    expect(rec.events.map((e) => e[0])).toEqual([0, 3, 3]);
    expect(toCrlf("a\nb\r\nc")).toBe("a\r\nb\r\nc");
  });
});

describe("assertClean and arguments", () => {
  it("refuses events that still hold a key or a Bearer token", () => {
    expect(() => assertClean([[0, "o", `x ${FAKE}`]], [FAKE])).toThrow(RefusedError);
    expect(() => assertClean([[0, "o", "Authorization: Bearer abcdefghijklmnop"]], [])).toThrow(RefusedError);
    expect(() => assertClean([[0, "o", "build: pass, tests: 5/5\r\n"]], [FAKE])).not.toThrow();
  });

  it("parses the command after -- and rejects more than 100 columns", () => {
    const a = parseArgs(["--cols", "100", "--rows", "30", "--out", "x.cast", "--", "node", "-e", "1"]);
    expect(a).toEqual({ cols: 100, rows: 30, out: "x.cast", noDotEnv: false, command: ["node", "-e", "1"] });
    expect(() => parseArgs(["--cols", "101", "--rows", "30", "--out", "x.cast", "--", "node"])).toThrow(/limit of 100/);
    expect(() => parseArgs(["--cols", "100", "--rows", "30", "--out", "x.cast"])).toThrow(/no command/);
    expect(formatCommand(["node", "-e", "console.log(1)"])).toBe('node -e "console.log(1)"');
  });
});

describe("record (real child process)", () => {
  it("captures stdout and stderr with redaction and real timestamps", async () => {
    const script = `console.log("one ${FAKE}"); setTimeout(() => { console.error("two"); console.log("three"); }, 150);`;
    const r = await record({ cols: 100, rows: 30, command: [process.execPath, "-e", script], keys: [FAKE] });
    expect(r.exitCode).toBe(0);
    expect(r.header).toMatchObject({ version: 2, width: 100, height: 30 });
    const text = r.events.map((e) => e[2]).join("");
    expect(r.events[0]![2].startsWith("$ ")).toBe(true);
    expect(text).toContain("one [redacted]\r\n");
    expect(text.indexOf("two")).toBeLessThan(text.indexOf("three"));
    expect(text).not.toContain(FAKE);
    expect(r.events[r.events.length - 1]![0]).toBeGreaterThanOrEqual(0.1);
  });

  it("main writes a cast file and returns 3 when the command fails", async () => {
    const out = join(dir, "fail.cast");
    const code = await main(
      ["--cols", "80", "--rows", "10", "--out", out, "--no-dotenv", "--", process.execPath, "-e", "console.log('x'); process.exit(4)"],
      () => {},
      () => {},
    );
    expect(code).toBe(3);
    expect(existsSync(out)).toBe(true);
    const lines = readFileSync(out, "utf8").trim().split("\n");
    expect(JSON.parse(lines[0]!)).toMatchObject({ version: 2, width: 80, height: 10 });
    expect(JSON.parse(lines[lines.length - 1]!)[2]).toBe("x\r\n");
  });
});
