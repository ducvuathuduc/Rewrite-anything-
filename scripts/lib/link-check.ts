/**
 * README link check (Requirements 10.13, 12.8, 12.9, 12.10).
 *
 * A link is accepted when it is one of:
 *   - a relative link or image path that resolves to a file tracked by git
 *     (`git ls-files`). Untracked new files FAIL until they are `git add`ed:
 *     the submission commit only contains tracked files, so that is what a
 *     judge can open. Tests inject `trackedFiles` instead of calling git;
 *   - an in-page anchor (`#x`) that matches a heading slug of the same file
 *     (GitHub slug rules) or an explicit `<a id="x">` / `<a name="x">`;
 *   - an external http(s) URL whose final response is HTTP 200, reached within
 *     10 s in total and after at most 5 redirects (redirects followed by hand
 *     with `redirect: "manual"`; HEAD first, GET on 403/405/501);
 *   - a `mailto:` link (accepted without network).
 * Everything else is a problem. With `offline: true` external URLs are not
 * fetched; they are counted in `skippedExternal` and the summary says so.
 *
 * Extracted: inline links and images `[t](u)` / `![a](u)` (badges nested as
 * `[![a](img)](link)` included), reference definitions `[id]: u`, autolinks
 * `<https://...>`, and HTML `href`, `src` and `srcset` attributes (the README
 * header uses `<picture><source srcset>` + `<img src>`). Fenced code blocks,
 * inline code spans and HTML comments are skipped.
 *
 * Paths are repository-relative with forward slashes, matching `git ls-files`.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { dirname, isAbsolute, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export type LinkKind = "link" | "image" | "definition" | "autolink" | "href" | "src" | "srcset";

export interface ExtractedLink {
  line: number; // 1-based
  url: string; // destination as written (trimmed, angle brackets removed)
  kind: LinkKind;
}

export interface LinkProblem {
  path: string; // repository-relative, forward slashes
  line: number;
  link: string;
  reason: string;
}

export interface LinkCheckResult {
  problems: LinkProblem[];
  files: number; // markdown files scanned
  checked: number; // link occurrences checked (local, anchor, mailto, and external when online)
  skippedExternal: number; // external link occurrences not fetched because of `offline`
  offline: boolean;
}

/** Minimal response shape the checker needs; Node's global `fetch` satisfies it. */
export interface FetchResponseLike {
  status: number;
  headers: { get(name: string): string | null };
  body?: { cancel(): Promise<void> } | null;
}

export type FetchLike = (
  url: string,
  init: { method: "HEAD" | "GET"; redirect: "manual"; signal: AbortSignal; headers: Record<string, string> },
) => Promise<FetchResponseLike>;

export interface LinkCheckOptions {
  /** Repository root; `files` and link paths are resolved against it. Default: process.cwd(). */
  root?: string;
  /** Repository-relative tracked paths (forward slashes). Default: `git ls-files -z` in `root`. */
  trackedFiles?: Iterable<string>;
  /** Skip external URLs and count them in `skippedExternal`. */
  offline?: boolean;
  /** Injected for tests. Default: global fetch. */
  fetch?: FetchLike;
  /** Total time allowed per external URL, redirects included. Default 10 000 ms. */
  timeoutMs?: number;
  /** Default 5. */
  maxRedirects?: number;
  /** Parallel external checks. Default 4. */
  concurrency?: number;
  /** Injected for tests. Receives an absolute path. Default: readFileSync utf8. */
  readFile?: (absPath: string) => string;
}

export const DEFAULT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_REDIRECTS = 5;
export const DEFAULT_CONCURRENCY = 4;

const FALLBACK_TO_GET = new Set([403, 405, 501]);
const REDIRECT_STATUS = new Set([301, 302, 303, 307, 308]);

// ---------------------------------------------------------------------------
// Markdown preprocessing

/**
 * Lines of `md` with fenced code blocks blanked, HTML comments blanked and
 * (unless `keepCodeSpans`) inline code spans replaced by spaces. Line count
 * and numbering are kept.
 */
export function proseLines(md: string, keepCodeSpans = false): string[] {
  const body = md.charCodeAt(0) === 0xfeff ? md.slice(1) : md;
  // HTML comments, possibly spanning lines: keep the newlines.
  const noComments = body.replace(/<!--[\s\S]*?-->/g, (m) => m.replace(/[^\n]/g, " "));
  const lines = noComments.split(/\r?\n/);
  const out: string[] = [];
  let fence: { char: string; len: number } | undefined;
  for (const line of lines) {
    const m = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (m && m[1][0] === fence.char && m[1].length >= fence.len && m[2].trim() === "") fence = undefined;
      out.push("");
      continue;
    }
    if (m && !(m[1][0] === "`" && m[2].includes("`"))) {
      fence = { char: m[1][0], len: m[1].length };
      out.push("");
      continue;
    }
    out.push(keepCodeSpans ? line : stripCodeSpans(line));
  }
  return out;
}

function stripCodeSpans(line: string): string {
  return line.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/g, (m) => " ".repeat(m.length));
}

// ---------------------------------------------------------------------------
// Link extraction

/** Every link destination in `md`, in line order, outside code and comments. */
export function extractLinks(md: string): ExtractedLink[] {
  const found: Array<ExtractedLink & { col: number }> = [];
  proseLines(md).forEach((text, i) => {
    const line = i + 1;

    const def = /^ {0,3}\[([^\]]+)\]:\s*(<[^>]*>|\S+)/.exec(text);
    if (def) {
      found.push({ line, url: unbracket(def[2]), kind: "definition", col: def.index });
      return;
    }

    // Inline links and images: every "](" opens a destination.
    for (let at = text.indexOf("]("); at !== -1; at = text.indexOf("](", at + 2)) {
      const dest = parseDestination(text, at + 2);
      if (dest === undefined) continue;
      const open = matchingOpenBracket(text, at);
      const kind: LinkKind = open > 0 && text[open - 1] === "!" ? "image" : "link";
      found.push({ line, url: dest, kind, col: at });
    }

    for (const m of text.matchAll(/<((?:https?|mailto):[^<>\s]+)>/gi)) {
      found.push({ line, url: m[1], kind: "autolink", col: m.index ?? 0 });
    }

    for (const m of text.matchAll(/(?<=[\s<])(href|src|srcset)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) {
      const attr = m[1].toLowerCase() as "href" | "src" | "srcset";
      const value = (m[2] ?? m[3] ?? m[4] ?? "").trim();
      const col = m.index ?? 0;
      if (attr === "srcset") {
        for (const candidate of value.split(",")) {
          const url = candidate.trim().split(/\s+/)[0];
          if (url) found.push({ line, url, kind: "srcset", col });
        }
      } else {
        found.push({ line, url: value, kind: attr, col });
      }
    }
  });
  found.sort((a, b) => a.line - b.line || a.col - b.col);
  return found.map(({ line, url, kind }) => ({ line, url, kind }));
}

function unbracket(s: string): string {
  return s.startsWith("<") && s.endsWith(">") ? s.slice(1, -1).trim() : s.trim();
}

/** Destination starting at `from` (just after "]("), or undefined if not a link. */
function parseDestination(text: string, from: number): string | undefined {
  let i = from;
  while (text[i] === " " || text[i] === "\t") i++;
  if (text[i] === "<") {
    const close = text.indexOf(">", i);
    if (close === -1) return undefined;
    return text.slice(i + 1, close).trim();
  }
  let depth = 0;
  const start = i;
  for (; i < text.length; i++) {
    const c = text[i];
    if (c === "\\") {
      i++;
      continue;
    }
    if (c === " " || c === "\t") break;
    if (c === "(") depth++;
    else if (c === ")") {
      if (depth === 0) break;
      depth--;
    }
  }
  const url = text.slice(start, i);
  return url === "" ? undefined : url;
}

function matchingOpenBracket(text: string, closeAt: number): number {
  let depth = 0;
  for (let i = closeAt; i >= 0; i--) {
    if (text[i] === "]") depth++;
    else if (text[i] === "[") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

// ---------------------------------------------------------------------------
// Heading anchors

/**
 * GitHub heading slug (github-slugger rules) for already-rendered heading
 * text: lowercase, drop every character that is not a letter, mark, number,
 * connector (underscore), space or hyphen, then each space becomes a hyphen.
 * De-duplication (-1, -2) is done by `headingAnchors`.
 */
export function githubSlug(heading: string): string {
  return heading
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, "")
    .replace(/ /g, "-");
}

/** Plain text GitHub renders for inline heading markdown (code span content kept literally). */
function headingText(raw: string): string {
  const parts = raw.split(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)/);
  // split with two capture groups: [text, ticks, code, text, ticks, code, ..., text]
  let out = "";
  for (let i = 0; i < parts.length; i += 3) {
    out += inlineText(parts[i]);
    if (i + 2 < parts.length) out += parts[i + 2];
  }
  return out.trim();
}

function inlineText(s: string): string {
  return s
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]*)\]\[[^\]]*\]/g, "$1")
    .replace(/<[^>]+>/g, "")
    .replace(/(\*\*|__|~~)(.+?)\1/g, "$2")
    .replace(/(^|[^\p{L}\p{N}])[*_](.+?)[*_](?=[^\p{L}\p{N}]|$)/gu, "$1$2");
}

/**
 * Every anchor a GitHub-rendered `md` exposes: de-duplicated heading slugs
 * (`x`, `x-1`, `x-2`, ...) plus explicit `<a id>` / `<a name>` anchors.
 * Headings are ATX (`# ..`) and setext (`===` / `---` underline).
 */
export function headingAnchors(md: string): Set<string> {
  const lines = proseLines(md, true); // heading text keeps its code spans
  const htmlLines = proseLines(md); // explicit anchors only outside code spans
  const anchors = new Set<string>();
  const occurrences = new Map<string, number>();
  const add = (text: string): void => {
    const original = githubSlug(headingText(text));
    let slug = original;
    while (occurrences.has(slug)) {
      const n = (occurrences.get(original) ?? 0) + 1;
      occurrences.set(original, n);
      slug = `${original}-${n}`;
    }
    occurrences.set(slug, 0);
    anchors.add(slug);
  };

  lines.forEach((line, i) => {
    const atx = /^ {0,3}#{1,6}(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/.exec(line);
    if (atx) {
      add(atx[1] ?? "");
    } else if (i > 0 && /^ {0,3}(=+|-+)[ \t]*$/.test(line)) {
      const prev = lines[i - 1];
      if (prev.trim() !== "" && !/^ {0,3}([#>|<]|[-*+] |\d+[.)] )/.test(prev) && !/^ {0,3}(=+|-+)[ \t]*$/.test(prev)) {
        add(prev.trim());
      }
    }
    for (const m of htmlLines[i].matchAll(/<a\s[^>]*?\b(?:id|name)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
      const id = m[1] ?? m[2] ?? "";
      if (id !== "") anchors.add(id);
    }
  });
  return anchors;
}

// ---------------------------------------------------------------------------
// Classification and local checks

type LinkClass =
  | { type: "anchor"; fragment: string }
  | { type: "relative"; path: string }
  | { type: "external"; url: string }
  | { type: "mailto" }
  | { type: "invalid"; reason: string };

export function classifyLink(url: string): LinkClass {
  const u = url.trim();
  if (u === "") return { type: "invalid", reason: "empty link" };
  if (u.startsWith("#")) return { type: "anchor", fragment: u.slice(1) };
  if (u.startsWith("//")) return { type: "external", url: `https:${u}` };
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(u);
  if (scheme) {
    const s = scheme[1].toLowerCase();
    if (s === "http" || s === "https") return { type: "external", url: u };
    if (s === "mailto") return { type: "mailto" };
    // A Windows drive path ("C:\...", "C:/...") is a local absolute path, never valid in a README.
    if (/^[a-z]:[\\/]/i.test(u)) return { type: "invalid", reason: "absolute local path" };
    return { type: "invalid", reason: `unsupported scheme ${s}:` };
  }
  return { type: "relative", path: u };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/** Repository-relative forward-slash path for a relative link, or a problem reason. */
export function resolveRelative(
  link: string,
  fromFile: string,
  root: string,
): { path: string } | { reason: string } {
  const bare = safeDecode(link.split("#")[0].split("?")[0]);
  if (bare === "") return { reason: "empty path" };
  const rootAbs = resolve(root);
  const abs = bare.startsWith("/")
    ? resolve(rootAbs, `.${bare}`)
    : resolve(dirname(resolve(rootAbs, fromFile)), bare);
  const rel = relative(rootAbs, abs);
  if (rel === "") return { path: "" };
  if (rel.startsWith("..") || isAbsolute(rel)) return { reason: "resolves outside the repository" };
  return { path: rel.split(sep).join("/") };
}

/** `git ls-files -z` in `root`, as forward-slash repository-relative paths. */
export function gitTrackedFiles(root: string = process.cwd()): Set<string> {
  const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  return new Set(out.split("\0").filter((p) => p !== ""));
}

function isTracked(path: string, tracked: Set<string>, trackedList: string[]): boolean {
  const p = path.replace(/\/+$/, "");
  if (p === "") return true; // the repository root itself
  if (tracked.has(p)) return true;
  // A directory link resolves when it contains at least one tracked file.
  const prefix = `${p}/`;
  return trackedList.some((t) => t.startsWith(prefix));
}

// ---------------------------------------------------------------------------
// External URLs

/**
 * null when `url` ends at HTTP 200 within `timeoutMs` after at most
 * `maxRedirects` redirects; otherwise the reason it failed.
 */
export async function checkExternalUrl(
  url: string,
  opts: { fetch?: FetchLike; timeoutMs?: number; maxRedirects?: number } = {},
): Promise<string | null> {
  const doFetch: FetchLike = opts.fetch ?? (globalThis.fetch as unknown as FetchLike);
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxRedirects = opts.maxRedirects ?? DEFAULT_MAX_REDIRECTS;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<string>((done) => {
    timer = setTimeout(() => {
      controller.abort();
      done(`timed out after ${timeoutMs / 1000} s`);
    }, timeoutMs);
  });

  const headers = { "user-agent": "inferathon-migration-agent-link-check" };
  const request = async (target: string, method: "HEAD" | "GET"): Promise<FetchResponseLike> => {
    const res = await doFetch(target, { method, redirect: "manual", signal: controller.signal, headers });
    await res.body?.cancel().catch(() => undefined);
    return res;
  };

  const chain = async (): Promise<string | null> => {
    let current = url;
    for (let redirects = 0; ; redirects++) {
      let res = await request(current, "HEAD");
      if (FALLBACK_TO_GET.has(res.status)) res = await request(current, "GET");
      if (REDIRECT_STATUS.has(res.status)) {
        const location = res.headers.get("location");
        if (!location) return `HTTP ${res.status} without Location header`;
        if (redirects + 1 > maxRedirects) return `more than ${maxRedirects} redirects`;
        current = new URL(location, current).toString();
        continue;
      }
      if (res.status === 200) return null;
      return redirects > 0 ? `HTTP ${res.status} after ${redirects} redirect(s) at ${current}` : `HTTP ${res.status}`;
    }
  };

  try {
    return await Promise.race([
      chain().catch((err: unknown) =>
        controller.signal.aborted ? `timed out after ${timeoutMs / 1000} s` : `network error: ${errorMessage(err)}`,
      ),
      timedOut,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) {
    const cause = (err as Error & { cause?: unknown }).cause;
    return cause instanceof Error ? `${err.message} (${cause.message})` : err.message;
  }
  return String(err);
}

async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i]);
    }
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, worker));
  return results;
}

// ---------------------------------------------------------------------------
// Main entry

/**
 * Check every link in `files` (repository-relative or absolute markdown paths).
 * Problems are ordered by file (input order), then line.
 */
export async function checkLinks(files: readonly string[], opts: LinkCheckOptions = {}): Promise<LinkCheckResult> {
  const root = resolve(opts.root ?? process.cwd());
  const read = opts.readFile ?? ((p: string) => readFileSync(p, "utf8"));
  const tracked = new Set([...(opts.trackedFiles ?? gitTrackedFiles(root))].map((p) => p.replace(/\\/g, "/")));
  const trackedList = [...tracked];

  const problems: LinkProblem[] = [];
  const external: Array<{ path: string; line: number; link: string; url: string }> = [];
  let checked = 0;
  let skippedExternal = 0;

  for (const file of files) {
    const abs = resolve(root, file);
    const relPath = relative(root, abs).split(sep).join("/");
    const md = read(abs);
    const anchors = headingAnchors(md);

    for (const { line, url } of extractLinks(md)) {
      const cls = classifyLink(url);
      const problem = (reason: string): void => {
        problems.push({ path: relPath, line, link: url, reason });
      };
      switch (cls.type) {
        case "invalid":
          checked++;
          problem(cls.reason);
          break;
        case "mailto":
          checked++;
          break;
        case "anchor": {
          checked++;
          const frag = safeDecode(cls.fragment);
          if (frag !== "" && !anchors.has(frag) && !anchors.has(frag.toLowerCase())) {
            problem("no heading or anchor with this slug");
          }
          break;
        }
        case "relative": {
          checked++;
          const r = resolveRelative(cls.path, relPath, root);
          if ("reason" in r) problem(r.reason);
          else if (!isTracked(r.path, tracked, trackedList)) problem(`${r.path} is not tracked by git`);
          break;
        }
        case "external":
          if (opts.offline) skippedExternal++;
          else {
            checked++;
            external.push({ path: relPath, line, link: url, url: cls.url });
          }
          break;
      }
    }
  }

  if (external.length > 0) {
    const unique = [...new Set(external.map((e) => e.url))];
    const reasons = await mapLimited(unique, opts.concurrency ?? DEFAULT_CONCURRENCY, (u) =>
      checkExternalUrl(u, { fetch: opts.fetch, timeoutMs: opts.timeoutMs, maxRedirects: opts.maxRedirects }),
    );
    const byUrl = new Map(unique.map((u, i) => [u, reasons[i]]));
    for (const e of external) {
      const reason = byUrl.get(e.url);
      if (reason) problems.push({ path: e.path, line: e.line, link: e.link, reason });
    }
  }

  const order = new Map(files.map((f, i) => [relative(root, resolve(root, f)).split(sep).join("/"), i]));
  problems.sort((a, b) => (order.get(a.path) ?? 0) - (order.get(b.path) ?? 0) || a.line - b.line);
  return { problems, files: files.length, checked, skippedExternal, offline: opts.offline === true };
}

/** `<path>:<line>: <link> (<reason>)`, one problem per line (Requirement 12.8). */
export function formatProblem(p: LinkProblem): string {
  return `${p.path}:${p.line}: ${p.link} (${p.reason})`;
}

/** Summary line with file and link counts (Requirement 12.9) and the offline skip count. */
export function formatSummary(r: LinkCheckResult): string {
  const base = `link check: ${r.files} file(s), ${r.checked} link(s) checked, ${r.problems.length} problem(s)`;
  return r.offline ? `${base}; offline: ${r.skippedExternal} external link(s) not checked` : base;
}

// ---------------------------------------------------------------------------
// Direct invocation: node dist-scripts/scripts/lib/link-check.js [--offline] [file.md ...]

function invokedDirectly(): boolean {
  if (!process.argv[1]) return false;
  const self = fileURLToPath(import.meta.url);
  const arg = resolve(process.argv[1]);
  return process.platform === "win32" ? self.toLowerCase() === arg.toLowerCase() : self === arg;
}

export async function main(argv: readonly string[] = process.argv.slice(2)): Promise<number> {
  const offline = argv.includes("--offline");
  const files = argv.filter((a) => a !== "--offline");
  const result = await checkLinks(files.length > 0 ? files : ["README.md"], { offline });
  for (const p of result.problems) console.log(formatProblem(p));
  console.log(formatSummary(result));
  return result.problems.length > 0 ? 1 : 0;
}

if (invokedDirectly()) {
  main().then(
    (code) => process.exit(code),
    (err: unknown) => {
      console.error(`link check failed: ${errorMessage(err)}`);
      process.exit(2);
    },
  );
}
