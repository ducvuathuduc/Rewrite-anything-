/**
 * Stub_Gate across the P0 target languages (task 10.3; Requirement 10.6 of
 * the polyglot-parity-toolkit spec). The P0 Language_Pairs target Go and
 * TypeScript; JavaScript and Python files get their own markers too. Every
 * marker found makes the Parity_Gate fail at check "stub" with the file and
 * the 1-based line, whatever the Divergence count.
 */
import { describe, expect, it } from "vitest";
import { decideVerdict, stubCheck } from "../src/engine/parity-gate.js";
import { LANGUAGE_STUB_MARKERS, STUB_MARKERS, scanStubMarkers } from "../src/verifier/stub-gate.js";

const gate = (files: { file: string; text: string }[], divergences = 0) =>
  decideVerdict({ buildExitCode: 0, stubHits: stubCheck(files), replayed: 10, divergences, nondeterminism: 0 });

interface Example {
  lang: string;
  file: string;
  text: string;
  marker: string;
  line: number;
}

/** One stubbed port per language and marker, with the line the marker is on. */
const STUBBED: Example[] = [
  // Go (TypeScript -> Go, Python -> Go): the existing markers.
  { lang: "go", file: "port/add.go", text: "package add\n\nfunc Add(a, b int64) int64 {\n\tpanic(\"todo\")\n}\n", marker: 'panic("todo")', line: 4 },
  { lang: "go", file: "port/add.go", text: "package add\n\n// FIXME: overflow\nfunc Add(a, b int64) int64 { return a + b }\n", marker: "FIXME", line: 3 },
  { lang: "go", file: "port/add.go", text: "package add\n\nfunc Add(a, b int64) int64 {\n\tpanic(\"unimplemented\")\n}\n", marker: "unimplemented", line: 4 },
  // TypeScript (JavaScript -> TypeScript, Python -> TypeScript).
  {
    lang: "ts",
    file: "port/addDays.ts",
    text: "export function addDays(d: Date, n: number): Date {\n  throw new Error(\"not implemented\");\n}\n",
    marker: 'throw new Error("not implemented")',
    line: 2,
  },
  { lang: "ts", file: "port/addDays.ts", text: "// stub\nexport const addDays = (d: number, n: number): number => d + n;\n", marker: "stub", line: 1 },
  { lang: "tsx", file: "port/View.tsx", text: "export const View = () => {\n  throw new Error('not implemented');\n};\n", marker: 'throw new Error("not implemented")', line: 2 },
  // JavaScript files (.js, .mjs, .cjs).
  { lang: "js", file: "port/add.js", text: "export function add(a, b) {\n  throw new Error(`not implemented`);\n}\n", marker: 'throw new Error("not implemented")', line: 2 },
  { lang: "mjs", file: "port/add.mjs", text: "export const add = (a, b) => {\n  throw Error(\"Not Implemented\");\n};\n", marker: 'throw new Error("not implemented")', line: 2 },
  { lang: "cjs", file: "port/add.cjs", text: "module.exports = function add(a, b) {\n  // TODO\n  return a;\n};\n", marker: "TODO", line: 2 },
  // Python.
  { lang: "py", file: "port/add_days.py", text: "import datetime\n\ndef add_days(d, n):\n    pass\n", marker: "pass-only body", line: 4 },
  { lang: "py", file: "port/add_days.py", text: "def add_days(d, n):\n    \"\"\"Add n days.\"\"\"\n    pass\n", marker: "pass-only body", line: 3 },
  { lang: "py", file: "port/add_days.py", text: "def add_days(d, n):\n    raise NotImplementedError\n", marker: "raise NotImplementedError", line: 2 },
  { lang: "py", file: "port/add_days.py", text: "def add_days(d, n): ...\n", marker: "ellipsis-only body", line: 1 },
];

describe("Stub_Gate markers per P0 target language (Requirement 10.6)", () => {
  for (const ex of STUBBED) {
    it(`${ex.lang}: "${ex.marker}" fails the gate at stub with ${ex.file}:${ex.line}`, () => {
      const hits = stubCheck([{ file: ex.file, text: ex.text }]);
      expect(hits).toContainEqual({ marker: ex.marker, file: ex.file, line: ex.line });
      const d = gate([{ file: ex.file, text: ex.text }]);
      expect(d).toMatchObject({ verdict: "failed", failingCheck: "stub", exitCode: 1 });
      expect(d.reason).toContain(`${ex.file}:${hits[0].line}`);
    });
  }

  it("fails at stub whatever the Divergence count", () => {
    const ex = STUBBED[0];
    for (const divergences of [0, 1, 500]) {
      expect(gate([{ file: ex.file, text: ex.text }], divergences).failingCheck).toBe("stub");
    }
  });

  it("covers every language-specific marker in the table above", () => {
    const used = new Set(STUBBED.map((e) => e.marker));
    for (const m of [...LANGUAGE_STUB_MARKERS.python, ...LANGUAGE_STUB_MARKERS.javascript]) expect(used).toContain(m);
  });
});

describe("Stub_Gate keeps the existing markers in every language", () => {
  const files = ["a.go", "a.ts", "a.js", "a.py"];
  for (const marker of STUB_MARKERS) {
    it(`flags "${marker}" in a comment in ${files.join(", ")}`, () => {
      for (const file of files) {
        const comment = file.endsWith(".py") ? "#" : "//";
        const text = `x = 1\n${comment} ${marker}\n`;
        expect(scanStubMarkers([{ file, text }])).toContainEqual({ marker, file, line: 2 });
      }
    });
  }
});

describe("Stub_Gate line numbers and file names", () => {
  it("counts 1-based lines with CRLF line ends", () => {
    const text = "def a(x):\r\n    return x\r\n\r\ndef b(x):\r\n    pass\r\n";
    expect(scanStubMarkers([{ file: "port/m.py", text }])).toEqual([{ marker: "pass-only body", file: "port/m.py", line: 5 }]);
    const ts = "export const a = 1;\r\nexport function b(): never {\r\n  throw new Error(\"not implemented\");\r\n}\r\n";
    expect(stubCheck([{ file: "port/m.ts", text: ts }])[0]).toEqual({ marker: 'throw new Error("not implemented")', file: "port/m.ts", line: 3 });
  });

  it("names each file as given and reports hits in every file, in file order", () => {
    const hits = stubCheck([
      { file: "pkg/datefns/add.go", text: "package datefns\n// TODO\n" },
      { file: "src/clean.ts", text: "export const x = 1;\n" },
      { file: "lib/helpers.py", text: "def h():\n    raise NotImplementedError()\n" },
    ]);
    expect(hits).toEqual([
      { marker: "TODO", file: "pkg/datefns/add.go", line: 2 },
      { marker: "raise NotImplementedError", file: "lib/helpers.py", line: 2 },
    ]);
  });

  it("does not apply Python markers to TypeScript or the JS throw marker to Go", () => {
    expect(scanStubMarkers([{ file: "a.ts", text: "function f() {\n  pass\n}\n" }])).toEqual([]);
    const go = 'package a\n\nfunc F() error {\n\treturn errors.New("not done")\n}\n';
    expect(scanStubMarkers([{ file: "a.go", text: go }])).toEqual([]);
  });
});

describe("Stub_Gate passes clean ports in each P0 target language", () => {
  const CLEAN = [
    { file: "port/add.go", text: "package add\n\n// Add returns a + b.\nfunc Add(a, b int64) int64 {\n\treturn a + b\n}\n" },
    { file: "port/addDays.ts", text: "export function addDays(d: number, n: number): number {\n  if (n < 0) throw new RangeError(\"n must be >= 0\");\n  return d + n * 86400000;\n}\n" },
    { file: "port/add.mjs", text: "export function add(a, b) {\n  return a + b;\n}\n" },
    { file: "port/add_days.py", text: "def add_days(d, n):\n    if n < 0:\n        pass\n    return d + n\n\nclass P:\n    @abstractmethod\n    def area(self):\n        pass\n" },
    // Vietnamese text in strings and comments is not a marker.
    { file: "port/format.ts", text: "// Định dạng ngày theo vi-VN\nexport const label = \"Chưa có dữ liệu\";\n" },
  ];
  it("finds no marker and lets the gate give parity", () => {
    expect(stubCheck(CLEAN)).toEqual([]);
    expect(gate(CLEAN)).toMatchObject({ verdict: "parity", exitCode: 0 });
  });
});
