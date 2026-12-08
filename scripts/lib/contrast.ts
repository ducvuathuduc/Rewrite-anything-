/**
 * Contrast check for the Visual_System colour tokens (task 28.4; Requirements 24.5, 24.9).
 *
 * - `parseThemes` reads the custom properties of `:root` (dark, the default) and
 *   `[data-theme="light"]` from `site/styles.css`. The light theme inherits every
 *   dark token it does not redefine.
 * - `parseDeclaredPairs` reads the pair table in the stylesheet's header comment,
 *   the block that starts at "Contrast ratios" and ends at the "Logo and wordmark"
 *   line (or the end of the comment). Each cell has the form
 *   `<fg-token> [#hex] on <bg-token> [#hex] <ratio>`; the left column is the dark
 *   theme and the right column, starting at the "Light" header, is the light theme.
 *   The rows under the "Large text, controls and focus" line use the 3:1 threshold.
 * - `checkContrast` recomputes every declared pair from the token values with the
 *   WCAG 2.2 relative luminance formula (the hex and ratio written in the comment
 *   are documentation; the tokens decide) and fails a pair below its threshold:
 *   body text 7:1 in the dark theme and 4.5:1 in the light theme, large text,
 *   controls and focus 3:1 in both.
 */

export type Theme = "dark" | "light";

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface DeclaredPair {
  theme: Theme;
  fg: string;
  bg: string;
  /** "body" uses 7:1 (dark) or 4.5:1 (light); "large" uses 3:1. */
  kind: "body" | "large";
  /** Ratio written in the comment, for information only. */
  declared: number;
  /** 1-based line in the stylesheet. */
  line: number;
}

export interface ContrastFailure {
  line: number;
  message: string;
}

export interface ContrastResult {
  pairs: number;
  failures: ContrastFailure[];
}

export const THRESHOLDS: Record<Theme, Record<DeclaredPair["kind"], number>> = {
  dark: { body: 7, large: 3 },
  light: { body: 4.5, large: 3 },
};

/** Parses `#rgb` or `#rrggbb` (case-insensitive); anything else returns null. */
export function parseHex(value: string): Rgb | null {
  const v = value.trim();
  const short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (short) return { r: parseInt(short[1]! + short[1]!, 16), g: parseInt(short[2]! + short[2]!, 16), b: parseInt(short[3]! + short[3]!, 16) };
  const long = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(v);
  if (long) return { r: parseInt(long[1]!, 16), g: parseInt(long[2]!, 16), b: parseInt(long[3]!, 16) };
  return null;
}

/** WCAG 2.2 relative luminance of an sRGB colour. */
export function relativeLuminance(c: Rgb): number {
  const ch = (v: number): number => {
    const s = v / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * ch(c.r) + 0.7152 * ch(c.g) + 0.0722 * ch(c.b);
}

/** WCAG 2.2 contrast ratio, from 1 to 21. */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [hi, lo] = la >= lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
}

/** Custom properties declared directly in the rule blocks whose selector is exactly `selector`. */
function blockProps(css: string, selector: string): Map<string, string> {
  const out = new Map<string, string>();
  const clean = stripComments(css);
  const re = /([^{}]+)\{([^{}]*)\}/g;
  for (const m of clean.matchAll(re)) {
    const sel = m[1]!.trim().replace(/\s+/g, " ").replace(/'/g, '"');
    if (sel !== selector) continue;
    for (const d of m[2]!.matchAll(/(--[A-Za-z0-9_-]+)\s*:\s*([^;]+);?/g)) out.set(d[1]!, d[2]!.trim());
  }
  return out;
}

export function parseThemes(css: string): Record<Theme, Map<string, string>> {
  const dark = blockProps(css, ":root");
  const light = new Map(dark);
  for (const [k, v] of blockProps(css, '[data-theme="light"]')) light.set(k, v);
  return { dark, light };
}

const CELL = /([a-z][a-z0-9-]*)(?:\s+#[0-9a-f]{3,8})?\s+on\s+([a-z][a-z0-9-]*)(?:\s+#[0-9a-f]{3,8})?\s+(\d+(?:\.\d+)?)/gi;

/** The declared pairs of the header comment, with their stylesheet lines. */
export function parseDeclaredPairs(css: string): DeclaredPair[] {
  const lines = css.split(/\r?\n/);
  const out: DeclaredPair[] = [];
  const start = lines.findIndex((l) => /Contrast ratios/i.test(l));
  if (start < 0) return out;
  let lightCol = -1;
  let kind: DeclaredPair["kind"] = "body";
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (/\*\//.test(l) || /Logo and wordmark/i.test(l)) break;
    if (lightCol < 0 && /\bDark\b/.test(l) && /\bLight\b/.test(l)) {
      lightCol = l.search(/\bLight\b/);
      continue;
    }
    if (/Large text|controls and focus/i.test(l)) {
      kind = "large";
      continue;
    }
    for (const m of l.matchAll(CELL)) {
      const at = m.index ?? 0;
      const theme: Theme = lightCol >= 0 && at >= lightCol - 4 ? "light" : "dark";
      out.push({ theme, fg: `--${m[1]!}`, bg: `--${m[2]!}`, kind, declared: Number(m[3]!), line: i + 1 });
    }
  }
  return out;
}

/** Resolves `var(--x)` chains to a value, or null on a cycle or a missing token. */
function resolveToken(props: Map<string, string>, name: string, depth = 0): string | null {
  const v = props.get(name);
  if (v === undefined || depth > 10) return null;
  const ref = /^var\(\s*(--[A-Za-z0-9_-]+)\s*\)$/.exec(v);
  return ref ? resolveToken(props, ref[1]!, depth + 1) : v;
}

export function checkContrast(css: string): ContrastResult {
  const themes = parseThemes(css);
  const pairs = parseDeclaredPairs(css);
  const failures: ContrastFailure[] = [];
  if (pairs.length === 0) {
    failures.push({ line: 1, message: 'no declared colour pairs found (expected a "Contrast ratios" table in the header comment)' });
    return { pairs: 0, failures };
  }
  for (const p of pairs) {
    const props = themes[p.theme];
    const colour = (name: string): Rgb | null => {
      const v = resolveToken(props, name);
      return v === null ? null : parseHex(v);
    };
    const fg = colour(p.fg);
    const bg = colour(p.bg);
    if (!fg || !bg) {
      const bad = [!fg ? p.fg : null, !bg ? p.bg : null].filter(Boolean).join(" and ");
      failures.push({ line: p.line, message: `${p.theme} pair ${p.fg} on ${p.bg}: ${bad} is not defined as a hex colour` });
      continue;
    }
    const ratio = contrastRatio(fg, bg);
    const need = THRESHOLDS[p.theme][p.kind];
    if (ratio < need) {
      failures.push({
        line: p.line,
        message: `${p.theme} pair ${p.fg} on ${p.bg} has contrast ${ratio.toFixed(2)}:1; ${p.kind === "body" ? "body text needs" : "large text and controls need"} ${need}:1`,
      });
    }
  }
  return { pairs: pairs.length, failures };
}
