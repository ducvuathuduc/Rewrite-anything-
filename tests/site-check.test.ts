// Site check (task 28.4; Requirements 24.9, 25.5, 25.8, 25.13, 26.9, 27.4, 27.7).
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { checkContrast, contrastRatio, parseDeclaredPairs, parseHex, parseThemes } from "../scripts/lib/contrast.js";
import {
  claimFailures,
  countWords,
  type Failure,
  findNumerals,
  main,
  parseHtml,
  runSiteCheck,
  shownCommands,
  splitSentences,
  styleGuideMax,
} from "../scripts/site-check.js";
import { DEFAULT_BASE_URL, DOC_PAGES } from "../scripts/site-build.js";

const CSS = `/* Tokens
   Contrast ratios (text on background), WCAG 2.2 formula
   Dark, body text needs 7:1                 Light, body text needs 4.5:1
   fg #ffffff on bg        21.00             fg #000000 on bg        21.00
   Large text, controls and focus (3:1)
   control #777777 on bg    4.69             control #777777 on bg    4.48
   Logo and wordmark: none.
*/
:root {
  --bg: #000000;
  --fg: #ffffff;
  --control: #777777;
}
[data-theme="light"] {
  --bg: #ffffff;
  --fg: #000000;
}
`;

const CREDITS = `# Credits

| File | What it is | Author | Licence |
| --- | --- | --- | --- |
| \`assets/logo.svg\` | Logo | Twinport project | MIT |
`;

const HOME = `<!doctype html>
<html lang="en">
<head><title>Home 2026</title></head>
<body>
<main id="main">
<h1>Twinport</h1>
<p>Run the gate. It passed <span data-ev="tests">5</span><!--@tests--> tests with step-5.</p>
<a href="docs/getting-started/"><img src="assets/logo.svg" alt="Twinport logo"></a>
<a href="#main">Top</a>
<pre><code class="language-bash">npm install -g twinport</code></pre>
<p><code>go test</code> fails on a broken port.</p>
</main>
</body>
</html>
`;

function docPage(slug: string, extra = ""): string {
  const nav = DOC_PAGES.map((p) => `<li><a href="../${p.slug}/">${p.nav}</a></li>`).join("\n");
  return `<!doctype html>
<html lang="en">
<head><title>${slug}</title><link rel="stylesheet" href="../../styles.css"></head>
<body>
<nav><ul>
${nav}
</ul></nav>
<main>
<h1>${slug}</h1>
<ul class="toc-list"><li><a href="#overview">Overview</a></li></ul>
<h2 id="overview">Overview</h2>
<p>You read this page to learn one thing.</p>
${extra}
</main>
</body>
</html>
`;
}

function llms(slugs = DOC_PAGES.map((p) => p.slug)): string {
  return ["# Twinport", "", "## Docs", "", ...slugs.map((s) => `- [${s}](${DEFAULT_BASE_URL}/docs/${s}/): Summary of ${s}.`)].join("\n") + "\n";
}

const INDEX = {
  entries: [
    { id: "tests", number: "5", runId: "run-a", file: "run-a/results.json", field: "verdict.testsPassed" },
    { id: "cmd-install.exit", number: "0", runId: "cmd-install", file: "commands/install.json", field: "exitCode" },
  ],
};

const tmpRoots: string[] = [];

function put(root: string, path: string, text: string): void {
  const p = join(root, ...path.split("/"));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, text);
}

/** A complete site that passes every rule. */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), "site-check-"));
  tmpRoots.push(root);
  put(root, "site/index.html", HOME);
  for (const p of DOC_PAGES) put(root, `site/docs/${p.slug}/index.html`, docPage(p.slug));
  put(root, "site/llms.txt", llms());
  put(root, "site/CREDITS.md", CREDITS);
  put(root, "site/styles.css", CSS);
  put(root, "site/assets/logo.svg", '<svg xmlns="http://www.w3.org/2000/svg"><g id="sun"/></svg>');
  put(root, "docs/style-guide.md", "Keep every prose sentence at **25 words or fewer**.\n");
  put(root, "docs/evidence/evidence-index.json", JSON.stringify(INDEX));
  put(root, "docs/evidence/run-a/results.json", JSON.stringify({ verdict: { testsPassed: 5 } }));
  put(
    root,
    "docs/evidence/commands/install.json",
    JSON.stringify({ id: "cmd-install", command: "npm install -g twinport", ranAt: "2026-12-08T10:00:00Z", exitCode: 0, platform: "win32" }),
  );
  return root;
}

const claimOk = () => ({ available: true, code: 0, output: "claim check: ok" });

function check(root: string): Failure[] {
  return runSiteCheck({ root, claimCheck: claimOk }).failures;
}

function rules(fs: Failure[]): string[] {
  return fs.map((f) => f.rule);
}

afterEach(() => {
  for (const r of tmpRoots.splice(0)) rmSync(r, { recursive: true, force: true });
});

describe("site check on a clean site", () => {
  it("reports zero failures and main exits 0", () => {
    const root = fixture();
    expect(check(root)).toEqual([]);
    const out: string[] = [];
    // main runs the real claim check, which is absent in the fixture, so it must fail with that line only.
    expect(main(["--root", root], (s) => out.push(s), () => undefined)).toBe(1);
    expect(out[0]).toBe("dist-scripts/scripts/claim-check.js:1: claim-check: claim check not available (build it with npm run build:scripts)");
    expect(out.at(-1)).toMatch(/^site check: 8 page\(s\) scanned, 1 failure\(s\) \(claim-check 1\)\.$/);
  });
});

describe("links, images and anchors", () => {
  it("fails a missing page, a missing image and a missing anchor with file and line", () => {
    const root = fixture();
    put(
      root,
      "site/docs/install/index.html",
      docPage("install", '<p><a href="../nowhere/">x</a> <img src="../../assets/none.png" alt="x"> <a href="#gone">y</a> <a href="../safety/#overview">z</a></p>'),
    );
    const fs = check(root);
    expect(rules(fs).sort()).toEqual(["anchor", "image-src", "link"]);
    for (const f of fs) {
      expect(f.file).toBe("site/docs/install/index.html");
      expect(f.line).toBe(19);
    }
    expect(fs.find((f) => f.rule === "anchor")!.message).toContain('"gone"');
  });

  it("checks SVG sprite fragments and links outside the build output", () => {
    const root = fixture();
    put(root, "site/docs/safety/index.html", docPage("safety", '<svg><use href="../../assets/logo.svg#sun"></use><use href="../../assets/logo.svg#moon"></use></svg><a href="../../../README.md">r</a>'));
    const fs = check(root);
    expect(rules(fs).sort()).toEqual(["anchor", "link"]);
    expect(fs.find((f) => f.rule === "link")!.message).toContain("outside the site build output");
  });
});

describe("alt text and h1", () => {
  it("fails a missing alt and an empty alt that is a link's only content", () => {
    const root = fixture();
    put(
      root,
      "site/docs/benchmark/index.html",
      docPage("benchmark", '<img src="../../assets/logo.svg">\n<a href="../safety/"><img src="../../assets/logo.svg" alt=""></a>\n<a href="../safety/"><img src="../../assets/logo.svg" alt="">Safety</a>'),
    );
    const fs = check(root);
    expect(fs.map((f) => [f.rule, f.line])).toEqual([
      ["alt", 19],
      ["alt", 20],
    ]);
  });

  it("fails a page with no h1 and a page with two", () => {
    const root = fixture();
    put(root, "site/docs/catalog/index.html", docPage("catalog").replace("<h1>catalog</h1>", ""));
    put(root, "site/docs/safety/index.html", docPage("safety", "<h1>Again</h1>"));
    const fs = check(root).filter((f) => f.rule === "h1");
    expect(fs.map((f) => [f.file, f.line])).toEqual([
      ["site/docs/catalog/index.html", 1],
      ["site/docs/safety/index.html", 19],
    ]);
  });
});

describe("Homepage numbers", () => {
  it("finds numerals outside identifiers, dates and versions", () => {
    expect(findNumerals("step-5 SHA-256 run-mxe8uy2h-f86710 on 2026-12-08, v1.2.3 and 1.2.3").map((n) => n.value)).toEqual([]);
    expect(findNumerals("5/5 tests, 3,248 tokens, 11.6 s, 1x speed, 120ms").map((n) => n.value)).toEqual(["5", "5", "3,248", "11.6", "1", "120"]);
  });

  it("fails an unbacked number, a value that differs from the index and from the evidence file", () => {
    const root = fixture();
    const home = HOME.replace("<p><code>go test</code>", '<p>It took 12 runs and <span data-ev="tests">6</span><!--@tests--> passes.</p>\n<p><code>go test</code>');
    put(root, "site/index.html", home);
    let fs = check(root).filter((f) => f.rule === "homepage-number");
    expect(fs.map((f) => f.message)).toEqual([
      "number 12 has no Evidence_Index entry",
      "number 6: prints 6 but Evidence_Index entry @tests has 5",
    ]);
    expect(fs[0]!.line).toBe(11);

    put(root, "site/index.html", HOME);
    put(root, "docs/evidence/run-a/results.json", JSON.stringify({ verdict: { testsPassed: 4 } }));
    fs = check(root).filter((f) => f.rule === "homepage-number");
    expect(fs).toHaveLength(1);
    expect(fs[0]!.message).toContain("field verdict.testsPassed is 4");
  });

  it("counts alt-text numerals and accepts them through data-ev", () => {
    const root = fixture();
    put(root, "site/index.html", HOME.replace('alt="Twinport logo"', 'alt="A run with 5 passing tests"'));
    expect(check(root).map((f) => f.message)).toEqual([
      "number 5 in alt text has no Evidence_Index entry (list its id in data-ev)",
    ]);
    put(root, "site/index.html", HOME.replace('alt="Twinport logo"', 'alt="A run with 5 passing tests" data-ev="tests"'));
    expect(check(root)).toEqual([]);
  });

  it("does not apply the number rule to docs pages", () => {
    const root = fixture();
    put(root, "site/docs/safety/index.html", docPage("safety", "<p>You get 3 checks.</p>"));
    expect(check(root)).toEqual([]);
  });
});

describe("shown commands", () => {
  it("extracts shell lines, prompted lines and data-command text", () => {
    const tree = parseHtml(
      '<pre><code class="language-bash"># comment\nnpm ci\nnode a.js \\\n  --flag\n</code></pre>\n<pre class="term"><code>$ twinport gate\noutput 1</code></pre>\n<p><code data-command>npx twinport</code></p>',
    );
    expect(shownCommands(tree).map((c) => [c.command, c.line])).toEqual([
      ["npm ci", 2],
      ["node a.js --flag", 3],
      ["twinport gate", 6],
      ["npx twinport", 8],
    ]);
  });

  it("fails a command with no record, and accepts the not run label", () => {
    const root = fixture();
    put(root, "site/docs/install/index.html", docPage("install", '<pre><code class="language-bash">twinport mcp</code></pre>'));
    const fs = check(root);
    expect(fs.map((f) => [f.rule, f.file, f.line])).toEqual([["command", "site/docs/install/index.html", 19]]);
    put(root, "site/docs/install/index.html", docPage("install", '<pre><code class="language-bash">twinport mcp</code></pre>\n<p>Label: not run.</p>'));
    expect(check(root)).toEqual([]);
  });

  it("rejects a record that the Evidence_Index does not cite", () => {
    const root = fixture();
    put(root, "docs/evidence/evidence-index.json", JSON.stringify({ entries: [INDEX.entries[0]] }));
    const fs = check(root);
    expect(fs.map((f) => [f.rule, f.file])).toEqual([
      ["command", "docs/evidence/commands/install.json"],
      ["command", "site/index.html"],
    ]);
  });
});

describe("docs pages and llms.txt", () => {
  it("fails a missing page, an extra page and llms.txt that omits, repeats or invents a page", () => {
    const root = fixture();
    rmSync(join(root, "site", "docs", "safety"), { recursive: true });
    put(root, "site/docs/extra/index.html", docPage("extra"));
    const slugs = DOC_PAGES.map((p) => p.slug).filter((s) => s !== "install");
    put(root, "site/llms.txt", llms([...slugs, "getting-started"]) + `- [X](${DEFAULT_BASE_URL}/docs/nope/): Nope.\n`);
    const fs = check(root).filter((f) => f.rule === "docs-page" || f.rule === "llms-txt");
    const msgs = fs.map((f) => `${f.file}:${f.line}: ${f.message}`);
    expect(msgs).toContain("site/docs/safety/index.html:1: docs page is missing from the build output (run npm run site-build)");
    expect(msgs.some((m) => m.startsWith("site/docs/extra/index.html:1: not one of the seven"))).toBe(true);
    expect(msgs).toContain(`site/llms.txt:1: omits the install page (${DEFAULT_BASE_URL}/docs/install/)`);
    expect(msgs.some((m) => /site\/llms\.txt:11: lists getting-started again \(first at line 5\)/.test(m))).toBe(true);
    expect(msgs.some((m) => m.includes("safety/index.html does not exist"))).toBe(true);
    expect(msgs.some((m) => m.includes("/docs/nope/, which is not one of the seven"))).toBe(true);
  });

  it("fails a missing llms.txt and a summary over 160 characters", () => {
    const root = fixture();
    unlinkSync(join(root, "site", "llms.txt"));
    expect(check(root).map((f) => f.message)).toEqual(["llms.txt is missing from the build output"]);
    put(root, "site/llms.txt", llms().replace("Summary of install.", "y".repeat(161)));
    expect(check(root).map((f) => f.message)).toEqual(["summary for install has 161 characters; the maximum is 160"]);
  });
});

describe("prose sentence length", () => {
  it("reads the maximum from the Style_Guide", () => {
    expect(styleGuideMax("Keep every prose sentence at **25 words or fewer**.")).toBe(25);
    expect(styleGuideMax("Keep it at **12 words or fewer**.")).toBe(12);
    expect(styleGuideMax(null)).toBe(25);
  });

  it("splits sentences and counts words with inline code", () => {
    expect(splitSentences("Run it. Then read dist/cli.js output! Done").map((s) => s.text)).toEqual(["Run it.", "Then read dist/cli.js output!", "Done"]);
    expect(countWords("Run `twinport gate` now | ok")).toBe(5);
  });

  it("fails a 26-word list item and ignores tables, headings and code blocks", () => {
    const root = fixture();
    const long = Array.from({ length: 26 }, (_, k) => `w${k}`).join(" ");
    put(
      root,
      "site/docs/parity-engine/index.html",
      docPage("parity-engine", `<table><tr><td>${long}</td></tr></table>\n<h3 id="x">${long}</h3>\n<pre><code>${long}</code></pre>\n<ul>\n<li>Short one. ${long}.</li>\n</ul>`),
    );
    const fs = check(root);
    expect(fs.map((f) => [f.rule, f.line])).toEqual([["sentence-length", 23]]);
    expect(fs[0]!.message).toMatch(/^sentence has 26 words; the Style_Guide maximum is 25: "w0 w1/);
  });
});

describe("credits", () => {
  it("fails an image, font or icon with no credits row and a row for a missing file", () => {
    const root = fixture();
    put(root, "site/fonts/a.woff2", "x");
    put(root, "site/CREDITS.md", CREDITS + "| `assets/gone.png` | Old | Someone | MIT |\n");
    const fs = check(root);
    expect(fs.map((f) => `${f.file}:${f.line}: ${f.rule}`)).toEqual(["site/CREDITS.md:6: credits", "site/fonts/a.woff2:1: credits"]);
  });
});

describe("contrast", () => {
  it("uses the WCAG 2.2 formula", () => {
    expect(contrastRatio(parseHex("#fff")!, parseHex("#000000")!)).toBeCloseTo(21, 5);
    expect(contrastRatio(parseHex("#777777")!, parseHex("#ffffff")!)).toBeCloseTo(4.48, 2);
    expect(parseHex("red")).toBeNull();
  });

  it("parses both themes and the declared pairs of both columns", () => {
    const t = parseThemes(CSS);
    expect(t.dark.get("--bg")).toBe("#000000");
    expect(t.light.get("--bg")).toBe("#ffffff");
    expect(t.light.get("--control")).toBe("#777777");
    expect(parseDeclaredPairs(CSS).map((p) => [p.theme, p.fg, p.bg, p.kind])).toEqual([
      ["dark", "--fg", "--bg", "body"],
      ["light", "--fg", "--bg", "body"],
      ["dark", "--control", "--bg", "large"],
      ["light", "--control", "--bg", "large"],
    ]);
    expect(checkContrast(CSS).failures).toEqual([]);
  });

  it("fails a body pair under 7:1 in dark and 4.5:1 in light, naming the pair", () => {
    const css = CSS.replace("--fg: #ffffff;", "--fg: #888888;").replace("--fg: #000000;", "--fg: #808080;");
    const f = checkContrast(css).failures;
    expect(f.map((x) => x.line)).toEqual([4, 4]);
    expect(f[0]!.message).toMatch(/^dark pair --fg on --bg has contrast 5\.\d\d:1; body text needs 7:1$/);
    expect(f[1]!.message).toMatch(/^light pair --fg on --bg has contrast 3\.\d\d:1; body text needs 4\.5:1$/);
  });

  it("checks the real stylesheet tokens", async () => {
    const { readFileSync } = await import("node:fs");
    const css = readFileSync(new URL("../site/styles.css", import.meta.url), "utf-8");
    const r = checkContrast(css);
    expect(r.pairs).toBeGreaterThan(40);
    expect(r.failures).toEqual([]);
  });

  it("reports a contrast failure through the site check", () => {
    const root = fixture();
    put(root, "site/styles.css", CSS.replace("--control: #777777;", "--control: #222222;"));
    expect(check(root).map((f) => `${f.file}:${f.line}: ${f.rule}`)).toEqual(["site/styles.css:6: contrast"]);
  });
});

describe("claim check", () => {
  it("reports an absent claim check as one failure line, not a crash", () => {
    const root = fixture();
    const fs = runSiteCheck({ root, claimCheck: () => ({ available: false, code: -1, output: "" }) }).failures;
    expect(fs.map((f) => f.message)).toEqual(["claim check not available (build it with npm run build:scripts)"]);
  });

  it("relays file:line failures of a failing claim check", () => {
    const fs = claimFailures({ available: true, code: 1, output: "site/index.html:12: banned word \"x\"\nclaim check: 3 files, 1 failure\n" }, ".");
    expect(fs).toEqual([{ file: "site/index.html", line: 12, rule: "claim-check", message: 'banned word "x"' }]);
    expect(claimFailures({ available: true, code: 3, output: "boom\n" }, ".")[0]!.message).toBe("claim check exited with code 3: boom");
  });
});
