// Example tests for the Trace_Codec (tasks 5.1 and 5.5; Requirements 3.5, 4.1-4.4, 4.7, 4.8, 32.7, 32.9).
// Property tests for the round trips are tasks 5.3 and 5.4.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { scanText } from "../../scripts/secret-scan.js";
import {
  bool,
  bytes,
  canonicalEquals,
  datetime,
  decimal,
  float,
  int,
  list,
  map,
  nul,
  set,
  str,
  undef,
  type Canonical,
} from "../../src/engine/canonical.js";
import {
  TRACE_ERROR_REASONS,
  TRACE_LIMITS,
  TraceCodecError,
  decodeCanonical,
  encodeCanonical,
  parseTrace,
  printTrace,
  type TraceErrorReason,
  type TraceHeader,
} from "../../src/engine/trace-codec.js";
import type { TraceEntry } from "../../src/engine/types.js";

const FAKE = "FAKE_TRACE_KEY_VALUE_FOR_TEST_ONLY_91c2";

const HEADER: TraceHeader = {
  commit: "0123456789abcdef0123456789abcdef01234567",
  unit: "src/isValid/index.ts#isValid",
  env: {
    instant: "2026-01-15T12:00:00.000Z",
    zones: ["UTC", "Asia/Tokyo"],
    locales: ["en-US"],
    seed: 1,
    vars: {},
    defaults: ["vars", "instant", "locales", "seed"],
  },
  seed: 7,
  toolchain: { name: "node", version: "v22.23.5" },
};

const ret = (args: Canonical[], value: Canonical, extra: Partial<TraceEntry> = {}): TraceEntry =>
  ({
    origin: "generated",
    seed: 7,
    zone: "UTC",
    locale: "en-US",
    args,
    obs: { kind: "return", value, stdout: "", mutated: [] },
    ...extra,
  }) as TraceEntry;

const print = (entries: TraceEntry[], header: TraceHeader = HEADER) => printTrace(header, entries, { keyValues: [] });

function roundTrip(value: Canonical): Canonical {
  const parsed = parseTrace(print([ret([value], nul)]));
  if (!parsed.ok) throw new Error(parsed.error.message);
  const e = parsed.entries[0];
  if (!("obs" in e)) throw new Error("expected obs");
  return e.args[0];
}

/** Replace line `n` (1-based) of a printed file. */
function withLine(text: string, n: number, line: string): string {
  const lines = text.split("\n");
  lines[n - 1] = line;
  return lines.join("\n");
}

function expectError(input: string | Uint8Array, reason: TraceErrorReason, line: number) {
  const r = parseTrace(input);
  expect(r.ok).toBe(false);
  expect(r.entries).toEqual([]);
  if (!r.ok) {
    expect(r.error.reason).toBe(reason);
    expect(r.error.line).toBe(line);
  }
  return r;
}

describe("printTrace layout", () => {
  it("writes the metadata line first, one entry per line, each ending in a single LF", () => {
    const text = print([
      ret([str("a\nb\rc\u0000d\u007fe\u0085f\u2028g")], nul, { origin: "real" }),
      ret([int(1)], bool(true)),
      { origin: "generated", zone: "UTC", locale: "en-US", args: [nul], unrecordable: { reason: "no\noutcome" } },
    ]);
    expect(text.endsWith("\n")).toBe(true);
    expect(text).not.toContain("\r");
    expect(text).not.toMatch(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u2028\u2029]/);
    const lines = text.split("\n");
    expect(lines).toHaveLength(5); // metadata + 3 entries + "" after the final LF
    const meta = JSON.parse(lines[0]);
    expect(Object.keys(meta)).toEqual(["v", "commit", "unit", "env", "seed", "toolchain", "counts", "digest"]);
    expect(meta.v).toBe(1);
    expect(meta.counts).toEqual({ real: 1, generated: 1, unrecordable: 1 });
    expect(meta.env.defaults).toEqual(["instant", "locales", "seed", "vars"]);
    const body = text.slice(lines[0].length + 1);
    expect(meta.digest).toBe(createHash("sha256").update(body, "utf8").digest("hex"));
  });

  it("prints maps and sets in a deterministic order, so equal input prints the same bytes", () => {
    const a = map([
      [str("b"), int(2)],
      [str("a"), set([int(3), int(1), int(2)])],
    ]);
    const b = map([
      [str("a"), set([int(2), int(3), int(1)])],
      [str("b"), int(2)],
    ]);
    const vars1 = { ...HEADER, env: { ...HEADER.env, vars: { Z: "1", A: "2" } } };
    const vars2 = { ...HEADER, env: { ...HEADER.env, vars: { A: "2", Z: "1" } } };
    expect(print([ret([a], nul)], vars1)).toBe(print([ret([b], nul)], vars2));
  });

  it("prints zero entries with the digest of the empty input", () => {
    const text = print([]);
    expect(text.split("\n")).toHaveLength(2);
    const r = parseTrace(text);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.entries).toEqual([]);
      expect(r.meta.digest).toBe(createHash("sha256").update("").digest("hex"));
    }
  });
});

describe("round trip of edge values (Requirements 4.1, 4.5)", () => {
  const cases: [string, Canonical][] = [
    ["NaN", float(NaN)],
    ["-0", float(-0)],
    ["+Infinity", float(Infinity)],
    ["-Infinity", float(-Infinity)],
    ["last-bit float", float(0.30000000000000004)],
    ["int above 2^53", int(2n ** 64n + 1n)],
    ["int below -2^53", int(-(2n ** 70n))],
    ["lone high surrogate", str("a\ud800b")],
    ["lone low surrogate", str("\udc00")],
    ["astral and combining", str("e\u0301 \u{1f600}")],
    ["decimal 1.10", decimal("1.10")],
    ["decimal -0.00", decimal("-0.00")],
    ["datetime with zone", datetime(-1n, "Asia/Ho_Chi_Minh")],
    ["datetime without zone", datetime(1736942400000)],
    ["bytes", bytes(new Uint8Array([0, 255, 10, 13]))],
    ["nested", list([map([[set([undef]), list([])]]), set([])])],
  ];
  for (const [name, v] of cases) {
    it(`keeps ${name}`, () => {
      const back = roundTrip(v);
      expect(back.t).toBe(v.t);
      expect(canonicalEquals(back, v)).toBe(true);
    });
  }

  it("keeps -0 distinct from +0, 1.10 distinct from 1.1 and an absent zone distinct from a zone", () => {
    expect(canonicalEquals(roundTrip(float(-0)), float(0))).toBe(false);
    expect(canonicalEquals(roundTrip(decimal("1.10")), decimal("1.1"))).toBe(false);
    expect(canonicalEquals(roundTrip(datetime(0)), datetime(0, "UTC"))).toBe(false);
  });

  it("keeps every Observation field and the unrecordable status", () => {
    const entries: TraceEntry[] = [
      {
        origin: "real",
        zone: "Asia/Tokyo",
        locale: "ja-JP",
        args: [list([int(1)])],
        obs: {
          kind: "throw",
          error: { kind: "RangeError", mappedKind: "panic", message: "bad\tinput" },
          stdout: "line1\nline2\n",
          mutated: [{ position: 0, name: "xs", value: list([int(1), int(2)]) }],
        },
      },
      { origin: "generated", seed: 3, zone: "UTC", locale: "en-US", args: [], unrecordable: { reason: "timeout" } },
    ];
    const r = parseTrace(print(entries));
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.entries).toEqual(entries);
      expect(r.meta.counts).toEqual({ real: 1, generated: 0, unrecordable: 1 });
      expect(r.meta.commit).toBe(HEADER.commit);
      expect(r.meta.toolchain).toEqual(HEADER.toolchain);
    }
  });

  it("encodes and decodes a single value", () => {
    const v = set([float(NaN), str("\u0000")]);
    const text = encodeCanonical(v);
    expect(text).not.toContain("\u0000");
    expect(canonicalEquals(decodeCanonical(text), v)).toBe(true);
  });
});

describe("distinct pairs (Requirement 4.7)", () => {
  const pairs: [string, Canonical, Canonical][] = [
    ["null / undefined", nul, undef],
    ["float 1.0 / int 1", float(1), int(1)],
    ["empty string / empty bytes", str(""), bytes(new Uint8Array())],
    ["empty list / empty set", list([]), set([])],
    ["list / set with the same members", list([int(1), int(2)]), set([int(1), int(2)])],
  ];
  for (const [name, a, b] of pairs) {
    it(`keeps ${name} distinct`, () => {
      const ra = roundTrip(a);
      const rb = roundTrip(b);
      expect(ra.t).toBe(a.t);
      expect(rb.t).toBe(b.t);
      expect(canonicalEquals(ra, rb)).toBe(false);
    });

    it(`encodes ${name} to different text, each decoding to its own type`, () => {
      const ta = encodeCanonical(a);
      const tb = encodeCanonical(b);
      expect(ta).not.toBe(tb);
      expect(canonicalEquals(decodeCanonical(ta), a)).toBe(true);
      expect(canonicalEquals(decodeCanonical(tb), b)).toBe(true);
      expect(canonicalEquals(decodeCanonical(ta), b)).toBe(false);
    });
  }
});

describe("parse errors (Requirement 4.3)", () => {
  const good = print([ret([int(1)], nul), ret([int(2)], nul), ret([int(3)], nul)]);

  it("names exactly the ten reasons", () => {
    expect(TRACE_ERROR_REASONS).toHaveLength(10);
  });

  it("invalid UTF-8, with the line of the bad byte", () => {
    const buf = Buffer.from(good, "utf8");
    const third = buf.indexOf(0x0a, buf.indexOf(0x0a) + 1) + 1; // start of line 3
    const bad = Buffer.concat([buf.subarray(0, third + 1), Buffer.from([0xff]), buf.subarray(third + 1)]);
    expectError(bad, "invalid UTF-8", 3);
    expectError(withLine(good, 2, `{"x":"\ud800"}`), "invalid UTF-8", 2);
  });

  it("carriage return byte", () => {
    expectError(good.replace(/\n/g, "\r\n"), "carriage return byte", 1);
    expectError(withLine(good, 3, `${good.split("\n")[2]}\r`), "carriage return byte", 3);
  });

  it("missing or unparseable metadata line", () => {
    expectError("", "missing or unparseable metadata line", 1);
    expectError("not json\n", "missing or unparseable metadata line", 1);
    expectError(withLine(good, 1, '{"commit":"x"}'), "missing or unparseable metadata line", 1);
  });

  it("unsupported format version", () => {
    const meta = JSON.parse(good.split("\n")[0]);
    expectError(withLine(good, 1, JSON.stringify({ ...meta, v: 2 })), "unsupported format version", 1);
  });

  it("unknown value type", () => {
    const line = good.split("\n")[2].replace('{"t":"int","v":"2"}', '{"t":"widget","v":"2"}');
    expectError(withLine(good, 3, line), "unknown value type", 3);
  });

  it("unparseable entry", () => {
    expectError(withLine(good, 2, "{"), "unparseable entry", 2);
    expectError(withLine(good, 4, ""), "unparseable entry", 4); // blank line
    expectError(good.slice(0, -1), "unparseable entry", 4); // last line without LF
    const badInt = good.split("\n")[3].replace('"v":"3"', '"v":"3.5"');
    expectError(withLine(good, 4, badInt), "unparseable entry", 4);
  });

  it("duplicate map key or set member", () => {
    const dupSet = good.split("\n")[1].replace('{"t":"int","v":"1"}', '{"t":"set","v":[{"t":"int","v":"1"},{"t":"int","v":"01"}]}');
    expectError(withLine(good, 2, dupSet), "duplicate map key or set member", 2);
    const dupMap = good
      .split("\n")[2]
      .replace('{"t":"int","v":"2"}', '{"t":"map","v":[[{"t":"str","v":"k"},{"t":"null"}],[{"t":"str","v":"k"},{"t":"bool","v":true}]]}');
    expectError(withLine(good, 3, dupMap), "duplicate map key or set member", 3);
    expect(() => print([ret([set([int(1), int(1)])], nul)])).toThrow(TraceCodecError);
  });

  it("Case count mismatch, on line 1", () => {
    const lines = good.split("\n");
    expectError([lines[0], lines[1], lines[2], ""].join("\n"), "Case count mismatch", 1);
  });

  it("digest mismatch, on line 1", () => {
    const line = good.split("\n")[3].replace('"v":"3"', '"v":"4"');
    expectError(withLine(good, 4, line), "digest mismatch", 1);
  });

  it("parses a valid file in file order", () => {
    const r = parseTrace(Buffer.from(good, "utf8"));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.entries.map((e) => e.args[0])).toEqual([int(1), int(2), int(3)]);
  });
});

describe("size limits (Requirement 4.8)", () => {
  const nest = (levels: number): Canonical => {
    let v: Canonical = nul;
    for (let i = 1; i < levels; i++) v = list([v]);
    return v;
  };

  it("depth: 64 levels pass, 65 are refused on print and on parse", () => {
    expect(() => print([ret([nest(64)], nul)])).not.toThrow();
    try {
      print([ret([nest(65)], nul)]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(TraceCodecError);
      expect((e as TraceCodecError).reason).toBe("size limit exceeded");
      expect((e as TraceCodecError).limit).toBe("depth");
      expect((e as Error).message).toContain("depth");
    }
    const text = print([ret([nest(64)], nul)]).replace('{"t":"null"}', '{"t":"list","v":[{"t":"null"}]}');
    const r = expectError(text, "size limit exceeded", 2);
    if (!r.ok) {
      expect(r.error.limit).toBe("depth");
      expect(r.error.message).toContain("depth");
    }
  });

  it("line bytes: an entry line over 1,048,576 bytes is refused", () => {
    const big = "x".repeat(TRACE_LIMITS.lineBytes);
    expect(() => print([ret([str(big)], nul)])).toThrow(/line bytes/);
    const small = print([ret([str("x")], nul)]);
    const r = expectError(small.replace('"v":"x"', `"v":"${big}"`), "size limit exceeded", 2);
    if (!r.ok) {
      expect(r.error.limit).toBe("line bytes");
      expect(r.error.message).toContain("line bytes");
    }
  });

  it("entry count: more than 100,000 entries is refused", () => {
    const e = ret([int(1)], nul);
    const many = Array.from({ length: TRACE_LIMITS.entries + 1 }, () => e);
    expect(() => print(many)).toThrow(/entry count/);
    const one = print([e]).split("\n");
    const text = `${one[0]}\n${`${one[1]}\n`.repeat(TRACE_LIMITS.entries + 1)}`;
    const r = expectError(text, "size limit exceeded", TRACE_LIMITS.entries + 2);
    if (!r.ok) {
      expect(r.error.limit).toBe("entry count");
      expect(r.error.message).toContain("entry count");
    }
  });

  it("file bytes: a file over 67,108,864 bytes is refused", () => {
    const r = expectError("x".repeat(TRACE_LIMITS.fileBytes + 1), "size limit exceeded", 1);
    if (!r.ok) {
      expect(r.error.limit).toBe("file bytes");
      expect(r.error.message).toContain("file bytes");
    }
    const chunk = "y".repeat(TRACE_LIMITS.lineBytes - 200);
    const entries = Array.from({ length: 65 }, () => ret([], nul, { obs: { kind: "return", value: nul, stdout: chunk, mutated: [] } }));
    expect(() => print(entries)).toThrow(/file bytes/);
  });
});

describe("redaction (Requirement 32.7)", () => {
  it("writes key values in stdout, error messages, reasons and recorded variables as [redacted]", () => {
    const header = { ...HEADER, env: { ...HEADER.env, vars: { API_TOKEN: FAKE, PLAIN: "ok" } } };
    const text = printTrace(
      header,
      [
        ret([], nul, { obs: { kind: "return", value: nul, stdout: `key=${FAKE}\nAuthorization: Bearer abc.def`, mutated: [] } }),
        {
          origin: "real",
          zone: "UTC",
          locale: "en-US",
          args: [],
          obs: { kind: "throw", error: { kind: "Error", message: `bad ${FAKE}` }, stdout: "", mutated: [] },
        },
        { origin: "real", zone: "UTC", locale: "en-US", args: [], unrecordable: { reason: `crashed ${FAKE}` } },
      ],
      { keyValues: [FAKE] },
    );
    expect(text).not.toContain(FAKE);
    expect(text).not.toContain("abc.def");
    const r = parseTrace(text);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.meta.env.vars).toEqual({ API_TOKEN: "[redacted]", PLAIN: "ok" });
      const [a, b, c] = r.entries;
      expect("obs" in a && a.obs.stdout).toBe("key=[redacted]\nAuthorization: [redacted]");
      expect("obs" in b && b.obs.kind === "throw" && b.obs.error.message).toBe("bad [redacted]");
      expect("unrecordable" in c && c.unrecordable.reason).toBe("crashed [redacted]");
    }
  });

  it("a planted fake key in stdout is found by Secret_Scan when not redacted and gone when redacted", () => {
    const entries = [ret([int(1)], nul), ret([int(2)], nul, { obs: { kind: "return", value: nul, stdout: `a ${FAKE} b ${FAKE}\n`, mutated: [] } })];
    const keys = [{ name: "SIE_API_KEY" as const, value: FAKE }];
    const leaked = printTrace(HEADER, entries, { keyValues: [] });
    expect(scanText(leaked, keys)).toEqual([{ line: 3, check: "SIE_API_KEY value" }]);
    const redacted = printTrace(HEADER, entries, { keyValues: [FAKE] });
    expect(scanText(redacted, keys)).toEqual([]);
    const r = parseTrace(redacted);
    expect(r.ok).toBe(true);
    if (r.ok) expect("obs" in r.entries[1] && r.entries[1].obs.stdout).toBe("a [redacted] b [redacted]\n");
  });
});

describe("Secret_Scan Trace_File fixtures (Requirement 32.9)", () => {
  const dir = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures/secret-scan");
  for (const name of ["trace-planted.jsonl", "trace-clean.jsonl"]) {
    it(`${name} is a valid Trace_File with three entries`, () => {
      const r = parseTrace(readFileSync(resolve(dir, name)));
      expect(r.ok).toBe(true);
      if (r.ok) expect(r.entries).toHaveLength(3);
    });
  }
});
