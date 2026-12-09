import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { htmlVisibleText, runReadmeCheck } from "../scripts/readme-check.js";

const shield = (path: string, alt: string, link: string): string => `[![${alt}](https://img.shields.io/${path}${path.includes("?") ? "&" : "?"}style=flat-square)](${link})`;
const button = (label: string): string =>
  `<a href="#get-started"><img alt="${label}" src="https://img.shields.io/badge/${encodeURIComponent(label)}-ff80d9?style=for-the-badge" height="40"></a>`;

const H2 = [
  "What Twinport does", "Get started", "Showcases", "How Twinport works", "What you can port", "Also in the box",
  "Questions", "Documentation", "Community", "Contributing", "License",
];

/** A README that passes every structure, style and offline link rule (same shape as readme-structure tests). */
function goodReadme(contributing = "See the [notes](docs/notes.md)."): string {
  const card = (title: string): string =>
    [`### ${title}`, "", '<a href="docs/evidence/x/README.md"><img src="docs/assets/readme/x.png" alt="A card" width="800" /></a>', "",
      "One line. [Read the case study](docs/evidence/x/README.md)"].join("\n");
  const sections: Record<string, string> = {
    Showcases: [card("A: one"), card("B: two"), card("C: three"), card("D: four")].join("\n\n"),
    "How Twinport works": ["1. **Records** it.", "2. **Ports** it.", "3. **Replays** it.", "4. **Gates** it."].join("\n"),
    Contributing: `The suite has 120 tests and all pass. ${contributing}`,
  };
  return [
    '<div align="center">',
    "",
    '<img src="docs/assets/readme/logo.png" alt="Twinport logo" width="200">',
    "",
    "# Twinport: port the code, prove the port",
    "",
    "**A CLI that ports functions and checks each port against the original.**",
    "",
    "It records the original and replays the cases. Every number links to a committed run.",
    "",
    shield("github/stars/owner/repo", "GitHub stars", "https://github.com/owner/repo"),
    shield("npm/v/twinport?label=npm", "npm version", "#get-started"),
    shield("badge/license-MIT-bb9cff", "MIT license", "LICENSE"),
    shield("badge/tests-120%20passing-2E7D32", "Tests", "CONTRIBUTING.md"),
    "",
    [button("Get started"), button("Docs"), button("Benchmark")].join(" "),
    "",
    '<img src="docs/assets/readme/hero.png" alt="Two windows" width="1000" />',
    "",
    "<sub>Twinport checking a port.</sub>",
    "",
    "</div>",
    "",
    ...H2.flatMap((h) => [`## ${h}`, "", sections[h] ?? `Text for ${h}.`, ""]),
  ].join("\n");
}

/** Temp repo root holding `files`; returns the root and the "tracked" list (every file written). */
function repo(files: Record<string, string>): { root: string; tracked: string[] } {
  const root = mkdtempSync(join(tmpdir(), "readme-check-"));
  const all: Record<string, string> = {
    "docs/banned-words.txt": "# test list\nleverage\nseamlessly\n",
    "docs/notes.md": "# Notes\n\nPlain notes.\n",
    "docs/evidence/x/README.md": "# Case\n\nPlain case notes.\n",
    "docs/assets/readme/logo.png": "png",
    "docs/assets/readme/hero.png": "png",
    "docs/assets/readme/x.png": "png",
    "CONTRIBUTING.md": "# Contributing\n",
    "LICENSE": "MIT\n",
    "dist-scripts/vitest.json": JSON.stringify({ numPassedTests: 120, numFailedTests: 0 }),
    ...files,
  };
  for (const [p, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, p)), { recursive: true });
    writeFileSync(join(root, p), text);
  }
  return { root, tracked: Object.keys(all) };
}

describe("readme-check", () => {
  it("passes a good README and its linked docs offline, and counts files and links", async () => {
    const { root, tracked } = repo({ "README.md": goodReadme() });
    const r = await runReadmeCheck({ root, offline: true, trackedFiles: tracked });
    expect(r.problems.map((p) => p.text)).toEqual([]);
    expect(r.files).toContain("README.md");
    expect(r.files).toContain("docs/notes.md");
    expect(r.files).not.toContain("docs/banned-words.txt");
    expect(r.testCountChecked).toBe(true);
    expect(r.links.checked).toBeGreaterThan(0);
    expect(r.links.skippedExternal).toBeGreaterThan(0);
  });

  it("reports a banned word in a linked doc with path and line", async () => {
    const { root, tracked } = repo({
      "README.md": goodReadme(),
      "docs/notes.md": "# Notes\n\nWe leverage go test here.\n",
    });
    const r = await runReadmeCheck({ root, offline: true, trackedFiles: tracked });
    expect(r.problems.map((p) => p.text)).toEqual(["docs/notes.md:3: banned word: leverage"]);
  });

  it("checks visible text and links of an extra .html file", async () => {
    const html = [
      "<html><body>",
      '<section id="top"><h1>Agent</h1>',
      "<p>It works seamlessly.</p>",
      "<script>const leverage = 1;</script>",
      '<a href="#top">Top</a> <a href="#nowhere">Gone</a>',
      "</section></body></html>",
    ].join("\n");
    const { root, tracked } = repo({ "README.md": goodReadme(), "site/index.html": html });
    const r = await runReadmeCheck({ root, offline: true, trackedFiles: tracked, files: ["site/index.html"] });
    const texts = r.problems.map((p) => p.text);
    expect(texts).toContain("site/index.html:3: banned word: seamlessly");
    expect(texts.some((t) => t.includes("leverage"))).toBe(false);
    expect(texts.filter((t) => t.startsWith("site/index.html:5: #nowhere"))).toHaveLength(1);
    expect(texts.some((t) => t.includes("#top"))).toBe(false);
  });

  it("keeps HTML visible text line for line", () => {
    expect(htmlVisibleText('<p\nclass="x">a &mdash; b</p>\n<img alt="Chart">').split("\n")).toHaveLength(3);
    expect(htmlVisibleText("<p>a &mdash; b</p>")).toContain("a \u2014 b");
  });
});
