import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { renderMarkdown } from "./lib/markdown.js";
import { DOC_PAGES } from "./site-build.js";
import { type Node, parseHtml } from "./site-check.js";

const REFERENCE_FILE = "design-reference/style-passages.md";
const SURFACES = [
  "docs/style-guide.md",
  "README.md",
  "site/index.html",
  ...DOC_PAGES.map(({ slug }) => `site/docs/${slug}/index.html`),
];
const INLINE = new Set(["a", "b", "code", "em", "i", "kbd", "s", "small", "span", "strong", "sub", "sup"]);
const HIDDEN = new Set(["script", "style", "svg", "template"]);
const MIN_WORDS = 8;

function visibleText(node: Node): string {
  if (node.kind === "comment") return "";
  if (node.kind === "text") return node.text;
  if (HIDDEN.has(node.tag) || node.attrs.has("hidden")) return "";
  const text = node.children.map(visibleText).join("");
  return INLINE.has(node.tag) ? text : ` ${text} `;
}

function wordRuns(html: string): Set<string> {
  const words = visibleText(parseHtml(html)).trim().toLowerCase().split(/\s+/);
  const runs = new Set<string>();
  for (let at = 0; at + MIN_WORDS <= words.length; at++) {
    runs.add(words.slice(at, at + MIN_WORDS).join(" "));
  }
  return runs;
}

function referenceRuns(raw: string): { passages: number; runs: Map<string, Set<string>> } {
  const sections = [...raw.matchAll(/^###\s+(\S+)[^\r\n]*\r?\n([\s\S]*?)(?=^#{1,3}\s|$(?![\s\S]))/gm)];
  if (sections.length === 0) throw new Error(`${REFERENCE_FILE} has no reference passages`);
  const runs = new Map<string, Set<string>>();
  for (const [, id, section] of sections) {
    const quote = [...section!.matchAll(/^> ?([^\r\n]*)/gm)].map((match) => match[1]).join("\n");
    if (!quote.trim()) throw new Error(`${REFERENCE_FILE} passage ${id} has no quoted text`);
    for (const run of wordRuns(renderMarkdown(quote).html)) {
      const ids = runs.get(run) ?? new Set<string>();
      ids.add(id!);
      runs.set(run, ids);
    }
  }
  return { passages: sections.length, runs };
}

function main(args: string[]): number {
  const usage = "usage: overlap-check [--root <dir>] [--write-evidence]";
  let root = ".";
  let writeEvidence = false;
  for (let at = 0; at < args.length; at++) {
    if (args[at] === "--root") {
      const value = args[++at];
      if (!value || value.startsWith("--")) throw new Error(usage);
      root = value;
    } else if (args[at] === "--write-evidence") {
      writeEvidence = true;
    } else {
      throw new Error(usage);
    }
  }

  const reference = referenceRuns(readFileSync(resolve(root, REFERENCE_FILE), "utf8"));
  const matches: { file: string; passage: string; runs: number }[] = [];
  for (const file of SURFACES) {
    const content = readFileSync(resolve(root, file), "utf8");
    const html = file.endsWith(".md") ? renderMarkdown(content).html : content;
    const perPassage = new Map<string, number>();
    for (const run of wordRuns(html)) {
      for (const id of reference.runs.get(run) ?? []) {
        perPassage.set(id, (perPassage.get(id) ?? 0) + 1);
      }
    }
    for (const [passage, runs] of perPassage) {
      matches.push({ file, passage, runs });
      console.log(`${file}: passage ${passage}, ${runs} matching ${MIN_WORDS}-word window(s)`);
    }
  }

  const checkedAt = new Date().toISOString();
  const matchingWindows = matches.reduce((sum, match) => sum + match.runs, 0);
  if (writeEvidence) {
    const path = resolve(root, "docs", "evidence", "site", `overlap-${checkedAt.slice(0, 10)}.json`);
    mkdirSync(dirname(path), { recursive: true });
    const evidence = { checkedAt, minimumWords: MIN_WORDS, reference: REFERENCE_FILE, passages: reference.passages, files: SURFACES, matchingWindows, matches };
    writeFileSync(path, JSON.stringify(evidence, null, 2) + "\n");
  }
  console.log(`overlap-check: ${SURFACES.length} files, ${reference.passages} passages, ${matchingWindows} matching ${MIN_WORDS}-word window(s)`);
  return matchingWindows === 0 ? 0 : 1;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  console.error(`overlap-check: ${(error as Error).message}`);
  process.exitCode = 2;
}
