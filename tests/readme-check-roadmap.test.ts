import { describe, expect, it } from "vitest";
import { checkReadmeStructure } from "../scripts/lib/readme-structure.js";

const surfaces = ["Claude Code", "Codex", "Cursor", "MCP", "CLI"];
const command = (surface: string) => `\`\`\`bash\ntest-${surface.toLowerCase().replace(/ /g, "-")}\n\`\`\``;
const installDocs = surfaces.map((name) => `## ${name}\n\n${command(name)}\n`).join("\n");
const roadmap = [
  "- **Planned:** Concurrency parity. Twinport refuses Units with a concurrency Nondeterminism_Signal through the Refuse_Path.",
  "- **Planned:** Shadow-mode traffic replay.",
  "- **Planned:** Drift detection after release.",
  "- **Planned:** I/O and database side-effect recording.",
  "- **P1 attempted:** RepoTransBench did not start because P0 verification was incomplete.",
  "- **Planned:** Requirement 35, a read-only local dashboard.",
].join("\n");

const readme = [
  "## Install",
  "### Install in your agent",
  ...surfaces.map((name) => `#### ${name}\n\n${command(name)}\n`),
  "## Results",
  "### Where the numbers stop",
  "- No new scores.",
  "### Roadmap",
  roadmap,
  "## Compared with other tools",
].join("\n\n");

function verify(md: string, docs = installDocs) {
  return checkReadmeStructure(md, { installDocs: docs }).filter(({ rule }) => rule === "roadmap" || rule === "agent-install");
}

describe("Twinport README roadmap and agent install", () => {
  it("accepts the five named items, deferred requirements and identical install blocks", () => {
    expect(verify(readme)).toEqual([]);
  });

  it("names each missing roadmap item and checks the concurrency refusal detail", () => {
    const edited = readme
      .replace("Twinport refuses Units with a concurrency Nondeterminism_Signal through the Refuse_Path.", "")
      .replace("- **Planned:** Shadow-mode traffic replay.\n", "")
      .replace("- **P1 attempted:** RepoTransBench did not start because P0 verification was incomplete.\n", "");
    expect(verify(edited).map(({ detail }) => detail)).toEqual(expect.arrayContaining([
      expect.stringContaining("concurrency parity"),
      expect.stringContaining("shadow-mode traffic replay"),
      expect.stringContaining("public-benchmark runs"),
    ]));
  });

  it("rejects a duplicate Roadmap heading and a public entry lacking an outcome", () => {
    const edited = readme.replace("did not start because P0 verification was incomplete.", "is on the roadmap.");
    expect(verify(edited).map(({ detail }) => detail)).toContain("missing Roadmap item: public-benchmark runs with outcome (P1 attempted)");
    expect(verify(readme + "\n#### Roadmap").map(({ detail }) => detail)).toContain('found 2 "Roadmap" headings, expected one at H3');
  });

  it("names missing install sections and rejects commands that differ by one space", () => {
    const edited = readme.replace("#### Codex", "#### Different").replace("test-claude-code", "test-claude-code ");
    expect(verify(edited).map(({ detail }) => detail)).toEqual(expect.arrayContaining([
      expect.stringContaining("missing subsection: Codex"),
      expect.stringContaining("Claude Code"),
    ]));
  });

  it("checks every code block in a surface even when the Docs nests blocks under subheadings", () => {
    const extra = "\n### Another command\n\n```bash\ntest-codex-extra\n```\n";
    const docs = installDocs.replace("## Cursor", extra + "\n## Cursor");
    expect(verify(readme, docs).map(({ detail }) => detail)).toEqual([expect.stringContaining("Codex")]);
  });
});
