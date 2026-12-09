# Requirements Document

## Introduction

This spec upgrades the Infer-a-thon (Superlinked) Track 2 entry `ducvuathuduc/inferathon-migration-agent` before the project deadline of 9 Dec 2026. The agent ports date-fns TypeScript functions to Go, using Superlinked SIE for context (retrieve, rerank, classify, extract, guard check), a Fireworks-routed LLM for generation, `go build` + `go test` as the only judge of "done", a guard policy with human approval, a SHA-256-chained audit log, and a refuse path.

The work has three parallel workstreams:

1. **Presentation**: rewrite `README.md` to follow the section order, layout and writing style of the Microsoft FreeHand README (read live 08/12/2026 at `https://github.com/microsoft/FreeHand`), add visual assets, and add the community health files (Code of conduct, Contributing, Security, License).
2. **Product**: close the gaps that cost places in the judge's-eye scorecard of `docs/improvement-plan-2026-12-08.md`, ranked by judge impact.
3. **Submission**: confirm what the organizers require on the live Geek Space entry form and submit a complete, consistent asset set.

Ground-truth inputs: `docs/improvement-plan-2026-12-08.md` (scorecard, competitor table, pain points, ranked backlog, cut list), `README.md` (current state), `docs/README-freehand-style-DRAFT.md` (rejected draft), `docs/demo-video-script.md`, `package.json`.

Facts found while reading the repository that shape these requirements:

- `runs/` is listed in `.gitignore`, so the run directories that every README number cites are not in the public repository. A judge cannot open them today.
- The full 248-function SIE classify job has been run: 247 "medium" and 1 "ambiguous" (`endOfToday`, 0.48 against 0.41 for the next label, a near tie). `src/sie/composite.ts` implements a labelled composite difficulty signal as the fallback.
- Live-LLM Case 2 (`format`) fails on both A/B arms: the routed reasoning model `deepseek-v4p1-flash-1017-ultrafast` spends the whole 32,768-token output budget on reasoning and emits no content.
- `isValid` has both A/B arms measured live (with-SIE: 5/5, 3,248 input tokens, 4,058 output tokens; without-SIE: 5/5, 694 input, 8,969 output; N=1).
- `.env.example` lists `LEBREL_*` and `SIE_*` but not `FIREWORKS_API_KEY`, which the demo path now uses.
- The current README and the draft disagree on the test count (53 against 52).

### Priority scale

Each requirement carries one priority. Requirements are listed in descending order of judge impact within each workstream.

- **P0**: must be complete and verified before the 9 Dec 2026 project deadline.
- **P1**: before the deadline only after every P0 requirement is verified; otherwise deferred.
- **P2**: post-deadline; recorded so that the README roadmap and the backlog stay honest.

### Honesty rules (apply to every requirement)

These come from the cut list of the improvement plan and the owner's constraints. They are restated as acceptance criteria in Requirements 1, 2, 3, 9, 12, 13 and 15.

- No hand-edited Go output counts as an agent result.
- Unported test cases are named, never hidden.
- No statistical claim is drawn from N=1 data.
- Every number in the README traces to a committed evidence file.
- go-anything is named as the closest competitor, with what it does better.
- No hype words.
- No secret appears in the repository, README, docs, logs, commits, screenshots, GIFs or video.

## Glossary

- **Agent**: the `inferathon-migration-agent` TypeScript CLI (`node dist/cli.js`), including its planner, researcher, analyst, verifier, guard, audit log, A/B harness and demo harness.
- **Analyst**: the Agent component that sends a prompt to an LLM and returns Go source for one function.
- **Verifier**: the Agent component that runs `go build` and `go test` on generated Go source and reports compile result, pass count and per-case verdicts from exit codes.
- **Guard**: the Agent policy engine that decides allow, deny or require-approval for every proposed write or command.
- **Audit_Log**: the append-only JSONL file per run in which each line carries the SHA-256 hash of the previous line.
- **Run_Directory**: the directory the Agent writes for one run, holding the run report, verifier results and Audit_Log.
- **Evidence_Directory**: a committed directory in the repository (outside the gitignored `runs/`) that holds copies of the Run_Directories cited by the README, after Secret_Scan.
- **Evidence_Index**: a committed file in the Evidence_Directory that maps each published number to the Run_Directory, file and field it comes from.
- **AB_Harness**: the Agent component (`ab` command) that runs one function twice with the same model and prompt template, once with SIE context (with-SIE arm) and once without (without-SIE arm).
- **AB_Table**: the committed markdown table of AB_Harness results: function, arm, model, compile result, tests passed / total, input tokens, output tokens, verify time, repairs, run id.
- **Live_LLM**: a real LLM call through a configured provider (Fireworks or Lebrel), as opposed to the Mock_Fixture.
- **Mock_Fixture**: the pre-written Go ports in `src/analyst/fixtures.ts` used by `--mock-llm` for offline runs.
- **Demo_Harness**: the Agent `demo` command that runs Case 1 (`isValid`), Case 2 (`format`), Case 3 (refuse case) and the blocked `git push`.
- **Case_3_Selector**: the logic that picks the function the Agent refuses in Case 3.
- **SIE_Classifier**: the SIE classify capability (`knowledgator/gliclass-instruct-large-v1.0`).
- **Composite_Signal**: the deterministic difficulty and ambiguity heuristic in `src/sie/composite.ts`, computed from plan metrics and source text, labelled as a heuristic and not as a classifier verdict.
- **Stub_Gate**: a Verifier check that rejects Go output containing placeholder markers or test answers pasted into the port.
- **Patch_Artifact**: a unified diff of the generated Go output plus a pull-request body in markdown, written per run for a human to open as a pull request.
- **Cost_Ledger**: per-run records of SIE calls and LLM tokens with their estimated cost.
- **Batch_Runner**: an Agent mode that migrates a list of functions in plan order in one invocation.
- **README**: the repository root `README.md` shown on the GitHub repository page.
- **Reference_README**: the Microsoft FreeHand `README.md`, read live 08/12/2026, whose section order is: centered header image (logo, wordmark, italic tagline, light and dark variants); centered row of two-tone flat badges; centered language-switch line; H1 title; one-line "part of the X series" blockquote with links; centered trending badges; bold one-sentence description; one short paragraph with the measured headline result; bold "Use it with ..." caveat paragraph with a link to Results; nav link row; "Alpha." blockquote warning; centered results chart image with descriptive alt text; News; Install; Quick start; demo media with a caption in `<sub>`; The idea (with an overview diagram and a "Decision | Typical | This tool" table); Results; Models and providers; Security; Development; series table; Contributing; Citation; Trademarks; License.
- **Community_Files**: `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md` and `LICENSE` at the repository root, which GitHub shows as tabs next to the README.
- **Visual_Assets**: the files under `docs/assets/` used by the README: header image (light and dark), results chart, architecture diagram, Demo_GIF.
- **Results_Chart**: a static image with three panels, each comparing the with-SIE arm (highlighted colour) against the without-SIE arm (grey) on one measured metric.
- **Demo_GIF**: a short animated image of a real terminal run of the Agent, embedded in the README.
- **Demo_Video**: the recorded demo video for the submission, following `docs/demo-video-script.md`.
- **Pitch_Deck**: a slide deck for the submission, if the Entry_Form requires or recommends one.
- **Entry_Form**: the Geek Space submission form at `https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked`, read while logged in as the owner.
- **Submission_Checklist**: a committed markdown file listing every Entry_Form field, the asset that fills it, the asset's verified state, and the date and time the form was read.
- **Secret_Scan**: an automated check that searches files for the SIE and Fireworks key values held in the owner's local `.env` and for common key patterns, and reports file and line of each match without printing the matched value.
- **Banned_Word_List**: a committed list of hype words that the README and docs must not contain, starting with: revolutionary, cutting-edge, seamless, robust, leverage, delve, game-changer, groundbreaking, state-of-the-art, blazing, effortless, powerful, unleash, supercharge, world-class.
- **Homepage**: the static product page for the Agent, kept under `site/` in the repository, built from plain HTML, CSS and optional vanilla JavaScript with no server component, and used as the Entry_Form "Demo Link (If any)" value.
- **Cloudflare_Pages**: the Cloudflare static hosting service that serves the Homepage at a public https URL, deployed with `npx wrangler pages deploy site --project-name <name>` after the Owner runs `wrangler login`.
- **Owner**: the solo entrant (Ung Quan Hy / Huynh Dieu Thanh), who approves writes, holds the keys and submits the Entry_Form.
- **Judge**: an Infer-a-thon evaluator who scores the entry against the five MUSTs and four demo items of the official problem statement.

## Requirements

### Workstream 2: Product (ranked by judge impact)

The product requirements come first because the README and the submission can only quote what these requirements produce.

### Requirement 1: Public evidence trail for every published number

**Priority:** P0

**User Story:** As a Judge, I want to open the run files behind every number in the README, so that I can confirm the numbers came from real runs.

#### Acceptance Criteria

1. THE Evidence_Directory SHALL contain a copy of every Run_Directory whose run id appears as text in the README, the AB_Table, the Demo_Video narration or captions, or the Pitch_Deck. Each copy SHALL hold the run report, the Verifier results and the Audit_Log of that run, and each file SHALL be byte-identical to the source file after Secret_Scan.
2. THE Evidence_Index SHALL hold one entry for each published number in the README. A published number is any numeric value in the README that reports a measured result: a count of functions, tests or cases, a token count, a time, a cost, a repair count, or a classifier score. Version numbers, dates, URLs and the 9 Dec 2026 deadline are not published numbers. Each entry SHALL name the run id, the file path relative to the Evidence_Directory, and the field name the number comes from.
3. WHEN a Run_Directory is copied into the Evidence_Directory, THE Agent SHALL run Secret_Scan over every file in the copy before any file in the copy is staged for commit.
4. IF Secret_Scan reports a match in an Evidence_Directory file, THEN THE Agent SHALL leave that file unstaged, report the file path and 1-based line number of each match to the Owner without printing the matched value, and mark every Evidence_Index entry that cites that file as unresolved.
5. IF Secret_Scan cannot read the SIE or Fireworks key values from the Owner's local `.env`, or exits with an error, THEN THE Agent SHALL stage no file from the Evidence_Directory and SHALL report to the Owner that the scan did not complete.
6. WHEN the audit-chain verification is run on an Audit_Log in the Evidence_Directory, THE Agent SHALL report the chain as intact if no line has been changed, and SHALL report it as broken, giving the 1-based number of the first line whose stored previous-line hash does not match, if any byte of any line has been changed, added or removed.
7. FOR ALL entries in the Evidence_Index, reading the cited field from the cited file SHALL return a value numerically equal to the number the README prints, ignoring thousands separators and unit suffixes such as "ms", "s" and "tokens" (consistency property). The check SHALL fail for any entry whose file or field does not exist or that is marked unresolved.
8. IF the consistency check in criterion 7 fails for any entry, THEN THE Agent SHALL report the run id, file path, field name, the value in the file and the value in the README for each failing entry. The README SHALL NOT be committed until that number is corrected or removed.
9. IF a run id cited under criterion 1 has no matching Run_Directory available to copy, or that Run_Directory is missing the run report, Verifier results or Audit_Log, THEN THE Agent SHALL report the run id and the missing file names to the Owner. Every number that cites that run id SHALL be removed from the README before commit.
10. WHERE a published number comes from a Mock_Fixture run, THE Evidence_Index SHALL label that entry "mock LLM", and THE README SHALL print the text "mock LLM" in the same sentence or table row as the number.

### Requirement 2: Complete with-SIE versus without-SIE measurement

**Priority:** P0

**User Story:** As a Judge, I want a measured comparison of compile rate, pass rate and tokens with and without SIE context, so that I can answer the brief's question of whether output gets worse if SIE is removed.

#### Acceptance Criteria

1. THE AB_Table SHALL contain at least one with-SIE row and at least one without-SIE row for `isValid` and for `format`. Every row SHALL come from a Live_LLM run. Every with-SIE row SHALL come from a run that received its SIE context from live SIE calls and not from cached or Mock_Fixture context.
2. THE AB_Table SHALL record these fields for each row: function, arm, the model name returned in the provider response, compile result (pass or fail), tests passed and tests total, input tokens and output tokens as reported by the provider, verify time in milliseconds (wall time of `go build` plus `go test`), repairs used, and run id. Each recorded value SHALL equal the corresponding value in that run's Run_Directory.
3. WHEN the AB_Harness runs both arms of one function, THE AB_Harness SHALL give both arms the same model, prompt template, temperature, output-token limit, TypeScript source and TypeScript tests. The SIE context block SHALL be the only difference between the two arms. The AB_Harness SHALL record the model, template identifier, temperature and output-token limit in each arm's Run_Directory.
4. IF a Live_LLM call in an arm returns a provider error, or returns a response with no Go code content, THEN THE AB_Table SHALL record that row as "failed" with the provider finish reason (or error category) and the run id, and SHALL leave the compile, test and verify-time fields empty rather than filling them with zero.
5. IF a Live_LLM call in an arm returns Go code that fails `go build` or fails some tests, THEN THE AB_Table SHALL record that row with its measured compile result, tests passed and tests total, and SHALL NOT mark the row "failed".
6. THE AB_Table SHALL state the sample size N of each row in a column or in a caption directly above or below the table. N SHALL be the number of Live_LLM runs of that function and arm that the row summarises.
7. IF N is less than 5 for a row, THEN THE README and the AB_Table caption SHALL describe that row's difference between arms as a single observation, and SHALL NOT contain the words "significant", "consistent", "consistently", "on average", "reliably" or "proves" about that difference.
8. THE AB_Table SHALL show every row's values exactly as measured, including rows where the with-SIE arm scores lower than the without-SIE arm on any metric. No such row SHALL be omitted, rounded in the with-SIE arm's favour, or moved to a separate section.
9. THE AB_Table SHALL report the SIE credit spent by the with-SIE arm of each function, as reported by SIE for that run. If SIE does not report credit, the AB_Table SHALL instead report the number of SIE calls per capability (retrieve, rerank, classify, extract, guard check) with the label "credit not reported". The without-SIE arm SHALL be shown as 0 SIE calls.
10. IF the AB_Harness runs an arm more than once for the same function, including re-runs after a change to the shared output-token limit or prompt template, THEN THE AB_Table SHALL list every run, failed runs included, with its own run id and its token limit. The rows for one function SHALL NOT mix runs made under different shared settings.
11. IF the model names returned by the provider for the two arms of one function differ, THEN THE AB_Table SHALL mark that function's pair "not comparable: model mismatch" and THE README SHALL NOT state any with-SIE versus without-SIE difference for that function.

### Requirement 3: Live-LLM generation for Case 2 (`format`)

**Priority:** P0

**User Story:** As a Judge, I want Case 2 to be generated by a live model, so that I can see the agent produced the port rather than replaying a pre-written fixture.

#### Acceptance Criteria

1. THE Analyst SHALL read the provider model id from configuration (environment variable or CLI option), so that the Owner can select a model other than the router default without a code change.
2. WHEN the Analyst sends a Live_LLM request, THE Analyst SHALL use the configured model id if one is set and the router default only if none is set, and SHALL record in the Audit_Log the model id it requested.
3. IF the provider rejects the configured model id, THEN THE Agent SHALL stop the run with a non-zero exit code, write an error naming the rejected model id to the Audit_Log and the terminal, and write no Go source file for that function.
4. WHEN the Analyst receives a provider response whose content is empty and whose finish reason is "length", THE Analyst SHALL record the finish reason, the reasoning-token count and the completion-token count in the Audit_Log, and THE Agent SHALL mark the run "failed" in the run report without invoking the Verifier.
5. WHEN `migrate format --approve` runs with a Live_LLM, THE Agent SHALL record in the Audit_Log, for every LLM call including repair calls, the model name returned by the provider, the input tokens and the output tokens. IF the provider omits a token count, THEN THE Agent SHALL record that count as "not reported" and not as 0.
6. WHEN the Verifier finishes a Live_LLM `format` run, THE run report SHALL state the compile result, the number of Go test cases passed out of the number ported, and the number of TypeScript test cases of `format`. It SHALL list by case name every TypeScript test case that has no Go counterpart, or state "none" if every case is ported.
7. IF no configured Live_LLM produces Go content for `format` before the 9 Dec 2026 project deadline, THEN THE README SHALL state Case 2 live-LLM status as "failed", name each model tried with its finish reason and run id, and keep the Mock_Fixture result labelled "mock LLM".
8. WHILE the Demo_Harness runs without `--mock-llm`, THE Demo_Harness SHALL generate every ported function through a Live_LLM and SHALL label each case's output "live LLM" in the terminal output and the run report.
9. IF a Live_LLM call fails or returns no Go content while the Demo_Harness runs without `--mock-llm`, THEN THE Demo_Harness SHALL report that case as "failed" with the finish reason or error, SHALL NOT substitute Mock_Fixture output, and SHALL continue with the remaining cases.

### Requirement 4: Honest Case 3 selection

**Priority:** P0

**User Story:** As a Judge, I want to know exactly how the refuse case was picked, so that I can trust the refuse path is not staged.

#### Acceptance Criteria

1. WHEN the Demo_Harness reaches Case 3 without a `--difficulty` override, THE Case_3_Selector SHALL rank only the plan functions whose Composite_Signal ambiguity score is 1 or more (scores run from 0 to 3). It SHALL rank them by ambiguity score descending, then by source line count descending, with remaining ties kept in plan order. It SHALL select the first-ranked function and SHALL record in the Audit_Log the selected function name, its ambiguity score, its ambiguity signals (any of "clock", "lenient-parse", "locale"), its source line count and the Case 3 source "Composite_Signal heuristic".
2. WHEN the Case_3_Selector selects a function, THE Agent SHALL record in the Audit_Log and the run report the SIE_Classifier label and score for that function, as stored from the 248-function classify job, next to the Composite_Signal result. If the two disagree, the Agent SHALL leave both values unchanged.
3. WHERE the Owner passes `--difficulty` with one of the values trivial, medium, hard or ambiguous, THE Agent SHALL record the run's Case 3 source as "operator override" together with the supplied value in the Audit_Log and the run report. The Agent SHALL NOT record that value as SIE_Classifier output or as Composite_Signal output.
4. THE README SHALL state the full 248-function SIE_Classifier result as a negative result: 247 "medium" and 1 "ambiguous" (`endOfToday` at 0.48 against 0.41 for the next label). The README SHALL describe Case 3 as picked by the Composite_Signal heuristic or by operator override. The function name and Case 3 source that the README prints SHALL match the Audit_Log of the cited Case 3 run in the Evidence_Directory.
5. WHEN the Agent refuses a function, THE Agent SHALL write zero files to the output directory and make zero LLM calls for that function. It SHALL record in the Audit_Log a refusal reason that names the Case 3 source ("Composite_Signal heuristic" or "operator override") and does not attribute the refusal to the SIE_Classifier unless the SIE_Classifier label for that function is "ambiguous".
6. IF no plan function has a Composite_Signal ambiguity score of 1 or more and no `--difficulty` override is given, THEN THE Demo_Harness SHALL mark Case 3 as "skipped" with a reason indicating that no refuse candidate exists, SHALL write zero files for Case 3 and SHALL record the skip in the Audit_Log.
7. IF the stored SIE_Classifier results contain no entry for the function the Case_3_Selector selected, THEN THE Agent SHALL record the SIE_Classifier label and score as "not available" in the Audit_Log and the run report, and SHALL continue with the Composite_Signal selection without calling the SIE_Classifier again.
8. WHEN the Case_3_Selector runs twice with the same plan and the same source directory, THE Case_3_Selector SHALL select the same function, with the same ambiguity score and ambiguity signals, on both runs.

### Requirement 5: Demo video and demo GIF from real runs

**Priority:** P0

**User Story:** As a Judge, I want a short video and an inline GIF of the agent running, so that I can see SIE, the verifier, the refusal and the blocked action without installing anything.

#### Acceptance Criteria

1. THE Demo_Video SHALL show five shots, each recorded from a terminal run of the Agent. In each shot, the run id or Run_Directory path of that run SHALL stay visible on screen for at least 2 seconds. The five shots are:
   - (a) Case 1 `isValid`, showing its build result and its tests passed / total.
   - (b) Case 2 `format`, showing its tests passed / total. Where Requirement 3 criterion 7 applies, the shot SHALL instead show the recorded "failed" status with the model name and the provider finish reason.
   - (c) the Case 3 refusal, showing a listing of the output directory with zero files, the refusal line of the Audit_Log, and the Case 3 source ("Composite_Signal heuristic" or "operator override"). The Case 3 source SHALL match that run's Audit_Log.
   - (d) the AB_Table, with the sample size N of each row visible.
   - (e) the blocked `git push`, showing its Guard rule id and the matching Audit_Log line.
2. THE Demo_Video SHALL last at least 120 seconds and at most 180 seconds at 1x playback, measured from the first frame to the last frame. Its frame size SHALL be at least 1920 by 1080 pixels.
3. THE Demo_GIF SHALL show one run of `isValid`. The GIF SHALL start at a frame where the command line is visible and end at a frame where the Verifier's build result and tests passed / total are visible. The terminal SHALL be no wider than 100 columns. The frame width SHALL be at least 900 pixels. Playback SHALL last no more than 60 seconds, and the file size SHALL be 10 MB or less.
4. WHEN the README embeds the Demo_GIF, THE README SHALL place a caption inside `<sub>` directly under the Demo_GIF. The caption SHALL name the exact command, the model name returned by the provider (or "mock LLM" for a Mock_Fixture run), the playback speed as a multiplier such as "1x" or "4x", and the run id. The run id SHALL match a Run_Directory in the Evidence_Directory.
5. WHERE a shot of the Demo_Video uses the Mock_Fixture, THE Demo_Video SHALL display the text "mock LLM" on screen in every frame of that shot.
6. THE Evidence_Index SHALL contain every number shown on screen or spoken in the Demo_Video and every number shown in the Demo_GIF. Each number SHALL appear with the same value and with the run id of the run shown in that shot.
7. IF a key, a token or any `.env` content is visible in any frame of the Demo_Video or the Demo_GIF, THEN THE Owner SHALL discard that recording, SHALL not commit or upload it, and SHALL re-record the affected shot.
8. WHEN a recording of the Demo_Video or the Demo_GIF is finished, THE Owner SHALL watch the full recording at 1x speed before committing or uploading it, and SHALL check every shot for keys, tokens and `.env` content.
9. IF a number shown or spoken in the Demo_Video or the Demo_GIF differs from the Evidence_Index value for the same run id, THEN THE Owner SHALL re-record that shot and SHALL leave the files in the Evidence_Directory unchanged.
10. IF a shot of the Demo_Video plays back at a speed other than 1x or is trimmed, THEN THE Demo_Video SHALL display the playback multiplier on screen for that portion of the shot. The terminal text in that shot SHALL be identical to the recorded terminal output.

### Requirement 6: Stub and Potemkin gate

**Priority:** P1

**User Story:** As a team lead running a migration, I want the verifier to reject hollow ports, so that a green test run cannot hide placeholder code.

#### Acceptance Criteria

1. WHEN the Verifier checks a generated Go port, THE Stub_Gate SHALL scan both generated files (the `<function>.go` file and the `<function>_test.go` file) for the placeholder markers `TODO`, `FIXME`, `unimplemented`, `not implemented`, `panic("todo")` and `stub`. Each marker is matched case-insensitively as a whole word anywhere in the file, including comments and string literals, so `stub` matches `Stub` but not `stubborn`.
2. IF the Stub_Gate finds one or more placeholder markers, THEN THE Stub_Gate SHALL mark the port as failed and list every match in the run report with its marker, file name and line number.
3. WHEN the Verifier checks a generated Go port, THE Stub_Gate SHALL check the non-test `<function>.go` file for copied test answers. A copied test answer is a string literal of 6 or more characters that appears in the TypeScript test file of the function and does not appear in the TypeScript source file of the function.
4. IF the Stub_Gate finds one or more copied test answers in the non-test `<function>.go` file, THEN THE Stub_Gate SHALL mark the port as failed and list every match in the run report with the copied string and its line number.
5. IF the Stub_Gate marks a port as failed, THEN THE Verifier SHALL report the port's overall verdict as failed, whatever the `go build` result and the `go test` pass count are, and the run report SHALL keep the `go build` result and the `go test` pass count unchanged next to the Stub_Gate failure.
6. WHEN the Stub_Gate finds no placeholder marker and no copied test answer, THE run report SHALL record the Stub_Gate result as "passed".
7. THE Stub_Gate SHALL return "passed" for the existing `isValid` and `format` Go ports in the Mock_Fixture, and the overall verdict and `go test` pass count of each of those two ports SHALL stay the same as before the Stub_Gate was added.
8. THE Agent test suite (`npm test`, run with vitest in single-run mode, with no network access and no Live_LLM) SHALL include at least these cases:
   - a stubbed port containing a placeholder marker, which the Stub_Gate fails, with the marker and line number asserted;
   - a port with a copied test answer, which the Stub_Gate fails, with the copied string and line number asserted;
   - a clean port, which the Stub_Gate passes.

### Requirement 7: Review-ready patch and pull-request body

**Priority:** P1

**User Story:** As a reviewer, I want a diff and a pull-request description per run, so that I can review the agent's work as a normal code change instead of reading a transcript.

#### Acceptance Criteria

1. WHEN a migrate run passes the Verifier (Go compile succeeds, every ported test case passes, and the Stub_Gate reports no failure), THE Agent SHALL write a Patch_Artifact into the Run_Directory as exactly two files: one unified diff covering every Go file the run wrote to the output directory, and one markdown pull-request body.
2. WHEN the Patch_Artifact diff is applied to the output directory as it was before the run, THE diff SHALL apply with zero rejected hunks and SHALL produce Go files byte-identical to the files the Verifier checked in that run.
3. IF a migrate run fails the Verifier, fails the Stub_Gate, or ends in a refusal, THEN THE Agent SHALL write no Patch_Artifact into the Run_Directory and SHALL record in the Audit_Log the reason no Patch_Artifact was written.
4. THE Patch_Artifact pull-request body SHALL contain: the function name, the model name returned by the provider (or "mock LLM" when the run used the Mock_Fixture), the test command, the pass count as tests passed / total, the list of unported TypeScript test cases by case name, the AB_Table rows for the function, and the run id.
5. IF the run has no unported TypeScript test cases, THEN THE Patch_Artifact pull-request body SHALL print "none" in the unported test cases section, and IF the AB_Table has no rows for the function, THEN THE pull-request body SHALL print "no A/B run" in the AB_Table section, so that no section is left out or empty.
6. FOR ALL Patch_Artifacts, every number in the pull-request body (tests passed, total, input tokens, output tokens, repairs) SHALL equal the corresponding value in the same run's Audit_Log, and the run id in the pull-request body SHALL equal the Run_Directory's run id (consistency property).
7. THE Agent SHALL run no command that creates a pull request or pushes a branch, so that a human opens every pull request from the Patch_Artifact.
8. IF the Agent proposes a command that pushes to, or opens a pull request on, the upstream date-fns repository, THEN THE Guard SHALL deny the command, THE Agent SHALL leave the command unexecuted, and THE Audit_Log SHALL record the denied command with the Guard rule id.

### Requirement 8: Cost ledger

**Priority:** P1

**User Story:** As a team lead, I want the cost per migrated function, so that I can estimate what a full migration would cost.

#### Acceptance Criteria

1. WHEN the Agent makes an SIE call, THE Cost_Ledger SHALL record one entry in the Run_Directory containing the run id, the function name, the capability (encode, rerank, classify, extract or guard), the model id, the call duration in milliseconds, the call outcome (success or failed) and the estimated credit cost in US dollars rounded to 6 decimal places.
2. WHEN the Agent makes a Live_LLM call, THE Cost_Ledger SHALL record one entry in the Run_Directory containing the run id, the function name, the model name returned by the provider, the provider finish reason, input tokens, output tokens, reasoning tokens (or "not reported" when the provider response omits them), and the estimated cost in US dollars rounded to 6 decimal places.
3. WHEN a run finishes, THE run report SHALL show, for each function migrated in the run, the SIE cost subtotal and the LLM cost subtotal, and for the whole run the SIE cost total, the LLM cost total, and the remaining balance computed as $20.00 minus the sum of SIE costs recorded in the Cost_Ledger entries of every Run_Directory under the runs directory.
4. WHERE a cost is estimated from a published price instead of read from the provider response, THE Cost_Ledger SHALL label that cost "estimated" and name the price source and the date the price was read, and THE run report SHALL label the remaining balance "estimated, excludes SIE calls made before the Cost_Ledger existed".
5. IF no published price is known for the model or capability of a call, THEN THE Cost_Ledger SHALL record that entry's cost as "unknown" instead of 0, and THE run report SHALL mark each total that includes an "unknown" entry as incomplete and state the number of unpriced entries.
6. IF an SIE call or a Live_LLM call fails (error response, timeout, or finish reason "length" with no content), THEN THE Cost_Ledger SHALL still record the entry with outcome "failed" and the tokens and duration the provider reported, and THE run report SHALL include that entry in its totals.
7. WHERE a run uses the Mock_Fixture, THE Cost_Ledger SHALL record each generated function as an entry with cost $0.000000 labelled "mock LLM", and THE run report SHALL print the label "mock LLM" next to the LLM cost total.
8. FOR ALL run reports, each SIE and LLM total and subtotal SHALL equal the sum of the matching Cost_Ledger entries of that run, rounded to 6 decimal places (consistency property).

### Requirement 9: Batch migration of ten functions

**Priority:** P1

**User Story:** As a Judge, I want to see the agent run beyond three hand-chosen cases, so that I can judge how it behaves at module scale.

#### Acceptance Criteria

1. WHEN the Owner runs the Batch_Runner with `--approve` and a count of 10, THE Batch_Runner SHALL select the first 10 functions in `plan.json` `functions` array order that have no Go file in the sandbox output directory at the moment the batch starts, and SHALL migrate them one at a time in that order through a Live_LLM, writing one Run_Directory per function.
2. IF fewer than 10 functions without a Go file remain in `plan.json` when the batch starts, THEN THE Batch_Runner SHALL migrate every remaining function and SHALL state the actual count in the batch table header.
3. WHEN the Batch_Runner finishes the last selected function, THE Batch_Runner SHALL write a batch table with exactly one row per selected function in migration order. Each row SHALL contain: function name, status (one of "passed", "failed", "refused"), compile result, tests passed and total, repairs used (0 to 3), input tokens, output tokens, estimated cost in US dollars and run id. The table SHALL end with a totals row for tokens and cost.
4. FOR ALL rows in the batch table, the compile result, tests passed, tests total, repairs and token counts SHALL equal the corresponding values in that function's Run_Directory Audit_Log (consistency property).
5. IF a function still fails compile or tests after 3 repair attempts, THEN THE batch table SHALL record that row as "failed". The row SHALL name the function, give the last failing test case by name (or "compile" when the build failed) and give the failure reason from the Verifier. THE Batch_Runner SHALL then continue with the next selected function.
6. IF a Live_LLM call for a function returns a provider error or no Go content, THEN THE Batch_Runner SHALL record that row as "failed" with the provider finish reason or error, SHALL NOT substitute Mock_Fixture output, and SHALL continue with the next selected function.
7. IF the Agent refuses a selected function, THEN THE batch table SHALL record that row as "refused" with the refusal reason from the Audit_Log, THE Agent SHALL write zero files for that function to the output directory, and the row SHALL count toward the selected total.
8. THE Agent SHALL produce every Go file counted as "passed" in the batch table from Analyst output and repair loops only, with no manual edits. For each such file, the hash of the final Analyst or repair output recorded in that function's Audit_Log SHALL equal the SHA-256 hash of the Go file on disk.

### Workstream 1: Presentation

### Requirement 10: README section order and layout

**Priority:** P0

**User Story:** As a Judge opening the repository, I want a README laid out like a top open-source project, so that I can find the idea, the proof and the quick start in under a minute.

#### Acceptance Criteria

1. THE README SHALL place the following elements before its first H2 heading, in this order: a centered header image from the Visual_Assets; a centered badge row; a centered language-switch line, present only under criterion 3; an H1 title; a one-line blockquote stating the entry is built for the Infer-a-thon on Superlinked SIE, linking to the Infer-a-thon event page and to SIE; a bold one-sentence description; one paragraph of at most 3 sentences stating the headline measured result; a bold "Use it with ..." caveat paragraph linking to the Results section; a nav link row; a status blockquote warning; and the centered Results_Chart.
2. THE README SHALL contain exactly these H2 headings in this order, with no other H2 heading: News; Install; Quick start; Demo; The idea; Results; Compared with other tools; Models and providers; Security; Development; Infer-a-thon; Contributing; Trademarks; License. The Quick start section or the Demo section SHALL hold the Demo_GIF and its caption (Requirement 5.4). (Owner decision 09/12/2026: the Twinport README places the Demo_GIF in Quick start.)
3. THE README SHALL include a trending badge only when a live Trendshift listing for the repository exists, a series line only when a published series page exists, and a language-switch line only when a translated README file is committed in the repository. IF the target does not exist, THEN THE README SHALL omit the element and leave no placeholder text in its place.
4. THE README badge row SHALL contain exactly four badges, in this order: project page, license, Node version, tests passing. Each badge SHALL use `style=flat`. (Owner decision 09/12/2026, replacing the six `for-the-badge` badges: only badges with a real target stay.)
5. THE README SHALL link the project page badge to a deployed Homepage URL that returns HTTP 200 and is recorded in the Evidence_Directory, the Node version badge to a value equal to the version declared in `package.json` `engines.node`, the tests badge to the Development section, and the license badge to the committed `LICENSE` file.
6. THE README "Use it with ..." paragraph SHALL name all four conditions under which the Agent's results hold: a live SIE key, a Live_LLM provider, an installed Go toolchain, and the pinned date-fns commit hash.
7. THE README status blockquote SHALL state that the Agent runs `go build` and `go test` with the user's permissions, SHALL state that writes require `--approve`, and SHALL name by case every demo result that comes from a Mock_Fixture run. IF no demo result comes from a Mock_Fixture run, THEN THE status blockquote SHALL say so.
8. THE README "The idea" section SHALL contain the architecture diagram from the Visual_Assets and a table with the header "Decision | Typical migration | Twinport" and at least 3 decision rows. (Owner decision 09/12/2026, replacing the header "Decision | Typical migration agent | This agent".)
9. THE README Results section SHALL print the AB_Table with the same rows and values as the committed AB_Table, the Case 1, Case 2 and Case 3 results, and a list titled "Where the numbers stop". That list SHALL name at least: the SIE_Classifier negative result (Requirement 4.4), every AB_Table row recorded as "failed" (Requirement 2.4), the Case 2 live-LLM status if it is "failed" (Requirement 3.7), and every result labelled "mock LLM".
10. WHEN the README is rendered on github.com at a 390-pixel viewport width, THE header image, badge row, nav link row and Results_Chart SHALL each render at a width of 390 pixels or less, and the page SHALL show no horizontal scroll bar outside table containers.
11. WHEN the README is rendered on github.com with the dark theme, THE header image SHALL show its dark variant. WHEN the README is rendered with the light theme, THE header image SHALL show its light variant.
12. THE README SHALL print the test count with one value wherever it appears, badge included. That value SHALL equal the passed-test count that `npm test` prints on the commit the README ships with. IF `npm test` reports one or more failing tests on that commit, THEN THE tests badge SHALL NOT state "passing".
13. THE README SHALL contain no relative link or image path that does not resolve to a file committed in the repository, and every image in the README SHALL have non-empty alt text that describes what the image shows.

### Requirement 11: README visual assets

**Priority:** P0

**User Story:** As a reader, I want clear images that explain the project at a glance, so that I understand the loop and the result before reading the text.

#### Acceptance Criteria

1. THE Visual_Assets SHALL include a header SVG in a light variant and a dark variant. Each variant SHALL contain a logo mark, the wordmark "Verifiable Migration Agent" and an italic tagline of at most 80 characters. The wordmark and the tagline SHALL each have a text-to-background contrast ratio of at least 4.5:1.
2. WHEN the README is rendered on github.com, THE README SHALL show the light header variant under the GitHub light theme and the dark header variant under the GitHub dark theme.
3. THE Results_Chart SHALL have three panels: tests passed (as passed of total), total tokens (input plus output) and verify time in seconds. Each panel title SHALL name the metric and its unit. Each panel SHALL show one pair of bars for each function in the AB_Table. Each pair SHALL have the with-SIE bar in one highlight colour and the without-SIE bar in grey. Each bar SHALL carry a text label with its arm name ("with SIE" or "without SIE") and its value. The chart SHALL state N for each function.
4. IF an AB_Table row is recorded as "failed", THEN THE Results_Chart SHALL show the text "failed" in place of that row's bar in every panel and SHALL draw no numeric bar for that row.
5. THE Results_Chart SHALL be generated by a committed script that reads the AB_Table. WHEN the script is run against the committed AB_Table, the function, arm and value of every bar in the regenerated chart's source data SHALL equal the corresponding AB_Table cells, and SHALL equal the values in the committed Results_Chart (round-trip property).
6. IF the chart script cannot read the AB_Table, or finds a row without a function, an arm or a metric value it needs (and the row is not marked "failed"), THEN THE script SHALL exit with a non-zero status, name the missing table or row, and leave the committed Results_Chart file unchanged.
7. THE Visual_Assets SHALL include an architecture diagram that shows the steps plan → classify → context → generate → guard → write → verify → repair → audit log in that order, with an arrow between each consecutive pair. The SIE steps (classify, context) and the LLM steps (generate, repair) SHALL each have a fill colour and a text tag ("SIE" or "LLM") that no other step uses. The diagram SHALL include a legend that maps each colour to "SIE", "LLM" or "local".
8. THE README SHALL give every image alt text that states what the image shows. The header alt text SHALL state the wordmark and the tagline. The Results_Chart alt text SHALL state every bar's function, arm, metric and value, or "failed". The architecture diagram alt text SHALL list all nine steps in order. The Demo_GIF alt text SHALL state the command and the verifier result shown.
9. WHERE an image's data comes from Mock_Fixture runs, THE image SHALL contain the text "mock LLM", legible at 900 pixels display width, inside the image area.
10. THE Visual_Assets SHALL use original artwork and the project's own name. They SHALL contain no logo, logo mark or trademark artwork of Superlinked, date-fns, Microsoft, FreeHand or GitHub.
11. THE README SHALL reference every image by a relative path to a committed file in the Visual_Assets, and each referenced file SHALL load without a broken-image placeholder on github.com. Every Visual_Assets file other than the Demo_GIF SHALL be 1 MB or smaller.

### Requirement 12: README writing standard

**Priority:** P0

**User Story:** As the Owner, I want the README to read like it was written by a careful engineer, so that judges do not dismiss it as AI-generated text.

#### Acceptance Criteria

1. THE banned-word script SHALL scan the full text of the README and of every file under `docs/` that the README links to directly. This includes code blocks, image alt text and link text. A match is a case-insensitive whole-word occurrence of any Banned_Word_List entry, and the README and those files SHALL contain zero matches.
2. THE banned-word script SHALL leave the Banned_Word_List file out of its scan. THE Banned_Word_List SHALL list each banned inflected form as its own entry, for example "leveraging", "seamlessly" and "effortlessly".
3. THE README SHALL print each measured result as a number with its unit, for example "12 of 14 tests" or "3,410 tokens". A measured result is a pass count, test total, token count, verify time, repair count, cost, SIE credit or classifier score taken from a run. The same sentence, table row or image caption SHALL give the run id or a link to the result's Evidence_Index entry. For a result produced by an Analyst run, it SHALL also give the label "live LLM" or "mock LLM".
4. THE README SHALL contain zero emoji characters outside the News section. Inside the News section it SHALL contain at most one emoji per News entry, placed before that entry's date. THE banned-word script SHALL check this rule.
5. THE README body text SHALL contain at most one em-dash (—) per paragraph, and THE banned-word script SHALL check this rule. Body text means paragraphs, list items and blockquotes. It excludes headings, code blocks, tables and HTML blocks. A paragraph is a run of lines between two blank lines.
6. WHEN the README is staged for the submission commit, THE Owner SHALL read every README body paragraph and rewrite each sentence fragment, and each passive sentence whose actor is the Agent or the Owner, as a complete active sentence. THE Owner SHALL then record the review date in the Submission_Checklist.
7. THE README SHALL be 400 lines or fewer, counted as the newline-separated lines of the committed file including blank lines. Detail beyond that limit SHALL go in files under `docs/` that the README links to.
8. IF the banned-word script or the README link check finds one or more problems, THEN the script SHALL print every problem found in that run, one per line, with the file path, the line number and the matched word, character or link, and SHALL exit non-zero.
9. WHEN the banned-word script or the README link check finds no problem, THE script SHALL exit zero and print the number of files and links it checked.
10. WHEN the README link check runs on the submission commit on 9 December 2026, THE README link check SHALL accept the following links. Every other link counts as a problem under criterion 8, including any URL that times out.
    - a relative link or image path that resolves to a file committed in the repository;
    - an in-page anchor that matches a README heading;
    - an external URL whose final response is HTTP 200, reached within 10 seconds and after at most 5 redirects.

### Requirement 13: Honest positioning against competitors

**Priority:** P0

**User Story:** As a Judge who knows the field, I want the README to name the closest competitor and the real differences, so that I can trust the claims of novelty.

#### Acceptance Criteria

1. THE README "Compared with other tools" section SHALL name go-anything as the closest open-source project, with a link to its public repository, and SHALL name at most 3 other tools in total.
2. THE README "Compared with other tools" section SHALL state the three things go-anything does better than the Agent: the number of libraries it has ported, record/replay differential checks, and fuzzing. Each of these SHALL carry the figure or feature name as the go-anything source states it.
3. THE README "Compared with other tools" section SHALL list what the Agent does that the named tools do not. The list SHALL contain only these four items: measured with-SIE versus without-SIE effect, refuse path, Guard with approval gate, and SHA-256 Audit_Log chain.
4. THE README "Compared with other tools" section SHALL link each Agent item in criterion 3 to one of two targets: an Evidence_Index entry, or a committed test file plus the name of a test that passes under `npm test` on the commit the README ships with.
5. THE README SHALL cite one source URL and one read date in DD/MM/YYYY format for every sentence or table cell that makes a claim about a named competitor. A claim about a competitor includes any statement that a competitor lacks a feature. Each read date SHALL fall on or before the submission date.
6. IF a competitor source URL does not return HTTP 200 when it is checked on the day of submission, or if the source no longer supports the claim, THEN THE Owner SHALL remove or correct that claim before submission. The README SHALL then keep no competitor claim whose source is unavailable.
7. IF an Agent item in criterion 3 has no Evidence_Index entry and no passing test, THEN THE README SHALL omit that item from the "Compared with other tools" section.
8. THE README bold one-sentence description, the headline result paragraph and the "Compared with other tools" section SHALL each contain zero case-insensitive whole-word occurrences of "first", "only", "best", "unique" or "novel" unless a source URL appears in the same sentence.

### Requirement 14: Community health files

**Priority:** P0

**User Story:** As a potential contributor, I want the standard community files, so that I know how to report problems and contribute.

#### Acceptance Criteria

1. THE repository SHALL contain non-empty `CODE_OF_CONDUCT.md`, `CONTRIBUTING.md`, `SECURITY.md` and `LICENSE` files at the root of the default branch, so that the GitHub repository page shows the Code of conduct, Contributing, Security policy and License tabs.
2. THE `LICENSE` file SHALL contain the MIT license text with the copyright year 2026 and the Owner's name, matching the `"license": "MIT"` value in `package.json`.
3. THE `CONTRIBUTING.md` SHALL list, as copyable commands, the setup command (`npm ci` or `npm install`), the test command (`npm test`), the typecheck command (`npm run typecheck`) and the build command (`npm run build`), and each listed command SHALL exit with code 0 on a fresh clone of the commit that ships the file.
4. THE `CONTRIBUTING.md` SHALL state these honesty rules: every published number cites a run id or Evidence_Index entry; every number from a Mock_Fixture run carries the label "mock LLM"; failed or lower-scoring rows stay in the AB_Table and batch table unchanged; and generated Go output is never hand-edited, so fixes go through the Analyst and repair loop only.
5. THE `SECURITY.md` SHALL state one private way to report a vulnerability (GitHub private vulnerability reporting or an Owner contact address) and SHALL tell reporters not to open a public issue for vulnerabilities.
6. THE `SECURITY.md` SHALL list every action the Guard denies or holds for approval, including the deny on pushing to or opening a pull request on the upstream date-fns repository. Each listed action SHALL name a Guard rule id defined in the Guard source, and every deny rule id in the Guard source SHALL appear in the list.
7. THE `SECURITY.md` SHALL state that the Agent reads API keys from environment variables or a local gitignored `.env` file only, and that no key is stored in the repository.
8. THE `CODE_OF_CONDUCT.md` SHALL contain the unmodified Contributor Covenant version 2.1 text, with the enforcement contact placeholder replaced by a working Owner contact method and no bracketed placeholder text left in the file.
9. THE `.env.example` file SHALL list every environment variable name that the Agent source under `src/` reads, including `FIREWORKS_API_KEY`, `LEBREL_API_KEY`, `SIE_API_KEY` and `GO_BIN`. Each variable whose name ends in `_API_KEY` SHALL have an empty value, and each non-secret variable SHALL have either an empty value or the public default the Agent uses.
10. IF Secret_Scan reports a match in any Community_Files file or in `.env.example`, THEN THE Owner SHALL leave that file out of the commit and remove the match before committing, and Secret_Scan SHALL report the file path and line number without printing the matched value.

### Requirement 15: Secret hygiene across all assets

**Priority:** P0

**User Story:** As the Owner, I want proof that no key leaked into the public repository or the submission assets, so that my SIE and Fireworks accounts stay safe.

#### Acceptance Criteria

1. THE Agent SHALL read the SIE and Fireworks keys only from environment variables or from the local `.env` file, and THE repository `.gitignore` SHALL list `.env` so that `git check-ignore .env` reports the file as ignored.
2. THE repository source files, test files, fixtures, `.env.example`, Evidence_Directory, Visual_Assets, Submission_Checklist and Pitch_Deck source files SHALL contain zero SIE or Fireworks key values, as reported by Secret_Scan.
3. WHEN a commit is prepared for this spec's work, THE Secret_Scan SHALL scan the staged files and every commit reachable from all local branches, remote-tracking branches and tags, and SHALL exit with code 0 only when it finds zero matches.
4. WHEN the commit named in the Submission_Checklist is final, THE Secret_Scan SHALL run once more over that commit and the full git history, and THE Submission_Checklist SHALL record the scan date, time and result before the Owner submits the Entry_Form.
5. IF Secret_Scan finds a key value or key pattern in a staged file, THEN THE Secret_Scan SHALL exit non-zero, THE commit SHALL not be created, the staged changes SHALL remain staged and unmodified, and THE Owner SHALL be shown the file path and line number of each match, with no part of the matched value printed.
6. IF Secret_Scan finds a key value in the git history, THEN THE Owner SHALL rotate that key at the provider before submitting the Entry_Form, and THE Submission_Checklist SHALL record the commit hash, file path, key name (SIE or Fireworks) and rotation date, with no part of the matched value.
7. IF Secret_Scan finds a key value in the git history, THEN THE Agent SHALL leave the history unchanged unless the Owner explicitly approves a history rewrite.
8. IF Secret_Scan cannot read the SIE or Fireworks key value from the environment or `.env`, THEN THE Secret_Scan SHALL exit non-zero and report which key value check was not run, and SHALL not report the scan as clean.
9. WHEN the Audit_Log, the run report, the Cost_Ledger or terminal output records an HTTP request, a provider response or an error message, THE Agent SHALL replace every authorization header value, API-key header value and any SIE or Fireworks key value in that text with the text "[redacted]" before writing it.
10. THE Agent test suite SHALL include one fixture file with a planted fake key value that Secret_Scan reports with the correct file path and line number, and one clean fixture file that Secret_Scan passes with exit code 0.

### Workstream 3: Submission

### Requirement 16: Submission checklist verified against the live entry form

**Priority:** P0

**User Story:** As the Owner, I want a checklist built from the live entry form, so that I submit every required asset before the deadline and none is missing.

#### Acceptance Criteria

1. WHEN the Owner reads the Entry_Form while logged in, THE Submission_Checklist SHALL list every field the Entry_Form shows, with: the field label as the form prints it, required or optional as the form marks it, and the read date and time with its UTC offset (for example 08/12/2026 21:40 UTC+7).
2. THE Submission_Checklist SHALL record the deadline from each official source exactly as that source states it: the Geek Room mail of 08/12/2026 04:05 (9 Dec 2026) and the Geek Space page (20 Dec 2026 11:30 PM). Where a source omits a time or a time zone, the Submission_Checklist SHALL record "time not stated" or "time zone not stated" in place of an inferred value.
3. THE Submission_Checklist SHALL name the earlier of the recorded deadlines (9 Dec 2026) as the binding deadline and SHALL show it once, at the top of the file, above the field list.
4. THE Submission_Checklist SHALL map each Entry_Form field to exactly one entry: either one asset with its URL or committed file path (public repository URL, Demo_Video URL, Demo_GIF, Pitch_Deck, live link, team details, or any other asset the field asks for), or the status "missing".
5. WHEN the Owner marks an asset as ready for submission, THE Submission_Checklist SHALL record, for that asset, each check that applies to it with a pass or fail result and the date and time of the check: (a) the URL, opened in a logged-out browser session, shows the asset content with no login prompt; (b) a video plays from start to end and lasts between 120 and 180 seconds; (c) every number the asset shows equals the Evidence_Index entry for that number; (d) the repository commit hash at which checks (a) to (c) were run.
6. IF any check recorded for an asset fails, THEN THE Submission_Checklist SHALL mark that asset "not verified", name the failed check, and keep the earlier check results unchanged.
7. IF the Entry_Form has a field with no matching asset, THEN THE Submission_Checklist SHALL mark the field "missing" and name the requirement number in this spec that produces the asset, or write "no requirement in this spec" when none does.
8. WHILE any field the Entry_Form marks required is "missing" or "not verified", THE Submission_Checklist SHALL show the overall status "not ready" at the top of the file. Once every required field has an asset whose checks all passed, the overall status SHALL be "ready".
9. WHEN the Owner submits the Entry_Form, THE Submission_Checklist SHALL record the submission date and time with UTC offset, the repository commit hash at submission, and whether the form showed a confirmation screen or sent a confirmation email.
10. IF the repository commit hash at submission differs from the commit hash recorded under criterion 5(d) for any asset, THEN THE Submission_Checklist SHALL record that asset as "verified on an earlier commit" and list the commit hashes of both commits.
11. IF the Entry_Form cannot be read while logged in, THEN THE Submission_Checklist SHALL list the fields named in the WhatsApp evidence (GitHub URL, pitch deck, demo video), mark each one "unverified", and record the reason the form could not be read. Each field SHALL stay "unverified" until the Owner confirms it, and the confirmation date and time SHALL then be recorded next to it.

### Requirement 17: Pitch deck

**Priority:** P1 (P0 if the Entry_Form marks a pitch deck as required)

**User Story:** As a Judge, I want a short deck that states the problem, the approach and the measured result, so that I can score the entry quickly.

#### Acceptance Criteria

1. THE Pitch_Deck SHALL contain 10 slides or fewer, counting the title slide. Each of the following topics SHALL have at least one slide whose title names that topic:
   - problem
   - approach, showing the same loop steps as the architecture diagram in the Visual_Assets (plan → classify → context → generate → guard → write → verify → repair → audit log)
   - the brief's five MUSTs, each listed with one of: its Evidence_Index entry, the name of a passing test, or the text "not met"
   - the AB_Table
   - the three demo cases, with each case's result or recorded failure as the README states it
   - the blocked `git push`, with its Guard rule id
   - comparison with go-anything, with a source URL and a read date for every claim about go-anything
   - limits and failures
   - next steps
2. FOR ALL numbers in the Pitch_Deck, the Evidence_Index SHALL contain the same number with its run id and its LLM label (live or mock), and THE Pitch_Deck SHALL print "mock LLM" on the same slide next to every number whose Evidence_Index label is mock (consistency property).
3. THE Pitch_Deck SHALL be exported as a PDF file of 10 MB or less, committed to the repository, and linked from the README Infer-a-thon section before the binding deadline recorded in the Submission_Checklist. The link SHALL open the PDF on github.com in a logged-out browser session.
4. WHILE the sample size N of an AB_Table row is less than 5, THE Pitch_Deck SHALL describe that row's difference as a single observation, SHALL state N on the AB_Table slide, and SHALL omit the words significant, consistent, on average and reliably for that row.
5. THE Pitch_Deck text SHALL contain zero words from the Banned_Word_List and no superlative claim ("first", "only", "best") unless a source is cited on the same slide.
6. IF a key, token or `.env` content is visible on any slide, or Secret_Scan reports a match in the Pitch_Deck PDF, THEN THE Owner SHALL remove that content and re-export the PDF before it is committed or linked from the README.

### Requirement 18: Deferred scope recorded

**Priority:** P2

**User Story:** As a Judge, I want to see what the agent does not do yet and why, so that I can judge the roadmap against the current proof.

#### Acceptance Criteria

1. THE README SHALL contain exactly one heading with the text "Roadmap", at H3 level, placed inside the Results section after the "Where the numbers stop" list, so that the Requirement 10 section order is unchanged.
2. THE README Roadmap list SHALL contain exactly five entries, one for each deferred item: record/replay differential fuzz oracle, MCP server exposure, SIE clustering, more target repositories and languages, and a web dashboard. Each entry SHALL be one sentence of 30 words or fewer that states what the item would add to the Agent.
3. THE README SHALL label each Roadmap entry with the word "planned". No Roadmap entry SHALL carry a number with a unit, a percentage, a run id, an Evidence_Index reference, an AB_Table row, a delivery date or a predicted result.
4. THE README SHALL NOT present any of the five deferred items as a current capability of the Agent in any section outside the Roadmap list. This includes the "Compared with other tools" section and the "Decision | Typical migration | Twinport" table.
5. WHERE the Pitch_Deck contains a next-steps slide, THE Pitch_Deck next-steps slide SHALL name only items that appear in the README Roadmap list and SHALL label them "planned".

### Workstream 3 (continued): Submission

### Requirement 19: Product homepage for the Demo Link field

**Priority:** P0 (the Homepage fills the optional Entry_Form field "Demo Link (If any)", which Judges open first)

**User Story:** As a Judge, I want a product page that introduces the CLI Agent, shows a real run, and tells me how to install it, so that I understand and try the entry in minutes without reading the whole repository.

#### Acceptance Criteria

1. THE Homepage SHALL be a static site under `site/` that runs with no server component and contains these sections in this order: hero, demo, how it works, results, install and setup, download, safety, comparison with go-anything, footer.
2. THE Homepage hero section SHALL show the Agent name, a one-line description of 25 words or fewer, a primary call-to-action labelled "Install" that links to the install section, and a secondary call-to-action labelled "View on GitHub" that links to the public repository.
3. THE Homepage demo section SHALL embed the Demo_GIF or the Demo_Video, or link to the Demo_Video, and SHALL give the embedded media descriptive alt text or a caption.
4. THE Homepage "how it works" section SHALL show the architecture diagram from the Visual_Assets with descriptive alt text.
5. THE Homepage results section SHALL show the AB_Table numbers with each number's run id and its LLM label (live or mock), and FOR ALL numbers on the Homepage, the value SHALL equal the Evidence_Index entry and the README value for the same anchor id (consistency property).
6. THE Homepage install and setup section SHALL list the prerequisites (Node.js, Go, vendored date-fns, keys placed in a local `.env` copied from `.env.example`) and SHALL show each command as it appears in `CONTRIBUTING.md` or the README, in a block with a copy control.
7. THE Homepage download section SHALL show the `git clone` command for the public repository, a link to the GitHub release tarball or zip (or the GitHub "Download ZIP" archive URL when no release exists), and the `npm ci`, `npm run build` and run commands from the README Quick start.
8. THE Homepage safety section SHALL describe the Guard decisions (allow, deny, require-approval), the human approval step, and the Audit_Log hash chain, each with a link to the matching README or `SECURITY.md` section.
9. THE Homepage comparison section SHALL contain only the go-anything claims that the README "Compared with other tools" section contains, each with the same source URL and read date.
10. THE Homepage footer SHALL show the license name with a link to `LICENSE`, a link to the repository, and a link to the Infer-a-thon (Superlinked) event page.
11. WHEN `npm run evidence-check -- --file <path>` runs on the Homepage source or built HTML, THE Evidence_Index check SHALL report zero mismatches, and every published number on the Homepage SHALL carry the same `<!--@id-->` anchor that the README uses.
12. THE Homepage text SHALL contain zero words from the Banned_Word_List, zero em dashes, and no superlative claim ("first", "only", "best", "fastest") unless a source link is shown in the same section.
13. WHILE the browser viewport is 390 px wide, THE Homepage SHALL show every section with no horizontal scroll.
14. THE Homepage SHALL render a light theme and a dark theme selected by the `prefers-color-scheme` media query.
15. THE Homepage SHALL give every content image alt text, SHALL keep a text contrast ratio of at least 4.5:1 in both themes, and SHALL show a visible focus indicator on every link, button and copy control reached by keyboard.
16. THE Homepage SHALL have a total transfer weight of 1.5 MB or less, measured over all files under `site/` excluding the Demo_GIF and Demo_Video.
17. THE Homepage SHALL load zero third-party tracking or analytics scripts and zero fonts or scripts from third-party hosts.
18. WHEN `npm run secret-scan -- --paths site` runs, THE Secret_Scan SHALL report zero matches.
19. WHEN the Owner approves the deploy and has run `wrangler login`, THE Homepage SHALL be deployed to Cloudflare_Pages with `npx wrangler pages deploy site --project-name <name>`, and the resulting https URL SHALL return HTTP 200 with the Homepage content in a logged-out browser session.
20. WHEN the Homepage URL returns HTTP 200, THE Submission_Checklist SHALL record that URL as the asset for the "Demo Link (If any)" field, and THE README SHALL link the URL from the badge row or the nav link row.
21. IF the Cloudflare_Pages deploy cannot be completed before the binding deadline, THEN THE Submission_Checklist SHALL record the reason, and the "Demo Link (If any)" field SHALL use the GitHub Pages URL of `site/` or the public repository URL.
