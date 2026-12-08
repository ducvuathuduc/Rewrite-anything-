/**
 * Stub_Gate — rejects hollow ports before the verifier calls them done.
 *
 * Requirements 6.1–6.4, 6.6–6.8 of the inferathon-submission-upgrade spec:
 * scan both generated Go files for placeholder markers, scan the non-test
 * Go file for copied TypeScript test answers, and fail the port on any hit.
 * Pure: no fs, no network, no process/env access, no imports.
 */

export interface StubGateResult {
  passed: boolean;
  markerHits: { marker: string; file: string; line: number }[];
  copiedAnswers: { text: string; line: number }[];
}

export const STUB_MARKERS = [
  "TODO",
  "FIXME",
  "unimplemented",
  "not implemented",
  'panic("todo")',
  "stub",
] as const;

const WORD_CHAR = "[A-Za-z0-9_]";

/** Regex for one canonical marker: escaped, case-insensitive, whole-word.
 *  `panic("todo")` only needs the leading boundary because it ends in `)`. */
function markerPattern(marker: string): RegExp {
  const escaped = marker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const body = escaped.replace(/ /g, "\\s+");
  const leading = `(?<!${WORD_CHAR})`;
  const trailing = marker === 'panic("todo")' ? "" : `(?!${WORD_CHAR})`;
  return new RegExp(`${leading}${body}${trailing}`, "gi");
}

const MARKER_PATTERNS = STUB_MARKERS.map((marker) => ({
  marker,
  pattern: markerPattern(marker),
  order: STUB_MARKERS.indexOf(marker),
}));

interface FoundMarker {
  marker: string;
  file: string;
  line: number;
  column: number;
  order: number;
}

function sortedHits(found: FoundMarker[]): StubGateResult["markerHits"] {
  found.sort((a, b) => a.line - b.line || a.column - b.column || a.order - b.order);
  return found.map(({ marker, file: f, line }) => ({ marker, file: f, line }));
}

/** Scan one Go file line by line (1-based lines, comments and strings
 *  included). Every occurrence is a hit; order is by line, then column. */
function scanMarkers(text: string, file: string): StubGateResult["markerHits"] {
  return sortedHits(collectMarkers(text, file));
}

function collectMarkers(text: string, file: string): FoundMarker[] {
  const found: FoundMarker[] = [];
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    for (const { marker, pattern, order } of MARKER_PATTERNS) {
      pattern.lastIndex = 0;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(lines[i])) !== null) {
        found.push({ marker, file, line: i + 1, column: match.index, order });
        if (match[0].length === 0) pattern.lastIndex += 1;
      }
    }
  }
  return found;
}

/** String literal bodies from TypeScript test code: `"..."`, `'...'`
 *  (single line, backslash escapes) and backtick templates without `${`.
 *  Comments are skipped, so a quote inside a comment is not a literal. */
function extractTsLiterals(text: string): string[] {
  const literals: string[] = [];
  const n = text.length;
  let i = 0;
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2);
      i = end === -1 ? n : end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let j = i + 1;
      let body = "";
      let closed = false;
      while (j < n) {
        const c = text[j];
        if (c === "\\") {
          body += c;
          if (j + 1 < n) body += text[j + 1];
          j += 2;
          continue;
        }
        if (c === "\n" || c === "\r") break;
        if (c === quote) {
          closed = true;
          break;
        }
        body += c;
        j += 1;
      }
      if (closed) {
        literals.push(body);
        i = j + 1;
      } else {
        i = j;
      }
      continue;
    }
    if (ch === "`") {
      let j = i + 1;
      let body = "";
      let closed = false;
      let hasSubstitution = false;
      while (j < n) {
        const c = text[j];
        if (c === "\\") {
          body += c;
          if (j + 1 < n) body += text[j + 1];
          j += 2;
          continue;
        }
        if (c === "$" && text[j + 1] === "{") hasSubstitution = true;
        if (c === "`") {
          closed = true;
          break;
        }
        body += c;
        j += 1;
      }
      if (closed && !hasSubstitution) literals.push(body);
      i = closed ? j + 1 : n;
      continue;
    }
    i += 1;
  }
  return literals;
}

/** String literal bodies from Go code: interpreted `"..."` and raw
 *  backtick strings. Go line and block comments and rune literals are
 *  skipped. Each hit keeps the 1-based line where the literal starts. */
function extractGoLiterals(text: string): { text: string; line: number }[] {
  const literals: { text: string; line: number }[] = [];
  const n = text.length;
  let i = 0;
  let line = 1;
  while (i < n) {
    const ch = text[i];
    if (ch === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i + 2);
      i = nl === -1 ? n : nl;
      continue;
    }
    if (ch === "/" && text[i + 1] === "*") {
      let j = i + 2;
      while (j < n && !(text[j] === "*" && text[j + 1] === "/")) {
        if (text[j] === "\n") line += 1;
        j += 1;
      }
      i = j < n ? j + 2 : n;
      continue;
    }
    if (ch === "'") {
      let j = i + 1;
      while (j < n) {
        const c = text[j];
        if (c === "\\") {
          j += 2;
          continue;
        }
        if (c === "'") {
          j += 1;
          break;
        }
        if (c === "\n") break;
        j += 1;
      }
      i = j;
      continue;
    }
    if (ch === '"') {
      const startLine = line;
      let j = i + 1;
      let body = "";
      let closed = false;
      while (j < n) {
        const c = text[j];
        if (c === "\\") {
          body += c;
          if (j + 1 < n) body += text[j + 1];
          j += 2;
          continue;
        }
        if (c === '"') {
          closed = true;
          break;
        }
        if (c === "\n") break;
        body += c;
        j += 1;
      }
      if (closed) {
        literals.push({ text: body, line: startLine });
        i = j + 1;
      } else {
        i = j;
      }
      continue;
    }
    if (ch === "`") {
      const startLine = line;
      let j = i + 1;
      let body = "";
      let closed = false;
      while (j < n) {
        const c = text[j];
        if (c === "`") {
          closed = true;
          break;
        }
        if (c === "\n") line += 1;
        body += c;
        j += 1;
      }
      if (closed) {
        literals.push({ text: body, line: startLine });
        i = j + 1;
      } else {
        i = n;
      }
      continue;
    }
    if (ch === "\n") line += 1;
    i += 1;
  }
  return literals;
}

/** Go literals whose body exactly equals a TS test literal (>= 6 chars)
 *  that does not occur anywhere in the TS source. */
function findCopiedAnswers(
  goCode: string,
  tsSource: string,
  tsTest: string,
): StubGateResult["copiedAnswers"] {
  const candidates = new Set(
    extractTsLiterals(tsTest).filter((body) => body.length >= 6 && !tsSource.includes(body)),
  );
  return extractGoLiterals(goCode).filter((literal) => candidates.has(literal.text));
}

export function runStubGate(args: {
  functionName: string;
  goCode: string;
  goTest: string;
  tsSource: string;
  tsTest: string;
}): StubGateResult {
  const markerHits = [
    ...scanMarkers(args.goCode, `${args.functionName}.go`),
    ...scanMarkers(args.goTest, `${args.functionName}_test.go`),
  ];
  const copiedAnswers = findCopiedAnswers(args.goCode, args.tsSource, args.tsTest);
  return {
    passed: markerHits.length === 0 && copiedAnswers.length === 0,
    markerHits,
    copiedAnswers,
  };
}

/** Placeholder markers specific to one P0 target language (Requirement 10.6),
 *  on top of the language-neutral STUB_MARKERS. */
export const LANGUAGE_STUB_MARKERS = {
  python: ["pass-only body", "ellipsis-only body", "raise NotImplementedError"],
  javascript: ['throw new Error("not implemented")'],
} as const;

const PYTHON_EXTENSIONS = new Set(["py"]);
const JS_EXTENSIONS = new Set(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx"]);

const ORDER_PASS = STUB_MARKERS.length;
const ORDER_ELLIPSIS = ORDER_PASS + 1;
const ORDER_RAISE = ORDER_PASS + 2;
const ORDER_THROW = ORDER_PASS + 3;

const RAISE_PATTERN = /(?<![A-Za-z0-9_])raise\s+NotImplementedError(?![A-Za-z0-9_])/g;
/** `throw new Error("not implemented")` with any quote style and any letter
 *  case in the message; `new` is optional (`throw Error(...)` is the same). */
const THROW_PATTERN = /(?<![A-Za-z0-9_$])throw\s+(?:new\s+)?Error\s*\(\s*(["'`])\s*not\s+implemented\s*\1\s*\)/gi;

function extensionOf(file: string): string {
  const base = file.slice(Math.max(file.lastIndexOf("/"), file.lastIndexOf("\\")) + 1);
  const dot = base.lastIndexOf(".");
  return dot <= 0 ? "" : base.slice(dot + 1).toLowerCase();
}

function regexHits(lines: string[], file: string, pattern: RegExp, marker: string, order: number): FoundMarker[] {
  const found: FoundMarker[] = [];
  for (let i = 0; i < lines.length; i++) {
    pattern.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = pattern.exec(lines[i])) !== null) {
      found.push({ marker, file, line: i + 1, column: match.index, order });
    }
  }
  return found;
}

/** Python line without its `#` comment; quotes on the line are respected. */
function stripPyComment(line: string): string {
  let quote = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c === "\\") i += 1;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function indentOf(line: string): number {
  return line.length - line.trimStart().length;
}

/** Position of the `:` that ends a `def` header starting at `start`:
 *  the first colon outside brackets and strings. */
function findHeaderColon(lines: string[], start: number): { line: number; column: number } | null {
  let depth = 0;
  for (let i = start; i < lines.length && i < start + 100; i++) {
    const code = stripPyComment(lines[i]);
    let quote = "";
    for (let c = 0; c < code.length; c++) {
      const ch = code[c];
      if (quote) {
        if (ch === "\\") c += 1;
        else if (ch === quote) quote = "";
      } else if (ch === '"' || ch === "'") quote = ch;
      else if (ch === "(" || ch === "[" || ch === "{") depth += 1;
      else if (ch === ")" || ch === "]" || ch === "}") depth -= 1;
      else if (ch === ":" && depth === 0) return { line: i, column: c };
    }
  }
  return null;
}

const DEF_PATTERN = /^(\s*)(?:async\s+)?def\s+[A-Za-z_][A-Za-z0-9_]*\s*\(/;
const SKIP_DECORATOR = /^@(?:[A-Za-z_][A-Za-z0-9_]*\.)*(?:abstractmethod|overload)\b/;
const DOCSTRING_START = /^[rRuUbBfF]{0,2}("""|''')/;

/** The `pass`/`...` statement of a Python function whose only body
 *  statement it is (a leading docstring is allowed). Functions decorated
 *  with `@abstractmethod` or `@overload` are skipped: an empty body is
 *  their normal form. */
function pythonEmptyBodies(lines: string[], file: string): FoundMarker[] {
  const found: FoundMarker[] = [];
  const emptyStatement = (code: string): number => {
    const s = code.trim().replace(/;$/, "").trim();
    return s === "pass" ? ORDER_PASS : s === "..." ? ORDER_ELLIPSIS : -1;
  };
  const push = (order: number, line: number, column: number) =>
    found.push({ marker: order === ORDER_PASS ? "pass-only body" : "ellipsis-only body", file, line: line + 1, column, order });

  for (let i = 0; i < lines.length; i++) {
    const def = DEF_PATTERN.exec(lines[i]);
    if (!def) continue;
    const indent = def[1].length;

    let skip = false;
    for (let d = i - 1; d >= 0; d--) {
      const t = stripPyComment(lines[d]).trim();
      if (t === "") continue;
      if (!t.startsWith("@") || indentOf(lines[d]) !== indent) break;
      if (SKIP_DECORATOR.test(t)) skip = true;
    }
    if (skip) continue;

    const colon = findHeaderColon(lines, i);
    if (!colon) continue;
    const headerLine = lines[colon.line];
    const rest = stripPyComment(headerLine.slice(colon.column + 1));
    if (rest.trim() !== "") {
      const order = emptyStatement(rest);
      if (order >= 0) push(order, colon.line, colon.column + 1 + indentOf(rest));
      continue;
    }

    // Statement lines of the indented body: (line index, code).
    const body: { line: number; code: string }[] = [];
    let bodyIndent = -1;
    let inDocstring = "";
    let first = true;
    for (let k = colon.line + 1; k < lines.length; k++) {
      const raw = lines[k];
      if (inDocstring) {
        if (raw.includes(inDocstring)) inDocstring = "";
        continue;
      }
      const code = stripPyComment(raw);
      if (code.trim() === "") continue;
      const ind = indentOf(raw);
      if (ind <= indent) break;
      if (bodyIndent < 0) bodyIndent = ind;
      if (first) {
        first = false;
        const doc = DOCSTRING_START.exec(raw.trim());
        if (doc) {
          const after = raw.trim().slice(doc[0].length);
          if (!after.includes(doc[1])) inDocstring = doc[1];
          continue;
        }
      }
      body.push({ line: k, code });
      if (body.length > 1) break;
    }
    if (body.length !== 1 || indentOf(lines[body[0].line]) !== bodyIndent) continue;
    const order = emptyStatement(body[0].code);
    if (order >= 0) push(order, body[0].line, bodyIndent);
  }
  return found;
}

/** Placeholder markers in any set of ported files, whatever the target
 *  language (Twinport Parity_Gate, Requirement 10.6). Every file gets the
 *  STUB_MARKERS; `.py` files also get the Python markers and JS/TS files the
 *  `throw new Error("not implemented")` marker. Each hit names the file as
 *  given and the 1-based line; order is by file, then line, then column. */
export function scanStubMarkers(files: readonly { file: string; text: string }[]): StubGateResult["markerHits"] {
  return files.flatMap((f) => {
    const found = collectMarkers(f.text, f.file);
    const ext = extensionOf(f.file);
    const lines = f.text.split("\n").map((l) => l.replace(/\r$/, ""));
    if (PYTHON_EXTENSIONS.has(ext)) {
      found.push(...pythonEmptyBodies(lines, f.file));
      found.push(...regexHits(lines, f.file, RAISE_PATTERN, "raise NotImplementedError", ORDER_RAISE));
    }
    if (JS_EXTENSIONS.has(ext)) {
      found.push(...regexHits(lines, f.file, THROW_PATTERN, 'throw new Error("not implemented")', ORDER_THROW));
    }
    return sortedHits(found);
  });
}
