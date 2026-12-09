import { describe, expect, it } from "vitest";
import { checkReadmeStructure, EXPECTED_H2 } from "../scripts/lib/readme-structure.js";

const badge = (path: string, alt: string, link: string, q = "style=flat-square"): string =>
  `[![${alt}](https://img.shields.io/${path}${path.includes("?") ? "&" : "?"}${q})](${link})`;

const BADGES = [
  badge("github/stars/owner/inferathon-migration-agent", "GitHub stars", "https://github.com/owner/inferathon-migration-agent"),
  badge("npm/v/twinport?label=npm", "npm version", "#get-started"),
  badge("badge/license-MIT-bb9cff", "MIT license", "LICENSE"),
  badge("badge/tests-120%20passing-2E7D32", "Tests", "CONTRIBUTING.md"),
];

const button = (label: string, href: string, q = "style=for-the-badge"): string =>
  `<a href="${href}"><img alt="${label}" src="https://img.shields.io/badge/${encodeURIComponent(label)}-ff80d9?${q}" height="40"></a>`;
const BUTTONS = [button("Get started", "https://example.com/start/"), button("Docs", "https://example.com/"), button("Benchmark", "https://example.com/bench/")];

const card = (title: string, o: { image?: boolean; link?: boolean } = {}): string =>
  [
    `### ${title}`,
    "",
    o.image === false ? "" : `<a href="docs/evidence/x/README.md"><img src="docs/assets/readme/x.png" alt="A card" width="800" /></a>`,
    "",
    `One line about the case.${o.link === false ? "" : " [Read the case study](docs/evidence/x/README.md)"}`,
  ].join("\n");

const STEPS = ["1. **Twinport records** the original.", "2. **Your agent writes the port.**", "3. **Twinport replays** the cases.", "4. **The gate decides.**"];

function readme(o: { badges?: string[]; buttons?: string[]; h1?: string; h2?: string[]; cards?: string[]; steps?: string[]; extra?: string } = {}): string {
  const sections: Record<string, string> = {
    Showcases: (o.cards ?? [card("A: one"), card("B: two"), card("C: three"), card("D: four")]).join("\n\n"),
    "How Twinport works": (o.steps ?? STEPS).join("\n"),
    Contributing: "The suite has 120 tests and all pass.",
  };
  return [
    '<div align="center">',
    "",
    '<img src="docs/assets/readme/logo.png" alt="Twinport logo" width="200">',
    "",
    o.h1 ?? "# Twinport: port the code, prove the port",
    "",
    "**Let your agent port code, and block the port until it gives the same answers.**",
    "",
    "Twinport records what a function returns,<br />",
    "then replays those cases against the port.",
    "",
    ...(o.badges ?? BADGES),
    "",
    (o.buttons ?? BUTTONS).join(" "),
    "",
    "<br />",
    "",
    '<img src="docs/assets/readme/hero.png" alt="Two windows" width="1000" />',
    "",
    "<sub>Twinport checking a port.</sub>",
    "",
    "</div>",
    "",
    ...(o.h2 ?? [...EXPECTED_H2]).flatMap((h) => [`## ${h}`, "", sections[h] ?? `Text for ${h}.`, ""]),
    o.extra ?? "",
  ].join("\n");
}

const OK = { vitest: { numPassedTests: 120, numFailedTests: 0 } };
const problems = (md: string, opts = OK) => checkReadmeStructure(md, opts);
const rules = (md: string): string[] => problems(md).map((p) => p.rule);

describe("checkReadmeStructure", () => {
  it("accepts a minimal valid README", () => {
    expect(problems(readme())).toEqual([]);
  });

  it("flags wrong H2 order and a missing H2", () => {
    const h2 = [...EXPECTED_H2];
    [h2[0], h2[1]] = [h2[1], h2[0]];
    expect(rules(readme({ h2 }))).toContain("h2");
    expect(problems(readme({ h2: EXPECTED_H2.filter((h) => h !== "Questions") })).map((p) => p.detail)).toContain('missing H2 "Questions"');
  });

  it("flags an H1 without the Twinport: tagline form", () => {
    expect(problems(readme({ h1: "# Twinport" })).some((p) => p.rule === "pre-h2" && /H1/.test(p.detail))).toBe(true);
  });

  it("flags a badge row with three badges, a wrong order and a flat badge", () => {
    expect(rules(readme({ badges: BADGES.slice(0, 3) }))).toContain("badge-count");
    expect(rules(readme({ badges: [BADGES[1], BADGES[0], BADGES[2], BADGES[3]] }))).toContain("badge-order");
    const flat = [...BADGES.slice(0, 3), badge("badge/tests-120%20passing-2E7D32", "Tests", "CONTRIBUTING.md", "style=flat")];
    expect(problems(readme({ badges: flat })).find((p) => p.rule === "badge-style")?.detail).toMatch(/badge 4 .*style=flat-square/);
  });

  it("flags buttons in the wrong order or style", () => {
    expect(rules(readme({ buttons: [BUTTONS[1], BUTTONS[0], BUTTONS[2]] }))).toContain("button");
    const flat = [BUTTONS[0], BUTTONS[1], button("Benchmark", "https://example.com/bench/", "style=flat-square")];
    expect(problems(readme({ buttons: flat })).some((p) => p.rule === "button")).toBe(true);
  });

  it("flags empty alt text", () => {
    expect(rules(readme({ extra: "![](docs/assets/x.png)" }))).toContain("alt");
    expect(rules(readme({ extra: '<img src="docs/assets/x.png" alt="">' }))).toContain("alt");
  });

  it("flags two different test counts and a passing badge when tests failed", () => {
    expect(problems(readme({ extra: "Run all 118 tests with npm test." })).filter((p) => p.rule === "test-count").length).toBeGreaterThan(0);
    const failed = problems(readme(), { vitest: { numPassedTests: 120, numFailedTests: 2 } });
    expect(failed.some((p) => p.rule === "test-count" && /passing/.test(p.detail))).toBe(true);
  });

  it("checks each showcase card for its title form, linked image and case study link", () => {
    const cards = [card("No colon here"), card("B: two", { image: false }), card("C: three", { link: false }), card("D: four")];
    const details = problems(readme({ cards })).filter((p) => p.rule === "showcase").map((p) => p.detail);
    expect(details).toEqual([
      expect.stringContaining('"No colon here" is not'),
      expect.stringContaining('"B: two" has no linked image'),
      expect.stringContaining('"C: three" has no "Read the case study"'),
    ]);
    expect(problems(readme({ cards: [card("A: one")] })).map((p) => p.detail)).toContain("Showcases has 1 cards, expected at least 4");
  });

  it("wants four numbered How Twinport works steps with bold leads", () => {
    expect(problems(readme({ steps: STEPS.slice(0, 3) })).map((p) => p.detail)).toContain("found 3 numbered steps, expected 4");
    const plain = [...STEPS.slice(0, 3), "4. The gate decides."];
    expect(problems(readme({ steps: plain })).map((p) => p.detail)).toContain("step does not start with a bold lead");
  });

  it("flags any mention of the hackathon but allows the repository name", () => {
    expect(rules(readme({ extra: "Clone https://github.com/owner/inferathon-migration-agent.git" }))).not.toContain("event");
    for (const text of ["Built for the Infer-a-thon.", "A Geek Room entry.", "Our hackathon project.", "Track 2 entry.", "The inferathon demo."]) {
      expect(rules(readme({ extra: text }))).toContain("event");
    }
  });
});
