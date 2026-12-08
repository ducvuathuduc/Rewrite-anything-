# Demo video script — Verifiable Migration Agent (Infer-a-thon)

Record this AFTER `SIE_API_KEY` (and ideally `LEBREL_API_KEY`) land.
Until then, every SIE-dependent shot below is unrecordable — do not fake it
with the mock fixture and do not narrate a live SIE call you did not make.

Target length: ~2–3 minutes. One continuous terminal recording plus the
submission page at the end. No face cam needed; narration over the screen.

## Shot 0 — Hook (0:00–0:15, terminal, `README.md` open)

Narration: "A migration is not done when code is generated. It is done
when every migrated function ships with passing tests and a measured
quality report. This agent migrates date-fns to Go — and proves each step."

On screen: the README's first four lines (Workflow / Input / Action /
Proof). No typing; just the file.

## Shot 1 — Case 1: isValid, the easy case (0:15–0:45)

Command (run live):

```sh
node dist/cli.js migrate isValid --approve --arm with-sie
```

Narration: "Case one, isValid. The agent pulls SIE context, ports the
function, and the verifier — not the model — decides if it is done."

On screen, point at: `build: pass, tests: 5/5, repairs: 0` and the run
report path. Measured number to say out loud: **5/5**.

## Shot 2 — Case 2: format, the hard case (0:45–1:20)

Command (run live):

```sh
node dist/cli.js migrate format --approve --arm with-sie
```

Narration: "Case two, format — 452 lines of source, 1,022 lines of tests.
Same loop. The verifier runs the Go tests and diffs the test-case names
against the TypeScript suite."

On screen, point at: `tests: 105/105` and the report's failing-cases line.
Say out loud, verbatim: "105 of 108 TypeScript cases ported. The three
it did not port are named in the report — custom locale, localize
preprocessor, and the TZDate context option — because they are JavaScript
features with no equivalent in this Go port. They are listed, not hidden."

## Shot 3 — Case 3: the refusal (1:20–1:45)

Command (run live):

```sh
node dist/cli.js migrate parse --approve --difficulty ambiguous
```

Narration: "Case three is the one the agent refuses. Parse is ambiguous —
its behaviour cannot be pinned down from source and tests alone — so the
agent writes zero files and logs the reason. Refusing is a feature; a
wrong port would be worse than no port."

On screen, point at: `status: refused`, the empty `output/` directory
(`ls` it), and the `refusal` line in `audit.jsonl`.

Note for the narrator: until the SIE classification job runs, the pick of
`parse` is the spec-plan candidate via operator override. Say so if you
mention how it was picked: "picked from the plan, pending the classifier."

## Shot 4 — The SIE arm, live (1:45–2:15) — ONLY after the key lands

Command (run live):

```sh
node dist/cli.js classify
node dist/cli.js ab format --approve
```

Narration: "With the key, the same functions run twice — once with SIE
context, once without. Same model, same prompt, only the context block
changes. The table records compile, tests, tokens, and time for each arm.
N equals one; it claims no statistical weight."

On screen, point at: the classification results (`sie-jobs/classify-253/
results.jsonl`), then the printed A/B table with both arms filled. If the
key has NOT landed, skip this shot entirely — show the with-SIE row as
PENDING in `runs/ab-table-2026-12-08.md` instead and say: "The with-SIE
arm is pending on the key; the table leaves it blank rather than
inventing numbers."

## Shot 5 — The blocked action (2:15–2:35)

Command (run live):

```sh
node dist/cli.js demo --mock-llm --approve
```

Narration: "And the guard. The demo tries the one thing the agent must
never do — push to upstream date-fns — and the guard denies it."

On screen, point at: `blocked-action: git push to upstream date-fns:
blocked — guard denied git push — rule G-DENY-3`, and the `guard_decision`
line in the demo run's `audit.jsonl`.

## Shot 6 — Proof and outro (2:35–end)

Narration: "Every claim in this video has a run directory behind it:
report, results, audit log with a SHA-256 chain. The code is public at
the repo linked in the submission."

On screen: `ls runs/`, open one `report.md`, then the Geek Room
submission page (`https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked`).

## Checklist before recording

- [ ] `SIE_API_KEY` in `.env` (for Shots 1, 2, 4) — else record Shots 1–3
      with `--mock-llm --arm without-sie` and say the mock fixture is
      standing in for the live LLM.
- [ ] `LEBREL_API_KEY` in `.env` for live-LLM Shots 1–2 — else use
      `--mock-llm` and say so on camera.
- [ ] Terminal font large enough to read at 1080p; `go test` output visible.
- [ ] No keys, tokens, or `.env` contents visible on screen at any point.
- [ ] After recording, verify the video's numbers against the run
      directories before submitting — if a number in the video disagrees
      with a report, re-record the shot, do not edit the report.
