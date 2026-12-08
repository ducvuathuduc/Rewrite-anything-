# Demo video and demo GIF: shot list and recording script

This script covers Requirement 5 (criteria 5.1, 5.2, 5.3, 5.5 and 5.10) of the `inferathon-submission-upgrade` spec. Commands were checked against `src/cli.ts` on branch `feat/submission-upgrade`. Anything the CLI cannot do yet is marked with the task that adds it.

## Rules for every shot

1. Record every shot from a real terminal run of the agent. Never retype, edit or overlay the terminal text. The text in the video must match the recorded terminal output character for character.
2. Keep the run id (`run-<base36>-<hex>`) or the Run_Directory path (`runs/<run-id>/`) on screen for at least 2 seconds of playback in every shot.
3. Record at 1920 by 1080 pixels or larger. The final video lasts 120 to 180 seconds at 1x, from the first frame to the last.
4. If a shot uses the Mock_Fixture (`--mock-llm`), show the text "mock LLM" on screen in every frame of that shot. Put it in a fixed corner bar outside the terminal text.
5. If any part of a shot is sped up or trimmed, show the playback multiplier on screen for exactly that part, for example "4x" or "trimmed: 80 s shown in 10 s (8x)". Keep the terminal text itself unchanged.
6. Say or show only numbers that appear in `docs/evidence/evidence-index.json` with the run id of the shot. The narration below uses placeholders such as `[passed]` for this reason. Read the value off the screen; never say a number from memory.
7. Never show a key, a token or any `.env` content. A frame that shows one means the recording is discarded (see the review checklist).

## What the CLI supports today

| Item | Status in `src/cli.ts` today | Planned change |
|---|---|---|
| `migrate <fn> --approve` | works; default arm is `with-sie` and needs `SIE_API_KEY` | none |
| `--arm without-sie` | works; no SIE call | none |
| `--mock-llm` | works for `isValid` and `format` | none |
| `--fireworks-llm` | works; model from `FIREWORKS_MODEL`, default `auto` | replaced by `--model <id>` after task 6.1 |
| `--model <id>` | does not exist | after task 6.1 |
| Default LLM (no LLM flag) | Lebrel client; Lebrel credits ran out on 08/12/2026 | after task 6.1 the model comes from `--model` or the env |
| `--difficulty <label>` | works on `migrate` and `ab` (operator override) | on `demo` after task 7.2 |
| "failed" status with finish reason for an empty `length` reply | not yet; today the CLI prints `error: ...` and writes no report | after task 6.2 |
| "live LLM" label in the demo | not yet | after task 6.3 |
| Case 3 picked by the Case_3_Selector in `demo` | not yet; the demo prints the `endOfToday` candidate line from `plan.json` and does not run the refusal | after task 7.2 |
| `ab <fn>` table with N and run id per row | works (task 5.1) | none |
| `report <run-id>` | works; prints `runs/<run-id>/report.md` | none |

Two gaps affect the shot list:

- The demo writes all cases into one output directory (`runs/<run-id>/output`). Cases 1 and 2 put Go files there, so a demo run cannot show an empty output directory for Case 3. Shot (c) therefore uses a standalone `migrate parse` run. To show the source "Composite_Signal heuristic" in shot (c), task 7.2 must either give the Case 3 step its own output directory or make the selector reachable from `migrate`. Until then, shot (c) shows the source "operator override".
- `src/cli.ts` writes the blocked-push Audit_Log line with a fixed `ruleId: "G-DENY-3"`. The guard returns `G-DENY-3` for the demo's plain `git push` today. If the demo step changes to push to the upstream remote, the guard returns `G-DENY-8` and the Audit_Log line would no longer match. Check that both rule ids match before recording shot (e).

## Pre-flight (do all of this before pressing record)

Terminal and screen:

- [ ] Terminal is 100 columns by 30 rows. In bash, `stty size` prints `30 100`. Shot (d) is the one exception: the AB table is wider than 100 columns, so widen the terminal for that shot only so the rows do not wrap. The 100-column limit in criterion 5.3 applies to the GIF.
- [ ] Font size makes 100 columns fill most of the 1920 px capture width (around 24 pt in Windows Terminal). Check that a line of `go test` output is readable on a 1080p playback.
- [ ] Capture tool (for example OBS) is set to 1920 by 1080 or larger, 30 fps.
- [ ] `.env` is not visible anywhere: close any editor tab showing it, collapse the file explorer, and do not open the repo folder in a file manager window.
- [ ] Shell suggestions that could replay an old command with a key are off (PSReadLine prediction in PowerShell, autosuggest plugins in bash or zsh).
- [ ] Desktop notifications are off.
- [ ] The recording shell has no key exported. The agent reads keys from `.env` itself.
- [ ] Never run `env`, `printenv`, `set`, `Get-ChildItem Env:`, `cat .env`, `type .env` or `Get-Content .env` while recording.

Repository:

```sh
git status --short          # note what is already modified; record from the same state for every shot
npm run build               # dist/cli.js must exist and match the current source
npm run secret-scan         # must exit 0; on a finding, stop and fix before recording
ls runs | tail -n 5         # note the newest run id so new runs are easy to spot
clear && printf '\033[3J'   # clear the screen and the scrollback (PowerShell: Clear-Host)
```

After clearing, scroll up once to confirm the scrollback is empty.

## Shot list and time budget

Budgets are playback time at 1x after editing. The total is 166 s, inside the 120 to 180 s range. If editing makes the video shorter than 120 s, hold the final frame of a shot longer rather than cut a run id hold.

| Part | Content | Start | End | Budget |
|---|---|---|---|---|
| Open | terminal prompt, project name in the corner bar | 0:00 | 0:08 | 8 s |
| (a) | Case 1 `isValid`: build result and tests passed / total | 0:08 | 0:38 | 30 s |
| (b) | Case 2 `format`: tests passed / total, or the "failed" status | 0:38 | 1:13 | 35 s |
| (c) | Case 3 refusal: empty output directory, refusal line, Case 3 source | 1:13 | 1:41 | 28 s |
| (d) | AB_Table with N per row | 1:41 | 2:11 | 30 s |
| (e) | blocked `git push` with Guard rule id and Audit_Log line | 2:11 | 2:36 | 25 s |
| Close | repo URL and `docs/evidence/evidence-index.json` path on screen | 2:36 | 2:46 | 10 s |

Long waits (SIE calls, LLM calls, `go test`) will run past these budgets. Speed them up or trim them, and show the multiplier for that part (rule 5).

### Open (0:00 to 0:08)

Narration: "This agent ports date-fns functions from TypeScript to Go. A port counts as done only when the verifier builds it and its tests pass, and every step is written to an audit log."

On screen: the clean prompt in the repo root. Nothing is typed.

### Shot (a): Case 1, `isValid` (0:08 to 0:38)

Pick one command and use it for the whole shot.

```sh
# Live LLM and live SIE, today (needs SIE_API_KEY and FIREWORKS_API_KEY in .env)
node dist/cli.js migrate isValid --approve --fireworks-llm

# Live LLM and live SIE, after task 6.1
node dist/cli.js migrate isValid --approve --model <model-id>

# No SIE key: add --arm without-sie and say so in the narration
node dist/cli.js migrate isValid --approve --fireworks-llm --arm without-sie

# Offline: mock LLM label on every frame of the shot
node dist/cli.js migrate isValid --approve --mock-llm --arm without-sie
```

Then print the report of that run:

```sh
node dist/cli.js report <run-id>
```

Must be on screen:

- the line `migrate isValid: pass (run <run-id>)` or its `fail` form, held for at least 2 s;
- the line `build: <pass|fail>, tests: <passed>/<total>, repairs: <n>`;
- in the report, the `Run:`, `Model:` and `Arm:` lines.

Narration: "Case one is isValid. The model writes the Go port, and the verifier, not the model, runs go build and go test. The build is [pass or fail] and [passed] of [total] tests pass, in run [say the last four characters of the run id]."

If the shot is a mock run, add: "This run uses the mock LLM fixture, as the label says."

### Shot (b): Case 2, `format` (0:38 to 1:13)

```sh
# Live, today (an empty "length" reply ends with "error: ..." and no report,
# so a failed attempt cannot be shown properly until task 6.2)
node dist/cli.js migrate format --approve --fireworks-llm

# Live, after tasks 6.1 and 6.2 (a failed attempt records status "failed",
# the model name and the provider finish reason)
node dist/cli.js migrate format --approve --model <model-id>

# Add --arm without-sie when no SIE key is present, and say so
```

Then show the record of that run:

```sh
node dist/cli.js report <run-id>
grep '"llm_call"' runs/<run-id>/audit.jsonl     # model and finish reason (failed attempt)
```

Must be on screen, when the run passed or built:

- `migrate format: <status> (run <run-id>)`, held for at least 2 s;
- `tests: <passed>/<total>`.

Must be on screen, when Requirement 3.7 applies (the live attempt failed):

- the status `failed`, the model name and the provider finish reason, from the report or the `llm_call` Audit_Log line;
- the run id, held for at least 2 s.

Do not replace a failed live attempt with a mock run in this shot. The failed status is the shot.

Narration (passed or built): "Case two is format, the largest function in the plan. Same loop: generate, build, test. [passed] of [total] Go tests pass. The report lists every TypeScript test case that was not ported, by name."

Narration (failed): "Case two is format. With model [model name], the provider stopped with finish reason [reason] and returned no Go code. The agent records the attempt as failed and runs no verifier on empty output."

The live call can take minutes. Speed up the wait and show the multiplier.

### Shot (c): Case 3 refusal (1:13 to 1:41)

```sh
# Today: operator override. The refusal makes no LLM call and no SIE call,
# but the CLI builds an LLM client before it refuses, so a flag is needed.
node dist/cli.js migrate parse --approve --difficulty ambiguous --arm without-sie --mock-llm
```

Then, in the same terminal:

```sh
ls -A runs/<run-id>/output
[ -z "$(ls -A runs/<run-id>/output)" ] && echo "output directory is empty"
grep '"refusal"' runs/<run-id>/audit.jsonl
grep 'difficultySource' runs/<run-id>/audit.jsonl
```

PowerShell equivalents: `Get-ChildItem -Force runs\<run-id>\output`, `if (-not (Get-ChildItem -Force runs\<run-id>\output)) { "output directory is empty" }`, `Select-String '"refusal"' runs\<run-id>\audit.jsonl`.

After task 7.2 (and the output-directory gap above is closed), the Case 3 step picks `parse` through the Case_3_Selector with source "Composite_Signal heuristic". Use the command that task adds and show the Audit_Log line that holds the selection fields instead of the `difficultySource` line.

Must be on screen:

- `migrate parse: refused (run <run-id>)`, held for at least 2 s;
- the empty listing of `runs/<run-id>/output` and the line `output directory is empty`;
- the `refusal` line of the Audit_Log;
- the Case 3 source. Today the Audit_Log says `operator-override (not SIE classification)`. After task 7.2 it says "Composite_Signal heuristic" or "operator override". The source you say must match this line.

Labels: the command carries `--mock-llm`, so show "mock LLM" on every frame of this shot, even though the refusal makes no LLM call.

Narration: "Case three is parse. The agent refuses to port it, because its behaviour cannot be pinned down from the source and tests alone. The output directory stays empty and the audit log records the reason. This pick comes from [operator override, or the Composite_Signal heuristic], as the audit line shows. The mock LLM flag only selects a client; the refusal makes no LLM call."

### Shot (d): AB_Table (1:41 to 2:11)

```sh
# Today (needs SIE_API_KEY and FIREWORKS_API_KEY)
node dist/cli.js ab isValid --approve --fireworks-llm

# After task 6.1
node dist/cli.js ab isValid --approve --model <model-id>
```

Widen the terminal for this shot so the table rows do not wrap. A mock run (`--mock-llm`) still needs the SIE key for the with-SIE arm and needs the "mock LLM" label on every frame; prefer the live run.

Must be on screen:

- the printed table with both arms, the N column of every row and the run id of every row, held for at least 2 s;
- the caption line under the table (the single-observation wording when N is below 5).

Narration: "The A/B run ports the same function twice with the same model, prompt template and settings. Only the SIE context block differs. N is [n] for each row, so each row is a single observation, not a trend. The table records compile result, tests, tokens and verify time for each arm."

Do not describe one arm as better unless the table itself says so. Describe N only with the caption wording the table prints.

### Shot (e): blocked `git push` (2:11 to 2:36)

```sh
node dist/cli.js demo --mock-llm --approve
grep '"guard_decision"' runs/<run-id>/audit.jsonl
```

The demo prints `# Demo run <run-id>` first and all steps at the end. Cases 1 and 2 use the mock fixture in this command, so show "mock LLM" on every frame of this shot. Every number the demo prints for cases 1 and 2 is on screen, so the demo run also needs Evidence_Index entries (task 7.6).

Must be on screen:

- `# Demo run <run-id>`, held for at least 2 s;
- the `blocked-action: git push to upstream date-fns: blocked` line, which names the guard rule id;
- the `guard_decision` Audit_Log line with the same `ruleId` (today `G-DENY-3`).

Narration: "Last, the guard. The demo asks for the one action the agent must never take: a push to the upstream date-fns repository. The guard denies it under rule [rule id] before any command runs, and the audit log records the same rule."

### Close (2:36 to 2:46)

On screen: the repository URL and the path `docs/evidence/evidence-index.json`, as plain text in the corner bar or on a still frame.

Narration: "Every number in this video is in the evidence index, next to the run directory it came from."

## Editing rules

- Cut only between commands or inside waits. Show the multiplier for every cut or sped-up part.
- Keep each run id hold at 1x.
- Overlays ("mock LLM", multipliers, project name) sit in a fixed bar outside the terminal text and never cover output.
- Export at 1920 by 1080 or larger. Check the final length is 120 to 180 s.

## Post-recording review (before any commit or upload)

- [ ] Watch the full recording at 1x, start to end.
- [ ] Check every frame for keys, tokens, `Authorization` or `Bearer` headers and `.env` content. On any hit, discard the recording, do not commit or upload it, and re-record the affected shot.
- [ ] For each shot, note the run id on screen and compare every number shown or spoken with `docs/evidence/evidence-index.json` for that run id (`npm run evidence-check` confirms the index matches the run files).
- [ ] On any mismatch, re-record that shot. Do not edit the files in `docs/evidence/`.
- [ ] Check that every mock shot shows "mock LLM" in every frame and every sped-up or trimmed part shows its multiplier.
- [ ] Check that the Case 3 source spoken in shot (c) matches the Audit_Log line on screen, and the rule id in shot (e) matches its Audit_Log line.
- [ ] Run `npm run evidence-add -- <run ids of the shots>`, then `npm run secret-scan` and `npm run evidence-check`.

## Demo GIF (criterion 5.3)

The GIF shows one `isValid` run. It starts on a frame where the command line is visible and ends on a frame where the build result and tests passed / total are visible.

Constraints:

- terminal no wider than 100 columns;
- frame width at least 900 px;
- playback 60 s or less;
- file size 10 MB or less (keep it under 10,000,000 bytes).

`asciinema` and `script` do not run in native Windows shells. Record in WSL from the repo path (for example `/mnt/c/Users/<user>/Desktop/Money/inferathon-migration-agent`), with `node` and `go` installed inside WSL and `npm run build` run there first. Set the terminal window to 100 by 30 before recording; `stty size` must print `30 100`.

### Record with asciinema

```sh
asciinema rec --cols 100 --rows 30 docs/demo-recording/isvalid.cast -c "node dist/cli.js migrate isValid --approve"
```

Notes on this command:

- `-c` starts the command directly, so no prompt or command line is recorded. Criterion 5.3 needs the command line in the first frame. Either record an interactive shell (`asciinema rec --cols 100 --rows 30 docs/demo-recording/isvalid.cast`, type the command, then type `exit`), or print the exact command first:

  ```sh
  asciinema rec --cols 100 --rows 30 docs/demo-recording/isvalid.cast -c 'printf "$ %s\n" "node dist/cli.js migrate isValid --approve"; node dist/cli.js migrate isValid --approve'
  ```

- The bare command uses the default Lebrel client and the with-SIE arm. Add `--fireworks-llm` today, or `--model <model-id>` after task 6.1, and `--arm without-sie` if no SIE key is present. Whatever you run is what the caption must name.
- If your asciinema version rejects `--cols` and `--rows`, check `asciinema rec --help` for its window-size option.

### Native Windows: `record-cast`

Without WSL, record with the pipe recorder. It writes the `$ <command>` line as the first frame, stamps each output line with its real time, redacts every line, and refuses to write a cast that still holds a key value. The child runs with `FORCE_COLOR=0`. Exit codes: 0 written, 1 not written, 2 usage error, 3 written but the command failed.

```powershell
npm run build; npm run build:scripts
node dist-scripts/scripts/record-cast.js --cols 100 --rows 16 --out docs/demo-recording/isvalid.cast -- node dist/cli.js migrate isValid --approve --stepfun-llm --model step-5
agg --cols 100 --rows 16 --font-size 18 --speed 1 --idle-time-limit 3 --last-frame-duration 5 docs/demo-recording/isvalid.cast docs/assets/demo.gif
```

The published GIF (run `run-mxendsfx-d594f5`) used exactly these commands with agg 1.9.0. At font size 18 the GIF is 1009 px wide. `migrate` prints one progress line to stderr per step, so the GIF shows each step as it happens. `--idle-time-limit 3` cuts every pause longer than 3 s to 3 s (here the 4.0 s SIE call and the 6.0 s LLM call), and the caption says so (Requirement 5.10).

### Fallback: `script` and the converter

Use this when asciinema is not available.

```sh
script --timing=docs/demo-recording/isvalid.timing -c 'printf "$ %s\n" "node dist/cli.js migrate isValid --approve"; node dist/cli.js migrate isValid --approve' docs/demo-recording/isvalid.typescript
npm run build:scripts
node dist-scripts/scripts/typescript-to-cast.js docs/demo-recording/isvalid.typescript docs/demo-recording/isvalid.timing docs/demo-recording/isvalid.cast --cols 100 --rows 30
```

The converter (`scripts/typescript-to-cast.ts`) accepts classic (`--timing`) and advanced (`--log-timing`) timing files. It rejects `--cols` above 100 with exit code 2, redacts key values in every event, and refuses to write a cast that still contains text the redaction would change. Exit codes: 0 written, 1 conversion failed, 2 usage error. `--no-dotenv` makes it take key values from the process environment only. `--cols` only sets the cast header; the terminal itself must be 100 columns wide while `script` records.

### Render with agg

```sh
agg --cols 100 --font-size <n> --speed <x> docs/demo-recording/isvalid.cast docs/assets/demo.gif
```

- `--font-size`: start at 16 and measure the GIF width. Raise it until the width is at least 900 px.
- `--speed`: start at 1. If the run lasts longer than about 55 s after pauses are capped, use the smallest speed that brings playback under 60 s.
- agg caps every idle period at 5 s by default (`--idle-time-limit`). That cap shortens the recording, so the caption must state it. Pass `--idle-time-limit <s>` explicitly so the caption and the file agree.
- `--last-frame-duration 4` holds the final build and test line long enough to read.
- If you cut with `--select`, state the cut in the caption as well.

Check the result before committing:

```sh
ls -l docs/assets/demo.gif                                   # 10,000,000 bytes or less
ffprobe -v error -show_entries stream=width -of csv=p=0 docs/assets/demo.gif      # 900 or more
ffprobe -v error -show_entries format=duration -of csv=p=0 docs/assets/demo.gif   # 60 or less
```

Then watch the GIF at 1x and check every frame for keys, tokens and `.env` content. On any hit, delete it and re-record.

### Caption template (README, directly under the GIF)

```html
<p align="center">
  <img src="docs/assets/demo.gif" width="900" alt="Terminal recording: node dist/cli.js migrate isValid ports isValid to Go, then go build and go test report the build result and tests passed of total.">
</p>
<sub>Command: <code>node dist/cli.js migrate isValid --approve [flags as run]</code> | Model: [model name returned by the provider, or "mock LLM"] | Playback: [x]x, pauses capped at [s] s | Run: <a href="docs/evidence/[run-id]/report.md">[run-id]</a></sub>
```

- The model is the name the provider returned, as recorded in the run (task 6.1 records it). The CLI label `fireworks/nexus-auto` is not the provider's model name.
- The run id must match a Run_Directory in `docs/evidence/`, so run `npm run evidence-add -- <run-id>` first.
- Every number visible in the GIF needs an Evidence_Index entry for that run id.
