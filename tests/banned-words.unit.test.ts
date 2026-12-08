import { describe, expect, it } from "vitest";
import { findBanned, loadBannedWords, parseBannedWords } from "../scripts/lib/banned-words.js";

describe("parseBannedWords", () => {
  it("skips comments and blanks, handles CRLF and BOM, lowercases and de-duplicates", () => {
    const text = "\uFEFF# header\r\n\r\nRobust\r\n  leverage  \n# note\nrobust\nCutting-Edge\n";
    expect(parseBannedWords(text)).toEqual(["robust", "leverage", "cutting-edge"]);
  });
});

describe("findBanned (explicit list)", () => {
  const list = ["robust", "cutting-edge", "state-of-the-art", "leverage"];

  it("uses whole-word semantics", () => {
    expect(findBanned("robustly and robustness", list)).toEqual([]);
    expect(findBanned("we leveraged it", list)).toEqual([]);
    expect(findBanned("a robust-looking (robust) design. Robust.", list)).toEqual([
      { line: 1, word: "robust" },
      { line: 1, word: "robust" },
      { line: 1, word: "robust" },
    ]);
  });

  it("matches hyphenated entries only as whole phrases", () => {
    expect(findBanned("Cutting-Edge tools", list)).toEqual([{ line: 1, word: "cutting-edge" }]);
    expect(findBanned("cutting the edge", list)).toEqual([]);
    expect(findBanned("STATE-OF-THE-ART", list)).toEqual([{ line: 1, word: "state-of-the-art" }]);
    expect(findBanned("state of the art", list)).toEqual([]);
  });

  it("reports 1-based lines in line then column order", () => {
    const text = "clean line\r\nleverage this robust thing\n\nrobust";
    expect(findBanned(text, list)).toEqual([
      { line: 2, word: "leverage" },
      { line: 2, word: "robust" },
      { line: 4, word: "robust" },
    ]);
  });

  it("returns nothing for empty text and ignores empty entries", () => {
    expect(findBanned("", list)).toEqual([]);
    expect(findBanned("anything", ["", "  "])).toEqual([]);
  });
});

describe("docs/banned-words.txt", () => {
  it("lists inflected forms as their own entries and no comments or blanks", () => {
    const words = loadBannedWords();
    for (const w of ["leveraging", "seamlessly", "effortlessly", "cutting-edge", "state-of-the-art"]) {
      expect(words).toContain(w);
    }
    expect(words.some((w) => w === "" || w.startsWith("#"))).toBe(false);
  });

  it("is the default list for findBanned", () => {
    expect(findBanned("It works Seamlessly here.")).toEqual([{ line: 1, word: "seamlessly" }]);
  });
});
