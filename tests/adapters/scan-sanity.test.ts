import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { scanNodeUnit } from "../../src/adapters/scan/node.js";
import { scanPythonUnit } from "../../src/adapters/scan/python.js";
import { ScanError, type NondeterminismSignal } from "../../src/adapters/scan/signal.js";
import { findPython } from "../helpers/toolchains.js";

// Task 12.4 sanity checks (Req 6.5, 10.4); task 12.5 adds the full per-kind suite.

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
}

const brief = (s: NondeterminismSignal[]): string[] => s.map((x) => `${x.kind} ${x.file}:${x.line}`);

describe("Node scanner (src/adapters/scan/node.ts)", () => {
  let repo: string;
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "twinport-scan-node-"));
    writeTree(repo, {
      "src/unit.ts": [
        'import { helper } from "./lib.ts";', // 1
        'import { writeFileSync } from "node:fs";', // 2
        'import * as net from "node:net";', // 3
        "export function pure(a: number, b: number): number {", // 4
        "  return Math.round(a * b + Date.now() * 0 + Math.random() * 0 + performance.now());", // 5
        "}", // 6
        "export function noisy(s: string, loc: string): string {", // 7
        "  helper();", // 8
        '  return new Intl.DateTimeFormat(loc, { timeZone: "UTC" }).format(new Date(0)) + s.toLocaleUpperCase("tr");', // 9
        "}", // 10
        "export function save(p: string): void {", // 11
        '  writeFileSync(p, "x");', // 12
        "}", // 13
        "export function shadow(setTimeout: (f: () => void) => void): number {", // 14
        "  setTimeout(() => {});", // 15
        "  return 1;", // 16
        "}", // 17
        "export function usesNetLater(): number { return 1; }", // 18
        "export const viaNet = () => net.createConnection(80);", // 19
      ].join("\n"),
      "src/lib.ts": [
        "async function later(): Promise<number> { return 1; }", // 1
        "export function helper(): string {", // 2
        "  later();", // 3
        "  const id = crypto.randomUUID();", // 4
        "  process.hrtime();", // 5
        "  setTimeout(() => {}, 0);", // 6
        "  return id;", // 7
        "}", // 8
      ].join("\n"),
    });
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it("reports nothing for a Unit that uses only pinned sources", () => {
    expect(scanNodeUnit(repo, { file: "src/unit.ts", symbol: "pure" })).toEqual([]);
  });

  it("follows repo callees and reports each signal with kind, file and 1-based line", () => {
    expect(brief(scanNodeUnit(repo, { file: "src/unit.ts", symbol: "noisy" }))).toEqual([
      "unawaited-async src/lib.ts:3",
      "random src/lib.ts:4",
      "clock src/lib.ts:5",
      "unawaited-async src/lib.ts:6",
      "locale src/unit.ts:9",
    ]);
  });

  it("flags filesystem writes and network use, but not unused imports or shadowed globals", () => {
    expect(brief(scanNodeUnit(repo, { file: "src/unit.ts", symbol: "save" }))).toEqual(["fs-write src/unit.ts:12"]);
    expect(scanNodeUnit(repo, { file: "src/unit.ts", symbol: "shadow" })).toEqual([]);
    expect(scanNodeUnit(repo, { file: "src/unit.ts", symbol: "usesNetLater" })).toEqual([]);
    expect(brief(scanNodeUnit(repo, { file: "src/unit.ts", symbol: "viaNet" }))).toEqual(["network src/unit.ts:19"]);
  });

  it("throws ScanError for a missing symbol", () => {
    expect(() => scanNodeUnit(repo, { file: "src/unit.ts", symbol: "nope" })).toThrow(ScanError);
  });
});

describe("Python scanner (harness/python/twinport_scan.py)", () => {
  let repo: string;
  let python: string;
  beforeAll(() => {
    python = findPython();
    repo = mkdtempSync(join(tmpdir(), "twinport-scan-py-"));
    writeTree(repo, {
      "pkg/__init__.py": "",
      "pkg/unit.py": [
        "import time, random", // 1
        "from .lib import helper", // 2
        "import socket as sk", // 3
        "", // 4
        "def pure(a, b):", // 5
        "    random.seed(3)", // 6
        "    return a + b + int(time.time() * 0) + random.randint(0, 0)", // 7
        "", // 8
        "def noisy(x):", // 9
        "    t0 = time.monotonic()", // 10
        "    helper()", // 11
        "    if x > 1:", // 12
        "        return t0", // 13
        "    return x", // 14
        "", // 15
        "def timing_only(x):", // 16
        "    t0 = time.perf_counter()", // 17
        "    print(time.perf_counter() - t0)", // 18
        "    return x", // 19
        "", // 20
        "def unused_socket(sk):", // 21
        "    return sk.connect", // 22
      ].join("\n"),
      "pkg/lib.py": [
        "import os, secrets", // 1
        "from datetime import datetime", // 2
        "async def job():", // 3
        "    return 1", // 4
        "def helper():", // 5
        "    job()", // 6
        '    open("out.txt", "w").write("x")', // 7
        '    open("in.txt").read()', // 8
        '    datetime.strptime("Jan 01", "%b %d")', // 9
        '    datetime.strptime("2020-01-01", "%Y-%m-%d")', // 10
        "    return secrets.token_hex(4) + str(os.urandom(2))", // 11
      ].join("\n"),
    });
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it("reports nothing for pinned sources, pure timing, or a shadowed module name", async () => {
    for (const symbol of ["pure", "timing_only", "unused_socket"]) {
      expect(await scanPythonUnit(repo, { file: "pkg/unit.py", symbol }, { python })).toEqual([]);
    }
  });

  it("follows relative imports and reports each signal with kind, file and 1-based line", async () => {
    const got = await scanPythonUnit(repo, { file: "pkg/unit.py", symbol: "noisy" }, { python });
    expect(brief(got)).toEqual([
      "unawaited-async pkg/lib.py:6",
      "fs-write pkg/lib.py:7",
      "locale pkg/lib.py:9",
      "random pkg/lib.py:11",
      "random pkg/lib.py:11",
      "clock pkg/unit.py:10",
    ]);
  });

  it("rejects with ScanError for a missing symbol", async () => {
    await expect(scanPythonUnit(repo, { file: "pkg/unit.py", symbol: "nope" }, { python })).rejects.toThrow(ScanError);
  });
});
