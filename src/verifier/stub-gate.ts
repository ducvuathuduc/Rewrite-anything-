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

/** Scan one Go file line by line (1-based lines, comments and strings
 *  included). Every occurrence is a hit; order is by line, then column. */
function scanMarkers(text: string, file: string): StubGateResult["markerHits"] {
  const found: { marker: string; file: string; line: number; column: number; order: number }[] = [];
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
  found.sort((a, b) => a.line - b.line || a.column - b.column || a.order - b.order);
  return found.map(({ marker, file: f, line }) => ({ marker, file: f, line }));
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

/** Placeholder markers in any set of ported files, whatever the target
 *  language (Twinport Parity_Gate, Requirement 10.6). Each hit names the
 *  file as given and the 1-based line; order is by file, then line. */
export function scanStubMarkers(files: readonly { file: string; text: string }[]): StubGateResult["markerHits"] {
  return files.flatMap((f) => scanMarkers(f.text, f.file));
}
