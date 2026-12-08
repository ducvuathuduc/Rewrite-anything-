# Design Document

## Overview

This design turns the approved requirements for `inferathon-submission-upgrade` into a concrete plan that extends the existing agent (a TypeScript CLI under `src/`) rather than inventing new systems. The work has three workstreams — Product, Presentation, Submission — and one deadline, 9 Dec 2026, with today being 8 Dec. P0 requirements are designed in full; P1 requirements are designed at the level a coder needs to start; the single P2 requirement (Requirement 18) is README roadmap content only and needs no runtime code.

The guiding rule across every requirement is the honesty contract already stated in the requirements document: every published number traces to a committed evidence file, no number is invented, mock results are labelled "mock LLM", lower-scoring arms stay in the tables, and no key value appears anywhere in the repository, assets or logs. The design adds the machinery that makes that contract checkable by a script instead of by hand:

- an **Evidence_Directory** committed outside the gitignored `runs/`, with an **Evidence_Index** and a consistency-check script;
- five Node/TypeScript tooling scripts run through npm scripts (secret scan, banned-word/style check, README link check, results-chart generator, evidence consistency check) that match the existing `tsc` + `vitest` toolchain;
- a **Stub_Gate** and **Cost_Ledger** inside the verifier and run loop (P1);
- a FreeHand-structured README with themed SVG header, a generated results chart, an architecture diagram and a demo GIF.

### What exists today (baseline)

The agent is already built and the modules below are the real extension points. The design reuses their exported functions and types; it does not duplicate them.

| Module | Role today | Key exports the design reuses |
|---|---|---|
| `src/cli.ts` | one process, seven engines, command dispatch | command handlers, `makeRunDir`, `buildLlm`, `buildSie` |
| `src/run.ts` | migrate one function end to end | `migrateFunction`, `RunDeps`, `newRunId` |
| `src/ab.ts` | A/B harness | `runAB`, `abTable`, `ABRow` |
| `src/demo.ts` | scripted demo steps | `blockedActionStep`, `DemoStep` |
| `src/audit.ts` | append-only JSONL + SHA-256 chain | `AuditLog`, `AuditLog.verifyChain`, `chainHash` |
| `src/guard.ts` | local policy engine | `Guard`, rule ids `G-DENY-1..6`, `G-GATE-7` |
| `src/config.ts` | paths + env, keys from env only | `readEnv`, `loadDotEnv`, `PROJECT_ROOT`, `RUNS_DIR` |
| `src/verifier/index.ts` | `go build` + `go test`, behaviour diff | `verify`, `parseGoTestVerbose`, `extractTsCaseNames`, `extractGoCaseNames`, `compareCaseLists` |
| `src/analyst/` | LLM client, mock, prompts, fixtures, generator | `generate`, `generateRepair`, `LebrelClient`, `MockLLMClient` |
| `src/sie/` | SIE client, classify job, composite signal | `HttpSIEClient`, `runClassifyJob`, `pickRefuseCandidate`, `buildCompositeRows`, `rankRefuseCandidates` |
| `src/planner/`, `src/researcher.ts` | plan graph, context assembly | `plan`, `assembleContext`, `localScaffoldContext` |

Facts from the baseline that shape the design:

- `runs/` is gitignored, so the Evidence_Directory must be a separate committed tree. The design uses `docs/evidence/`.
- The full 248-function classify job has already run (`sie-jobs/classify-253/results.jsonl`, 248 lines): 247 "medium", 1 "ambiguous" (`endOfToday`, 0.48 vs medium 0.41 — a near-tie). `src/sie/composite.ts` is the labelled heuristic fallback and already ranks refuse candidates (`parse` and `isMatch` at score 3).
- Live-LLM `format` fails on both A/B arms (the routed reasoning model emits no content). The design treats this as a recorded failure, never a gap to fill with a fixture.
- The Guard has no rule yet for opening a pull request or pushing to the upstream date-fns repository as a distinct action; Requirements 7.8 and 14.6 need one. The design adds rule `G-DENY-8`.
- `.env.example` lists `LEBREL_*` and `SIE_*` but not `FIREWORKS_API_KEY` or `GO_BIN`, which the code reads (`config.ts`). Requirement 14.9 needs these added.

### Ownership boundary (per owner rules)

This matters for the module boundaries below and for the task split later.

- **Kiro writes** (not delegated): the README prose and layout, the visual assets (SVG header, results chart, architecture diagram) and the GIF caption, and the hard-logic modules — the secret scan and redaction, the audit-chain verification wiring, the Case 3 selector, and the evidence consistency check. These are UI/judgement surfaces and security-critical code.
- **CodeBuddy CLI may write** (delegated, one task per prompt, in a worktree): unit and property tests, fixtures, the mechanical wiring of the Cost_Ledger and Stub_Gate into existing call sites, the batch runner loop, and boilerplate around a Kiro-authored core. Each delegated task names the files it may touch, the acceptance commands, and "do not commit, do not push, do not deploy". Kiro reviews every diff and runs the checks.

The module boundaries are drawn so that each delegated piece is a self-contained file with a typed interface Kiro defines first.

## Architecture

### System context

The agent keeps its seven-engine shape. This work adds a **tooling layer** (scripts invoked from npm, not from the agent run loop) and an **evidence layer** (a committed mirror of selected run directories plus an index), and extends two engines (verifier gets the Stub_Gate, run loop gets the Cost_Ledger and Patch_Artifact).

```mermaid
flowchart TB
  subgraph agent["Agent run loop (existing, extended)"]
    plan["plan"] --> classify["classify / composite"]
    classify --> ctx["context (SIE)"]
    ctx --> gen["generate (LLM)"]
    gen --> guard["guard"]
    guard --> write["write (sandbox)"]
    write --> verify["verify: go build + go test + Stub_Gate"]
    verify --> repair["repair (max 3)"]
    repair --> gen
    verify --> ledger["Cost_Ledger"]
    verify --> patch["Patch_Artifact"]
    verify --> audit["Audit_Log (SHA-256 chain)"]
  end

  subgraph runs["runs/ (gitignored)"]
    rd["Run_Directory: report.md, results.json, audit.jsonl, cost.jsonl, *.patch"]
  end
  audit --> rd

  subgraph evidence["docs/evidence/ (committed)"]
    ev["copied Run_Directories"]
    idx["evidence-index.json"]
  end
  rd -->|"copy after Secret_Scan"| ev
  ev --> idx

  subgraph tooling["npm scripts (Node/TS, no agent run)"]
    scan["secret-scan"]
    words["readme-check (banned words, em-dash, emoji, links)"]
    chart["chart-gen (AB table -> SVG)"]
    cons["evidence-check (index <-> README)"]
  end
  idx --> cons
  scan --> ev
  chart --> readme["README.md + docs/assets/"]
  words --> readme
  cons --> readme
```

### Why this shape

- **Evidence is a committed mirror, not the live `runs/` tree.** A judge opens the repository, not the author's disk. Copying selected run directories into `docs/evidence/` after a secret scan keeps the proof public and keeps raw runs (which may be large or contain partial/aborted output) out of the repository. This directly answers Requirement 1.1.
- **Tooling runs as npm scripts, not inside the agent.** The checks (secret scan, banned-word check, link check, chart generation, consistency check) are deterministic and must run in CI and before a commit, independent of any SIE or LLM key. They reuse the existing toolchain: TypeScript compiled by `tsc`, executed with `node` (or `tsx` for direct `.ts` execution in dev), tested with `vitest`.
- **The verifier stays the only judge of "done".** The Stub_Gate is an additional failing condition inside the verifier, not a new judge. A gate failure makes the overall verdict fail while the `go build` and `go test` numbers stay visible (Requirement 6.5).
- **The guard stays the single enforcement point.** The new `G-DENY-8` rule (open PR / push to upstream date-fns) lives in `guard.ts` with the others, so `SECURITY.md` can enumerate every deny rule from one source (Requirement 14.6).

### New files and directories

```
docs/evidence/                     committed evidence tree (NEW)
  evidence-index.json              every published number -> run id, file, field (NEW)
  <run-id>/                        copy of a Run_Directory (report.md, results.json, audit.jsonl, cost.jsonl)
docs/assets/                       README visual assets (NEW)
  header-light.svg  header-dark.svg
  results-chart.svg
  architecture.svg
  demo.gif
scripts/                           npm-invoked tooling (NEW)
  secret-scan.ts
  readme-check.ts                  banned words + em-dash + emoji + link check
  chart-gen.ts                     reads the committed AB table -> results-chart.svg
  evidence-check.ts                evidence index <-> README consistency
  lib/
    banned-words.ts                Banned_Word_List loader + matcher
    redact.ts                      key redaction (shared with the agent)
    numbers.ts                     published-number extraction + numeric compare
src/verifier/stub-gate.ts          Stub_Gate (NEW, wired into verify)
src/cost.ts                        Cost_Ledger (NEW, wired into run loop)
src/patch.ts                       Patch_Artifact writer (NEW)
src/sie/case3.ts                   Case_3_Selector (NEW, wraps composite ranking)
CODE_OF_CONDUCT.md CONTRIBUTING.md SECURITY.md   community files (NEW)
docs/submission-checklist.md       Submission_Checklist (NEW)
docs/pitch-deck.pdf                Pitch_Deck (P1, NEW)
```

New npm scripts in `package.json`:

```
"secret-scan":   "node dist-scripts/secret-scan.js"
"readme-check":  "node dist-scripts/readme-check.js"
"chart-gen":     "node dist-scripts/chart-gen.js"
"evidence-check":"node dist-scripts/evidence-check.js"
"checks":        "npm run typecheck && npm run secret-scan && npm run readme-check && npm run evidence-check"
```

Scripts compile with a second tsconfig (`tsconfig.scripts.json`, `rootDir: scripts`, `outDir: dist-scripts`) so the agent build (`rootDir: src`) is unchanged. In development they may be run directly with `tsx scripts/<name>.ts`. No script requires an SIE or LLM key; the secret scan reads key values from `.env` only to search for them and never logs them.

## Components and Interfaces

Components are grouped by workstream. Each names its module, its typed interface (which Kiro defines before any delegation), the requirements it satisfies, and who writes it.

### Workstream 2: Product

#### 2.1 Evidence_Directory, Evidence_Index and consistency check (Requirement 1, P0)

**Modules:** `docs/evidence/`, `scripts/evidence-check.ts`, `scripts/lib/numbers.ts`. **Writer:** Kiro (security-adjacent, judgement surface).

The Evidence_Index is a committed JSON file. Each entry maps one published number to its source.

```ts
// scripts/lib/numbers.ts
export interface EvidenceEntry {
  id: string;                 // stable key, e.g. "isValid.with-sie.tests-passed"
  number: string;             // the value as the README prints it, e.g. "5" or "3,248"
  runId: string;              // run id whose directory is mirrored under docs/evidence/
  file: string;               // path relative to docs/evidence/, e.g. "run-xxx/results.json"
  field: string;              // dotted field path inside that file, e.g. "verdict.testsPassed"
  llmLabel?: "live LLM" | "mock LLM";
  unresolved?: boolean;       // set when Secret_Scan flagged the cited file
}
export interface EvidenceIndex { entries: EvidenceEntry[]; }
```

`evidence-check.ts` does the work of Requirement 1 criteria 7–9:

1. Load `docs/evidence/evidence-index.json` and the committed `README.md`.
2. Extract every **published number** from the README. A published number is a measured numeric value (function/test/case counts, tokens, times, costs, repairs, classifier scores); version numbers, dates, URLs and the deadline are excluded. Extraction uses a tagged-span convention: the chart/table generators and the README author wrap each published number so the checker reads them unambiguously (see Data Models → published-number tagging). The checker also verifies that every index entry's `number` appears in the README.
3. For each entry, read the cited `field` from the cited `file` under `docs/evidence/`; compare to the README value **numerically**, ignoring thousands separators and unit suffixes (`ms`, `s`, `tokens`). An entry whose file or field is missing, or whose `unresolved` is true, fails.
4. On any failure, print run id, file, field, file value and README value, one per line, and exit non-zero. On success, print counts and exit zero.

A second command verifies audit chains (Requirement 1.6) by calling the existing `AuditLog.verifyChain` over every `audit.jsonl` under `docs/evidence/` and reporting the first broken line per file.

Copying a run into evidence (Requirement 1.3–1.5) is a small command `evidence-add <run-id>`: it copies the run directory, runs `secret-scan` over the copy **before** staging, and refuses to stage anything if the scan cannot read the key values or finds a match. Because staging is a git action, this command prints the files to stage and the exact `git add` lines for the Owner to run; it does not stage or commit by itself.

#### 2.2 A/B measurement completeness (Requirement 2, P0)

**Modules:** `src/ab.ts` (extend `ABRow` and `abTable`), committed `docs/evidence/ab-table.md`. **Writer:** Kiro authors the row/record contract and the table renderer; CodeBuddy may extend tests.

The current `ABRow` lacks fields the requirement names: model name from the provider, N, SIE credit/calls, finish reason on failure, template id, temperature, token limit, and run id. The design extends it:

```ts
export interface ABRow {
  functionName: string;
  arm: Arm;
  model: string;              // model name returned by the provider (Req 2.2)
  compile: "pass" | "fail" | "refused" | "failed"; // "failed" = provider error / no content (Req 2.4)
  finishReason?: string;      // present when compile === "failed"
  testsPassed: number | null; // null when the row is "failed" (Req 2.4 — not 0)
  testsTotal: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  timeMs: number | null;      // verify wall time: go build + go test
  repairs: number;
  runId: string;
  n: number;                  // sample size for this function+arm (Req 2.6)
  sieCredit: string;          // "$x.xxxxxx" or "credit not reported; N calls" or "0" for without-sie
  templateId: string;
  temperature: number;
  outputTokenLimit: number;
  contextSource: string;
}
```

`abTable(rows)` renders the markdown table with an N column and a caption. The caption carries the honesty text required by Requirement 2.7 when any row has N < 5: it describes the difference as a single observation and omits the words "significant", "consistent", "on average", "reliably", "proves". A row with mismatched models between arms is marked "not comparable: model mismatch" (Requirement 2.11). Failed rows keep empty metric fields rather than zeros (2.4) and are never dropped or reordered (2.8).

The without-SIE arm records `sieCredit: "0"` and 0 SIE calls. The with-SIE arm records SIE credit when the provider reports it, else the per-capability call count with the label "credit not reported" (2.9), sourced from the Cost_Ledger (2.1/8.1).

The committed `docs/evidence/ab-table.md` is the single source the README Results section and the chart generator both read.

#### 2.3 Live-LLM generation for `format` (Requirement 3, P0)

**Modules:** `src/analyst/index.ts`, `src/analyst/llm.ts`, `src/run.ts`, `src/cli.ts`. **Writer:** Kiro (provider/finish-reason handling is hard logic); CodeBuddy may add tests.

Most of this is already present: the model id is configurable (`FIREWORKS_MODEL`, `LebrelClient` streaming with `reasoning_effort`), and the streaming reader already distinguishes content from reasoning. The design closes the specific gaps in Requirement 3:

- **Configured-model precedence and audit (3.1, 3.2):** the Analyst records the requested model id in the Audit_Log via a new `llm_call` detail field `requestedModel`, separate from the provider-returned model name.
- **Rejected model stops the run (3.3):** a provider 4xx that names the model is surfaced as a typed error; `migrateFunction` lets it propagate so the CLI exits non-zero, writes the error to the Audit_Log and writes no Go file.
- **Empty-content "length" finish is a recorded failure, not a verdict (3.4):** when the stream ends empty with finish reason "length", the Analyst throws `LebrelError` carrying finish reason, reasoning-token and completion-token counts; `migrateFunction` records these in the Audit_Log and marks the run "failed" **without** calling the verifier. A new `RunResult.status` value `"failed"` is added (distinct from `"fail"`, which means built-and-tested-but-not-passing).
- **Token recording with "not reported" (3.5):** `GoArtifact` token fields become `number | "not reported"` at the audit boundary; the Cost_Ledger and audit never substitute 0 for a missing count.
- **Run report lists unported cases (3.6):** already produced by `compareCaseLists`; the report states Go-passed/ported and the TS case total and lists missing cases by name, or "none".
- **Deadline fallback (3.7):** if no configured live LLM produces `format` content, the README prints Case 2 live-LLM status "failed", names each model tried with its finish reason and run id, and keeps the mock result labelled "mock LLM". This is README content backed by evidence entries.
- **Demo path never substitutes a fixture (3.8, 3.9):** `demo` without `--mock-llm` labels each case "live LLM" and, on a failed live call, records the case "failed" with the reason and continues. The existing demo already continues on error; the design adds the explicit "live LLM" / "failed" labelling and forbids a fixture fallback in the live path.

#### 2.4 Case_3_Selector (Requirement 4, P0)

**Module:** `src/sie/case3.ts` (new, wraps `src/sie/composite.ts`), used by `src/cli.ts` demo. **Writer:** Kiro (judgement surface; must be honest and deterministic).

```ts
export interface Case3Selection {
  functionName: string;
  ambiguityScore: number;          // 0..3
  ambiguitySignals: AmbiguitySignal[];  // subset of "clock" | "lenient-parse" | "locale"
  sourceLines: number;
  source: "Composite_Signal heuristic" | "operator override";
  overrideValue?: Difficulty;      // present only for operator override
  sieClassifierLabel: Difficulty | "not available";
  sieClassifierScore: number | "not available";
}
export function selectCase3(
  plan: MigrationPlan, sourceDir: string,
  classifyResults: ReadonlyArray<{ functionName: string; label: Difficulty; confidence: number }>,
  override?: Difficulty,
): Case3Selection | { skipped: true; reason: string };
```

Selection algorithm (Requirement 4.1, deterministic per 4.8):

1. Build composite rows with `buildCompositeRows(plan, sourceDir)` and keep rows with `ambiguityScore >= 1`.
2. Rank by `ambiguityScore` descending, then `sourceLines` descending, remaining ties in plan order.
3. If the ranked list is empty and no override, return `{ skipped, reason }` (4.6).
4. Otherwise take the first. Attach the stored SIE classifier label and score from `results.jsonl`; if absent, record "not available" (4.7). The two values are recorded side by side and never reconciled (4.2).
5. With an override, `source` is "operator override", `overrideValue` is set, and the override is never recorded as SIE or Composite output (4.3).

The refusal reason names the Case 3 source and only attributes refusal to the SIE classifier when that function's stored label is "ambiguous" (4.5). On the current data the top composite pick is `parse` (score 3: clock+lenient-parse+locale, 536 source lines); the stored SIE label for `parse` is "medium", so the refusal reason names the Composite_Signal heuristic, not the classifier. The README states the full classifier result as a negative result (247 medium, 1 ambiguous `endOfToday` 0.48 vs 0.41) per 4.4, and the printed Case 3 function and source match the cited run's Audit_Log.

#### 2.5 Demo video and GIF from real runs (Requirement 5, P0)

**Artifacts:** `docs/assets/demo.gif`, the published Demo_Video URL, the GIF caption in the README. **Writer:** Kiro authors the caption, the shot list and the recording script; the Owner records and watches (keys-on-screen check is a human step, 5.7–5.9).

Tooling choice for the GIF, given a Windows host with no WSL installed:

- **Primary:** `asciinema` to record a `.cast` of one `isValid` run, then `agg` (asciinema gif generator — a single static binary with a Windows build) to render `docs/assets/demo.gif`. `agg` flags cover the requirement: `--cols 100` (terminal ≤ 100 columns, 5.3), `--font-size` to keep frame width ≥ 900 px, and `--speed` for the caption's playback multiplier. The command and multiplier go into the caption (5.4).
- **Fallback if asciinema cannot record natively on Windows:** record the `.cast` inside a cloud Linux sandbox or a Linux box, or convert the existing `docs/demo-recording/*.typescript` + `*.timing` (a `script`/`scriptreplay` recording) to asciicast with a small converter and feed it to `agg`. The design does not use VHS as primary because it has an open Windows-11 freeze issue; VHS is a secondary option only if the Owner runs it on Linux/WSL.

The Demo_Video is the longer recorded artifact (120–180 s, ≥ 1920×1080, five shots) uploaded to a host and linked by URL; it is not committed. Every number shown or spoken must have an Evidence_Index entry with the matching run id (5.6), and a shot using the mock fixture shows "mock LLM" in every frame (5.5). These are recording-and-review constraints, verified by the Owner and recorded in the Submission_Checklist, not by an automated test.

#### 2.6 Stub_Gate (Requirement 6, P1)

**Module:** `src/verifier/stub-gate.ts`, wired into `src/verifier/index.ts`. **Writer:** CodeBuddy may write the scanner and tests against a Kiro-defined interface; Kiro reviews (it changes the verdict).

```ts
export interface StubGateResult {
  passed: boolean;
  markerHits: { marker: string; file: string; line: number }[];
  copiedAnswers: { text: string; line: number }[];
}
export function runStubGate(args: {
  functionName: string;
  goCode: string; goTest: string;
  tsSource: string; tsTest: string;
}): StubGateResult;
```

Marker scan (6.1): case-insensitive whole-word match of `TODO`, `FIXME`, `unimplemented`, `not implemented`, `panic("todo")`, `stub` across both generated files, including comments and strings; `stub` matches `Stub` but not `stubborn`. Copied-answer scan (6.3): a string literal of ≥ 6 chars that appears in the TS test file and not in the TS source file, found in the non-test `.go` file. On any hit the gate fails and the verifier reports the overall verdict failed while keeping the `go build` result and `go test` count unchanged beside the gate failure (6.5). The existing `isValid` and `format` fixtures must pass the gate with their current counts unchanged (6.7).

`verify()` gains an optional `stubGate` input; when present, the verdict includes `stubGate: StubGateResult` and the overall pass requires `stubGate.passed`.

#### 2.7 Patch_Artifact (Requirement 7, P1)

**Module:** `src/patch.ts`, called from the run loop after a passing verdict. **Writer:** CodeBuddy may write it; Kiro reviews.

On a passing run (build pass, all ported cases pass, Stub_Gate passed) it writes exactly two files into the Run_Directory: a unified diff of every Go file the run wrote, and a markdown PR body (function name, provider model name or "mock LLM", test command, pass count, unported cases by name or "none", the AB_Table rows for the function or "no A/B run", and the run id). The diff applies with zero rejects and reproduces byte-identical files (7.2). On a failed/refused run it writes no Patch_Artifact and records why in the Audit_Log (7.3). The agent never opens a PR or pushes (7.7); the new `G-DENY-8` guard rule denies any command that would push to or open a PR on upstream date-fns (7.8).

#### 2.8 Cost_Ledger (Requirement 8, P1)

**Module:** `src/cost.ts`, written as `cost.jsonl` in the Run_Directory, summarised in the run report. **Writer:** CodeBuddy may wire it at the SIE and LLM call sites; Kiro reviews the money math.

One entry per SIE call and per LLM call, with run id, function, capability/model, duration, outcome, tokens (or "not reported"), and estimated USD cost rounded to 6 decimals. Estimated-from-price costs are labelled "estimated" with price source and date; unknown prices are recorded "unknown", not 0, and any total including an unknown is marked incomplete with the unpriced count. Mock runs record $0.000000 labelled "mock LLM". The run report's subtotals and totals equal the sum of the matching entries (8.8), and the remaining balance is $20.00 minus the sum of SIE costs across all run directories.

#### 2.9 Batch runner (Requirement 9, P1)

**Modules:** `src/cli.ts` (`migrate --batch N` or a `batch` command), `src/run.ts` (reused per function). **Writer:** CodeBuddy may write the loop; Kiro reviews.

Selects the first N functions in `plan.json` order with no Go file in the sandbox at batch start, migrates them one at a time through a live LLM, writes one Run_Directory each, and emits a batch table (one row per function: name, status pass/failed/refused, compile, tests, repairs, tokens, cost, run id) with a totals row. Failures and refusals stay in the table with reasons; no fixture substitution; no hand edits — each "passed" file's on-disk SHA-256 equals the hash of the final Analyst/repair output recorded in that function's Audit_Log (9.8).

### Workstream 1: Presentation

#### 1.1 README layout and content (Requirements 10, 12, 13, 18) — P0. Writer: Kiro.

The README is rewritten to the FreeHand structure. Exact skeleton (Requirement 10.1–10.2):

```
<!-- pre-H2 block, in order -->
<p align="center"> <picture> header (dark/light SVG) </picture> </p>
<p align="center"> badge row (6 badges) </p>
<!-- language-switch line: only if a translated README is committed (10.3) -->
# Verifiable Migration Agent
> one-line blockquote: built for the Infer-a-thon on Superlinked SIE,
>   links to the event page and to SIE
**bold one-sentence description**
<paragraph, <= 3 sentences, headline measured result>
**Use it with ...** <caveat paragraph, links to #results>
<nav link row>
> status blockquote (go build/test with user permissions; writes need --approve;
>   names mock-LLM demo results by case, or says none)
<p align="center"> results chart SVG </p>

## News
## Install
## Quick start
## Demo            (GIF + <sub> caption)
## The idea        (architecture diagram + "Decision | Typical migration agent | This agent" table, >= 3 rows)
## Results         (AB table, Case 1/2/3 results, "Where the numbers stop" list, ### Roadmap)
## Compared with other tools
## Models and providers
## Security
## Development
## Infer-a-thon
## Contributing
## Trademarks
## License
```

Badge row (exactly six, in order; `style=for-the-badge`, `labelColor=0B0B0C`), using shields.io static badges:

| # | Badge | Link target |
|---|---|---|
| 1 | demo video | published Demo_Video URL |
| 2 | Infer-a-thon entry | Entry_Form / entry page |
| 3 | Node version (`>=20`, from package.json engines) | nodejs.org |
| 4 | Go version (Verifier toolchain) | go.dev |
| 5 | tests passing (single count, from `npm test` on the ship commit) | `#results` |
| 6 | license (MIT) | `LICENSE` |

Example badge URL shape (no trailing analysis needed by the checker): `https://img.shields.io/badge/tests-<N>%20passing-2E7D32?style=for-the-badge&labelColor=0B0B0C`.

Themed header via GitHub's supported `<picture>` + `prefers-color-scheme` (confirmed from GitHub docs): a `<source media="(prefers-color-scheme: dark)" srcset="docs/assets/header-dark.svg">`, a light `<source>`, and an `<img ... alt="...">` fallback. The `#gh-dark-mode-only` URL-fragment method is deprecated and is not used.

Content rules are enforced by `readme-check.ts` (Requirement 12): zero banned words (whole-word, case-insensitive, across the README and docs it links to, excluding the Banned_Word_List file itself), ≤ 1 em-dash per body paragraph, zero emoji outside News and ≤ 1 per News entry, test count stated as one value everywhere, and the link check (10.10, 12.10). Competitor claims (Requirement 13) name go-anything with a source URL and read date per claim; the superlative words "first/only/best/unique/novel" are allowed only with a source URL in the same sentence (13.8). The Roadmap (Requirement 18) is one `### Roadmap` H3 inside Results, exactly five "planned" entries, no numbers or dates.

#### 1.2 Visual assets (Requirement 11) — P0. Writer: Kiro.

- **Header SVG, light and dark** (`docs/assets/header-light.svg`, `header-dark.svg`): logo mark + wordmark "Verifiable Migration Agent" + italic tagline ≤ 80 chars, contrast ≥ 4.5:1, original artwork, no third-party logos, each ≤ 1 MB.
- **Results chart SVG** (`docs/assets/results-chart.svg`): generated by `scripts/chart-gen.ts` from the committed `docs/evidence/ab-table.md`. Three panels (tests passed of total; total tokens; verify time in seconds), one bar pair per function, with-SIE highlighted and without-SIE grey, each bar labelled with arm and value, N stated per function, and "failed" drawn in place of a bar for a failed row (11.3–11.4). The generator is the round-trip authority: regenerating from the committed table reproduces the committed chart's source data and values (11.5); a missing table/row (not marked failed) exits non-zero and leaves the chart unchanged (11.6).
- **Architecture diagram SVG** (`docs/assets/architecture.svg`): the nine steps plan → classify → context → generate → guard → write → verify → repair → audit log in order, SIE steps and LLM steps each with a distinct fill and tag, a legend mapping colour to SIE/LLM/local. A Mermaid source is kept alongside as the editable source; the committed asset is the rendered SVG so GitHub shows it without a Mermaid round-trip.
- Alt text for every image per 11.8; "mock LLM" legible inside any image whose data is from a mock run (11.9).

#### 1.3 Community files (Requirement 14) — P0. Writer: Kiro.

`CODE_OF_CONDUCT.md` (Contributor Covenant 2.1 verbatim, enforcement contact filled, no placeholders), `CONTRIBUTING.md` (copyable `npm ci`/`npm test`/`npm run typecheck`/`npm run build`, each exiting 0 on a fresh clone of the ship commit; the four honesty rules), `SECURITY.md` (one private report channel; the full Guard deny/hold list with every rule id from `guard.ts`, including `G-DENY-8`; key-handling statement), `LICENSE` (already MIT, year 2026, Owner name, matches package.json). `.env.example` is extended to list every variable `src/` reads: add `FIREWORKS_API_KEY=`, `FIREWORKS_BASE_URL`, `FIREWORKS_MODEL`, and `GO_BIN` (14.9).

### Workstream 3: Submission

#### 3.1 Submission_Checklist (Requirement 16, P0) and 3.2 Pitch_Deck (Requirement 17, P1)

**Artifacts:** `docs/submission-checklist.md`, `docs/pitch-deck.pdf`. **Writer:** Kiro authors the checklist structure and deck content; the Owner reads the live Entry_Form and records results (logged-in browser work).

The checklist is a committed markdown file: binding deadline (9 Dec 2026) at the top with overall status "not ready"/"ready", every Entry_Form field with required/optional and read time+offset, a single mapped asset or "missing" per field, and per-asset verification checks (logged-out URL opens, video length 120–180 s, numbers match the Evidence_Index, commit hash at check). If the form cannot be read logged-in, it falls back to the WhatsApp-evidenced fields (GitHub URL, pitch deck, demo video) marked "unverified". The Pitch_Deck (P1, P0 only if the form marks it required) is ≤ 10 slides exported to a ≤ 10 MB PDF, committed, linked from the README Infer-a-thon section, with every number mirrored in the Evidence_Index and mock numbers labelled "mock LLM".

#### 3.3 Product homepage (Requirement 19, P0). Writer: Kiro.

**Why.** The Entry_Form (read 08/12/2026) has an optional "Demo Link (If any)" field. The Agent is a CLI, so the Owner's rule is that the link points to a product Homepage with an introduction, setup instructions and a download section, hosted on Cloudflare_Pages, presented at the level of a top Product Hunt launch page. Kiro writes this UI itself (owner rule 1: UI is never delegated) and loads the `frontend-design` skill before building it.

**Stack.** Plain HTML, one CSS file and at most a few lines of vanilla JavaScript (copy-to-clipboard buttons only). No framework, no bundler, no web fonts from third-party hosts (system font stack), no analytics. Light and dark themes come from CSS custom properties switched by `prefers-color-scheme`. Layout is mobile-first and single-column at 390 px.

**Numbers.** Two options, decided at build time by whether `scripts/site-build.ts` exists:

- *No build step (default).* `site/index.html` is hand-written and every published number carries the same `<value><!--@id-->` anchor the README uses, so `evidence-check` reads it unchanged.
- *Tiny build script (used once 13.3 lands).* `scripts/site-build.ts` (compiled by `npm run build:scripts`) reads `docs/evidence/evidence-index.json` and replaces the value before each `<!--@id-->` anchor in `site/index.html` in place. It writes no other file, prints the ids it updated, and exits non-zero on an anchor with no index entry. This lets 16.4 start before the final A/B numbers exist.

**File layout.**

```
site/
  index.html          # all sections of Requirement 19.1, in order
  styles.css          # tokens, light/dark, layout, focus styles
  copy.js             # optional, copy buttons only
  assets/             # header SVGs, architecture.svg, results chart, demo GIF (copied from docs/assets/)
  _headers            # optional Cloudflare Pages headers (CSP: default-src 'self')
scripts/site-build.ts # optional number injector (see above)
```

**Deployment.** Owner-approved step only. The Owner runs `npx wrangler login` once; Kiro then runs `npx wrangler pages deploy site --project-name <name>`, opens the returned `https://<name>.pages.dev` URL logged out, and records it in the Submission_Checklist "Demo Link (If any)" row and in the README badge or nav row. If the deploy cannot happen before the deadline, the field uses the GitHub Pages URL of `site/` or the repository URL, and the checklist records why (Requirement 19.21).

**Checks.** The same honesty gates as the README, pointed at `site/`:

- `npm run evidence-check -- --file site/index.html` (anchors equal the Evidence_Index and the README);
- `npm run readme-check -- --file site/index.html` (Banned_Word_List, em dashes, unsourced superlatives);
- `npm run secret-scan -- --paths site`;
- link check over every `href` in `site/index.html` (the `scripts/lib/link-check.ts` helper);
- headless Edge screenshots at 390 px and 1440 px, light and dark, reviewed by Kiro for horizontal scroll, contrast and focus outlines; page weight summed over `site/` excluding the GIF (≤ 1.5 MB).

## Data Models

### Evidence_Index (`docs/evidence/evidence-index.json`)

See `EvidenceEntry` / `EvidenceIndex` above. Stored pretty-printed JSON, committed. The `file` path is relative to `docs/evidence/`; the `field` is a dotted path resolved against the parsed JSON of that file (for `results.json`) or against a parsed line of `audit.jsonl` where needed.

### Published-number tagging (README ↔ evidence)

To make "every published number" machine-checkable without brittle regexes over prose, each published number in the README is written with an HTML comment anchor the checker reads and GitHub ignores:

```
5<!--@isValid.with-sie.tests-passed-->/5
```

`evidence-check.ts` collects every `@id` anchor, looks the id up in the Evidence_Index, resolves the cited field, and compares numerically. A published number with no anchor, or an anchor with no index entry, is a failure. Dates, versions, URLs and the deadline carry no anchor and are ignored. The chart and table generators emit these anchors automatically; hand-written numbers in prose carry a hand-written anchor.

### AB_Table row

See `ABRow` above. The committed `docs/evidence/ab-table.md` renders these rows plus the N caption; `chart-gen.ts` parses the same rows back out (the table is the single source for the chart).

### Cost_Ledger entry (`cost.jsonl`)

```ts
export type Money = `$${string}` | "unknown";
export interface CostEntry {
  runId: string;
  functionName: string;
  kind: "sie" | "llm";
  capability?: "encode" | "rerank" | "classify" | "extract" | "guard";
  model: string;
  finishReason?: string;
  durationMs: number;
  outcome: "success" | "failed";
  inputTokens?: number | "not reported";
  outputTokens?: number | "not reported";
  reasoningTokens?: number | "not reported";
  cost: Money;                 // 6-decimal USD or "unknown"
  estimated?: { priceSource: string; priceReadDate: string };
  mockLabel?: "mock LLM";
}
```

### Audit_Log

Unchanged on-disk format (`src/audit.ts`): JSONL, one event per line, SHA-256 chain, verified by `AuditLog.verifyChain`. New `detail` fields only (`requestedModel`, finish reason, reasoning/completion tokens, Case 3 selection fields, Stub_Gate result, Patch_Artifact reason). No schema break.

### Guard rule additions (`src/guard.ts`)

A new action and rule: `{ kind: "pr"; target: string }` (and the existing `git push`) resolve to `G-DENY-8` when the target is the upstream date-fns repository. `SECURITY.md` enumerates all deny/gate rule ids from this module: `G-DENY-1` (rm -rf), `G-DENY-2` (write outside sandbox), `G-DENY-3` (git push), `G-DENY-4` (git commit/checkout on source), `G-DENY-5` (read secret file), `G-DENY-6` (network off allow-list), `G-GATE-7` (write needs approval), `G-DENY-8` (open PR / push to upstream date-fns).

### Banned_Word_List (`docs/banned-words.txt`)

One entry per line, each banned word and each inflected form as its own line (`leverage`, `leveraging`, `seamless`, `seamlessly`, `effortless`, `effortlessly`, …). Loaded by `scripts/lib/banned-words.ts`. The list file itself is excluded from the scan (12.2).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

These properties suit property-based testing because the tooling scripts and the new agent logic are pure functions over structured input (audit chains, index entries, row lists, file texts, ledgers, tables) with universal invariants. It does **not** apply to the live-LLM path, the SIE calls, the browser form, the recorded video, or the README prose and file-existence checks — those are covered by integration, smoke, example and manual review in the Testing Strategy.

After the prework analysis, overlapping criteria were consolidated. The "recorded value equals its source" criteria (2.2, 7.6, 8.8, 9.4) form one consistency family, split between the ledger/report sums property and the PR-body / batch-table numbers property below. The Stub_Gate criteria (6.1–6.4, 6.6) form one input property plus a separate verdict-composition property.

### Property 1: Audit chain detects any tampering at the first changed line

*For all* non-empty sequences of audit events, writing them through `AuditLog` produces a chain that `verifyChain` reports intact; and for all single-line mutations (change, insert, or delete) of that file, `verifyChain` reports broken with `brokenLine` equal to the 1-based index of the first line that differs from the untampered chain.

**Validates: Requirements 1.6**

### Property 2: Evidence-number comparison ignores separators and units only

*For all* measured numbers, two textual renderings that differ only by thousands separators or the unit suffixes `ms`, `s`, `tokens` compare equal; renderings of different numeric values compare unequal; and an index entry whose cited file or field is missing, or that is marked unresolved, fails the consistency check and is reported with its run id, file, field, file value and README value.

**Validates: Requirements 1.7, 1.8**

### Property 3: Case_3_Selector is deterministic and picks the documented maximum

*For all* plans and source trees, `selectCase3` returns the same selection on repeated calls with the same inputs, and the selected function is the one that is maximal under (ambiguity score descending, then source line count descending, then plan order) among functions with ambiguity score ≥ 1; when an override is supplied the selection's source is "operator override" and is never recorded as SIE or Composite output; when no candidate exists and no override is given the result is a skip with a reason.

**Validates: Requirements 4.1, 4.3, 4.6, 4.8**

### Property 4: Refusal attribution matches the Case 3 source

*For all* Case 3 selections, the refusal reason names the Case 3 source ("Composite_Signal heuristic" or "operator override"), and it attributes the refusal to the SIE classifier only when that function's stored SIE label is "ambiguous".

**Validates: Requirements 4.5**

### Property 5: Stub_Gate fails exactly the hollow ports and names every hit

*For all* generated Go file pairs, the Stub_Gate fails when a file contains a whole-word placeholder marker (`TODO`, `FIXME`, `unimplemented`, `not implemented`, `panic("todo")`, `stub`, each case-insensitive and matching `Stub` but not `stubborn`) and reports every match with marker, file and line; it fails when the non-test `.go` file contains a string literal of 6 or more characters that is present in the TypeScript test file and absent from the TypeScript source file and reports it with text and line; and it passes when neither condition holds.

**Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.6**

### Property 6: Stub_Gate failure overrides the verdict but preserves the build and test numbers

*For all* combinations of a `go` result and a Stub_Gate result, the overall verdict passes if and only if the build passed, every ported test passed, and the gate passed; and the verdict's build result, tests-passed and tests-total equal the values derived from the `go` result regardless of the gate outcome.

**Validates: Requirements 6.5**

### Property 7: Patch diff round-trips and PR-body numbers match the Audit_Log

*For all* sets of generated Go files written by a passing run, applying the Patch_Artifact unified diff to the pre-run output directory produces files byte-identical to the files the verifier checked, with zero rejected hunks; and every number in the PR body (tests passed, total, input tokens, output tokens, repairs) equals the corresponding field in the same run's Audit_Log, and the PR-body run id equals the Run_Directory's run id.

**Validates: Requirements 7.2, 7.6**

### Property 8: Cost and batch totals equal the sum of their entries

*For all* generated sets of Cost_Ledger entries and run verdicts, each SIE and LLM subtotal and total in the run report equals the sum of the matching entries rounded to 6 decimal places; a failed call still contributes one entry with outcome "failed"; an entry with an unknown price stays "unknown" (never 0) and any total that includes an unknown entry is marked incomplete with the count of unpriced entries; and every batch-table row's compile result, tests passed, tests total, repairs and token counts equal the corresponding Audit_Log values for that function.

**Validates: Requirements 8.5, 8.6, 8.8, 9.4**

### Property 9: Results chart round-trips from the AB table

*For all* committed AB tables, the chart generated by `chart-gen` has, for every bar, a (function, arm, value) triple equal to the corresponding AB_Table cell; a row marked "failed" draws the text "failed" and no numeric bar; and the regenerated chart's source data equals the committed chart's source data.

**Validates: Requirements 11.4, 11.5**

### Property 10: Secret redaction removes every key occurrence

*For all* texts and key values, redacting the text replaces every occurrence of a key value and of an authorization or API-key header value with `[redacted]`, so the output contains zero occurrences of the key value, while text that is not a key value is left unchanged.

**Validates: Requirements 15.9**

### Property 11: Secret scan reports the location without printing the value

*For all* files containing a planted key value, the Secret_Scan reports the file path and the 1-based line number of each match and exits non-zero, and no part of the matched value appears anywhere in the scan output; a file with no key value exits zero.

**Validates: Requirements 15.5, 15.10, 1.4**

### Property 12: Banned-word and em-dash checks flag exactly the violations

*For all* documents, the README check reports a problem for each whole-word, case-insensitive occurrence of a Banned_Word_List entry (giving file, line and word) and for each body paragraph containing more than one em-dash, and reports no problem for a document whose body has no banned word and at most one em-dash per paragraph; the Banned_Word_List file itself is excluded from the scan.

**Validates: Requirements 12.1, 12.2, 12.5**

## Error Handling

The design follows the agent's existing rule: a step that cannot run says so and stops; it never fabricates a result. New error paths:

- **Missing key, live path.** `migrate`/`ab`/`demo` without `--mock-llm` and without the needed key exits non-zero with a clear message naming the env var (existing behaviour in `buildLlm`/`buildSie`, reused). The SIE with-SIE arm never falls back to a scaffold silently.
- **Provider rejects the model (3.3).** A 4xx naming the model surfaces as `LebrelError`; the run exits non-zero, records the rejected model id in the Audit_Log, and writes no Go file.
- **Empty "length" completion (3.4).** Recorded as a `"failed"` run with finish reason and token counts; the verifier is not called and no fixture is substituted.
- **Secret scan cannot read key values (1.5, 15.8).** `secret-scan` exits non-zero, reports which key check did not run, and stages nothing; `evidence-add` aborts.
- **Secret scan finds a match (1.4, 15.5).** Exits non-zero, prints file and 1-based line only (never the value), leaves staged changes unmodified, and marks dependent Evidence_Index entries unresolved.
- **Chart generator cannot read the table or finds a missing field on a non-failed row (11.6).** Exits non-zero, names the missing table or row, and leaves the committed chart file unchanged (verified byte-for-byte).
- **Consistency check failure (1.8, 7 family).** `evidence-check` prints every failing entry (run id, file, field, file value, README value), one per line, and exits non-zero; the README is not committed until each is fixed or removed.
- **Guard denials (7.8, 14.6).** `G-DENY-8` denies PR/upstream-push actions; the command never executes and the denial is recorded with the rule id.
- **Audit chain broken in evidence (1.6).** `verifyChain` reports the first broken line; the evidence check fails the whole run so a tampered log cannot ship.

All scripts exit 0 on success and non-zero on any problem, printing a machine-readable summary (counts on success; one problem per line on failure), so they are usable as CI gates and pre-commit checks.

## Testing Strategy

### Dual approach

- **Property tests** (fast-check 4.x with vitest, the existing runner) cover the 12 properties above. fast-check is already resolvable in this project's toolchain; the design does not implement property testing from scratch. Each property test runs at least 100 iterations and carries a tag comment in the agreed format:

  `// Feature: inferathon-submission-upgrade, Property <n>: <property text>`

  Property tests live under `tests/` beside the existing suites (`tests/stub-gate.test.ts`, `tests/evidence-check.test.ts`, `tests/case3.test.ts`, `tests/cost.test.ts`, `tests/patch.test.ts`, `tests/chart.test.ts`, `tests/secret-scan.test.ts`, `tests/readme-check.test.ts`, plus generalised cases added to the existing `tests/audit.test.ts`).

- **Example and edge-case unit tests** cover concrete behaviour PBT does not: the existing fixtures passing the Stub_Gate unchanged (6.7); the three required Stub_Gate cases named in 6.8 (a marker port, a copied-answer port, a clean port); the chart generator's error exit leaving the file unchanged (11.6); the secret-scan planted-key and clean-file fixtures (15.10); `.env.example` listing every `src/` variable (14.9).

- **Integration tests (1–3 examples, no 100-iteration loops)** cover the external and I/O surfaces: one live-LLM `isValid` run end to end when a key is present (skipped when absent); the `format` live path recording a "failed" status on empty content (3.4/3.7); the SIE smoke path. These use the recorded/mock clients where a key is absent so `npm test` stays green offline.

- **Smoke / structural tests** check one-shot facts: README heading order and count (10.2), six badges with `style=for-the-badge` and `labelColor=0B0B0C` (10.4), the `<picture>` element with both `prefers-color-scheme` sources and non-empty alt text (10.11, 10.13), community files present and non-empty (14.1), and the link-check accept rules (10.10, 12.10).

- **Manual review, recorded in the Submission_Checklist** covers what cannot be asserted in code: the Demo_Video and GIF watched at 1x for keys on screen and for number agreement (5.7–5.9), the live Entry_Form fields (16.1), the README body prose pass (12.6), and competitor-source re-checks on submission day (13.6).

### Offline guarantee

`npm test`, `npm run secret-scan`, `npm run readme-check`, `npm run evidence-check` and `npm run chart-gen` all run with no network and no SIE/LLM key. Tests that need a live provider are skipped (not failed) when the key is absent. This keeps the honesty contract checkable on every commit and in CI. Note: `go build`/`go test`-dependent verifier tests require the Go toolchain and the `vendor/date-fns` checkout, which are recreated per the README Quick start; on a host without them those specific tests are skipped and the omission is reported, never silently passed.

### Ownership in testing

Per the owner rules, Kiro writes the security-critical and judgement tests (secret scan/redaction Properties 10–11, audit chain Property 1, Case 3 Properties 3–4, evidence consistency Properties 2 and 7–8) and reviews all others. CodeBuddy CLI may write the Stub_Gate, chart, cost-ledger and banned-word property and example tests (Properties 5, 6, 9, 12) against the interfaces defined above, one task per prompt in its own worktree, with the acceptance commands (`npm run build`, `npm test`, `npm run typecheck`) stated and "do not commit, do not push, do not deploy" in every prompt. Kiro reads each diff, runs the checks, and accepts or returns exact defects.
