// Port signature: the parameter types the port itself declares, as Canonical
// tags, for the input contract (`./contract.ts`).
//
// A light, text-level reader (no compiler): it finds the port function for the
// Unit's symbol in the port directory and maps each parameter's declared type
// to the Canonical tags it can receive. Anything it cannot read gives
// undefined (the contract then ignores the port), never an error.
//
// Go: `func Name(a, b int64, s string) ...` in a non-test `.go` file; the name
// is matched like the Go runner does (exact, capitalised, then ignoring case
// and `_`). TypeScript: `export function name(a: number, b?: string)` or
// `export const name = (a: number) =>` in a `.ts`/`.mts` file.

import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import type { CanonicalTag } from "../engine/canonical.js";
import type { PortParam } from "../engine/contract.js";

const MAX_FILES = 200;
const MAX_BYTES = 2_000_000;

function listFiles(dir: string, exts: readonly string[], out: string[] = []): string[] {
  if (out.length >= MAX_FILES || !existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "node_modules" || e.name === "vendor") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) listFiles(p, exts, out);
    else if (e.isFile() && exts.some((x) => e.name.endsWith(x)) && statSync(p).size <= MAX_BYTES) out.push(p);
    if (out.length >= MAX_FILES) break;
  }
  return out;
}

/** Splits at top-level commas (or `sep`), ignoring those inside (), [], {}, <>. */
export function splitTop(s: string, sep = ","): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of s) {
    if ("([{<".includes(ch)) depth++;
    else if (")]}>".includes(ch)) depth = Math.max(0, depth - 1);
    if (ch === sep && depth === 0) {
      out.push(cur);
      cur = "";
    } else cur += ch;
  }
  if (cur.trim() !== "") out.push(cur);
  return out.map((x) => x.trim()).filter((x) => x !== "");
}

/** Text between the parenthesis at `open` and its match. */
function parenBody(text: string, open: number): string | undefined {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    if (text[i] === "(") depth++;
    else if (text[i] === ")") {
      depth--;
      if (depth === 0) return text.slice(open + 1, i);
    }
  }
  return undefined;
}

const norm = (s: string): string => s.replace(/[_-]/g, "").toLowerCase();

// ---------------------------------------------------------------------------
// Go

/** Canonical tags a Go parameter type can receive (as the Go runner decodes). */
export function goTypeTags(type: string): CanonicalTag[] | "any" {
  const t = type.trim().replace(/^\.\.\./, "");
  if (t.startsWith("*")) {
    const inner = goTypeTags(t.slice(1));
    return inner === "any" ? "any" : [...new Set<CanonicalTag>([...inner, "null"])];
  }
  if (/^u?int(8|16|32|64)?$/.test(t) || t === "uintptr" || t === "rune" || t === "big.Int") return ["int"];
  if (/^float(32|64)$/.test(t)) return ["float"];
  if (t === "bool") return ["bool"];
  if (t === "string") return ["str", "decimal"];
  if (t === "[]byte" || t === "[]uint8") return ["bytes"];
  if (t === "time.Time") return ["datetime"];
  if (/^map\[.+\]struct\s*\{\s*\}$/.test(t)) return ["set"];
  if (t.startsWith("map[")) return ["map"];
  if (t.startsWith("[]") || /^\[\d+\]/.test(t)) return ["list"];
  // interface{}, any, a named type or a generic: the port takes what the runner can decode.
  return "any";
}

/** Parameters of a Go parameter list text, with grouped names (`a, b int`) expanded. */
export function goParams(list: string): PortParam[] {
  const parts = splitTop(list);
  const out: { name: string; type?: string }[] = [];
  for (const p of parts) {
    const m = /^([A-Za-z_]\w*)\s+(.+)$/.exec(p);
    if (m !== null) out.push({ name: m[1], type: m[2] });
    else if (/^[A-Za-z_]\w*$/.test(p)) out.push({ name: p });
    else out.push({ name: `_${out.length}`, type: p });
  }
  // A name without a type takes the next type (Go grouping); a list of bare types has no names.
  let next: string | undefined;
  for (let i = out.length - 1; i >= 0; i--) {
    if (out[i].type !== undefined) next = out[i].type;
    else if (next !== undefined) out[i].type = next;
    else out[i] = { name: `_${i}`, type: out[i].name };
  }
  return out.map((p) => ({ name: p.name, accepts: goTypeTags(p.type ?? "any") }));
}

export function readGoPortParams(portDir: string, symbol: string): PortParam[] | undefined {
  const base = symbol.slice(symbol.lastIndexOf(".") + 1);
  const funcs = new Map<string, string>();
  for (const f of listFiles(portDir, [".go"])) {
    if (f.endsWith("_test.go")) continue;
    const text = readFileSync(f, "utf8");
    const re = /^func\s+([A-Za-z_]\w*)\s*\(/gm;
    for (let m = re.exec(text); m !== null; m = re.exec(text)) {
      const body = parenBody(text, m.index + m[0].length - 1);
      if (body !== undefined && !funcs.has(m[1])) funcs.set(m[1], body);
    }
  }
  const names = [...funcs.keys()];
  const upper = base.charAt(0).toUpperCase() + base.slice(1);
  const hit = names.includes(base) ? base : names.includes(upper) ? upper : names.filter((n) => norm(n) === norm(base)).length === 1 ? names.find((n) => norm(n) === norm(base)) : undefined;
  if (hit === undefined) return undefined;
  return goParams(funcs.get(hit)!);
}

// ---------------------------------------------------------------------------
// TypeScript

export function tsTypeTags(type: string): CanonicalTag[] | "any" {
  const members = splitTop(type.trim(), "|");
  if (members.length > 1) {
    const all = new Set<CanonicalTag>();
    for (const m of members) {
      const t = tsTypeTags(m);
      if (t === "any") return "any";
      for (const x of t) all.add(x);
    }
    return [...all];
  }
  const t = type.trim();
  if (t === "number") return ["float", "int"];
  if (t === "bigint") return ["int"];
  if (t === "string") return ["str", "decimal"];
  if (t === "boolean" || t === "true" || t === "false") return ["bool"];
  if (t === "null") return ["null"];
  if (t === "undefined" || t === "void") return ["undefined"];
  if (t === "Date") return ["datetime"];
  if (t === "Uint8Array" || t === "Buffer") return ["bytes"];
  if (t.endsWith("[]") || /^(ReadonlyArray|Array)</.test(t) || /^readonly\s/.test(t)) return ["list"];
  if (/^(ReadonlySet|Set)</.test(t)) return ["set"];
  if (/^(ReadonlyMap|Map|Record)</.test(t)) return ["map"];
  if (/^\d/.test(t) || /^-\d/.test(t)) return ["float", "int"];
  if (/^["'`]/.test(t)) return ["str"];
  return "any";
}

export function tsParams(list: string): PortParam[] {
  return splitTop(list).map((p, i) => {
    const m = /^(?:\.\.\.)?([A-Za-z_$][\w$]*)(\?)?\s*(?::\s*(.+?))?(?:\s*=\s*.+)?$/s.exec(p);
    if (m === null) return { name: `_${i}`, accepts: "any" as const };
    if (m[3] === undefined) return { name: m[1], accepts: "any" as const };
    const tags = tsTypeTags(m[3]);
    return { name: m[1], accepts: tags === "any" || m[2] === undefined ? tags : [...new Set<CanonicalTag>([...tags, "undefined"])] };
  });
}

export function readTsPortParams(portDir: string, symbol: string): PortParam[] | undefined {
  const base = symbol.slice(symbol.lastIndexOf(".") + 1);
  const esc = base.replace(/[$]/g, "\\$");
  const patterns = [new RegExp(`function\\s+${esc}\\s*(?:<[^>]*>)?\\s*\\(`), new RegExp(`(?:const|let|var)\\s+${esc}\\s*(?::[^=]+)?=\\s*(?:async\\s*)?(?:function\\s*)?\\(`)];
  for (const f of listFiles(portDir, [".ts", ".mts", ".cts"])) {
    if (f.endsWith(".d.ts") || /\.(test|spec)\.[cm]?ts$/.test(f)) continue;
    const text = readFileSync(f, "utf8");
    for (const re of patterns) {
      const m = re.exec(text);
      if (m === null) continue;
      const body = parenBody(text, m.index + m[0].length - 1);
      if (body !== undefined) return tsParams(body);
    }
  }
  return undefined;
}

