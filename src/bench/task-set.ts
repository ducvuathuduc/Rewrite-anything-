/**
 * Task_Set schema and offline checks (task 22.1; Requirements 19.1, 19.2,
 * 19.3, 19.7; split field for 38.6).
 *
 * The Task_Set file (`bench/task-set.json`) is JSON of this shape:
 *
 *   {
 *     "version": 1,
 *     "pairs": ["typescript->go", "python->go", "javascript->typescript", "python->typescript"],
 *     "seed": 1234,                       // written by the split step (task 22.3)
 *     "tasks": [{
 *       "id": "tsgo-example-fn",
 *       "pair": "typescript->go",
 *       "repo": "https://github.com/example-org/example-lib",
 *       "commit": "<40 hex>",
 *       "file": "src/exampleFn/index.ts",
 *       "symbol": "exampleFn",
 *       "spdx": "MIT",
 *       "tags": [{ "tag": "date-time-or-locale", "line": 37 }],
 *       "split": "dev"                    // written with the seed (task 22.3)
 *     }]
 *   }
 *
 * `pairs` lists the P0 Language_Pairs shipped at the Merge_Gate: all four, or
 * the three left after the Deadline cut drops Python to TypeScript. `seed` and
 * `split` come together: either the file has a seed and every task has a
 * split, or neither. Unknown fields are ignored so later tasks can add data.
 *
 * Every check here is offline. `scripts/task-set-verify.ts` adds the checks
 * that need a clone (commit exists, licence file, source file, symbol, tag
 * lines) and uses `licenceMatches` and `symbolInSource` from this module.
 */

/** The four P0 Language_Pairs, in the order Requirement 11 ships them. */
export const P0_PAIRS = ["typescript->go", "python->go", "javascript->typescript", "python->typescript"] as const;
export type PairName = (typeof P0_PAIRS)[number];

/** The only pair the Deadline cut order may drop (Requirement 19.1). */
export const CUTTABLE_PAIR: PairName = "python->typescript";

/** Tags every shipped pair must carry at least once (Requirement 19.3). */
export const REQUIRED_TAGS = ["integer-division-or-remainder", "rounding", "date-time-or-locale", "error-path"] as const;
export type TagName = (typeof REQUIRED_TAGS)[number];

export const SPLITS = ["dev", "test"] as const;
export type SplitName = (typeof SPLITS)[number];

export const MIN_TASKS_PER_PAIR = 5;
export const MIN_TASKS_TOTAL = 20;
export const MAX_TASKS_TOTAL = 40;

/** File extensions of each source language (Requirement 19.1: the pair's source is the Unit's language). */
export const SOURCE_EXTENSIONS: Readonly<Record<string, readonly string[]>> = {
  typescript: [".ts", ".tsx", ".mts", ".cts"],
  javascript: [".js", ".jsx", ".mjs", ".cjs"],
  python: [".py"],
};

const normalise = (s: string): string => s.replace(/\s+/g, " ").toLowerCase();
const has = (text: string, phrase: string): boolean => text.includes(phrase.toLowerCase());
/** The LGPL and AGPL texts also mention the GPL; a GPL id must not match them. */
const isPlainGpl = (t: string): boolean =>
  has(t, "gnu general public license") && !has(t, "gnu lesser general public license") && !has(t, "gnu affero general public license");

/**
 * OSI-approved SPDX ids the Task_Set accepts, each with a text heuristic for
 * the repository's licence file. The heuristic receives the licence text with
 * whitespace collapsed and lower-cased. The keys are the allowlist: an id
 * without a heuristic cannot be verified, so it is not accepted.
 */
const LICENCE_HEURISTICS: Readonly<Record<string, (t: string) => boolean>> = {
  MIT: (t) =>
    has(t, "permission is hereby granted, free of charge") &&
    has(t, "the above copyright notice and this permission notice shall be included"),
  "MIT-0": (t) =>
    has(t, "permission is hereby granted, free of charge") &&
    !has(t, "the above copyright notice and this permission notice shall be included"),
  "Apache-2.0": (t) => has(t, "apache license") && /version 2\.0/.test(t),
  "BSD-2-Clause": (t) => has(t, "redistribution and use in source and binary forms") && !/neither the name|names of (its|the) contributors/.test(t),
  "BSD-3-Clause": (t) => has(t, "redistribution and use in source and binary forms") && /neither the name|names of (its|the) contributors/.test(t),
  ISC: (t) => /permission to use, copy, modify, and\/?(or)? distribute this software for any purpose/.test(t) && has(t, "provided that the above copyright notice"),
  "0BSD": (t) => /permission to use, copy, modify, and\/?(or)? distribute this software for any purpose/.test(t) && !has(t, "provided that the above copyright notice"),
  "MPL-2.0": (t) => /mozilla public license,? (version|v\.?) ?2\.0/.test(t),
  "GPL-2.0-only": (t) => isPlainGpl(t) && has(t, "version 2"),
  "GPL-2.0-or-later": (t) => isPlainGpl(t) && has(t, "version 2"),
  "GPL-3.0-only": (t) => isPlainGpl(t) && has(t, "version 3"),
  "GPL-3.0-or-later": (t) => isPlainGpl(t) && has(t, "version 3"),
  "LGPL-2.1-only": (t) => has(t, "gnu lesser general public license") && has(t, "version 2.1"),
  "LGPL-2.1-or-later": (t) => has(t, "gnu lesser general public license") && has(t, "version 2.1"),
  "LGPL-3.0-only": (t) => has(t, "gnu lesser general public license") && has(t, "version 3"),
  "LGPL-3.0-or-later": (t) => has(t, "gnu lesser general public license") && has(t, "version 3"),
  "AGPL-3.0-only": (t) => has(t, "gnu affero general public license") && has(t, "version 3"),
  "AGPL-3.0-or-later": (t) => has(t, "gnu affero general public license") && has(t, "version 3"),
  "Python-2.0": (t) => has(t, "python software foundation license version 2"),
  Unlicense: (t) => has(t, "this is free and unencumbered software released into the public domain"),
  "BSL-1.0": (t) => has(t, "boost software license - version 1.0"),
  Zlib: (t) => has(t, "this software is provided 'as-is', without any express or implied") && has(t, "altered source versions must be plainly marked"),
  "EPL-2.0": (t) => has(t, "eclipse public license - v 2.0"),
  "Artistic-2.0": (t) => has(t, "the artistic license 2.0"),
  "UPL-1.0": (t) => has(t, "universal permissive license"),
  "BlueOak-1.0.0": (t) => has(t, "blue oak model license"),
};

/** OSI-approved SPDX ids accepted in the `spdx` field. */
export const OSI_SPDX_ALLOWLIST: readonly string[] = Object.freeze(Object.keys(LICENCE_HEURISTICS));

/**
 * Simple heuristic: true when the licence text matches the SPDX id, either by
 * an `SPDX-License-Identifier: <id>` line or by the id's characteristic wording.
 */
export function licenceMatches(spdx: string, licenceText: string): boolean {
  const heuristic = LICENCE_HEURISTICS[spdx];
  if (!heuristic) return false;
  const tagged = new RegExp(`spdx-license-identifier:\\s*${escapeRegExp(spdx.toLowerCase())}(?![\\w.+-])`);
  const t = normalise(licenceText);
  return tagged.test(t) || heuristic(t);
}

/** Root file names that may hold a repository's licence. */
export function isLicenceFileName(name: string): boolean {
  return /^(licen[cs]e|copying|unlicense)([-._][A-Za-z0-9._-]*)?$/i.test(name);
}

/** True when every dot-separated part of `symbol` appears as a whole word in the source text. */
export function symbolInSource(symbol: string, sourceText: string): boolean {
  if (!SYMBOL_RE.test(symbol)) return false;
  return symbol
    .split(".")
    .every((part) => new RegExp(`(?<![\\w$])${escapeRegExp(part)}(?![\\w$])`).test(sourceText));
}

export interface TaskTag {
  tag: TagName;
  /** 1-based line of the tagged operation in `file` at `commit`. */
  line: number;
}

export interface BenchmarkTask {
  id: string;
  pair: PairName;
  repo: string;
  commit: string;
  file: string;
  symbol: string;
  spdx: string;
  tags: TaskTag[];
  split?: SplitName;
}

export interface TaskSet {
  version: 1;
  pairs: PairName[];
  seed?: number;
  tasks: BenchmarkTask[];
}

export type CheckName =
  // offline (this module)
  | "file-shape"
  | "pairs"
  | "seed"
  | "total-count"
  | "pair-count"
  | "required-tags"
  | "field"
  | "id-format"
  | "id-unique"
  | "pair"
  | "repo-url"
  | "commit-sha"
  | "file-path"
  | "source-language"
  | "symbol-name"
  | "spdx-osi"
  | "tags"
  | "split"
  | "duplicate-unit"
  // online (scripts/task-set-verify.ts)
  | "clone"
  | "commit"
  | "licence-file"
  | "licence-match"
  | "source-file"
  | "symbol"
  | "tag-line";

export interface TaskSetError {
  /** The failing task id; null for a file-level or pair-level check. */
  taskId: string | null;
  check: CheckName;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: TaskSetError[];
  /** Tasks whose own fields all passed (they may still fail a set-level check). */
  validTasks: BenchmarkTask[];
  /** The parsed set, present only when `ok`. */
  taskSet?: TaskSet;
}

/** One line per error: `<task id> <check>: <message>`; file-level errors use `<task-set>`. */
export function formatError(e: TaskSetError): string {
  return `${e.taskId ?? "<task-set>"} ${e.check}: ${e.message}`;
}

const SHA_RE = /^[0-9a-f]{40}$/;
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const SYMBOL_RE = /^[A-Za-z_$][A-Za-z0-9_$]*(\.[A-Za-z_$][A-Za-z0-9_$]*)*$/;
const PATH_SEGMENT_RE = /^[A-Za-z0-9_@+-][A-Za-z0-9._@+-]*$/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}
type RawRecord = Record<string, unknown>;

/** Lower-cases the host and drops a trailing `.git` or `/`, so two spellings of one repo compare equal. */
export function normaliseRepoUrl(repo: string): string {
  try {
    const u = new URL(repo);
    const path = u.pathname.replace(/\/+$/, "").replace(/\.git$/i, "");
    return `${u.protocol}//${u.host.toLowerCase()}${path}`;
  } catch {
    return repo;
  }
}

/** Why `repo` is not a public HTTPS clone URL without credentials, or null when it is. */
function repoUrlProblem(repo: string): string | null {
  let u: URL;
  try {
    u = new URL(repo);
  } catch {
    return `"${repo}" is not a URL`;
  }
  if (u.protocol !== "https:") return `"${repo}" is not an HTTPS URL`;
  if (u.username || u.password) return "the URL carries credentials";
  if (u.search || u.hash) return "the URL has a query or fragment";
  if (!u.hostname.includes(".")) return `host "${u.hostname}" is not a public host name`;
  if (u.pathname.replace(/\/+$/, "").split("/").filter(Boolean).length < 1) return "the URL names no repository path";
  return null;
}

/** Why `file` is not a safe repository-relative POSIX path, or null when it is. */
function filePathProblem(file: string): string | null {
  if (file.startsWith("/") || file.includes("\\")) return `"${file}" is not a relative POSIX path`;
  const parts = file.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return `"${file}" has an empty, "." or ".." segment`;
  if (!parts.every((p) => PATH_SEGMENT_RE.test(p))) return `"${file}" has characters outside [A-Za-z0-9._@+-/]`;
  return null;
}

function sourceLanguage(pair: PairName): string {
  return pair.split("->")[0];
}

/** Checks one task's own fields; pushes errors and returns the typed task when every field passed. */
function validateTask(raw: unknown, index: number, errors: TaskSetError[]): BenchmarkTask | null {
  const before = errors.length;
  const fail = (taskId: string, check: CheckName, message: string) => errors.push({ taskId, check, message });

  if (!isRecord(raw)) {
    errors.push({ taskId: `tasks[${index}]`, check: "field", message: "task is not a JSON object" });
    return null;
  }
  const id = typeof raw.id === "string" && raw.id !== "" ? raw.id : `tasks[${index}]`;
  if (typeof raw.id !== "string" || raw.id === "") fail(id, "field", 'missing field "id"');
  else if (!ID_RE.test(raw.id)) fail(id, "id-format", "id must match [A-Za-z0-9][A-Za-z0-9._-]{0,63}");

  for (const key of ["pair", "repo", "commit", "file", "symbol", "spdx"] as const) {
    if (typeof raw[key] !== "string" || raw[key] === "") fail(id, "field", `missing field "${key}"`);
  }
  if (!Array.isArray(raw.tags)) fail(id, "field", 'missing field "tags" (an array, may be empty)');

  const pair = raw.pair;
  const pairOk = typeof pair === "string" && (P0_PAIRS as readonly string[]).includes(pair);
  if (typeof pair === "string" && pair !== "" && !pairOk) fail(id, "pair", `"${pair}" is not one of ${P0_PAIRS.join(", ")}`);

  if (typeof raw.repo === "string" && raw.repo !== "") {
    const p = repoUrlProblem(raw.repo);
    if (p) fail(id, "repo-url", p);
  }
  if (typeof raw.commit === "string" && raw.commit !== "" && !SHA_RE.test(raw.commit)) {
    fail(id, "commit-sha", `"${raw.commit}" is not a full 40-character lower-case hex SHA`);
  }
  if (typeof raw.file === "string" && raw.file !== "") {
    const p = filePathProblem(raw.file);
    if (p) fail(id, "file-path", p);
    else if (pairOk) {
      const lang = sourceLanguage(pair as PairName);
      const exts = SOURCE_EXTENSIONS[lang] ?? [];
      if (!exts.some((ext) => (raw.file as string).toLowerCase().endsWith(ext))) {
        fail(id, "source-language", `"${raw.file}" is not a ${lang} file (${exts.join(", ")}) for pair ${pair}`);
      }
    }
  }
  if (typeof raw.symbol === "string" && raw.symbol !== "" && !SYMBOL_RE.test(raw.symbol)) {
    fail(id, "symbol-name", `"${raw.symbol}" is not an identifier or dotted identifier`);
  }
  if (typeof raw.spdx === "string" && raw.spdx !== "" && !OSI_SPDX_ALLOWLIST.includes(raw.spdx)) {
    fail(id, "spdx-osi", `"${raw.spdx}" is not on the OSI-approved SPDX allowlist`);
  }

  const tags: TaskTag[] = [];
  if (Array.isArray(raw.tags)) {
    raw.tags.forEach((t, i) => {
      if (!isRecord(t)) return fail(id, "tags", `tags[${i}] is not an object { tag, line }`);
      if (typeof t.tag !== "string" || !(REQUIRED_TAGS as readonly string[]).includes(t.tag)) {
        return fail(id, "tags", `tags[${i}].tag "${String(t.tag)}" is not one of ${REQUIRED_TAGS.join(", ")}`);
      }
      if (typeof t.line !== "number" || !Number.isInteger(t.line) || t.line < 1) {
        return fail(id, "tags", `tags[${i}] (${t.tag}) needs a 1-based source line`);
      }
      tags.push({ tag: t.tag as TagName, line: t.line });
    });
  }

  if (raw.split !== undefined && (typeof raw.split !== "string" || !(SPLITS as readonly string[]).includes(raw.split))) {
    fail(id, "split", `split "${String(raw.split)}" is not "dev" or "test"`);
  }

  if (errors.length > before) return null;
  const task: BenchmarkTask = {
    id: raw.id as string,
    pair: pair as PairName,
    repo: raw.repo as string,
    commit: raw.commit as string,
    file: raw.file as string,
    symbol: raw.symbol as string,
    spdx: raw.spdx as string,
    tags,
  };
  if (raw.split !== undefined) task.split = raw.split as SplitName;
  return task;
}

/**
 * Runs every offline check of Requirements 19.1, 19.2, 19.3 and 19.7 on a
 * parsed Task_Set file. Each error names the failing task id (or null for a
 * file- or pair-level check) and the check that failed.
 */
export function validateTaskSet(input: unknown): ValidationResult {
  const errors: TaskSetError[] = [];
  const setError = (check: CheckName, message: string) => errors.push({ taskId: null, check, message });

  if (!isRecord(input)) {
    setError("file-shape", "the Task_Set file is not a JSON object");
    return { ok: false, errors, validTasks: [] };
  }
  if (input.version !== 1) setError("file-shape", `"version" must be 1, got ${JSON.stringify(input.version)}`);
  if (!Array.isArray(input.tasks)) {
    setError("file-shape", '"tasks" must be an array');
    return { ok: false, errors, validTasks: [] };
  }

  // Shipped pairs: all four, or the three left after the Deadline cut.
  let pairs: PairName[] = [];
  if (!Array.isArray(input.pairs) || input.pairs.some((p) => typeof p !== "string")) {
    setError("pairs", '"pairs" must be an array of pair names');
  } else {
    const listed = input.pairs as string[];
    const unknown = listed.filter((p) => !(P0_PAIRS as readonly string[]).includes(p));
    if (unknown.length > 0) setError("pairs", `unknown pair(s): ${unknown.join(", ")}`);
    if (new Set(listed).size !== listed.length) setError("pairs", '"pairs" lists a pair twice');
    const missing = P0_PAIRS.filter((p) => p !== CUTTABLE_PAIR && !listed.includes(p));
    if (missing.length > 0) setError("pairs", `missing P0 pair(s) that are never cut: ${missing.join(", ")}`);
    pairs = P0_PAIRS.filter((p) => listed.includes(p));
  }

  const seedPresent = input.seed !== undefined;
  if (seedPresent && (typeof input.seed !== "number" || !Number.isSafeInteger(input.seed) || input.seed < 0)) {
    setError("seed", `"seed" must be a non-negative integer, got ${JSON.stringify(input.seed)}`);
  }

  const total = input.tasks.length;
  if (total < MIN_TASKS_TOTAL || total > MAX_TASKS_TOTAL) {
    setError("total-count", `the Task_Set has ${total} tasks; it needs ${MIN_TASKS_TOTAL} to ${MAX_TASKS_TOTAL}`);
  }

  const validTasks: BenchmarkTask[] = [];
  const seenIds = new Map<string, number>();
  const seenUnits = new Map<string, string>();
  input.tasks.forEach((raw, i) => {
    const rawId = isRecord(raw) && typeof raw.id === "string" && raw.id !== "" ? raw.id : null;
    if (rawId !== null) {
      const first = seenIds.get(rawId);
      if (first !== undefined) {
        errors.push({ taskId: rawId, check: "id-unique", message: `id is used by tasks[${first}] and tasks[${i}]` });
      } else seenIds.set(rawId, i);
    }
    const task = validateTask(raw, i, errors);
    if (!task) return;

    if (pairs.length > 0 && !pairs.includes(task.pair)) {
      errors.push({ taskId: task.id, check: "pair", message: `pair ${task.pair} is not listed in "pairs"` });
      return;
    }
    if (seedPresent && task.split === undefined) {
      errors.push({ taskId: task.id, check: "split", message: 'the file has a "seed" but this task has no "split"' });
      return;
    }
    if (!seedPresent && task.split !== undefined) {
      errors.push({ taskId: task.id, check: "split", message: 'the task has a "split" but the file has no "seed"' });
      return;
    }
    const unitKey = [normaliseRepoUrl(task.repo), task.commit, task.file, task.symbol].join("\n");
    const other = seenUnits.get(unitKey);
    if (other !== undefined) {
      errors.push({ taskId: task.id, check: "duplicate-unit", message: `same repo, commit, file and symbol as task ${other}` });
      return;
    }
    seenUnits.set(unitKey, task.id);
    validTasks.push(task);
  });

  // Per-pair counts and required tags, over every task that names the pair.
  for (const pair of pairs) {
    const ofPair = input.tasks.filter((t) => isRecord(t) && t.pair === pair);
    if (ofPair.length < MIN_TASKS_PER_PAIR) {
      setError("pair-count", `pair ${pair} has ${ofPair.length} tasks; it needs at least ${MIN_TASKS_PER_PAIR}`);
    }
    // Tags count from every task of the pair, so one bad field elsewhere is reported once, not twice.
    const tagged = new Set(
      ofPair.flatMap((t) =>
        Array.isArray((t as RawRecord).tags)
          ? ((t as RawRecord).tags as unknown[]).filter(
              (g): g is Record<string, unknown> => isRecord(g) && typeof g.line === "number" && Number.isInteger(g.line) && g.line >= 1,
            ).map((g) => g.tag)
          : [],
      ),
    );
    const missing = REQUIRED_TAGS.filter((tag) => !tagged.has(tag));
    if (missing.length > 0) setError("required-tags", `pair ${pair} has no task tagged ${missing.join(", ")}`);
  }

  const ok = errors.length === 0;
  const result: ValidationResult = { ok, errors, validTasks };
  if (ok) {
    result.taskSet = { version: 1, pairs, tasks: validTasks };
    if (seedPresent) result.taskSet.seed = input.seed as number;
  }
  return result;
}
