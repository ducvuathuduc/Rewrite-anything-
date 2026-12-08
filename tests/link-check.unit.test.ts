import { describe, expect, it } from "vitest";
import {
  type FetchLike,
  type FetchResponseLike,
  checkExternalUrl,
  checkLinks,
  extractLinks,
  formatSummary,
  githubSlug,
  headingAnchors,
} from "../scripts/lib/link-check.js";

const ROOT = process.cwd();

function res(status: number, location?: string): FetchResponseLike {
  return { status, headers: { get: (n) => (n.toLowerCase() === "location" ? (location ?? null) : null) } };
}

/** Fake fetch driven by a table of `METHOD url` -> response; records every call. */
function fakeFetch(table: Record<string, FetchResponseLike>, calls: string[] = []): FetchLike {
  return async (url, init) => {
    calls.push(`${init.method} ${url}`);
    const hit = table[`${init.method} ${url}`] ?? table[`* ${url}`];
    if (!hit) throw new Error(`no route for ${init.method} ${url}`);
    return hit;
  };
}

describe("extractLinks", () => {
  it("finds inline links, images, nested badges, definitions and HTML attributes", () => {
    const md = [
      "<picture>",
      '  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/header-dark.svg">',
      '  <img src="docs/assets/header-light.svg" alt="Header">',
      "</picture>",
      "[![Tests](https://img.shields.io/badge/tests-1-blue)](#results)",
      "See [the docs](docs/a.md#part) and ![chart](docs/c.svg \"title\").",
      "[ref]: https://example.com/ref",
      '<a href="SECURITY.md">Security</a> <https://example.com/auto>',
    ].join("\n");
    expect(extractLinks(md)).toEqual([
      { line: 2, url: "docs/assets/header-dark.svg", kind: "srcset" },
      { line: 3, url: "docs/assets/header-light.svg", kind: "src" },
      { line: 5, url: "https://img.shields.io/badge/tests-1-blue", kind: "image" },
      { line: 5, url: "#results", kind: "link" },
      { line: 6, url: "docs/a.md#part", kind: "link" },
      { line: 6, url: "docs/c.svg", kind: "image" },
      { line: 7, url: "https://example.com/ref", kind: "definition" },
      { line: 8, url: "SECURITY.md", kind: "href" },
      { line: 8, url: "https://example.com/auto", kind: "autolink" },
    ]);
  });

  it("skips fenced code, inline code and HTML comments", () => {
    const md = [
      "```md",
      "[x](missing.md)",
      "```",
      "~~~",
      '<img src="nope.png">',
      "~~~",
      "Use `[y](missing2.md)` literally.",
      "<!-- [z](missing3.md)",
      "-->",
      "[ok](README.md)",
    ].join("\n");
    expect(extractLinks(md)).toEqual([{ line: 10, url: "README.md", kind: "link" }]);
  });

  it("splits srcset candidates and keeps parentheses inside destinations", () => {
    const md = '<img srcset="a.png 1x, b.png 2x">\n[w](https://en.wikipedia.org/wiki/Go_(language))';
    expect(extractLinks(md).map((l) => l.url)).toEqual([
      "a.png",
      "b.png",
      "https://en.wikipedia.org/wiki/Go_(language)",
    ]);
  });
});

describe("githubSlug and headingAnchors", () => {
  it("follows GitHub slug rules", () => {
    expect(githubSlug("Where the numbers stop")).toBe("where-the-numbers-stop");
    expect(githubSlug("Case 2: format() (live LLM)")).toBe("case-2-format-live-llm");
    expect(githubSlug("A/B results & cost")).toBe("ab-results--cost");
    expect(githubSlug("snake_case-name")).toBe("snake_case-name");
    expect(githubSlug("Kết quả")).toBe("kết-quả");
  });

  it("renders inline markdown, de-duplicates and collects explicit anchors", () => {
    const md = [
      "# Verifiable Migration Agent",
      "## The `demo` command",
      "## Results",
      "## Results",
      "Setext title",
      "---",
      '<a id="custom-anchor"></a>',
      "```",
      "## Not a heading",
      "```",
    ].join("\n");
    const anchors = headingAnchors(md);
    for (const a of ["verifiable-migration-agent", "the-demo-command", "results", "results-1", "setext-title", "custom-anchor"]) {
      expect(anchors.has(a)).toBe(true);
    }
    expect(anchors.has("not-a-heading")).toBe(false);
  });
});

describe("checkLinks (local)", () => {
  const tracked = ["README.md", "docs/a.md", "docs/assets/header-dark.svg", "SECURITY.md"];

  it("accepts tracked files, heading anchors and mailto; reports the rest with path and line", async () => {
    const files: Record<string, string> = {
      "README.md": [
        "# Title",
        "## Results",
        "[a](docs/a.md?plain=1#x) [b](#results) [c](mailto:owner@example.com)",
        '<img src="docs/assets/header-dark.svg" alt="h"> [dir](docs/)',
        "[missing](docs/new.md) [bad anchor](#nope) [up](../outside.md)",
        "[js](javascript:alert(1)) [abs](/SECURITY.md)",
      ].join("\n"),
      "docs/a.md": "[back](../README.md#results) [self](./a.md) [lost](img/x.png)",
    };
    const result = await checkLinks(["README.md", "docs/a.md"], {
      root: ROOT,
      trackedFiles: tracked,
      readFile: (abs) => {
        const rel = abs.slice(ROOT.length + 1).replace(/\\/g, "/");
        return files[rel] ?? "";
      },
      fetch: () => Promise.reject(new Error("no network in tests")),
    });
    expect(result.problems).toEqual([
      { path: "README.md", line: 5, link: "docs/new.md", reason: "docs/new.md is not tracked by git" },
      { path: "README.md", line: 5, link: "#nope", reason: "no heading or anchor with this slug" },
      { path: "README.md", line: 5, link: "../outside.md", reason: "resolves outside the repository" },
      { path: "README.md", line: 6, link: "javascript:alert(1)", reason: "unsupported scheme javascript:" },
      { path: "docs/a.md", line: 1, link: "img/x.png", reason: "docs/img/x.png is not tracked by git" },
    ]);
    expect(result.files).toBe(2);
    expect(result.checked).toBe(13);
    expect(result.skippedExternal).toBe(0);
  });

  it("offline mode skips external URLs without fetching and says so in the summary", async () => {
    const calls: string[] = [];
    const result = await checkLinks(["README.md"], {
      root: ROOT,
      trackedFiles: ["README.md"],
      offline: true,
      readFile: () => "[x](https://example.com) ![y](https://img.shields.io/a) [r](README.md)",
      fetch: fakeFetch({}, calls),
    });
    expect(calls).toEqual([]);
    expect(result.problems).toEqual([]);
    expect(result.checked).toBe(1);
    expect(result.skippedExternal).toBe(2);
    expect(formatSummary(result)).toBe(
      "link check: 1 file(s), 1 link(s) checked, 0 problem(s); offline: 2 external link(s) not checked",
    );
  });

  it("fetches each external URL once and reports every occurrence", async () => {
    const calls: string[] = [];
    const result = await checkLinks(["README.md"], {
      root: ROOT,
      trackedFiles: ["README.md"],
      readFile: () => "[a](https://ok.example/) [b](https://gone.example/)\n[c](https://gone.example/)",
      fetch: fakeFetch({ "HEAD https://ok.example/": res(200), "* https://gone.example/": res(404) }, calls),
    });
    expect(calls.filter((c) => c.endsWith("gone.example/"))).toEqual(["HEAD https://gone.example/"]);
    expect(result.problems).toEqual([
      { path: "README.md", line: 1, link: "https://gone.example/", reason: "HTTP 404" },
      { path: "README.md", line: 2, link: "https://gone.example/", reason: "HTTP 404" },
    ]);
    expect(result.checked).toBe(3);
  });
});

describe("checkExternalUrl", () => {
  it("follows up to 5 redirects to a final 200", async () => {
    const table: Record<string, FetchResponseLike> = {};
    for (let i = 0; i < 5; i++) table[`HEAD https://r.example/${i}`] = res(301, `/${i + 1}`);
    table["HEAD https://r.example/5"] = res(200);
    expect(await checkExternalUrl("https://r.example/0", { fetch: fakeFetch(table) })).toBeNull();
  });

  it("fails on the 6th redirect", async () => {
    const table: Record<string, FetchResponseLike> = {};
    for (let i = 0; i < 6; i++) table[`HEAD https://r.example/${i}`] = res(302, `https://r.example/${i + 1}`);
    table["HEAD https://r.example/6"] = res(200);
    expect(await checkExternalUrl("https://r.example/0", { fetch: fakeFetch(table) })).toBe("more than 5 redirects");
  });

  it("falls back to GET on 405 and fails a non-200 final status", async () => {
    const calls: string[] = [];
    const fetch = fakeFetch(
      {
        "HEAD https://h.example/": res(405),
        "GET https://h.example/": res(200),
        "HEAD https://s.example/": res(204),
      },
      calls,
    );
    expect(await checkExternalUrl("https://h.example/", { fetch })).toBeNull();
    expect(calls).toEqual(["HEAD https://h.example/", "GET https://h.example/"]);
    expect(await checkExternalUrl("https://s.example/", { fetch })).toBe("HTTP 204");
  });

  it("reports a timeout when the response does not arrive in time", async () => {
    const never: FetchLike = () => new Promise(() => undefined);
    expect(await checkExternalUrl("https://slow.example/", { fetch: never, timeoutMs: 20 })).toBe(
      "timed out after 0.02 s",
    );
  });

  it("reports network errors", async () => {
    const fail: FetchLike = () => Promise.reject(new Error("getaddrinfo ENOTFOUND"));
    expect(await checkExternalUrl("https://x.invalid/", { fetch: fail })).toBe("network error: getaddrinfo ENOTFOUND");
  });
});
