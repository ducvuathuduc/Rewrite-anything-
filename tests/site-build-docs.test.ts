// Docs generator of scripts/site-build.ts (task 27.4; Requirements 26.1, 26.2, 26.3, 26.6).
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { afterEach, describe, expect, it } from "vitest";
import { buildDocs, buildSite, DEFAULT_BASE_URL, DOC_PAGES, type DocSource, main, RESULTS_END, RESULTS_START } from "../scripts/site-build.js";
import { githubSlug, parseFrontMatter, renderInline, renderMarkdown, Slugger } from "../scripts/lib/markdown.js";

const TEMPLATE = readFileSync(fileURLToPath(new URL("../site/templates/docs.html", import.meta.url)), "utf-8");

describe("Twinport homepage", () => {
  it("renders evidence without injecting the legacy AB table", () => {
    const entry = { id: "homepage-catalog-skills", number: "37", file: "catalog/homepage-counts.json", field: "skills", runId: "homepage-catalog" };
    const html = '<main data-twinport-home><span data-ev="homepage-catalog-skills">0</span><!--@homepage-catalog-skills--></main>';
    const result = buildSite(html, [entry], "legacy table");
    expect(result.problems).toEqual([]);
    expect(result.html).toContain('>37</span><!--@homepage-catalog-skills-->');
    expect(result.html).not.toContain("legacy table");
  });

  it("rejects legacy AB markers on the Twinport homepage", () => {
    const result = buildSite(`<main data-twinport-home>${RESULTS_START}${RESULTS_END}</main>`, [], null);
    expect(result.problems).toHaveLength(1);
  });
});

function page(slug: string, title: string, extra = ""): DocSource {
  return {
    slug,
    markdown: `---\nsummary: ${title} page summary.\n---\n# ${title}\n\nIntro text.\n\n## Overview\n\nBody.\n\n### Details\n\nMore.\n\n## Overview\n\nAgain.\n${extra}`,
  };
}

function allPages(): DocSource[] {
  return DOC_PAGES.map((p) => page(p.slug, p.nav));
}

/** All `id="..."` values in the html. */
function ids(html: string): string[] {
  return [...html.matchAll(/\sid="([^"]+)"/g)].map((m) => m[1]!);
}

describe("markdown renderer", () => {
  it("renders headings, paragraphs, lists, inline code and links", () => {
    const r = renderMarkdown(
      "# Title\n\nSome `code <x>` and a [link](https://example.com \"t\") and **bold** _it_.\n\n- one\n- two\n  - nested\n\n3. three\n4. four\n",
    );
    expect(r.h1).toEqual(["Title"]);
    expect(r.html).toContain("<h1>Title</h1>");
    expect(r.html).toContain("<code>code &lt;x&gt;</code>");
    expect(r.html).toContain('<a href="https://example.com" title="t">link</a>');
    expect(r.html).toContain("<strong>bold</strong> <em>it</em>");
    expect(r.html).toMatch(/<ul>\n<li>one<\/li>\n<li>two\n<ul>\n<li>nested<\/li>\n<\/ul><\/li>\n<\/ul>/);
    expect(r.html).toContain('<ol start="3">\n<li>three</li>\n<li>four</li>\n</ol>');
  });

  it("renders a code fence with a language chip and a hidden copy button", () => {
    const r = renderMarkdown("```bash\nnpx twinport init <dir>\n```\n\n~~~\nplain\n~~~\n");
    expect(r.html).toContain('<span class="code-lang">bash</span>');
    expect(r.html).toContain('<button class="copy" type="button" data-copy="docs-code-1" hidden>Copy</button>');
    expect(r.html).toContain('<code id="docs-code-1" class="language-bash">npx twinport init &lt;dir&gt;</code>');
    expect(r.html).toContain('<span class="code-lang">text</span>');
    expect(r.html).toContain('<code id="docs-code-2">plain</code>');
  });

  it("renders tables with alignment and escaped pipes", () => {
    const r = renderMarkdown("| Pair | Count |\n| :--- | ---: |\n| ts → go | 12 |\n| a \\| b | `3` |\n");
    expect(r.html).toContain('<div class="table-wrap">');
    expect(r.html).toContain('<th scope="col">Pair</th><th scope="col" class="num">Count</th>');
    expect(r.html).toContain('<tr><td>ts → go</td><td class="num">12</td></tr>');
    expect(r.html).toContain('<tr><td>a | b</td><td class="num"><code>3</code></td></tr>');
  });

  it("renders callouts and plain blockquotes", () => {
    const r = renderMarkdown("> [!NOTE]\n> Read **this**.\n\n> [!WARNING]\n> Careful.\n\n> quoted\n");
    expect(r.html).toContain('<div class="callout" role="note">\n<p class="callout-title">Note</p>\n<p>Read <strong>this</strong>.</p>\n</div>');
    expect(r.html).toContain('<div class="callout callout-warn" role="note">\n<p class="callout-title">Warning</p>');
    expect(r.html).toContain("<blockquote>\n<p>quoted</p>\n</blockquote>");
  });

  it("keeps Evidence_Index anchors and drops unsafe link schemes", () => {
    expect(renderInline("5<!--@run-x-tests--> tests")).toBe("5<!--@run-x-tests--> tests");
    expect(renderInline("[x](javascript:alert(1))")).toBe("x");
    expect(renderInline("a < b & c &amp; d")).toBe("a &lt; b &amp; c &amp; d");
  });

  it("makes GitHub-style slugs, de-duplicated", () => {
    expect(githubSlug("Install the MCP server (stdio)")).toBe("install-the-mcp-server-stdio");
    expect(githubSlug("Cài đặt nhanh")).toBe("cài-đặt-nhanh");
    const s = new Slugger();
    expect([s.slug("Setup"), s.slug("Setup"), s.slug("Setup-1"), s.slug("Setup")]).toEqual(["setup", "setup-1", "setup-1-1", "setup-2"]);
    const r = renderMarkdown("## Main\n\n## Usage\n\n### Usage\n\n#### Deep\n");
    expect(r.toc.map((h) => [h.level, h.id])).toEqual([
      [2, "main-1"],
      [2, "usage"],
      [3, "usage-1"],
    ]);
  });

  it("parses front matter and keeps body line numbers", () => {
    const fm = parseFrontMatter('---\ntitle: "Install"\nsummary: Install it.\n---\nline 5\n');
    expect(fm.data).toEqual({ title: "Install", summary: "Install it." });
    expect(fm.body.split("\n")[4]).toBe("line 5");
    expect(() => parseFrontMatter("---\nsummary: x\n")).toThrow(/never closed/);
  });

  // Property: every H2 and H3 is in the TOC in document order, every TOC id is
  // unique and names exactly one element id in the rendered page.
  it("property: TOC ids are unique and resolve to their headings", () => {
    const word = fc.constantFrom("Install", "install", "Usage", "Main", "API", "Setup 1", "Setup-1", "Ünïcode", "C++", "?!", "a b");
    const headingArb = fc.record({ level: fc.constantFrom(2, 3, 4), text: fc.array(word, { minLength: 1, maxLength: 3 }).map((w) => w.join(" ")) });
    fc.assert(
      fc.property(fc.array(headingArb, { minLength: 1, maxLength: 25 }), (hs) => {
        const md = hs.map((h) => `${"#".repeat(h.level)} ${h.text}\n\ntext\n`).join("\n");
        const r = renderMarkdown(md);
        const tocIds = r.toc.map((h) => h.id);
        expect(r.toc.map((h) => h.level)).toEqual(hs.filter((h) => h.level <= 3).map((h) => h.level));
        expect(new Set(tocIds).size).toBe(tocIds.length);
        const all = ids(r.html);
        expect(new Set(all).size).toBe(all.length);
        for (const h of r.toc) expect(r.html).toContain(`<h${h.level} id="${h.id}">`);
        for (const id of all) expect(["main", "top", "copy-status"]).not.toContain(id);
      }),
      { numRuns: 200 },
    );
  });
});

describe("buildDocs", () => {
  const opts = { baseUrl: DEFAULT_BASE_URL, entries: [] };

  it("builds seven pages with a left nav marking the current page", () => {
    const r = buildDocs(allPages(), TEMPLATE, opts);
    expect(r.problems).toEqual([]);
    expect(r.missing).toEqual([]);
    expect(r.pages.map((p) => p.path)).toEqual(DOC_PAGES.map((p) => `docs/${p.slug}/index.html`));
    for (const p of r.pages) {
      const docsNav = /<nav class="docs-nav"[\s\S]*?<\/nav>/.exec(p.html)![0];
      for (const q of DOC_PAGES) expect(docsNav).toContain(`href="../${q.slug}/"`);
      const current = [...docsNav.matchAll(/<a href="\.\.\/([^/]+)\/" aria-current="page">/g)].map((m) => m[1]);
      expect(current).toEqual([p.slug]);
      expect(p.html.match(/<h1[\s>]/g)).toHaveLength(1);
      expect(p.html).not.toMatch(/\{\{[^}]+\}\}/);
    }
  });

  it("puts a right TOC and a collapsed On this page control above the first H2", () => {
    const r = buildDocs(allPages(), TEMPLATE, opts);
    const html = r.pages[0]!.html;
    const toc = /<nav class="docs-toc"[\s\S]*?<\/nav>/.exec(html)![0];
    expect([...toc.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])).toEqual(["overview", "details", "overview-1"]);
    expect(toc).toContain('<li class="toc-h3"><a href="#details">Details</a></li>');
    const details = html.indexOf('<details class="toc-mobile">');
    expect(details).toBeGreaterThan(html.indexOf("<p>Intro text.</p>"));
    expect(details).toBeLessThan(html.indexOf('<h2 id="overview">'));
    expect(html).not.toMatch(/<details class="toc-mobile" open/);
    const mobile = /<details class="toc-mobile">[\s\S]*?<\/details>/.exec(html)![0];
    expect(mobile).toContain("<summary>On this page</summary>");
    expect([...mobile.matchAll(/href="#([^"]+)"/g)].map((m) => m[1])).toEqual(["overview", "details", "overview-1"]);
    for (const id of ["overview", "details", "overview-1"]) expect(ids(html).filter((x) => x === id)).toHaveLength(1);
  });

  it("writes llms.txt with each page once, absolute URL and summary", () => {
    const r = buildDocs(allPages(), TEMPLATE, { ...opts, baseUrl: "https://preview.example.dev" });
    const lines = r.llmsTxt.split("\n").filter((l) => l.startsWith("- ["));
    expect(lines).toHaveLength(7);
    for (const p of DOC_PAGES) {
      expect(lines.filter((l) => l.includes(`(https://preview.example.dev/docs/${p.slug}/)`))).toHaveLength(1);
    }
    expect(lines[0]).toBe("- [Getting started](https://preview.example.dev/docs/getting-started/): Getting started page summary.");
  });

  it("fails on a long or missing summary, an unknown page and a second H1", () => {
    const long = { slug: "install", markdown: `---\nsummary: ${"x".repeat(161)}\n---\n# Install\n` };
    const none = { slug: "safety", markdown: "# Safety\n\n# Again\n" };
    const odd = { slug: "faq", markdown: "---\nsummary: x\n---\n# FAQ\n" };
    const r = buildDocs([long, none, odd], TEMPLATE, opts);
    expect(r.ok).toBe(false);
    expect(r.problems.join("\n")).toMatch(/install\.md summary has 161 characters/);
    expect(r.problems.join("\n")).toMatch(/safety\.md has no front matter "summary:"/);
    expect(r.problems.join("\n")).toMatch(/safety\.md has 2 H1 headings/);
    expect(r.problems.join("\n")).toMatch(/faq\.md is not one of the seven pages/);
    const ok160 = buildDocs([{ slug: "install", markdown: `---\nsummary: ${"x".repeat(160)}\n---\n# Install\n` }], TEMPLATE, opts);
    expect(ok160.problems).toEqual([]);
    expect(ok160.missing).toHaveLength(6);
  });

  it("checks Evidence_Index anchors in the sources", () => {
    const src = page("benchmark", "Benchmark", "\nCaught 4<!--@bench-caught--> divergences.\n");
    const bad = buildDocs([src], TEMPLATE, { ...opts, entries: [] });
    expect(bad.problems.join("\n")).toMatch(/@bench-caught at docs-src\/benchmark\.md line \d+ has no Evidence_Index entry/);
    const entry = { id: "bench-caught", number: "4", runId: "r", file: "f.json", field: "x" };
    const good = buildDocs([src], TEMPLATE, { ...opts, entries: [entry] });
    expect(good.problems).toEqual([]);
    expect(good.pages[0]!.html).toContain("Caught 4<!--@bench-caught--> divergences.");
  });
});

describe("site-build main", () => {
  const roots: string[] = [];
  afterEach(() => {
    for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
  });

  function fixtureRoot(): string {
    const root = mkdtempSync(join(tmpdir(), "site-build-docs-"));
    roots.push(root);
    mkdirSync(join(root, "site", "templates"), { recursive: true });
    mkdirSync(join(root, "docs", "evidence"), { recursive: true });
    writeFileSync(join(root, "site", "templates", "docs.html"), TEMPLATE);
    writeFileSync(
      join(root, "site", "index.html"),
      `<p>Tests: 5<!--@t-passed--></p>\n${RESULTS_START}\nlater\n${RESULTS_END}\n`,
    );
    writeFileSync(
      join(root, "docs", "evidence", "evidence-index.json"),
      JSON.stringify({ entries: [{ id: "t-passed", number: "5", runId: "r", file: "r/results.json", field: "a" }] }),
    );
    return root;
  }

  function run(argv: string[]): { code: number; out: string; err: string } {
    const out: string[] = [];
    const err: string[] = [];
    const code = main(argv, (s) => out.push(s), (s) => err.push(s));
    return { code, out: out.join("\n"), err: err.join("\n") };
  }

  it("tolerates a missing docs-src folder and still injects the homepage values", () => {
    const root = fixtureRoot();
    const r = run(["--root", root]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toMatch(/no docs sources at .*docs-src; docs pages and llms\.txt not built/);
    expect(existsSync(join(root, "site", "llms.txt"))).toBe(false);
    writeFileSync(join(root, "site", "index.html"), `<p>Tests: 4<!--@t-passed--></p>\n${RESULTS_START}\n${RESULTS_END}\n`);
    const bad = run(["--root", root]);
    expect(bad.code).toBe(1);
    expect(bad.err).toMatch(/@t-passed at line 1 prints "4" but the Evidence_Index number is "5"/);
  });

  it("writes the docs pages and llms.txt, then --check reports up to date", () => {
    const root = fixtureRoot();
    const src = join(root, "site", "docs-src");
    mkdirSync(src);
    for (const p of allPages()) writeFileSync(join(src, `${p.slug}.md`), p.markdown);
    const r = run(["--root", root, "--base-url", "https://twinport-preview.pages.dev/"]);
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    for (const p of DOC_PAGES) expect(existsSync(join(root, "site", "docs", p.slug, "index.html"))).toBe(true);
    const llms = readFileSync(join(root, "site", "llms.txt"), "utf-8");
    expect(llms).toContain("(https://twinport-preview.pages.dev/docs/safety/): Safety page summary.");
    expect(r.out).toContain("7 of 7 docs page(s) and llms.txt (8 file(s) written");
    expect(run(["--root", root, "--check", "--base-url", "https://twinport-preview.pages.dev"]).code).toBe(0);
    expect(run(["--root", root, "--check"]).code).toBe(1); // default base URL changes llms.txt
  });

  it("writes nothing when a docs page fails", () => {
    const root = fixtureRoot();
    const src = join(root, "site", "docs-src");
    mkdirSync(src);
    writeFileSync(join(src, "install.md"), "# Install\n");
    const r = run(["--root", root]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/install\.md has no front matter "summary:"/);

    expect(existsSync(join(root, "site", "docs"))).toBe(false);
  });

  it("rejects a bad --base-url", () => {
    const r = run(["--root", fixtureRoot(), "--base-url", "twinport.pages.dev"]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/--base-url must be an http\(s\) URL/);
  });
});
