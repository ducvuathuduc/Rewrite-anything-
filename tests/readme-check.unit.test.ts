import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { htmlVisibleText, runReadmeCheck } from "../scripts/readme-check.js";

const Q = "style=for-the-badge&labelColor=0B0B0C";
const badge = (path: string, alt: string): string => `  <img src="https://img.shields.io/badge/${path}?${Q}" alt="${alt}">`;

/** A README that passes every structure, style and offline link rule (same shape as readme-structure tests). */
function goodReadme(development = "See the [notes](docs/notes.md)."): string {
  const sections: Record<string, string> = {
    "The idea": [
      "![Architecture diagram of the migrate and verify loop](docs/assets/architecture.svg)",
      "",
      "| Decision | Typical migration agent | This agent |",
      "|---|---|---|",
      "| Proof | Reads the diff | Runs go test |",
      "| Scope | Whole repo | One function |",
      "| Writes | Direct | Need --approve |",
    ].join("\n"),
    Results: [
      "The suite has 120 tests and all pass.",
      "",
      "**Where the numbers stop**",
      "",
      "- The SIE classifier result was negative.",
      "",
      "### Roadmap",
      "",
      "- Differential fuzz oracle (planned): replays recorded inputs against both versions.",
      "- MCP server (planned): exposes the agent to editors.",
      "- SIE clustering (planned): groups similar functions before migration.",
      "- More targets (planned): adds other repositories and languages.",
      "- Web dashboard (planned): shows runs and evidence in a browser.",
    ].join("\n"),
    Development: development,
  };
  const h2 = [
    "News", "Install", "Quick start", "Demo", "The idea", "Results", "Compared with other tools",
    "Models and providers", "Security", "Development", "Infer-a-thon", "Contributing", "Trademarks", "License",
  ];
  return [
    '<p align="center">',
    "<picture>",
    '  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/header-dark.svg">',
    '  <source media="(prefers-color-scheme: light)" srcset="docs/assets/header-light.svg">',
    '  <img src="docs/assets/header-light.svg" alt="Verifiable Migration Agent header" width="100%">',
    "</picture>",
    "</p>",
    "",
    '<p align="center">',
    badge("demo%20video-watch-C62828", "Demo video"),
    badge("Infer--a--thon-entry-6A1B9A", "Infer-a-thon entry"),
    badge("node-%3E%3D20-339933", "Node version"),
    badge("go-1.22-00ADD8", "Go version"),
    badge("tests-120%20passing-2E7D32", "Tests"),
    badge("license-MIT-1565C0", "License"),
    "</p>",
    "",
    "# Verifiable Migration Agent",
    "",
    "> Built for the [Infer-a-thon](https://example.com/event) on [Superlinked SIE](https://example.com/sie).",
    "",
    "**A CLI that ports date-fns functions to Go and proves each one with go test.**",
    "",
    "It migrated isValid and the Go tests passed. Every number links to a committed run.",
    "",
    "**Use it with** a live SIE key, a live LLM, Go and the pinned commit. See [Results](#results).",
    "",
    "[Install](#install) · [Quick start](#quick-start) · [Results](#results)",
    "",
    "> The agent runs go build and go test with your permissions. Writes need --approve.",
    "",
    '<p align="center"><img src="docs/assets/results-chart.svg" alt="Bar chart of tests passed per arm"></p>',
    "",
    ...h2.flatMap((h) => [`## ${h}`, "", sections[h] ?? `Text for ${h}.`, ""]),
  ].join("\n");
}

/** Temp repo root holding `files`; returns the root and the "tracked" list (every file written). */
function repo(files: Record<string, string>): { root: string; tracked: string[] } {
  const root = mkdtempSync(join(tmpdir(), "readme-check-"));
  const all: Record<string, string> = {
    "docs/banned-words.txt": "# test list\nleverage\nseamlessly\n",
    "docs/notes.md": "# Notes\n\nPlain notes.\n",
    "docs/assets/header-dark.svg": "<svg></svg>",
    "docs/assets/header-light.svg": "<svg></svg>",
    "docs/assets/architecture.svg": "<svg></svg>",
    "docs/assets/results-chart.svg": "<svg></svg>",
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
