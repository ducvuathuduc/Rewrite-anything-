import { describe, expect, it } from "vitest";
import { checkReadmeStructure } from "../scripts/lib/readme-structure.js";

const Q = "style=flat";
const badge = (path: string, alt: string, q: string = Q): string => `  <img src="https://img.shields.io/badge/${path}?${q}" alt="${alt}">`;

const BADGES = [
  badge("project_page-Twinport-ff80d9", "Project page"),
  badge("license-MIT-1565C0", "License"),
  badge("node-%3E%3D20-339933", "Node version"),
  badge("tests-120%20passing-2E7D32", "Tests"),
];

function readme(o: { badges?: string[]; picture?: string; h2?: string[]; roadmap?: string[]; extra?: string } = {}): string {
  const picture =
    o.picture ??
    [
      "<picture>",
      '  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/header-dark.svg">',
      '  <source media="(prefers-color-scheme: light)" srcset="docs/assets/header-light.svg">',
      '  <img src="docs/assets/header-light.svg" alt="Verifiable Migration Agent header" width="100%">',
      "</picture>",
    ].join("\n");
  const sections: Record<string, string> = {
    "The idea": [
      "![Architecture diagram of the migrate and verify loop](docs/assets/architecture.svg)",
      "",
      "| Decision | Typical migration | Twinport |",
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
      ...(o.roadmap ?? [
        "- Differential fuzz oracle (planned): replays recorded inputs against both versions.",
        "- MCP server (planned): exposes the agent to editors.",
        "- SIE clustering (planned): groups similar functions before migration.",
        "- More targets (planned): adds other repositories and languages.",
        "- Web dashboard (planned): shows runs and evidence in a browser.",
      ]),
    ].join("\n"),
  };
  const h2 = o.h2 ?? [
    "News", "Install", "Quick start", "Demo", "The idea", "Results", "Compared with other tools",
    "Models and providers", "Security", "Development", "Infer-a-thon", "Contributing", "Trademarks", "License",
  ];
  return [
    '<p align="center">',
    picture,
    "</p>",
    "",
    '<p align="center">',
    ...(o.badges ?? BADGES),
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
    o.extra ?? "",
  ].join("\n");
}

const OK = { vitest: { numPassedTests: 120, numFailedTests: 0 } };
const rules = (md: string): string[] => checkReadmeStructure(md, OK).map((p) => p.rule);

describe("checkReadmeStructure", () => {
  it("accepts a minimal valid README", () => {
    expect(checkReadmeStructure(readme(), OK)).toEqual([]);
  });

  it("flags wrong H2 order", () => {
    const h2 = ["News", "Quick start", "Install", "Demo", "The idea", "Results", "Compared with other tools",
      "Models and providers", "Security", "Development", "Infer-a-thon", "Contributing", "Trademarks", "License"];
    expect(rules(readme({ h2 }))).toContain("h2");
  });

  it("flags a badge row with three badges", () => {
    const p = checkReadmeStructure(readme({ badges: BADGES.slice(0, 3) }), OK);
    expect(p.some((x) => x.rule === "badge-count")).toBe(true);
  });

  it("flags a for-the-badge badge", () => {
    const badges = [...BADGES.slice(0, 3), badge("tests-120%20passing-2E7D32", "Tests", "style=for-the-badge&labelColor=0B0B0C")];
    const p = checkReadmeStructure(readme({ badges }), OK);
    expect(p.find((x) => x.rule === "badge-style")?.detail).toMatch(/badge 4 .*style=flat/);
  });

  it("flags the old decision table header", () => {
    const md = readme().replace("| Decision | Typical migration | Twinport |", "| Decision | Typical migration agent | This agent |");
    expect(rules(md)).toContain("idea-table");
  });

  it("flags a <picture> without a dark source", () => {
    const picture = [
      "<picture>",
      '  <source media="(prefers-color-scheme: light)" srcset="docs/assets/header-light.svg">',
      '  <img src="docs/assets/header-light.svg" alt="Header">',
      "</picture>",
    ].join("\n");
    const p = checkReadmeStructure(readme({ picture }), OK);
    expect(p.find((x) => x.rule === "picture")?.detail).toMatch(/dark/);
  });

  it("flags empty alt text", () => {
    expect(rules(readme({ extra: "![](docs/assets/architecture.svg)" }))).toContain("alt");
    expect(rules(readme({ extra: '<img src="docs/assets/architecture.svg" alt="">' }))).toContain("alt");
  });

  it("flags two different test counts", () => {
    const p = checkReadmeStructure(readme({ extra: "Run all 118 tests with npm test." }), OK);
    expect(p.filter((x) => x.rule === "test-count").length).toBeGreaterThan(0);
  });

  it("flags a passing badge when tests failed", () => {
    const p = checkReadmeStructure(readme(), { vitest: { numPassedTests: 120, numFailedTests: 2 } });
    expect(p.some((x) => x.rule === "test-count" && /passing/.test(x.detail))).toBe(true);
  });

  it("flags a Roadmap entry with a date", () => {
    const roadmap = [
      "- Differential fuzz oracle (planned for 15 January): replays recorded inputs.",
      "- MCP server (planned): exposes the agent to editors.",
      "- SIE clustering (planned): groups similar functions before migration.",
      "- More targets (planned): adds other repositories and languages.",
      "- Web dashboard (planned): shows runs and evidence in a browser.",
    ];
    const p = checkReadmeStructure(readme({ roadmap }), OK);
    expect(p.some((x) => x.rule === "roadmap" && /date/.test(x.detail))).toBe(true);
  });
});
