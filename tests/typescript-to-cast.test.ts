import { describe, expect, it } from "vitest";
import {
  convert,
  headerTimestamp,
  main,
  parseArgs,
  parseTiming,
  toCastText,
} from "../scripts/typescript-to-cast.js";

const FAKE = "FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a";
const HEADER = 'Script started on 2026-12-08 00:58:56+00:00 [COMMAND="node dist/cli.js ab isValid"]\n';
const TRAILER = '\nScript done on 2026-12-08 01:03:51+00:00 [COMMAND_EXIT_CODE="0"]\n';

/** A typescript buffer: header line, body chunks, trailer. */
function ts(...body: (string | number[])[]): Buffer {
  const parts = body.map((b) => (typeof b === "string" ? Buffer.from(b, "utf8") : Buffer.from(b)));
  return Buffer.concat([Buffer.from(HEADER, "utf8"), ...parts, Buffer.from(TRAILER, "utf8")]);
}

const opts = { cols: 100, rows: 30, keys: [] as string[] };

describe("parseTiming", () => {
  it("reads classic and advanced lines, skipping blanks and CRLF", () => {
    expect(parseTiming("0.5 3\r\n\r\n0.25 2\n")).toEqual([
      { delay: 0.5, bytes: 3 },
      { delay: 0.25, bytes: 2 },
    ]);
    expect(parseTiming("H 0.000000 COLUMNS 80\nO 0.1 4\nI 0.2 1\nS 0.3 SIGWINCH ROWS=30\n")).toEqual([
      { delay: 0, bytes: 0 },
      { delay: 0.1, bytes: 4 },
      { delay: 0.2, bytes: 0 },
      { delay: 0.3, bytes: 0 },
    ]);
  });

  it("rejects a malformed line with its line number", () => {
    expect(() => parseTiming("0.1 3\nnot timing\n")).toThrow(/line 2/);
  });
});

describe("convert", () => {
  it("accumulates delays into event times and strips header and trailer", () => {
    const r = convert(ts("abc", "de", "f"), "0.5 3\n0.25 2\n1.0 1\n", opts);
    expect(r.events).toEqual([
      [0.5, "o", "abc"],
      [0.75, "o", "de"],
      [1.75, "o", "f"],
    ]);
    expect(r.header).toEqual({ version: 2, width: 100, height: 30, timestamp: 1796691536 });
    const text = toCastText(r);
    expect(text).not.toContain("Script started");
    expect(text).not.toContain("Script done");
    expect(JSON.parse(text.split("\n")[0])).toMatchObject({ version: 2, width: 100 });
  });

  it("accumulates the delay of advanced I/S/H entries without emitting them", () => {
    const r = convert(ts("ab", "c"), "H 0 COLUMNS 80\nO 0.1 2\nI 0.4 1\nO 0.5 1\n", opts);
    expect(r.events).toEqual([
      [0.1, "o", "ab"],
      [1, "o", "c"],
    ]);
  });

  it("strips a trailer that the timing covers", () => {
    const body = "ok" + TRAILER;
    const buf = Buffer.concat([Buffer.from(HEADER), Buffer.from(body)]);
    const r = convert(buf, `0.1 2\n0.2 ${Buffer.byteLength(TRAILER)}\n`, opts);
    expect(r.events).toEqual([[0.1, "o", "ok"]]);
  });

  it("reassembles a multi-byte character split across chunks", () => {
    // "é" = C3 A9; "€" = E2 82 AC, split so the first chunk holds no whole character.
    const r = convert(ts([0x61, 0xc3], [0xa9, 0x62], [0xe2, 0x82], [0xac]), "0.1 2\n0.1 2\n0.1 2\n0.1 1\n", opts);
    expect(r.events.map((e) => e[2])).toEqual(["a", "éb", "€"]);
    expect(r.events[2][0]).toBeCloseTo(0.4, 6);
    expect(r.warnings).toEqual([]);
  });

  it("errors when the timing covers more bytes than the typescript holds", () => {
    expect(() => convert(Buffer.from(HEADER + "ab"), "0.1 5\n", opts)).toThrow(/more than the typescript holds/);
  });

  it("redacts a planted key value, whole or split across chunks", () => {
    const line1 = `SIE_API_KEY=${FAKE}\r\n`;
    const half = 10;
    const r = convert(
      ts(line1, `key ${FAKE.slice(0, half)}`, `${FAKE.slice(half)} end\r\n`, "next"),
      `0.1 ${Buffer.byteLength(line1)}\n0.1 ${4 + half}\n0.1 ${FAKE.length - half + 6}\n0.1 4\n`,
      { ...opts, keys: [FAKE] },
    );
    const text = toCastText(r);
    expect(text).not.toContain(FAKE);
    expect(text).not.toContain(FAKE.slice(0, half) + FAKE.slice(half, half + 4));
    expect(r.events.map((e) => e[2])).toEqual(["SIE_API_KEY=[redacted]\r\n", "key [redacted] end\r\n", "next"]);
    // The merged event takes the later chunk's time.
    expect(r.events[1][0]).toBeCloseTo(0.3, 6);
  });
});

describe("headerTimestamp", () => {
  it("reads the start date with its offset, or none", () => {
    expect(headerTimestamp("Script started on 2026-12-08 00:58:56+00:00 [x]")).toBe(1796691536);
    expect(headerTimestamp("Script started on 2026-12-08 07:58:56+0700")).toBe(1796691536);
    expect(headerTimestamp("Script started on Mon Dec  8 00:58:56 2026")).toBeUndefined();
  });
});

describe("CLI arguments", () => {
  const paths = ["a.typescript", "a.timing", "a.cast"];

  it("rejects --cols over 100 with a non-zero exit", () => {
    expect(() => parseArgs([...paths, "--cols", "101", "--rows", "30"])).toThrow(/over the limit of 100/);
    expect(() => convert(ts("x"), "0.1 1\n", { ...opts, cols: 120 })).toThrow(/over the limit/);
    expect(main([...paths, "--cols", "101", "--rows", "30"])).toBe(2);
  });

  it("accepts --cols 100 and requires three paths, --cols and --rows", () => {
    expect(parseArgs([...paths, "--cols", "100", "--rows", "30"])).toMatchObject({ cols: 100, rows: 30, out: "a.cast" });
    expect(() => parseArgs([...paths, "--rows", "30"])).toThrow(/--cols is required/);
    expect(() => parseArgs(["a", "b", "--cols", "80", "--rows", "30"])).toThrow(/expected 3 paths/);
  });
});
