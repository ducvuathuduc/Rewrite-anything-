import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/audit.js";
import { scanNodeUnit } from "../../src/adapters/scan/node.js";
import { scanChildEnv, scanPythonUnit } from "../../src/adapters/scan/python.js";
import { PYTHON_ENV_VARS } from "../../src/adapters/lang/python.js";
import { SIGNAL_KINDS, type NondeterminismSignal, type SignalKind } from "../../src/adapters/scan/signal.js";
import { fromScan, mustRefuse, refuse, REFUSE_ENGINE } from "../../src/engine/refuse.js";
import { findPython, requireToolchain } from "../helpers/toolchains.js";

// Task 12.5: one fixture per Nondeterminism_Signal kind for the Node and Python
// scanners, and a date-fns `parse`-style Unit whose locale and clock signals go
// through the Refuse_Path (Requirements 6.5, 10.4).

function writeTree(root: string, files: Record<string, string>): void {
  for (const [rel, text] of Object.entries(files)) {
    const p = join(root, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
}

/** Every file under `root` with its SHA-256, to show a scan writes nothing. */
function snapshot(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (dir: string): void => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else out[relative(root, p).replace(/\\/g, "/")] = createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  walk(root);
  return out;
}

const where = (s: readonly NondeterminismSignal[]): { kind: SignalKind; file: string; line: number }[] =>
  s.map(({ kind, file, line }) => ({ kind, file, line }));

function expectWellFormed(signals: readonly NondeterminismSignal[]): void {
  for (const s of signals) {
    expect(SIGNAL_KINDS).toContain(s.kind);
    expect(Number.isInteger(s.line) && s.line >= 1).toBe(true);
    expect(s.file).not.toMatch(/\\/);
    expect(s.source.length).toBeGreaterThan(0);
  }
}

/** Runs the Refuse_Path on scanner signals with a real hash-chained Audit_Log. */
function refuseWithAudit(unit: string, signals: readonly NondeterminismSignal[], dir: string) {
  const records = signals.map((s) => fromScan({ kind: s.kind, file: s.file, line: s.line, detail: s.source }));
  const path = join(dir, "audit.jsonl");
  const audit = new AuditLog(path, "scan-test", []);
  const refusal = mustRefuse(records) ? refuse(unit, records, audit) : undefined;
  return { refusal, events: AuditLog.readAll(path), chain: AuditLog.verifyChain(path) };
}

// Each Node fixture: file, symbol, the one expected signal kind and its line.
const NODE_KINDS: { kind: SignalKind; file: string; line: number; text: string }[] = [
  {
    kind: "thread",
    file: "src/thread.ts",
    line: 3,
    text: ['import { Worker } from "node:worker_threads";', "export function unit(p: string): void {", "  new Worker(p);", "}"].join("\n"),
  },
  {
    kind: "unawaited-async",
    file: "src/async.ts",
    line: 3,
    text: ["async function later(): Promise<number> { return 1; }", "export function unit(): number {", "  later();", "  return 0;", "}"].join("\n"),
  },
  {
    kind: "network",
    file: "src/network.ts",
    line: 3,
    text: ['import * as http from "node:http";', "export function unit(u: string): void {", "  http.get(u);", "}"].join("\n"),
  },
  {
    kind: "fs-write",
    file: "src/fswrite.ts",
    line: 3,
    text: ['import { writeFileSync } from "node:fs";', "export function unit(p: string): void {", '  writeFileSync(p, "x");', "}"].join("\n"),
  },
  {
    kind: "random",
    file: "src/random.ts",
    line: 2,
    text: ["export function unit(): string {", "  return crypto.randomUUID();", "}"].join("\n"),
  },
  {
    kind: "clock",
    file: "src/clock.ts",
    line: 2,
    text: ["export function unit(): number {", "  return Number(process.hrtime.bigint());", "}"].join("\n"),
  },
  {
    kind: "locale",
    file: "src/locale.ts",
    line: 2,
    text: ["export function unit(n: number, loc: string): string {", "  return new Intl.NumberFormat(loc).format(n);", "}"].join("\n"),
  },
];

// date-fns `parse` shape: the locale comes from the options or a module default,
// and a high-resolution clock decides a fallback path.
const NODE_PARSE = [
  'const defaultLocale = { code: "en-US" };', // 1
  "export function getDefaultOptions(): { code: string } {", // 2
  "  return defaultLocale;", // 3
  "}", // 4
].join("\n");
const NODE_PARSE_UNIT = [
  'import { getDefaultOptions } from "./_lib/defaultOptions.ts";', // 1
  "export interface ParseOptions { locale?: { code: string } }", // 2
  "export function parse(dateStr: string, formatStr: string, referenceDate: Date, options?: ParseOptions): Date {", // 3
  "  const locale = options?.locale ?? getDefaultOptions();", // 4
  '  const months = new Intl.DateTimeFormat(locale.code, { month: "short" });', // 5
  "  const started = process.hrtime.bigint();", // 6
  "  if (formatStr === \"\") return dateStr === \"\" ? referenceDate : new Date(NaN);", // 7
  "  const out = new Date(months.format(referenceDate) + \" \" + dateStr);", // 8
  "  return process.hrtime.bigint() - started > 1000n ? referenceDate : out;", // 9
  "}", // 10
].join("\n");

describe("Node scanner: one fixture per signal kind", () => {
  let repo: string;
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "twinport-scan12-node-"));
    writeTree(repo, {
      ...Object.fromEntries(NODE_KINDS.map((k) => [k.file, k.text])),
      "src/clean.ts": [
        "export function unit(a: number): string {",
        '  return new Intl.NumberFormat("de-DE").format(a + Date.now() * 0 + Math.random() * 0);',
        "}",
      ].join("\n"),
      "src/_lib/defaultOptions.ts": NODE_PARSE,
      "src/parse.ts": NODE_PARSE_UNIT,
    });
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it("covers every signal kind", () => {
    expect(NODE_KINDS.map((k) => k.kind).sort()).toEqual([...SIGNAL_KINDS].sort());
  });

  for (const k of NODE_KINDS) {
    it(`reports ${k.kind} with its file and 1-based line`, () => {
      const got = scanNodeUnit(repo, { file: k.file, symbol: "unit" });
      expectWellFormed(got);
      expect(where(got)).toEqual([{ kind: k.kind, file: k.file, line: k.line }]);
    });
  }

  it("reports nothing for pinned sources and a literal locale", () => {
    expect(scanNodeUnit(repo, { file: "src/clean.ts", symbol: "unit" })).toEqual([]);
  });

  it("refuses a date-fns parse-style Unit for its locale and clock signals", () => {
    const before = snapshot(repo);
    const got = scanNodeUnit(repo, { file: "src/parse.ts", symbol: "parse" });
    expect(snapshot(repo)).toEqual(before);
    expectWellFormed(got);
    expect(where(got)).toEqual([
      { kind: "locale", file: "src/parse.ts", line: 5 },
      { kind: "clock", file: "src/parse.ts", line: 6 },
      { kind: "clock", file: "src/parse.ts", line: 9 },
    ]);

    const out = mkdtempSync(join(tmpdir(), "twinport-scan12-audit-"));
    try {
      const { refusal, events, chain } = refuseWithAudit("src/parse.ts#parse", got, out);
      expect(refusal?.verdict).toBe("refused");
      expect(refusal?.reason).toContain("locale at src/parse.ts:5");
      expect(chain.ok).toBe(true);
      expect(events.map((e) => [e.engine, e.type, e.detail.kind, e.detail.file, e.detail.line])).toEqual([
        [REFUSE_ENGINE, "refusal", "locale", "src/parse.ts", 5],
        [REFUSE_ENGINE, "refusal", "clock", "src/parse.ts", 6],
        [REFUSE_ENGINE, "refusal", "clock", "src/parse.ts", 9],
      ]);
      expect(readdirSync(out)).toEqual(["audit.jsonl"]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  });
});

const PY_KINDS: { kind: SignalKind; file: string; line: number; text: string }[] = [
  {
    kind: "thread",
    file: "pkg/thread.py",
    line: 3,
    text: ["import threading", "def unit(f):", "    threading.Thread(target=f).start()"].join("\n"),
  },
  {
    kind: "unawaited-async",
    file: "pkg/unawaited.py",
    line: 4,
    text: ["async def job():", "    return 1", "def unit():", "    job()", "    return 0"].join("\n"),
  },
  {
    kind: "network",
    file: "pkg/network.py",
    line: 3,
    text: ["import socket", "def unit(host):", "    return socket.create_connection((host, 80))"].join("\n"),
  },
  {
    kind: "fs-write",
    file: "pkg/fswrite.py",
    line: 2,
    text: ["def unit(p):", '    with open(p, "a") as f:', '        f.write("x")'].join("\n"),
  },
  {
    kind: "random",
    file: "pkg/rnd.py",
    line: 3,
    text: ["import random", "def unit():", "    return random.Random().random()"].join("\n"),
  },
  {
    kind: "clock",
    file: "pkg/clock.py",
    line: 3,
    text: ["import time", "def unit():", "    return time.process_time()"].join("\n"),
  },
  {
    kind: "locale",
    file: "pkg/loc.py",
    line: 3,
    text: ["import locale", "def unit(s):", "    return locale.atof(s)"].join("\n"),
  },
];

// date-fns `parse` shape in Python: a caller-supplied format goes to strptime
// (month and day names come from the host C library) and a monotonic clock
// decides the result.
const PY_PARSE = [
  "import time", // 1
  "from datetime import datetime", // 2
  "", // 3
  "def parse(date_str, fmt, reference):", // 4
  "    started = time.monotonic()", // 5
  "    value = datetime.strptime(date_str, fmt)", // 6
  "    if time.monotonic() - started > 1.0:", // 7
  "        return reference", // 8
  "    return value", // 9
].join("\n");

describe("Python scanner: one fixture per signal kind", () => {
  let repo: string;
  let python: string;
  requireToolchain(() => {
    python = findPython();
  }, 60_000);
  beforeAll(() => {
    repo = mkdtempSync(join(tmpdir(), "twinport-scan12-py-"));
    writeTree(repo, {
      "pkg/__init__.py": "",
      ...Object.fromEntries(PY_KINDS.map((k) => [k.file, k.text])),
      "pkg/clean.py": [
        "import random, time",
        "def unit(a):",
        '    with open("in.txt") as f:',
        "        f.read()",
        "    return a + int(time.time() * 0) + random.randint(0, 0)",
      ].join("\n"),
      "pkg/dateparse.py": PY_PARSE,
    });
  });
  afterAll(() => rmSync(repo, { recursive: true, force: true }));

  it("covers every signal kind", () => {
    expect(PY_KINDS.map((k) => k.kind).sort()).toEqual([...SIGNAL_KINDS].sort());
  });

  for (const k of PY_KINDS) {
    it(`reports ${k.kind} with its file and 1-based line`, async () => {
      const got = await scanPythonUnit(repo, { file: k.file, symbol: "unit" }, { python });
      expectWellFormed(got);
      expect(where(got)).toEqual([{ kind: k.kind, file: k.file, line: k.line }]);
    }, 60_000);
  }

  it("reports nothing for pinned sources and a read-only open", async () => {
    expect(await scanPythonUnit(repo, { file: "pkg/clean.py", symbol: "unit" }, { python })).toEqual([]);
  }, 60_000);

  it("refuses a date-fns parse-style Unit for its locale and clock signals", async () => {
    const before = snapshot(repo);
    const got = await scanPythonUnit(repo, { file: "pkg/dateparse.py", symbol: "parse" }, { python });
    expect(snapshot(repo)).toEqual(before);
    expectWellFormed(got);
    expect(where(got)).toEqual([
      { kind: "clock", file: "pkg/dateparse.py", line: 5 },
      { kind: "locale", file: "pkg/dateparse.py", line: 6 },
      { kind: "clock", file: "pkg/dateparse.py", line: 7 },
    ]);

    const out = mkdtempSync(join(tmpdir(), "twinport-scan12-audit-"));
    try {
      const { refusal, events, chain } = refuseWithAudit("pkg/dateparse.py#parse", got, out);
      expect(refusal?.verdict).toBe("refused");
      expect(refusal?.reason).toContain("clock at pkg/dateparse.py:5 (and 2 more)");
      expect(chain.ok).toBe(true);
      expect(events.map((e) => [e.engine, e.type, e.detail.kind, e.detail.file, e.detail.line])).toEqual([
        [REFUSE_ENGINE, "refusal", "clock", "pkg/dateparse.py", 5],
        [REFUSE_ENGINE, "refusal", "locale", "pkg/dateparse.py", 6],
        [REFUSE_ENGINE, "refusal", "clock", "pkg/dateparse.py", 7],
      ]);
      expect(readdirSync(out)).toEqual(["audit.jsonl"]);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 60_000);
});

describe("python scanner child environment", () => {
  it("passes the Windows and temp variables, the fixed ones, and nothing else", () => {
    const env = scanChildEnv({
      LOCALAPPDATA: "C:\\x\\Local",
      APPDATA: "C:\\x\\Roaming",
      SYSTEMDRIVE: "C:",
      TMPDIR: "/t",
      PATH: "p",
      TWINPORT_FAKE_SECRET: "s3cr3t",
    });
    expect(env).toMatchObject({
      LOCALAPPDATA: "C:\\x\\Local",
      APPDATA: "C:\\x\\Roaming",
      SYSTEMDRIVE: "C:",
      TMPDIR: "/t",
      PATH: "p",
      PYTHONIOENCODING: "utf-8",
      PYTHONDONTWRITEBYTECODE: "1",
    });
    expect(env).not.toHaveProperty("TWINPORT_FAKE_SECRET");
  });

  it("passes every PYTHON_ENV_VARS name defined in the parent", () => {
    const parent = Object.fromEntries(PYTHON_ENV_VARS.map((name) => [name, `value-of-${name}`]));
    const env = scanChildEnv(parent);
    for (const name of PYTHON_ENV_VARS) expect(env[name]).toBe(`value-of-${name}`);
  });
});
