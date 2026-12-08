import { describe, expect, it } from "vitest";
import {
  checkEmDash,
  checkEmoji,
  checkLineCount,
  checkNSmallWords,
  checkSuperlatives,
  countLines,
  findEmoji,
  runStyleChecks,
  splitBodyParagraphs,
} from "../scripts/lib/style-check.js";

describe("splitBodyParagraphs", () => {
  it("keeps paragraphs, list items and blockquotes; drops headings, code, tables and HTML", () => {
    const md = [
      "# Title", // 1
      "", // 2
      "First para line one", // 3
      "line two", // 4
      "", // 5
      "- item a", // 6
      "  continued", // 7
      "- item b", // 8
      "", // 9
      "> quote one", // 10
      ">", // 11
      "> quote two", // 12
      "", // 13
      "```", // 14
      "code — — here", // 15
      "```", // 16
      "", // 17
      "| a | b |", // 18
      "|---|---|", // 19
      "| x | y |", // 20
      "", // 21
      '<p align="center">', // 22
      "  <img src=x>", // 23
      "</p>", // 24
      "", // 25
      "## News", // 26
      "Tail", // 27
    ].join("\r\n");
    const units = splitBodyParagraphs(md);
    expect(units.map((u) => [u.kind, u.startLine, u.endLine, u.section])).toEqual([
      ["paragraph", 3, 4, null],
      ["list-item", 6, 7, null],
      ["list-item", 8, 8, null],
      ["blockquote", 10, 10, null],
      ["blockquote", 12, 12, null],
      ["paragraph", 27, 27, "News"],
    ]);
    expect(units[0]!.text).toBe("First para line one\nline two");
    expect(units[1]!.text).toBe("item a\ncontinued");
  });

  it("treats an unclosed fence as code to end of file", () => {
    expect(splitBodyParagraphs("para\n\n~~~\nnot body\n")).toHaveLength(1);
  });
});

describe("checkEmDash", () => {
  it("allows one em-dash per paragraph and reports the line of the second", () => {
    const md = "One — fine.\n\nTwo — here\nand — again.\n\n- item — a — b";
    expect(checkEmDash(md)).toEqual([
      { line: 4, rule: "em-dash", match: "2 em-dashes in one paragraph" },
      { line: 6, rule: "em-dash", match: "2 em-dashes in one paragraph" },
    ]);
  });

  it("ignores headings, code and tables", () => {
    const md = "## A — b — c\n\n```\n— —\n```\n\n| — | — |\n|---|---|\n";
    expect(checkEmDash(md)).toEqual([]);
  });
});

describe("findEmoji", () => {
  it("counts ZWJ sequences, skin tones, flags and keycaps as one emoji each", () => {
    expect(findEmoji("a 👩‍💻 b 👍🏽 c 🇻🇳 d 1️⃣ e 🚀").map((h) => h.emoji)).toEqual(["👩‍💻", "👍🏽", "🇻🇳", "1️⃣", "🚀"]);
  });

  it("does not count plain text symbols or arrows", () => {
    expect(findEmoji("Superlinked® SIE™ © 2026 a → b, ✓ done")).toEqual([]);
    expect(findEmoji("©️")).toHaveLength(1);
  });
});

describe("checkEmoji", () => {
  const md = [
    "# Title 🚀", // 1
    "", // 2
    "## News", // 3
    "", // 4
    "- 🎉 **2026-12-09**: submitted.", // 5
    "- **08/12/2026** 🔥: late emoji.", // 6
    "- 🎉 🔥 9 Dec 2026: two emoji.", // 7
    "- 📌 no date here", // 8
    "- 2026-12-01: none", // 9
    "", // 10
    "## Install", // 11
    "", // 12
    "Run it ✅", // 13
  ].join("\n");

  it("flags emoji outside News, extra and misplaced News emoji", () => {
    expect(checkEmoji(md)).toEqual([
      { line: 1, rule: "emoji", match: "🚀" },
      { line: 6, rule: "emoji-news-position", match: "🔥" },
      { line: 7, rule: "emoji-news-count", match: "🔥" },
      { line: 8, rule: "emoji-news-position", match: "📌" },
      { line: 13, rule: "emoji", match: "✅" },
    ]);
  });

  it("checks emoji inside code blocks too", () => {
    expect(checkEmoji("```\nok ✔️\n```")).toEqual([{ line: 2, rule: "emoji", match: "✔️" }]);
  });
});

describe("countLines / checkLineCount", () => {
  it("counts newline-separated lines including blanks", () => {
    expect(countLines("")).toBe(0);
    expect(countLines("a")).toBe(1);
    expect(countLines("a\n")).toBe(1);
    expect(countLines("a\n\nb\r\n")).toBe(3);
  });

  it("allows 400 lines and rejects 401", () => {
    expect(checkLineCount("x\n".repeat(400))).toEqual([]);
    expect(checkLineCount("x\n".repeat(401))).toEqual([{ line: 401, rule: "line-count", match: "401 lines (limit 400)" }]);
  });
});

describe("checkSuperlatives", () => {
  const md = [
    "<p align=\"center\"><img src=\"docs/assets/header-dark.svg\"></p>", // 1
    "", // 2
    "# Verifiable Migration Agent", // 3
    "", // 4
    "> Built for the Infer-a-thon, the only one.", // 5
    "", // 6
    "**The first agent that verifies each migrated function.**", // 7
    "", // 8
    "**Use it with** a live key; this is the best caveat.", // 9
    "", // 10
    "Headline: 12 of 14 tests passed. It is unique per https://example.com/x claim.", // 11
    "", // 12
    "Second paragraph is the best but not checked.", // 13
    "", // 14
    "## Compared with other tools", // 15
    "", // 16
    "go-anything is the only tool [src](https://github.com/x/y). We are novel.", // 17
    "", // 18
    "| Tool | Claim |", // 19
    "|---|---|", // 20
    "| x | first to ship |", // 21
    "", // 22
    "## Results", // 23
    "", // 24
    "The best run.", // 25
  ].join("\n");

  it("checks only the description, headline paragraph and Compared section", () => {
    expect(checkSuperlatives(md)).toEqual([
      { line: 7, rule: "superlative", match: "first" },
      { line: 17, rule: "superlative", match: "novel" },
      { line: 21, rule: "superlative", match: "first" },
    ]);
  });

  it("reads the headline from the description paragraph when no blank line separates them", () => {
    const joined = "# T\n\n**A tool.**\nThe only headline.\n\nThe best other.\n";
    expect(checkSuperlatives(joined)).toEqual([{ line: 4, rule: "superlative", match: "only" }]);
  });

  it("uses whole words, case-insensitive", () => {
    const md2 = "# T\n\n**Firstly, bestow uniqueness. ONLY here.**\n";
    expect(checkSuperlatives(md2)).toEqual([{ line: 3, rule: "superlative", match: "ONLY" }]);
  });
});

describe("checkNSmallWords", () => {
  it("forbids the words anywhere in Results, outside code", () => {
    const md = [
      "## The idea", // 1
      "A consistent design.", // 2
      "## Results", // 3
      "SIE helped on", // 4
      "average and reliably.", // 5
      "### Roadmap", // 6
      "```", // 7
      "significant", // 8
      "```", // 9
      "| a | proves |", // 10
      "|---|---|", // 11
      "## Security", // 12
      "Significantly safe.", // 13
    ].join("\n");
    expect(checkNSmallWords(md)).toEqual([
      { line: 4, rule: "n-small-word", match: "on\naverage" },
      { line: 5, rule: "n-small-word", match: "reliably" },
      { line: 10, rule: "n-small-word", match: "proves" },
    ]);
  });

  it("checks AB_Table captions above and below the table in any file", () => {
    const md = [
      "Intro that is consistent but not a caption.", // 1
      "", // 2
      "- list stops the walk", // 3
      "", // 4
      "Caption: SIE consistently helps.", // 5
      "", // 6
      "Settings group 1 of 1: significant.", // 7
      "", // 8
      "| Function | Arm | N |", // 9
      "|---|---|---|", // 10
      "| isValid | with-sie | 1 |", // 11
      "", // 12
      "<sub>On average better.</sub>", // 13
      "", // 14
      "Later text proves nothing.", // 15
    ].join("\n");
    expect(checkNSmallWords(md)).toEqual([
      { line: 5, rule: "n-small-word", match: "consistently" },
      { line: 7, rule: "n-small-word", match: "significant" },
      { line: 13, rule: "n-small-word", match: "On average" },
    ]);
  });
});

describe("runStyleChecks", () => {
  it("applies every rule to README.md and labels the path", () => {
    const md = "# T\n\n**The best tool.**\n\nA — b — c 🚀\n";
    expect(runStyleChecks(md, "README.md")).toEqual([
      { path: "README.md", line: 3, rule: "superlative", match: "best" },
      { path: "README.md", line: 5, rule: "em-dash", match: "2 em-dashes in one paragraph" },
      { path: "README.md", line: 5, rule: "emoji", match: "🚀" },
    ]);
  });

  it("applies only the N < 5 word rule to other files", () => {
    const md = "Rows are consistent — a — b 🚀\n\n| Arm | N |\n|---|---|\n| with-sie | 1 |\n";
    expect(runStyleChecks(md, "docs/ab-table.md")).toEqual([
      { path: "docs/ab-table.md", line: 1, rule: "n-small-word", match: "consistent" },
    ]);
  });
});
