// Deterministic mutation operators over a TS function declaration (text edits on AST nodes).
// Operators model the porting mistakes the brief names:
//   off-by-one   integer literal n -> n+1 and n-1
//   boundary     < <-> <=, > <-> >=
//   float-int    Math.floor/ceil/round/trunc swapped; a / b -> Math.trunc(a / b)
//   error-type   new RangeError <-> new TypeError, new Error -> new TypeError
//   nan-zero     isNaN(x) / Number.isNaN(x) -> false; NaN -> 0; `x || 0`/`x ?? 0` default dropped
import ts from "typescript";

export interface Mutant { id: string; file: string; unit: string; op: string; start: number; end: number; replacement: string; before: string }

export function mutantsIn(file: string, text: string, unitId: string, line: number, loc: number): Mutant[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const lineStarts = sf.getLineStarts();
  const lo = lineStarts[line - 1] ?? 0;
  const hi = lineStarts[Math.min(line - 1 + loc, lineStarts.length - 1)] ?? text.length;
  const out: Mutant[] = [];
  const add = (n: ts.Node, op: string, replacement: string) => {
    const start = n.getStart(sf), end = n.end;
    const before = text.slice(start, end);
    if (before === replacement) return;
    out.push({ id: `${unitId}@${start}:${op}:${replacement.length > 24 ? replacement.slice(0, 24) + "…" : replacement}`, file, unit: unitId, op, start, end, replacement, before });
  };
  const visit = (n: ts.Node) => {
    if (n.end < lo || n.getStart(sf) > hi) return;
    if (ts.isTypeNode(n) || ts.isImportDeclaration(n) || ts.isJSDoc(n)) return;
    if (n.getStart(sf) >= lo && n.end <= hi) {
      if (ts.isNumericLiteral(n) && /^\d+$/.test(n.text) && !(n.parent && ts.isElementAccessExpression(n.parent) && n.parent.argumentExpression === n && false)) {
        const v = Number(n.text);
        if (Number.isSafeInteger(v)) {
          add(n, "off-by-one", String(v + 1));
          add(n, "off-by-one", String(v - 1));
        }
      }
      if (ts.isBinaryExpression(n)) {
        const k = n.operatorToken.kind, K = ts.SyntaxKind;
        const swap: Partial<Record<number, string>> = { [K.LessThanToken]: "<=", [K.LessThanEqualsToken]: "<", [K.GreaterThanToken]: ">=", [K.GreaterThanEqualsToken]: ">" };
        if (swap[k]) add(n.operatorToken, "boundary", swap[k]!);
        if (k === K.SlashToken) add(n, "float-int", `Math.trunc(${n.getText(sf)})`);
        if ((k === K.BarBarToken || k === K.QuestionQuestionToken) && ts.isNumericLiteral(n.right) && n.right.text === "0") add(n, "nan-zero", `(${n.left.getText(sf)})`);
      }
      if (ts.isCallExpression(n)) {
        const e = n.expression;
        if (ts.isPropertyAccessExpression(e) && ts.isIdentifier(e.expression) && e.expression.text === "Math") {
          const alt: Record<string, string> = { floor: "trunc", ceil: "floor", round: "floor", trunc: "floor" };
          if (alt[e.name.text]) add(e.name, "float-int", alt[e.name.text]);
        }
        const isNaNCall = (ts.isIdentifier(e) && e.text === "isNaN") || (ts.isPropertyAccessExpression(e) && e.name.text === "isNaN" && ts.isIdentifier(e.expression) && e.expression.text === "Number");
        if (isNaNCall) add(n, "nan-zero", "false");
      }
      if (ts.isNewExpression(n) && ts.isIdentifier(n.expression)) {
        const alt: Record<string, string> = { RangeError: "TypeError", TypeError: "RangeError", Error: "TypeError" };
        if (alt[n.expression.text]) add(n.expression, "error-type", alt[n.expression.text]);
      }
      if (ts.isIdentifier(n) && n.text === "NaN" && !(n.parent && ts.isPropertyAccessExpression(n.parent) && n.parent.name === n)) add(n, "nan-zero", "0");
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  // de-duplicate identical edits
  const seen = new Set<string>();
  return out.filter((m) => { const k = `${m.start}:${m.end}:${m.replacement}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

export function apply(text: string, m: Mutant): string {
  return text.slice(0, m.start) + m.replacement + text.slice(m.end);
}

/** splitmix-ish deterministic PRNG for sampling (seeded). */
export function rng(seed: number) {
  let s = BigInt.asUintN(64, BigInt(seed));
  return () => {
    s = BigInt.asUintN(64, s + 0x9e3779b97f4a7c15n);
    let z = s;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * 0xbf58476d1ce4e5b9n);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * 0x94d049bb133111ebn);
    z = z ^ (z >> 31n);
    return Number(z >> 11n) / 2 ** 53;
  };
}
export function shuffle<T>(xs: T[], r: () => number): T[] {
  const a = [...xs];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
