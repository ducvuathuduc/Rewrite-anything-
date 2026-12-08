# Implementation Plan: inferathon-submission-upgrade

## Overview

This plan implements the approved design in TypeScript (the language of `src/`, `scripts/` and `tests/`), tested with vitest and, for the correctness properties, fast-check. Tasks are ordered by the 9 Dec 2026 deadline. All P0 work comes first, in dependency order:

1. tooling base, secret scan and redaction, evidence layer (these gate every published number and every commit);
2. measurement: A/B table, Case 2 live LLM, Case 3 honesty, guard rule `G-DENY-8`;
3. presentation: README check tooling, visual assets, community files, README rewrite;
4. demo GIF and video, submission checklist.

P1 work (Stub_Gate, Patch_Artifact, Cost_Ledger, batch run, pitch deck) starts only after the P0 checkpoint (task 17) passes. The Entry_Form submission (task 24) is the last task. If time runs out, submit straight after task 17 and leave P1 undone.

### Conventions used in every task

- **Writer tags.** `[Kiro]` means Kiro writes it itself (UI, README, visual assets, secret scan and redaction, audit chain, Case 3 selector, evidence check, guard rules, money math, provider error handling). `[CodeBuddy]` means it may be delegated to CodeBuddy CLI, one task per call, with Kiro reviewing the diff and running the acceptance commands itself. `[Owner]` means a step only the Owner can do (holds keys, logged-in browser, recording, key rotation, submitting, enabling git hooks).
- **CodeBuddy call.** From the task's worktree: `codebuddy -p "<prompt>" --permission-mode acceptEdits --output-format text`. The prompt names the task id, the requirement ids, the files it may touch, the files it must not touch, the acceptance commands, and "do not commit, do not push, do not deploy". No `-y` or `bypassPermissions`. Max 2 fix rounds; after that Kiro takes the task over.
- **Worktrees.** Work happens on feature branch `feat/submission-upgrade` (created in task 1.1 from `master`). Two tasks that run at the same time never share a checkout: each parallel CodeBuddy task gets `git worktree add ..\inferathon-wt\<task-id> -b wt/<task-id> feat/submission-upgrade`. Only Kiro merges a worktree branch back, after review and its own acceptance run. Only Kiro commits.
- **Standard acceptance (`ACC`).** `npm run typecheck && npm test && npm run build && npm run build:scripts`. Tasks add the new scripts they touch (`npm run secret-scan`, `npm run readme-check`, `npm run evidence-check`, `npm run chart-gen`, or `npm run checks`, which runs all of them).
- **Secrets.** No task writes, prints or commits a key value. Test fixtures use the obviously fake value `FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a`, which matches no provider key pattern and no real key.
- **Property tests.** fast-check with vitest, at least 100 runs each, tagged `// Feature: inferathon-submission-upgrade, Property <n>: <property text>`.

### Decisions made here (so no worker faces an open design question)

- `tsconfig.scripts.json` uses `rootDir: "."`, `include: ["scripts/**/*.ts"]`, `outDir: "dist-scripts"`, because `scripts/evidence-check.ts` imports `src/audit.ts` and `scripts/readme-check.ts`/`tests` import `src/guard.ts`. Compiled scripts therefore land at `dist-scripts/scripts/<name>.js`, and the npm scripts point there.
- Key redaction lives in `src/redact.ts` (the agent build has `rootDir: src` and needs it); `scripts/lib/redact.ts` re-exports it.
- The AB table parser `parseAbTable(md)` lives in `src/ab.ts` next to `abTable(rows)`, so `scripts/chart-gen.ts` and `src/patch.ts` share one parser.
- The guard gets `{ kind: "pr"; target: string }` and `args?: string[]` on the `git` action in `src/types.ts`. `G-DENY-8` matches any target or push remote containing `date-fns/date-fns` and is checked before `G-DENY-3`.
- Secret_Scan passes key values to git through stdin (`git grep -n -I -F -f -`), never through argv, and discards matched line content before printing.

## Tasks

### P0

- [x] 1. Tooling base
  - [x] 1.1 Add the script toolchain and feature branch `[CodeBuddy]` (Kiro runs `git switch -c feat/submission-upgrade` and `npm install` first)
    - Add devDependencies `fast-check@^4` and `tsx@^4` to `package.json`; regenerate `package-lock.json` with `npm install`.
    - Create `tsconfig.scripts.json` as stated in Decisions; add `dist-scripts/` to `.gitignore`.
    - Add npm scripts: `build:scripts` (`tsc -p tsconfig.scripts.json`), `secret-scan`, `readme-check`, `chart-gen`, `evidence-check`, `evidence-add` (each `node dist-scripts/scripts/<name>.js`), `test:json` (`vitest run --reporter=json --outputFile=dist-scripts/vitest.json`), and `checks` (`npm run typecheck && npm run build:scripts && npm run test:json && npm run secret-scan && npm run readme-check && npm run evidence-check`).
    - Create `scripts/` with a placeholder-free `scripts/lib/.gitkeep` only; no script bodies yet.
    - May touch: `package.json`, `package-lock.json`, `tsconfig.scripts.json`, `.gitignore`. Must not touch `src/`, `tests/`.
    - Acceptance: `npm run typecheck && npm test && npm run build`.
    - _Requirements: 12.8, 12.9, 15.3_

- [x] 2. Secret redaction and Secret_Scan (gates every commit)
  - [x] 2.1 Implement key redaction and wire it into every log writer `[Kiro]`
    - Create `src/redact.ts` exporting `redact(text: string, keyValues: string[]): string`: replaces every occurrence of each non-empty key value, every `Authorization:` / `authorization` header value, every `x-api-key` / `api-key` header value and every `Bearer <token>` with `[redacted]`; leaves all other text unchanged. Create `scripts/lib/redact.ts` that re-exports it.
    - Add `currentKeyValues()` to `src/config.ts` returning the SIE and Fireworks (and Lebrel) key values from env/`.env` without logging them.
    - Route every Audit_Log `append` detail, run report write, and terminal error print through `redact` in `src/audit.ts`, `src/run.ts`, `src/cli.ts` and `src/analyst/llm.ts` (provider error bodies included).
    - Acceptance: `ACC`.
    - _Requirements: 15.1, 15.9_
  - [ ]* 2.2 Write property test for redaction `[Kiro]`
    - **Property 10: Secret redaction removes every key occurrence**
    - File: `tests/redact.test.ts`. Generators: arbitrary text with keys planted at random offsets, header lines, and key-free text that must stay unchanged.
    - **Validates: Requirements 15.9**
  - [x] 2.3 Implement Secret_Scan `[Kiro]`
    - Create `scripts/secret-scan.ts` and `scripts/lib/key-source.ts`. Modes: `--paths <p...>` (files or directories), `--staged` (files in the git index), `--history` (every commit from `git rev-list --all`, which covers local branches, remote-tracking branches and tags), `--commit <sha>`. Default with no flag: `--staged --history` plus the tracked tree.
    - Checks: exact SIE and Fireworks key values read through `currentKeyValues()`; key patterns `sk-[A-Za-z0-9]{20,}`, `fw_[A-Za-z0-9]{20,}`, `Bearer\s+[A-Za-z0-9._-]{20,}`, `(api[_-]?key|secret|token)\s*[:=]\s*["']?[A-Za-z0-9._-]{24,}`. Also asserts `git check-ignore .env` reports `.env` ignored.
    - Output: one line per match `<commit-or-"worktree">:<path>:<1-based line>: <check name>`, never any part of the matched value. Exit 0 only with zero matches and every check run. Exit 1 on any match. Exit 2 when a key value cannot be read (name which check did not run; never report clean) or git fails.
    - History mode sends values via stdin (`git grep -n -I -F -f - <revs>`) and drops the matched line text.
    - Acceptance: `ACC`, then `npm run secret-scan` on the current repo exits 0 (or reports real findings to the Owner by path and line only).
    - _Requirements: 1.4, 1.5, 14.10, 15.1, 15.2, 15.3, 15.5, 15.8_
  - [x] 2.4 Write the required Secret_Scan fixture tests `[CodeBuddy]` (worktree `..\inferathon-wt\2.4`)
    - Create `tests/fixtures/secret-scan/planted.txt` holding `FAKE_SIE_VALUE_FOR_TEST_ONLY_7f3a` on line 3, and `tests/fixtures/secret-scan/clean.txt`.
    - `tests/secret-scan.test.ts`: set `SIE_API_KEY` to the fake value in the child process env; assert `planted.txt` is reported with path and line 3, exit 1, and the fake value absent from stdout and stderr; assert `clean.txt` exits 0; assert exit 2 and the "check not run" message when the key value is unset.
    - May touch: `tests/secret-scan.test.ts`, `tests/fixtures/secret-scan/**`. Must not touch `scripts/`, `src/`.
    - Acceptance: `ACC`.
    - _Requirements: 15.5, 15.8, 15.10_
  - [ ]* 2.5 Write property test for Secret_Scan output `[Kiro]`
    - **Property 11: Secret scan reports the location without printing the value**
    - File: `tests/secret-scan.property.test.ts`. Generate files with random line counts and planted fake values; assert reported lines equal planted lines and no substring of length ≥ 4 of the value appears in output.
    - **Validates: Requirements 15.5, 15.10, 1.4**
  - [x] 2.6 Add the pre-commit gate `[Kiro]`, then enable it `[Owner]`
    - Create `.githooks/pre-commit` (POSIX sh, works under Git for Windows) that runs `npm run build:scripts --silent && node dist-scripts/scripts/secret-scan.js --staged --history` and exits non-zero on any non-zero scan result, leaving the index untouched.
    - Owner step: run `git config core.hooksPath .githooks` (Kiro does not change git config).
    - Acceptance: stage `tests/fixtures/secret-scan/planted.txt` copy with the fake value set in env and confirm `git commit` is refused and the file stays staged; unstage afterwards.
    - _Requirements: 15.3, 15.5_

- [x] 3. Evidence layer (gates every published number)
  - [x] 3.1 Implement evidence types, number comparison and anchor extraction `[Kiro]`
    - Create `scripts/lib/numbers.ts` with `EvidenceEntry` / `EvidenceIndex` exactly as in the design (`llmLabel`, `unresolved` included).
    - `parsePublished(text)`: strips thousands separators and unit suffixes `ms`, `s`, `tokens`; returns a number or `null`.
    - `numbersEqual(a, b)`: numeric equality after `parsePublished`.
    - `extractAnchors(markdown)`: returns every `<value><!--@id-->` pair with its 1-based line.
    - `resolveField(evidenceDir, file, field)`: dotted path into JSON files; for `audit.jsonl`, the syntax `audit.jsonl#<event-name>[<n>].<dotted.path>` selects the n-th event of that name.
    - Acceptance: `ACC`.
    - _Requirements: 1.2, 1.7, 1.10_
  - [ ]* 3.2 Write property test for evidence-number comparison `[Kiro]`
    - **Property 2: Evidence-number comparison ignores separators and units only**
    - File: `tests/evidence-check.test.ts`. Generate integers and decimals rendered with and without separators and suffixes; different values must compare unequal; missing file, missing field and `unresolved` entries must fail with run id, file, field, file value and README value in the message.
    - **Validates: Requirements 1.7, 1.8**
  - [x] 3.3 Implement `evidence-check` `[Kiro]`
    - Create `scripts/evidence-check.ts`: load `docs/evidence/evidence-index.json` and `README.md`; fail on any anchor with no index entry, any index entry whose `number` is absent from the README, any field mismatch, any missing file or field, any `unresolved` entry, and any `mock LLM` entry whose README line lacks the text "mock LLM".
    - Second pass: run `AuditLog.verifyChain` (from `src/audit.ts`) on every `docs/evidence/**/audit.jsonl`; report intact, or broken with the first broken 1-based line.
    - Accept `--file <md>` (repeatable) so the pitch deck source and the AB table can be checked too.
    - Output one problem per line (run id, file, field, file value, README value) and exit 1; on success print entry, anchor and chain counts and exit 0.
    - Acceptance: `ACC`, then `npm run evidence-check` exits 0 on the empty seed index created in 3.5.
    - _Requirements: 1.6, 1.7, 1.8, 1.10, 5.6_
  - [ ]* 3.4 Write property test for audit-chain tamper detection `[Kiro]`
    - **Property 1: Audit chain detects any tampering at the first changed line**
    - File: extend `tests/audit.test.ts`. Generate event sequences, write through `AuditLog`, then apply one change, insert or delete; assert `brokenLine` is the first differing 1-based line.
    - **Validates: Requirements 1.6**
  - [x] 3.5 Implement `evidence-add` and seed the Evidence_Directory `[Kiro]`
    - Create `scripts/evidence-add.ts <run-id...>`: require `report.md`, `results.json` and `audit.jsonl` in `runs/<run-id>/` (also copy `cost.jsonl` and `*.patch` / `pr-body.md` when present); on a missing run or file, report the run id and missing names and copy nothing.
    - Copy byte for byte to `docs/evidence/<run-id>/`, then run Secret_Scan `--paths` on the copy. On a match, list path and line only and set `unresolved: true` on every index entry citing that file. On scan exit 2, print "scan did not complete" and print no `git add` lines. On a clean scan, print the exact `git add` lines for the Owner/Kiro to run; the script itself never stages.
    - Create `docs/evidence/evidence-index.json` (`{"entries": []}`) and `docs/evidence/README.md` explaining the layout, the anchor syntax and the `resolveField` syntax.
    - Acceptance: `ACC`, then `npm run evidence-add -- <an existing local run id>` copies and scans (do not commit the copy yet).
    - _Requirements: 1.1, 1.3, 1.4, 1.5, 1.9_
  - [ ]* 3.6 Write unit tests for `evidence-add` `[CodeBuddy]` (worktree `..\inferathon-wt\3.6`)
    - File: `tests/evidence-add.test.ts` using temp directories: missing `audit.jsonl` reports the name and copies nothing; scan exit 2 prints no `git add` line; planted fake value marks the citing entry `unresolved`; byte-identical copy on the clean path.
    - May touch: `tests/evidence-add.test.ts`, `tests/fixtures/evidence/**`. Must not touch `scripts/`, `src/`.
    - Acceptance: `ACC`.
    - _Requirements: 1.1, 1.4, 1.5, 1.9_

- [ ] 4. Checkpoint: evidence and secret gates
  - Run `npm run checks` and `npm run build`; ensure all tests pass, ask the user if questions arise.

- [x] 5. With-SIE versus without-SIE measurement (Requirement 2)
  - [x] 5.1 Extend `ABRow`, `abTable` and add `parseAbTable` `[Kiro]`
    - In `src/ab.ts`: the `ABRow` fields from the design; record model, template id, temperature and output-token limit in each arm's Run_Directory (`results.json` `settings`); assert both arms share them and differ only by the SIE context block.
    - Failed rows (provider error or no Go content) render `failed` with finish reason and run id and empty compile/test/time cells, never 0; built-but-failing rows keep measured values.
    - N column per row; caption with the single-observation wording when any N < 5 and none of "significant", "consistent", "consistently", "on average", "reliably", "proves".
    - Model mismatch within a function marks the pair `not comparable: model mismatch`. Every run is listed with its own run id and token limit; rows under different shared settings are grouped separately, never mixed.
    - SIE column: credit when SIE reports it, else per-capability call counts with "credit not reported"; without-SIE arm shows 0 calls.
    - Each numeric cell is emitted with its `<!--@id-->` anchor. `parseAbTable(md)` reads the rendered table back into `ABRow[]`.
    - Acceptance: `ACC`.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11_
  - [x] 5.2 Write the AB table generator `[CodeBuddy]` (worktree `..\inferathon-wt\5.2`)
    - Create `scripts/ab-table.ts`: reads `docs/evidence/ab-runs.json` (list of `{functionName, arm, runId}`), loads each run's `results.json` and `audit.jsonl` from `docs/evidence/<runId>/`, builds rows with `src/ab.ts`, writes `docs/evidence/ab-table.md`, and appends matching entries to `docs/evidence/evidence-index.json`. Add npm script `ab-table`.
    - Fails non-zero when a with-SIE run's audit shows no live SIE call (context from cache, scaffold or mock).
    - May touch: `scripts/ab-table.ts`, `package.json` (one script line). Must not touch `src/`.
    - Acceptance: `ACC`, `npm run evidence-check`.
    - _Requirements: 2.1, 2.2, 2.8_
  - [ ]* 5.3 Write unit tests for the AB table `[CodeBuddy]` (worktree `..\inferathon-wt\5.3`)
    - Extend `tests/ab.test.ts`: failed row has empty cells and finish reason; lower with-SIE row is kept in place; N < 5 caption contains none of the forbidden words; model mismatch label; mixed settings are not merged; `parseAbTable(abTable(rows))` returns the rows.
    - May touch: `tests/ab.test.ts`. Must not touch `src/`.
    - Acceptance: `ACC`.
    - _Requirements: 2.4, 2.6, 2.7, 2.8, 2.10, 2.11_
  - [x] 5.4 Run live A/B for `isValid` and `format` and commit the evidence `[Owner]` keys in local `.env`, `[Kiro]` runs and records
    - Run `node dist/cli.js ab isValid --approve` and `node dist/cli.js ab format --approve` with a live SIE key and a live LLM key (after task 6 lands, so model and token fields are recorded). Keep every run, failed runs included.
    - `npm run evidence-add -- <run ids>`, list them in `docs/evidence/ab-runs.json`, `npm run ab-table`, then `npm run secret-scan` and `npm run evidence-check`.
    - _Requirements: 2.1, 2.10, 1.1_

- [x] 6. Live-LLM generation for Case 2 `format` (Requirement 3)
  - [x] 6.1 Configured model, requested-model audit and rejected-model stop `[Kiro]`
    - `src/config.ts`, `src/cli.ts`: model id from `--model` or `FIREWORKS_MODEL` / `LEBREL_MODEL`; router default only when none set.
    - `src/analyst/llm.ts`, `src/analyst/index.ts`: record `requestedModel` in every `llm_call` audit detail, separate from the provider-returned model name. A provider 4xx naming the model raises `ModelRejectedError(modelId)`.
    - `src/run.ts`: `ModelRejectedError` propagates; the CLI writes the error (redacted) to the Audit_Log and terminal, writes no Go file, exits non-zero.
    - Acceptance: `ACC`.
    - _Requirements: 3.1, 3.2, 3.3_
  - [x] 6.2 Empty "length" completion, "not reported" tokens and unported cases `[Kiro]`
    - `src/analyst/llm.ts`: empty content with finish reason `length` throws `LebrelError` carrying finish reason, reasoning tokens and completion tokens.
    - `src/types.ts`, `src/run.ts`: add `RunResult.status = "failed"` (distinct from `"fail"`); record the three values in the Audit_Log; skip the Verifier. Token fields become `number | "not reported"` at the audit and report boundary, for every call including repairs, never 0 when missing.
    - Run report: compile result, Go cases passed of ported, TS case total, and every unported TS case by name or "none" (from `compareCaseLists`).
    - Acceptance: `ACC`.
    - _Requirements: 3.4, 3.5, 3.6_
  - [x] 6.3 Demo labels "live LLM" and never substitutes a fixture `[Kiro]`
    - `src/demo.ts`, `src/cli.ts`: without `--mock-llm`, each case prints and reports "live LLM"; a failed live call marks the case "failed" with finish reason or error and continues; the live path has no code route to `src/analyst/fixtures.ts`.
    - Acceptance: `ACC`.
    - _Requirements: 3.8, 3.9_
  - [ ]* 6.4 Write unit tests for the live-LLM failure paths `[CodeBuddy]` (worktree `..\inferathon-wt\6.4`)
    - Extend `tests/analyst.test.ts` and `tests/run.test.ts` with a scripted mock client: empty `length` response gives status "failed" and no Verifier call; rejected model exits with no Go file; missing usage gives "not reported"; demo live path with a failing client reports "failed" and never calls the fixture.
    - May touch: `tests/analyst.test.ts`, `tests/run.test.ts`. Must not touch `src/`.
    - Acceptance: `ACC`.
    - _Requirements: 3.3, 3.4, 3.5, 3.9_
  - [x] 6.5 Try live `format` with configured models and record every attempt `[Owner]` keys, `[Kiro]` runs
    - Run `node dist/cli.js migrate format --approve --model <id>` for the router default and at least one non-reasoning Fireworks model; `evidence-add` every run, failures included, so Requirement 3.7 has model, finish reason and run id per attempt.
    - _Requirements: 3.2, 3.5, 3.7_

- [x] 7. Honest Case 3 selection (Requirement 4)
  - [x] 7.1 Implement the Case_3_Selector `[Kiro]`
    - Create `src/sie/case3.ts` with `Case3Selection` and `selectCase3(plan, sourceDir, classifyResults, override?)` exactly as in the design: keep composite rows with ambiguity ≥ 1; rank by score desc, source lines desc, then plan order; skip with reason when empty and no override; attach stored SIE label and score or "not available" without calling SIE; override sets source "operator override" and `overrideValue` only.
    - Export `refusalReason(selection)`: names the Case 3 source; mentions the SIE classifier only when the stored label is "ambiguous".
    - Acceptance: `ACC`.
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6, 4.7, 4.8_
  - [x] 7.2 Wire the selector into the demo `[Kiro]`
    - `src/demo.ts`, `src/cli.ts`: Case 3 uses `selectCase3` with `sie-jobs/classify-253/results.jsonl`; `--difficulty <trivial|medium|hard|ambiguous>` is the override. Record all selection fields in the Audit_Log and run report; refusal writes zero files and makes zero LLM calls; skip path records "skipped" and writes nothing.
    - Acceptance: `ACC`, then `node dist/cli.js demo --mock-llm` shows Case 3 = `parse`, source "Composite_Signal heuristic", SIE label "medium".
    - _Requirements: 4.1, 4.2, 4.3, 4.5, 4.6_
  - [ ]* 7.3 Write property test for Case 3 determinism and ranking `[Kiro]`
    - **Property 3: Case_3_Selector is deterministic and picks the documented maximum**
    - File: `tests/case3.test.ts`. Generate synthetic composite rows (scores 0..3, line counts, plan order) and optional override.
    - **Validates: Requirements 4.1, 4.3, 4.6, 4.8**
  - [ ]* 7.4 Write property test for refusal attribution `[Kiro]`
    - **Property 4: Refusal attribution matches the Case 3 source**
    - File: `tests/case3.test.ts`.
    - **Validates: Requirements 4.5**
  - [ ]* 7.5 Write example tests for Case 3 on the real data `[CodeBuddy]` (worktree `..\inferathon-wt\7.5`)
    - File: `tests/case3.examples.test.ts`: real `plan.json` + `vendor/date-fns` picks `parse` (skip with a reported reason when `vendor/` is absent); a function missing from classify results gives "not available"; refusal run leaves the output directory empty and the LLM mock uncalled.
    - May touch: `tests/case3.examples.test.ts`. Must not touch `src/`.
    - Acceptance: `ACC`.
    - _Requirements: 4.4, 4.5, 4.7_
  - [x] 7.6 Record the Case 1, Case 3 and blocked-push demo runs as evidence `[Kiro]` (`[Owner]` keys for the live run)
    - Run `node dist/cli.js demo` (live) and, if needed, `--mock-llm`; `evidence-add` the run ids; confirm the Case 3 function and source in the Audit_Log match what the README will print.
    - _Requirements: 1.1, 4.4, 5.1_

- [x] 8. Guard rule `G-DENY-8` (needed by SECURITY.md)
  - [x] 8.1 Add the upstream push / pull-request deny `[Kiro]`
    - `src/types.ts`: add `{ kind: "pr"; target: string }` to `GuardAction` and `args?: string[]` to the `git` action.
    - `src/guard.ts`: `G-DENY-8` denies any `pr` action and any `git push` / `exec git push` whose remote or args contain `date-fns/date-fns`, checked before `G-DENY-3`; the denial is written to the Audit_Log with the rule id by the existing caller.
    - Acceptance: `ACC`.
    - _Requirements: 7.7, 7.8, 14.6_
  - [ ]* 8.2 Write guard unit tests for `G-DENY-8` `[CodeBuddy]` (worktree `..\inferathon-wt\8.2`)
    - Extend `tests/guard.test.ts`: `pr` to upstream denied with `G-DENY-8`; push to upstream URL denied with `G-DENY-8`; plain `git push` still `G-DENY-3`.
    - May touch: `tests/guard.test.ts`. Must not touch `src/`.
    - Acceptance: `ACC`.
    - _Requirements: 7.8_

- [ ] 9. Checkpoint: product P0
  - Run `npm run checks` and `npm run build`; ensure all tests pass, ask the user if questions arise.

- [x] 10. README check tooling (Requirements 10, 12, 13, 18)
  - [x] 10.1 Banned_Word_List and matcher `[CodeBuddy]` (worktree `..\inferathon-wt\10.1`)
    - Create `docs/banned-words.txt` with the glossary list plus each inflected form on its own line (e.g. `leverage`, `leveraging`, `leveraged`, `seamless`, `seamlessly`, `effortless`, `effortlessly`, `robustly`, `delving`, `unleashing`, `supercharged`).
    - Create `scripts/lib/banned-words.ts`: `loadBannedWords(path)`, `findBanned(text) → {line, word}[]`, case-insensitive whole-word.
    - May touch: those two files. Acceptance: `ACC`.
    - _Requirements: 12.1, 12.2_
  - [x] 10.2 Style rules `[CodeBuddy]` (worktree `..\inferathon-wt\10.2`)
    - Create `scripts/lib/style-check.ts`: body-paragraph splitter (paragraphs, list items, blockquotes; excludes headings, fenced code, tables, HTML blocks); ≤ 1 em-dash per paragraph; zero emoji outside `## News`, ≤ 1 per News entry before its date; README ≤ 400 lines; superlatives "first|only|best|unique|novel" only with a URL in the same sentence in the description, headline paragraph and "Compared with other tools"; forbidden N<5 words near AB results.
    - May touch: `scripts/lib/style-check.ts`. Acceptance: `ACC`.
    - _Requirements: 2.7, 12.4, 12.5, 12.7, 13.8_
  - [x] 10.3 Link check `[CodeBuddy]` (worktree `..\inferathon-wt\10.3`)
    - Create `scripts/lib/link-check.ts`: relative links and image paths must resolve to files tracked by git (`git ls-files`); in-page anchors must match a README heading slug; external URLs must end at HTTP 200 within 10 s and ≤ 5 redirects (injectable `fetch` for tests); `--offline` skips external URLs and says so in the summary.
    - May touch: `scripts/lib/link-check.ts`. Acceptance: `ACC`.
    - _Requirements: 10.13, 12.10_
  - [x] 10.4 README structure rules `[CodeBuddy]` (worktree `..\inferathon-wt\10.4`)
    - Create `scripts/lib/readme-structure.ts`: pre-H2 element order; exact H2 list and order; six badges in order with `style=for-the-badge` and `labelColor=0B0B0C`; `<picture>` with dark and light `prefers-color-scheme` sources; non-empty alt text on every image; one test-count value everywhere, equal to `numPassedTests` in `dist-scripts/vitest.json`, and no "passing" badge when `numFailedTests > 0`; exactly one `### Roadmap` inside Results after "Where the numbers stop", five entries each labelled "planned", ≤ 30 words, no number with unit, run id, anchor or date.
    - May touch: `scripts/lib/readme-structure.ts`. Acceptance: `ACC`.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.11, 10.12, 10.13, 18.1, 18.2, 18.3_
  - [x] 10.5 Wire `readme-check` `[CodeBuddy]` (worktree `..\inferathon-wt\10.5`)
    - Create `scripts/readme-check.ts`: scans `README.md` and every `docs/` file it links to directly (excluding `docs/banned-words.txt`) with 10.1–10.4; `--file <md>` adds extra files (pitch deck source). Prints every problem as `<path>:<line>: <word|char|link|rule>` and exits 1; on success prints file and link counts and exits 0.
    - May touch: `scripts/readme-check.ts`. Acceptance: `ACC`, `npm run test:json && npm run readme-check -- --offline` (expected to fail on the current README; failures are the work list for task 13).
    - _Requirements: 12.1, 12.8, 12.9_
  - [ ]* 10.6 Write property test for banned-word and em-dash checks `[CodeBuddy]` (worktree `..\inferathon-wt\10.6`)
    - **Property 12: Banned-word and em-dash checks flag exactly the violations**
    - File: `tests/readme-check.test.ts`.
    - **Validates: Requirements 12.1, 12.2, 12.5**
  - [ ]* 10.7 Write unit tests for structure and link rules `[CodeBuddy]` (worktree `..\inferathon-wt\10.7`)
    - File: `tests/readme-structure.test.ts`: wrong H2 order, five badges, missing dark source, empty alt, two test counts, Roadmap with a date, link to an untracked file, external 404 and timeout via the injected fetch.
    - **Validates: Requirements 10.2, 10.4, 10.11, 10.12, 10.13, 12.10, 18.3**

- [x] 11. Visual assets (Requirement 11)
  - [x] 11.1 Header SVGs `[Kiro]`
    - Create `docs/assets/header-light.svg` and `docs/assets/header-dark.svg`: original logo mark, wordmark "Verifiable Migration Agent", italic tagline ≤ 80 characters, contrast ≥ 4.5:1 (record the computed ratios in an XML comment), no third-party logos, ≤ 1 MB, width scales to 390 px (`viewBox`, no fixed pixel width).
    - _Requirements: 11.1, 11.2, 11.10, 11.11, 10.10_
  - [x] 11.2 Results chart generator `[Kiro]`
    - Create `scripts/chart-gen.ts`: reads `docs/evidence/ab-table.md` via `parseAbTable`; writes `docs/assets/results-chart.svg` with three panels (tests passed of total; total tokens = input + output; verify time in s), one bar pair per function, with-SIE highlight colour and without-SIE grey, each bar labelled with arm and value, N per function, "failed" text and no bar for failed rows, "mock LLM" inside the image when any row is mock. Embed the source data as JSON in `<metadata id="chart-data">`.
    - On an unreadable table or a non-failed row missing a needed value: name the table or row, exit 1, and write nothing (write to a temp file and rename only on success).
    - Acceptance: `ACC`, `npm run chart-gen`.
    - _Requirements: 11.3, 11.4, 11.5, 11.6, 11.9_
  - [ ]* 11.3 Write property test for chart round trip `[CodeBuddy]` (worktree `..\inferathon-wt\11.3`)
    - **Property 9: Results chart round-trips from the AB table**
    - File: `tests/chart.test.ts`. Generate `ABRow[]` (some failed), render the table, run the generator in a temp dir, parse `chart-data`, compare.
    - **Validates: Requirements 11.4, 11.5**
  - [ ]* 11.4 Write unit test for chart error exit `[CodeBuddy]` (worktree `..\inferathon-wt\11.4`)
    - File: `tests/chart-errors.test.ts`: missing table and a row missing tokens exit 1, name the problem, and leave an existing chart file byte-identical.
    - **Validates: Requirements 11.6**
  - [x] 11.5 Architecture diagram `[Kiro]`
    - Create `docs/assets/architecture.mmd` (editable source) and `docs/assets/architecture.svg`: plan → classify → context → generate → guard → write → verify → repair → audit log with arrows, SIE steps and LLM steps each with a unique fill and "SIE"/"LLM" tag, legend SIE/LLM/local, ≤ 1 MB, scales to 390 px.
    - _Requirements: 11.7, 11.10, 11.11_

- [x] 12. Community files (Requirement 14)
  - [x] 12.1 CODE_OF_CONDUCT.md and CONTRIBUTING.md `[Kiro]` (ask the Owner for the enforcement contact method first)
    - `CODE_OF_CONDUCT.md`: Contributor Covenant 2.1 verbatim, enforcement contact filled, no bracketed placeholder.
    - `CONTRIBUTING.md`: copyable `npm ci`, `npm test`, `npm run typecheck`, `npm run build` (each verified to exit 0 on a fresh clone in a temp dir), plus `npm run checks`; the four honesty rules.
    - _Requirements: 14.1, 14.3, 14.4, 14.8_
  - [x] 12.2 SECURITY.md and LICENSE `[Kiro]`
    - `SECURITY.md`: one private channel (GitHub private vulnerability reporting), "do not open a public issue"; every deny and hold rule in `src/guard.ts` by id (`G-DENY-1`, `G-DENY-2`, `G-DENY-3`, `G-DENY-4`, `G-DENY-5`, `G-DENY-6`, `G-DENY-8`, `G-DENY-DRYRUN`, `G-DENY-EXEC`, `G-GATE-7`); key handling (env or gitignored `.env` only).
    - `LICENSE`: confirm MIT, year 2026, Owner name; fix only if different.
    - _Requirements: 14.1, 14.2, 14.5, 14.6, 14.7_
  - [x] 12.3 Update `.env.example` `[Kiro]`
    - List every variable read under `src/` (grep `process.env` and `readEnv`), including `FIREWORKS_API_KEY=`, `FIREWORKS_BASE_URL`, `FIREWORKS_MODEL`, `LEBREL_API_KEY=`, `SIE_API_KEY=`, `GO_BIN`; every `_API_KEY` empty; non-secrets empty or the public default the code uses. Run `npm run secret-scan -- --paths .env.example`.
    - _Requirements: 14.9, 14.10_
  - [ ]* 12.4 Write consistency tests for community files `[CodeBuddy]` (worktree `..\inferathon-wt\12.4`)
    - File: `tests/community-files.test.ts`: the four files exist and are non-empty; every `ruleId: "G-DENY-*"` / `"G-GATE-*"` literal in `src/guard.ts` appears in `SECURITY.md`; every env name read in `src/` appears in `.env.example`, and every `_API_KEY` line has an empty value; no `[` `]` placeholder in `CODE_OF_CONDUCT.md`.
    - **Validates: Requirements 14.1, 14.6, 14.8, 14.9**

- [ ] 13. README rewrite (Requirements 10, 12, 13, 18, plus 3.7 and 4.4)
  - [x] 13.1 Write README.md to the FreeHand structure `[Kiro]`
    - Rewrite `README.md` per the design skeleton: themed `<picture>` header, six badges, H1, Infer-a-thon/SIE blockquote, bold description, ≤ 3-sentence headline paragraph, "Use it with ..." naming live SIE key, live LLM provider, Go toolchain and the pinned date-fns commit hash, nav row, status blockquote (user-permission `go build`/`go test`, `--approve`, mock cases by name), results chart.
    - H2 sections in the required order; Demo holds the GIF slot; The idea holds the architecture SVG and the "Decision | Typical migration agent | This agent" table (≥ 3 rows, no deferred item presented as current); Results holds the AB table from `docs/evidence/ab-table.md`, Case 1/2/3 results, "Where the numbers stop" (classifier negative result 247/1 with `endOfToday` 0.48 vs 0.41, failed AB rows, Case 2 live status if failed with model, finish reason and run id per attempt, every mock result), then `### Roadmap` with the five planned items.
    - Every measured number carries its `<!--@id-->` anchor, its run id or index link, and "live LLM"/"mock LLM". ≤ 400 lines; detail goes to linked `docs/` files.
    - Acceptance: `npm run test:json && npm run readme-check -- --offline` passes except the external links and the GIF/video URLs filled in task 15.
    - _Requirements: 3.7, 4.4, 10.1–10.13, 12.1, 12.3, 12.4, 12.5, 12.7, 18.1–18.5_
  - [x] 13.2 Write "Compared with other tools" from live sources `[Kiro]`
    - Read go-anything's public repository live; state the libraries-ported figure, record/replay differential checks and fuzzing as its source states them; at most 3 other tools; the four Agent items only, each linked to an Evidence_Index entry or a committed test file plus a passing test name; one source URL and DD/MM/YYYY read date per competitor claim. Drop any Agent item without evidence or passing test.
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.7, 13.8_
  - [x] 13.3 Fill the Evidence_Index for every README anchor `[Kiro]`
    - Add an entry to `docs/evidence/evidence-index.json` for each anchor not produced by `ab-table`, with run id, file, field and `llmLabel`.
    - Acceptance: `npm run evidence-check` exits 0; `npm run secret-scan` exits 0.
    - _Requirements: 1.2, 1.7, 1.10, 12.3_
  - [ ] 13.4 Read every README body paragraph and fix fragments and passives `[Owner]`
    - Owner reads the staged README, Kiro applies the edits, and the review date goes into `docs/submission-checklist.md`.
    - _Requirements: 12.6_

- [ ] 14. Checkpoint: presentation P0
  - Run `npm run checks` (online link check) and `npm run build`; open the README on github.com from the pushed feature branch at a 390 px viewport in light and dark theme. Ensure all tests pass, ask the user if questions arise.

- [ ] 15. Demo GIF and Demo_Video (Requirement 5)
  - [x] 15.1 Update the shot list and recording script `[Kiro]`
    - Rewrite `docs/demo-video-script.md` with the five shots (a)–(e), run id on screen ≥ 2 s per shot, 120–180 s total at ≥ 1920×1080, "mock LLM" on every mock frame, playback multiplier on any sped-up or trimmed portion, and the exact commands per shot; add the `asciinema rec` and `agg --cols 100 --font-size <n> --speed <x>` commands for the GIF.
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.10_
  - [x] 15.2 Write the recording converter fallback `[CodeBuddy]` (worktree `..\inferathon-wt\15.2`)
    - Create `scripts/typescript-to-cast.ts`: converts a `script` recording (`docs/demo-recording/*.typescript` + `*.timing`) to asciicast v2 with a given width ≤ 100 columns; plus a small unit test `tests/typescript-to-cast.test.ts`.
    - May touch: those two files. Acceptance: `ACC`.
    - _Requirements: 5.3_
  - [x] 15.3 Record the GIF, review it, commit it `[Owner]` record and watch at 1x, `[Kiro]` caption and index
    - Owner records one `isValid` run and renders `docs/assets/demo.gif` (≤ 60 s, ≤ 10 MB, ≥ 900 px wide, ≤ 100 columns), watches it at 1x for keys, tokens and `.env` content (discard and re-record on any hit).
    - Kiro adds the `<sub>` caption (command, provider model or "mock LLM", multiplier, run id), alt text, and index entries for every number in the GIF; `evidence-add` the run; `npm run secret-scan`, `npm run evidence-check`.
    - _Requirements: 5.3, 5.4, 5.6, 5.7, 5.8, 5.9, 11.8_
  - [ ] 15.4 Record and publish the Demo_Video `[Owner]`, link it `[Kiro]`
    - Owner records per `docs/demo-video-script.md`, watches at 1x, re-records any shot whose numbers differ from the index or that shows a key, uploads, and gives Kiro the public URL. Kiro sets the demo-video badge link and adds index entries for spoken or shown numbers.
    - _Requirements: 5.1, 5.2, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 10.5_

- [ ] 16. Submission_Checklist (Requirements 15, 16, 19)
  - [x] 16.1 Create the checklist `[Kiro]`
    - Create `docs/submission-checklist.md`: binding deadline 9 Dec 2026 and overall status "not ready" at the top; both deadline sources as stated (Geek Room mail 08/12/2026 04:05: 9 Dec 2026, time and time zone as given or "not stated"; Geek Space page: 20 Dec 2026 11:30 PM, time zone "not stated" unless printed); a field table (label, required/optional, read time with UTC offset, asset or "missing" plus producing requirement id); per-asset check columns (a)–(d); the 12.6 review date row; the final secret-scan row; the submission record row.
    - _Requirements: 16.1, 16.2, 16.3, 16.4, 16.7, 16.8_
  - [x] 16.2 Read the live Entry_Form while logged in `[Owner]` (do this early, on 8 Dec)
    - Owner reads `https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked` and gives Kiro every field label and required mark; Kiro records them with the read time and offset. If the form cannot be read, list GitHub URL, pitch deck and demo video as "unverified" with the reason. If the pitch deck is required, move task 22 into P0 before task 17.
    - Form read by the Owner on 08/12/2026. Required: team leader name, phone, team name, member names, member emails, Track (Agentic Businesses in India / Agentic Engineering), public GitHub repo. Optional: "Demo Link (If any)" (filled by the Homepage, task 16.4/16.5) and "PPT (If any)". The PPT is optional, so task 22 stays P1.
    - _Requirements: 16.1, 16.4, 16.7, 16.11, 17_
  - [ ] 16.3 Verify every asset and run the final secret scan `[Owner]` logged-out checks, `[Kiro]` records
    - For each asset: logged-out open, video length, numbers vs index (`npm run evidence-check`), commit hash. Failed checks mark the asset "not verified" and keep earlier results.
    - `npm run secret-scan` over the candidate commit and full history; record date, time and result. On a history hit, the Owner rotates that key before submitting and the checklist records commit, path, key name and rotation date (no value). No history rewrite without Owner approval.
    - _Requirements: 15.4, 15.6, 15.7, 16.5, 16.6, 16.8, 13.6_
  - [x] 16.4 Build the product homepage `[Kiro]`
    - Load the `frontend-design` skill first. Create `site/index.html`, `site/styles.css`, `site/assets/*` (copied from `docs/assets/`), optional `site/copy.js` and optional `scripts/site-build.ts` (injects Evidence_Index values before each `<!--@id-->` anchor). Sections in order: hero (name, one-line description, "Install" and "View on GitHub" CTAs), demo, how it works, results (AB_Table numbers with run id and live/mock label), install and setup, download, safety, comparison with go-anything, footer. Light/dark via `prefers-color-scheme`, no third-party hosts or trackers. Every number carries its README `<!--@id-->` anchor; final values are injected by `scripts/site-build.ts` after 13.3.
    - Acceptance: `npm run build:scripts`; `npm run secret-scan -- --paths site`; `npm run evidence-check -- --file site/index.html`; `npm run readme-check -- --file site/index.html`; headless Edge screenshots at 390 px and 1440 px (light and dark) with no horizontal scroll; `site/` weight ≤ 1.5 MB excluding the GIF.
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.10, 19.11, 19.12, 19.13, 19.14, 19.15, 19.16, 19.17, 19.18_
  - [ ] 16.5 Deploy the homepage to Cloudflare Pages `[Owner]` wrangler login, `[Kiro]` deploys and records
    - After Owner approval and `npx wrangler login` by the Owner, Kiro runs `npx wrangler pages deploy site --project-name <name>`, opens the https URL logged out (expect HTTP 200), records it in `docs/submission-checklist.md` as the "Demo Link (If any)" asset, and links it from the README badge or nav row. If the deploy is not possible before the deadline, use the GitHub Pages or repository URL and record why in the checklist.
    - _Requirements: 19.19, 19.20, 19.21, 16.4_

- [ ] 17. Checkpoint: P0 ready to submit
  - Run `npm ci`, `npm run build`, `npm run checks` on the candidate commit; confirm the checklist shows "ready". Ensure all tests pass, ask the user if questions arise. If the deadline is close, go straight to task 24.

### P1 (only after task 17 passes)

- [ ] 18. Stub_Gate (Requirement 6, P1)
  - [x] 18.1 Implement `runStubGate` `[CodeBuddy]` (worktree `..\inferathon-wt\18.1`)
    - Create `src/verifier/stub-gate.ts` with `StubGateResult` and `runStubGate` per the design: markers `TODO`, `FIXME`, `unimplemented`, `not implemented`, `panic("todo")`, `stub` (case-insensitive whole word, both files, comments and strings included); copied answers = string literals ≥ 6 chars in the TS test file and not in the TS source, found in the non-test `.go` file; every hit with marker or text, file and line.
    - May touch: `src/verifier/stub-gate.ts`. Acceptance: `ACC`.
    - _Requirements: 6.1, 6.2, 6.3, 6.4, 6.6_
  - [x] 18.2 Wire the gate into the verdict `[CodeBuddy]`, Kiro reviews (changes the verdict)
    - `src/verifier/index.ts`: optional `stubGate` input; overall pass requires build pass, all ported tests pass and gate pass; build result and pass count unchanged in the verdict. `src/run.ts`: pass the four texts, write gate result ("passed" or every hit) to the run report and Audit_Log.
    - May touch: `src/verifier/index.ts`, `src/run.ts`. Acceptance: `ACC`.
    - _Requirements: 6.5, 6.6, 6.7_
  - [ ] 18.3 Write the required Stub_Gate tests `[CodeBuddy]` (worktree `..\inferathon-wt\18.3`)
    - File: `tests/stub-gate.test.ts`: marker port fails with marker and line asserted; copied-answer port fails with string and line asserted; clean port passes; `isValid` and `format` fixtures from `src/analyst/fixtures.ts` pass with verdict and pass count unchanged. No network, no live LLM.
    - Acceptance: `ACC`.
    - _Requirements: 6.7, 6.8_
  - [ ]* 18.4 Write property test for Stub_Gate detection `[CodeBuddy]` (worktree `..\inferathon-wt\18.4`)
    - **Property 5: Stub_Gate fails exactly the hollow ports and names every hit**
    - File: `tests/stub-gate.property.test.ts`.
    - **Validates: Requirements 6.1, 6.2, 6.3, 6.4, 6.6**
  - [ ]* 18.5 Write property test for verdict composition `[CodeBuddy]` (worktree `..\inferathon-wt\18.5`)
    - **Property 6: Stub_Gate failure overrides the verdict but preserves the build and test numbers**
    - File: `tests/verifier-verdict.property.test.ts`.
    - **Validates: Requirements 6.5**

- [ ] 19. Patch_Artifact (Requirement 7, P1)
  - [x] 19.1 Implement the patch writer `[CodeBuddy]` (worktree `..\inferathon-wt\19.1`)
    - Create `src/patch.ts`: `writePatchArtifact(runDir, {before, after, runId, functionName, model, testCommand, passed, total, unported, abRows})` writes `changes.patch` (unified diff of every written Go file) and `pr-body.md` (all fields, "none" / "no A/B run" for empty sections, numbers from the Audit_Log values passed in). AB rows come from `parseAbTable` on `docs/evidence/ab-table.md`.
    - May touch: `src/patch.ts`. Acceptance: `ACC`.
    - _Requirements: 7.1, 7.4, 7.5_
  - [ ] 19.2 Wire the patch writer into the run loop `[CodeBuddy]`, Kiro reviews
    - `src/run.ts`: write the artifact only on an overall pass (build, tests, Stub_Gate); on fail or refusal write none and record the reason in the Audit_Log. No PR or push command anywhere.
    - May touch: `src/run.ts`. Acceptance: `ACC`.
    - _Requirements: 7.1, 7.3, 7.7_
  - [ ]* 19.3 Write property test for patch round trip and PR-body numbers `[CodeBuddy]` (worktree `..\inferathon-wt\19.3`)
    - **Property 7: Patch diff round-trips and PR-body numbers match the Audit_Log**
    - File: `tests/patch.test.ts` (apply the diff with `git apply --check` then `git apply` in a temp repo).
    - **Validates: Requirements 7.2, 7.6**

- [ ] 20. Cost_Ledger (Requirement 8, P1)
  - [x] 20.1 Implement the ledger and totals `[Kiro]` (money math)
    - Create `src/cost.ts` with `CostEntry`, `appendCost(runDir, entry)` writing `cost.jsonl`, `priceFor(kindOrModel)` reading `docs/prices.json` (price, source URL, read date), 6-decimal rounding, "unknown" for unpriced entries (never 0), "estimated" labels, mock entries `$0.000000` "mock LLM", and `summarise(runDir, runsDir)` giving per-function and run subtotals, incomplete marks with unpriced counts, and remaining balance $20.00 minus all SIE costs under `runs/`, labelled "estimated, excludes SIE calls made before the Cost_Ledger existed".
    - Create `docs/prices.json` from published prices read live (URL and date per price).
    - Acceptance: `ACC`.
    - _Requirements: 8.1, 8.2, 8.3, 8.4, 8.5, 8.7, 8.8_
  - [ ] 20.2 Wire the ledger at SIE and LLM call sites `[CodeBuddy]` (worktree `..\inferathon-wt\20.2`)
    - `src/sie/client.ts`, `src/analyst/llm.ts`, `src/run.ts`: one entry per call, failed calls included with reported tokens and duration; run report prints the summary.
    - May touch: those three files. Must not touch `src/cost.ts`. Acceptance: `ACC`.
    - _Requirements: 8.1, 8.2, 8.3, 8.6_
  - [ ] 20.3 Feed SIE credit into the AB table from the ledger `[Kiro]`
    - `src/ab.ts`: with-SIE `sieCredit` from the ledger SIE subtotal when priced, else per-capability call counts with "credit not reported".
    - Acceptance: `ACC`, `npm run ab-table`, `npm run evidence-check`.
    - _Requirements: 2.9_
  - [ ]* 20.4 Write property test for ledger totals `[Kiro]`
    - **Property 8: Cost and batch totals equal the sum of their entries** (ledger part)
    - File: `tests/cost.test.ts`.
    - **Validates: Requirements 8.5, 8.6, 8.8**

- [ ] 21. Batch migration of ten functions (Requirement 9, P1)
  - [ ] 21.1 Implement the Batch_Runner `[CodeBuddy]` (worktree `..\inferathon-wt\21.1`), Kiro reviews
    - Create `src/batch.ts` and a `batch --count <n> --approve` command in `src/cli.ts`: select the first n functions in `plan.json` order with no Go file in the sandbox at start; migrate one at a time via live LLM with `migrateFunction`; failed/refused rows continue; no fixture substitution; batch table (header with actual count, one row per function, totals row) written to the batch directory.
    - `src/run.ts`: record the SHA-256 of the final Analyst or repair output in the Audit_Log so it can be compared with the file on disk.
    - May touch: `src/batch.ts`, `src/cli.ts`, `src/run.ts`. Acceptance: `ACC`.
    - _Requirements: 9.1, 9.2, 9.3, 9.5, 9.6, 9.7, 9.8_
  - [ ]* 21.2 Write property test for batch-table consistency `[CodeBuddy]` (worktree `..\inferathon-wt\21.2`)
    - **Property 8: Cost and batch totals equal the sum of their entries** (batch-table part)
    - File: `tests/batch.test.ts`, with a scripted mock client and temp sandbox; also asserts the on-disk SHA-256 equals the audited hash for passed rows.
    - **Validates: Requirements 9.4, 9.8**
  - [ ] 21.3 Run the live batch and publish the table `[Owner]` keys, `[Kiro]` runs and records
    - Run `node dist/cli.js batch --count 10 --approve`; `evidence-add` every run; add the batch table and its anchors to the README Results section; `npm run checks`.
    - _Requirements: 9.1, 9.3, 1.1_

- [ ] 22. Pitch deck (Requirement 17, P1; P0 if the Entry_Form requires it)
  - [ ] 22.1 Write the deck source `[Kiro]`
    - Create `docs/pitch-deck/slides.md` (Marp markdown, ≤ 10 slides) covering the nine topics, with anchors on every number, "mock LLM" beside mock numbers, N on the AB slide, go-anything claims with URL and read date, next steps only from the README Roadmap labelled "planned".
    - Acceptance: `npm run readme-check -- --file docs/pitch-deck/slides.md` and `npm run evidence-check -- --file docs/pitch-deck/slides.md`.
    - _Requirements: 17.1, 17.2, 17.4, 17.5, 18.5_
  - [ ] 22.2 Export, scan and link the PDF `[Owner]` export and review, `[Kiro]` link
    - Export `docs/pitch-deck.pdf` (≤ 10 MB), check every slide for keys, run `npm run secret-scan -- --paths docs/pitch-deck.pdf`, link it from the README Infer-a-thon section, and confirm it opens logged out on github.com.
    - _Requirements: 17.3, 17.6_

- [ ] 23. Checkpoint: final
  - Run `npm ci`, `npm run build`, `npm run checks` (online), and re-run task 16.3 for any asset changed by P1 work. Ensure all tests pass, ask the user if questions arise.

- [ ] 24. Submit
  - [ ] 24.1 Submit the Entry_Form and record it `[Owner]`, `[Kiro]` records
    - Kiro pushes the feature branch and opens the PR for the Owner to merge (Owner merges); Owner submits the form before the binding deadline; the checklist records submission time with UTC offset, commit hash, confirmation screen or email, and any asset "verified on an earlier commit" with both hashes.
    - _Requirements: 16.9, 16.10_

## Notes

- Tasks marked with `*` are optional test sub-tasks and can be skipped for a faster MVP; tasks 2.4 and 18.3 are tests that requirements 15.10 and 6.8 make mandatory, so they are not optional.
- Every task names its requirement ids; P0 runs through task 17, P1 is tasks 18–22.
- Owner steps (2.6 hook enable, 5.4, 6.5, 7.6, 13.4, 15.3, 15.4, 16.2, 16.3, 21.3, 22.2, 24.1) need the Owner's keys, browser session, recording or approval. Task 16.2 should run as early as possible because its answer can move task 22 into P0.
- Kiro never commits while a reviewer reads a diff, and merges worktree branches into `feat/submission-upgrade` one at a time after its own acceptance run.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["2.1", "2.3", "3.1", "7.1", "8.1", "10.1", "11.1", "11.5", "12.1", "12.3", "15.2", "16.1"] },
    { "id": 2, "tasks": ["2.2", "2.4", "2.6", "3.3", "5.1", "7.3", "8.2", "10.2", "10.3", "10.4", "12.2", "15.1", "16.2"] },
    { "id": 3, "tasks": ["2.5", "3.2", "3.4", "3.5", "5.2", "6.1", "7.4", "10.5", "12.4", "16.4"] },
    { "id": 4, "tasks": ["3.6", "5.3", "6.2", "7.5", "10.6", "10.7", "11.2"] },
    { "id": 5, "tasks": ["6.3", "6.4", "11.3", "11.4"] },
    { "id": 6, "tasks": ["7.2"] },
    { "id": 7, "tasks": ["5.4"] },
    { "id": 8, "tasks": ["6.5"] },
    { "id": 9, "tasks": ["7.6"] },
    { "id": 10, "tasks": ["13.1"] },
    { "id": 11, "tasks": ["13.2"] },
    { "id": 12, "tasks": ["13.3"] },
    { "id": 13, "tasks": ["15.3"] },
    { "id": 14, "tasks": ["13.4", "15.4", "16.5"] },
    { "id": 15, "tasks": ["16.3"] },
    { "id": 16, "tasks": ["18.1", "19.1", "20.1", "22.1"] },
    { "id": 17, "tasks": ["18.2", "18.4", "19.3", "20.3", "20.4"] },
    { "id": 18, "tasks": ["18.3", "18.5", "19.2"] },
    { "id": 19, "tasks": ["20.2"] },
    { "id": 20, "tasks": ["21.1"] },
    { "id": 21, "tasks": ["21.2", "21.3"] },
    { "id": 22, "tasks": ["22.2"] },
    { "id": 23, "tasks": ["24.1"] }
  ]
}
```
