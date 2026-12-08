import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CRITERION, HOMEPAGE, RESTRICTED_CLAIMS, findNumbers, scanFile, type ScanContext } from "../scripts/lib/claims.js";
import { runClaimCheck } from "../scripts/claim-check.js";

const ctx = (over: Partial<ScanContext> = {}): ScanContext => ({
  bannedWords: ["robust", "cutting-edge", "state-of-the-art"],
  evidenceIds: new Set(["t-pass", "t-total"]),
  allowlist: [],
  ...over,
});

const criteria = (path: string, src: string, c = ctx()): string[] => scanFile(path, src, c).problems.map((p) => `${p.line}:${p.criterion}:${p.match}`);

describe("restricted claims and banned words", () => {
  it("flags whole words and phrases case-insensitively, with line numbers", () => {
    const src = ["# Title", "", "The Best tool.", "It is bestow and rebest.", "Zero", "bugs here. Robust too."].join("\n");
    expect(criteria("README.md", src)).toEqual([`3:${CRITERION.claim}:Best`, `5:${CRITERION.claim}:Zero\nbugs`, `6:${CRITERION.banned}:Robust`]);
  });

  it("reports a phrase on both lists once, as a restricted claim", () => {
    expect(criteria("README.md", "A state-of-the-art port.")).toEqual([`1:${CRITERION.claim}:state-of-the-art`]);
  });

  it("matches #1, 100% and SOTA as whole tokens only", () => {
    expect(criteria("README.md", "We are #1. Not #12. SOTA, not SOTAs. 100% sure, 1100% no.").map((s) => s.split(":").pop())).toEqual(["#1", "SOTA", "100%"]);
  });

  it("reads HTML visible text, alt, title, aria-label and meta description, not scripts, styles or comments", () => {
    const html = [
      "<html><head><title>Perfect ports</title>",
      '<meta name="description" content="A guaranteed result">',
      "<style>.best{}</style><script>const best = 1;</script></head>",
      '<body><!-- best --><img src="a.png" alt="the best run"><a href="/best" aria-label="never fails">x</a>',
      "<p>Plain &amp; honest.</p></body></html>",
    ].join("\n");
    expect(criteria("site/docs/a/index.html", html).map((s) => s.split(":").slice(0, 1).concat(s.split(":").pop()!).join(":"))).toEqual([
      "1:Perfect",
      "2:guaranteed",
      "4:best",
      "4:never fails",
    ]);
  });

  it("reads markdown link text but not link URLs", () => {
    expect(criteria("README.md", "See [the docs](https://x.dev/best-practices).")).toEqual([]);
  });

  it("reads cast output and typed input as one stream, and JSON string values", () => {
    const cast = ['{"version":2,"width":80,"height":10,"title":"demo"}', '[0,"i","be"]', '[0.1,"i","st"]', '[0.2,"o","\\u001b[32mok\\u001b[0m\\r\\n"]'].join("\n");
    expect(criteria("docs/demo-recording/x.cast", cast)).toEqual([`2:${CRITERION.claim}:best`]);
    const json = ['{', '  "best": "a key is not text",', '  "steps": [{"say": "A perfect run"}]', '}'].join("\n");
    expect(criteria("demo/scenario.json", json)).toEqual([`3:${CRITERION.claim}:perfect`]);
  });
});

describe("measured-fraction exception (criterion 8)", () => {
  it("accepts 100% beside an anchored n/n in the same sentence", () => {
    const r = scanFile("README.md", "Tests: 5<!--@t-pass-->/5<!--@t-total--> pass, 100%.", ctx());
    expect(r.problems).toEqual([]);
    expect(r.accepted.map((a) => a.how)).toEqual(["measured-fraction"]);
  });

  it("accepts it in the same table cell", () => {
    expect(criteria("README.md", "| fn | 20/20<!--@t-pass--> (100%) |")).toEqual([]);
  });

  it("rejects 100% without an anchor, with an unknown anchor, with unequal parts or in another sentence", () => {
    for (const src of ["100% of 5/5 pass.", "100% of 5<!--@nope-->/5 pass.", "100% of 4<!--@t-pass-->/5 pass.", "5<!--@t-pass-->/5 pass. Then 100%."]) {
      expect(criteria("README.md", src)).toEqual([`1:${CRITERION.fraction}:100%`]);
    }
  });
});

describe("claim allowlist (criterion 10)", () => {
  const entry = { file: "README.md", sentence: "RepoTransBench reports 32.8% as the best success (source).", reason: "third-party result" };

  it("accepts a restricted claim only in the named file and exact sentence", () => {
    const src = "Intro.\nRepoTransBench reports 32.8% as the\nbest success ([source](https://example.org)).";
    const r = scanFile("README.md", src, ctx({ allowlist: [entry] }));
    expect(r.problems).toEqual([]);
    expect(r.accepted.map((a) => a.how)).toEqual(["allowlist"]);
    expect(r.usedEntries).toEqual([0]);
    expect(scanFile("site/docs/x/index.html", "<p>RepoTransBench reports 32.8% as the best success (source).</p>", ctx({ allowlist: [entry] })).problems).toHaveLength(1);
    expect(scanFile("README.md", "RepoTransBench reports the best success.", ctx({ allowlist: [entry] })).problems).toHaveLength(1);
  });

  it("never accepts an entry on the Homepage", () => {
    const home = { ...entry, file: "site/index.html" };
    expect(scanFile("site/index.html", `<p>${entry.sentence}</p>`, ctx({ allowlist: [home] })).problems.map((p) => p.criterion)).toEqual([
      CRITERION.claim,
      CRITERION.number,
    ]);
  });

  it("never accepts a banned word", () => {
    const e = { file: "README.md", sentence: "A robust port.", reason: "x" };
    expect(criteria("README.md", "A robust port.", ctx({ allowlist: [e] }))).toEqual([`1:${CRITERION.banned}:robust`]);
  });
});

describe("Homepage numbers (criterion 11)", () => {
  const nums = (html: string): string[] => scanFile("site/index.html", html, ctx()).problems.map((p) => p.match);

  it("fails unanchored counts, durations and percentages, and passes anchored ones", () => {
    const html = '<p>Took 11.6 s and 3 calls; 40% cached; $0.12 spent. Tests 5<!--@t-pass-->/5<!--@t-total-->, <span data-ev="t-pass">5</span><!--@t-pass--> passed.</p>';
    expect(nums(html)).toEqual(["11.6 s", "3", "40%", "$0.12"]);
  });

  it("fails an anchor with no Evidence_Index entry", () => {
    expect(nums("<p>Ran 7<!--@missing--> times.</p>")).toEqual(["7"]);
  });

  it("ignores dates, versions, identifiers, URLs and code", () => {
    const html = [
      "<p>Read 08/12/2026 and 2026-12-08, on December 8, 2026. © 2026.</p>",
      "<p>Node 22.19 with SDK 1.32.2 and v5. Uses SHA-256, step-5, run-mx3k-d594f5, 1x speed.</p>",
      "<p>See https://example.org/run/12 now.</p>",
      "<pre>for i in 1 2 3</pre><p><code>--max 3</code></p>",
    ].join("\n");
    expect(nums(html)).toEqual([]);
  });

  it("checks numbers only on the Homepage", () => {
    expect(scanFile("README.md", "Took 3 calls.", ctx()).problems).toEqual([]);
    expect(findNumbers("Took 3 calls.").map((n) => n.text)).toEqual(["3"]);
  });
});

describe("runClaimCheck", () => {
  function repo(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), "claim-check-"));
    for (const [p, body] of Object.entries(files)) {
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), body);
    }
    return root;
  }

  it("scans the default set, counts accepted matches and lists failures", () => {
    const root = repo({
      "docs/banned-words.txt": "robust\n",
      "docs/claim-allowlist.json": '{"entries":[{"file":"README.md","sentence":"We make no best claim.","reason":"negated honesty statement"}]}',
      "docs/evidence/evidence-index.json": '{"entries":[{"id":"t-pass","number":"5","runId":"r","file":"r/x.json","field":"a"}]}',
      "README.md": "## Honesty\n\nWe make no best claim.\n\n5<!--@t-pass-->/5 is 100%.\n",
      "site/index.html": "<h1>A robust tool</h1>",
      "site/docs/a/index.html": "<p>Fine.</p>",
      "site/llms.txt": "# Twinport\n",
      "docs/demo-recording/a.cast": '{"version":2}\n[0,"o","ok"]\n',
      "notes.md": "best",
    });
    const r = runClaimCheck({ root });
    expect(r.files).toEqual(["README.md", "site/docs/a/index.html", "site/index.html", "site/llms.txt", "docs/demo-recording/a.cast"]);
    expect(r.accepted.map((a) => a.how).sort()).toEqual(["allowlist", "measured-fraction"]);
    expect(r.problems.map((p) => `${p.path}:${p.line}:${p.match}`)).toEqual(["site/index.html:1:robust"]);
    expect(r.unusedEntries).toEqual([]);
  });

  it("scans only --file paths when given, and fails a Homepage allowlist entry", () => {
    const root = repo({
      "docs/banned-words.txt": "",
      "docs/claim-allowlist.json": '{"entries":[{"file":"site/index.html","sentence":"Best.","reason":"x"}]}',
      "README.md": "best",
      "notes.md": "fine",
    });
    const r = runClaimCheck({ root, files: ["notes.md"] });
    expect(r.files).toEqual(["notes.md"]);
    expect(r.problems.map((p) => p.criterion)).toEqual([CRITERION.homepageAllowlist]);
  });

  it("rejects a malformed allowlist", () => {
    const root = repo({ "docs/banned-words.txt": "", "docs/claim-allowlist.json": '{"entries":[{"file":"README.md"}]}', "README.md": "" });
    expect(() => runClaimCheck({ root })).toThrow(/sentence must be a non-empty string/);
  });
});

describe("Requirement 22 examples (task 28.3)", () => {
  // The Restricted_Claim list from the requirements glossary, in glossary order.
  const GLOSSARY = [
    "SOTA",
    "state of the art",
    "state-of-the-art",
    "best",
    "#1",
    "zero bugs",
    "bug-free",
    "no bugs",
    "100%",
    "guaranteed",
    "guarantee",
    "never fails",
    "always correct",
    "perfect",
  ];

  it("uses exactly the glossary Restricted_Claim list", () => {
    expect([...RESTRICTED_CLAIMS]).toEqual(GLOSSARY);
  });

  it.each(GLOSSARY)("rejects the Restricted_Claim %j in the README, in any case", (claim) => {
    const want = claim === "100%" ? CRITERION.fraction : CRITERION.claim;
    for (const text of [claim, claim.toUpperCase()]) {
      expect(criteria("README.md", `Our port is ${text} today.`)).toEqual([`1:${want}:${text}`]);
    }
  });

  it('accepts "20/20 (100%)" in a sentence when the count has an evidence anchor', () => {
    const r = scanFile("README.md", "Parity held on 20/20<!--@t-pass--> (100%) Cases.", ctx());
    expect(r.problems).toEqual([]);
    expect(r.accepted.map((a) => `${a.match}:${a.how}`)).toEqual(["100%:measured-fraction"]);
  });

  it('rejects a bare "100%"', () => {
    expect(criteria("README.md", "We pass 100% of the Cases.")).toEqual([`1:${CRITERION.fraction}:100%`]);
  });

  it("accepts an allowlisted README sentence and rejects the same sentence on the Homepage", () => {
    const sentence = "We make no best claim.";
    const allow = ctx({ allowlist: [{ file: "README.md", sentence, reason: "negated honesty statement" }] });
    const readme = scanFile("README.md", `## Honesty\n\n${sentence}\n`, allow);
    expect(readme.problems).toEqual([]);
    expect(readme.accepted.map((a) => `${a.match}:${a.how}`)).toEqual(["best:allowlist"]);
    const home = scanFile(HOMEPAGE, `<p>${sentence}</p>`, allow);
    expect(home.accepted).toEqual([]);
    expect(home.problems.map((p) => `${p.criterion}:${p.match}`)).toEqual([`${CRITERION.claim}:best`]);
  });
});
