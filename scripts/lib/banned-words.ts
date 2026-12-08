/**
 * Banned_Word_List loader and matcher (Requirements 12.1, 12.2).
 *
 * The list lives in docs/banned-words.txt: one entry per line, each inflected
 * form its own entry, `#` comment lines and blank lines ignored. Matching is
 * case-insensitive and whole-word: an entry matches only where the characters
 * on both sides are not word characters (Unicode letter, digit or underscore).
 * Hyphens are not word characters, so `robust` matches in `robust-looking`
 * but not in `robustly`, and `cutting-edge` matches only as the whole phrase.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export interface BannedHit {
  line: number; // 1-based
  word: string; // the list entry, lowercased
}

export const DEFAULT_BANNED_WORDS_PATH: string = resolve(process.cwd(), "docs", "banned-words.txt");

/** Parse Banned_Word_List text into lowercased, de-duplicated entries. */
export function parseBannedWords(text: string): string[] {
  const body = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of body.split(/\r?\n/)) {
    const entry = raw.trim();
    if (entry === "" || entry.startsWith("#")) continue;
    const word = entry.toLowerCase();
    if (seen.has(word)) continue;
    seen.add(word);
    out.push(word);
  }
  return out;
}

/** Read and parse the Banned_Word_List file. */
export function loadBannedWords(path: string = DEFAULT_BANNED_WORDS_PATH): string[] {
  return parseBannedWords(readFileSync(path, "utf8"));
}

let defaultWords: string[] | undefined;

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function matcherFor(word: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(word)}(?![\\p{L}\\p{N}_])`, "giu");
}

/**
 * Every whole-word, case-insensitive occurrence of a list entry in `text`,
 * ordered by line, then column, then longer entry first.
 * With `words` omitted, the list is read once from DEFAULT_BANNED_WORDS_PATH.
 */
export function findBanned(text: string, words?: readonly string[]): BannedHit[] {
  const list = words ?? (defaultWords ??= loadBannedWords());
  const entries = [...new Set(list.map((w) => w.trim().toLowerCase()).filter((w) => w !== ""))];
  const matchers = entries.map((word) => ({ word, re: matcherFor(word) }));

  const found: Array<BannedHit & { col: number }> = [];
  text.split(/\r?\n/).forEach((lineText, i) => {
    for (const { word, re } of matchers) {
      re.lastIndex = 0;
      for (const m of lineText.matchAll(re)) {
        found.push({ line: i + 1, word, col: m.index ?? 0 });
      }
    }
  });

  found.sort((a, b) => a.line - b.line || a.col - b.col || b.word.length - a.word.length);
  return found.map(({ line, word }) => ({ line, word }));
}
