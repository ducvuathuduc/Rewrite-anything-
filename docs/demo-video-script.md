# Demo video script — Verifiable Migration Agent (Infer-a-thon)

Recorded reality, 08/12/2026. The SIE key landed; Lebrel is exhausted —
the live LLM is Nexus Fireworks (`auto` → deepseek-v4p1-flash). Every
shot below has already been run live at least once; the recordings are in
`docs/demo-recording/` (terminal sessions + PNG screenshots). No mp4
exists yet — this VM has no screen capture; see "Video status" below.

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
node dist/cli.js ab isValid --fireworks-llm --approve --difficulty trivial
```

Narration: "Case one, isValid. The agent pulls SIE context, ports the
function, and the verifier — not the model — decides if it is done.
Same function twice: once with SIE, once without."

On screen, point at: with-SIE `pass, 5/5, 0 repairs` and without-SIE
`pass, 5/5, 1 repair`. Measured numbers to say out loud: **5/5 both
arms**. Recording: `demo-session6.typescript` (runs
`run-mxe1cfjg-1cf196` with-SIE, `run-mxe1cmzi-ecd508` without-SIE).

## Shot 2 — Case 2: format, the hard case (0:45–1:20) — FAILED LIVE, SAY SO

Command (run live):

```sh
node dist/cli.js ab format --fireworks-llm --approve --difficulty hard
```

Narration: "Case two, format — 452 lines of source, 1,022 lines of
tests. The live model cannot port it: the routed reasoning model spends
its whole output budget thinking and emits zero content. At every budget
tried — 8k, 32k, 64k, even 128k tokens — zero content, $1.02 spent on
calls that emitted nothing. The table records the failure, not a zero."

On screen, point at: `error: Lebrel: empty completion (streamed 249705
reasoning chars, no content)` and the A/B table's format rows
(`FAILED — live LLM, no output`). Then say, verbatim: "The 105-of-108
port exists — it was built with the offline fixture and is labelled mock
in the table. 105 of 108 TypeScript cases ported. The three it did not
port are named in the report — custom locale, localize preprocessor, and
the TZDate context option — because they are JavaScript features with no
equivalent in this Go port. They are listed, not hidden. The live number
does not exist yet; it needs a non-reasoning model."

Recording: `demo-session5.typescript` (split-generation attempt) and
`demo-session4.typescript` (streaming 64k attempt).

## Shot 3 — Case 3: the refusal (1:20–1:45)

Command (run live):

```sh
node dist/cli.js migrate parse --fireworks-llm --approve --difficulty ambiguous
```

Narration: "Case three is the one the agent refuses. Parse is ambiguous —
its behaviour cannot be pinned down from source and tests alone — so the
agent writes zero files and logs the reason. Refusing is a feature; a
wrong port would be worse than no port. The pick is the operator's, not
the classifier's: the full 248-function classification returned 247
'medium' and one ambiguous on a coin-flip margin, so the classifier does
not separate difficulties. A separate composite signal ranks parse first
— it touches the clock, lenient parsing, and locale data."

On screen, point at: `status: refused`, the empty `output/` directory
(`ls` it), and the `refusal` line in `audit.jsonl`. Recording:
`demo-session8.typescript` (full demo run `run-mxe1gpjo-f3c4d6`).

## Shot 4 — The classifier + composite (1:45–2:15)

Commands (run live):

```sh
node dist/cli.js classify   # already run: 247 medium, 1 ambiguous
node dist/cli.js composite  # trivial 2 / medium 172 / hard 74; parse #1 refuse candidate
```

Narration: "The classifier was asked to rank all 248 functions by
difficulty. It answered 'medium' for 247 of them — that is not a ranking,
it is a shrug, and the table says so. The fallback is a composite signal
from the plan itself: lines, dependencies, and three ambiguity signals
read from the source. It separates: 2 trivial, 172 medium, 74 hard — and
it ranks parse first for refusal."

On screen, point at: `sie-jobs/classify-253/results.jsonl` (248 lines)
and `sie-jobs/classify-253/difficulties-composite.json`.

## Shot 5 — The blocked action + batch-10 (2:15–2:35)

Command (run live):

```sh
node dist/cli.js demo --fireworks-llm --approve
```

Narration: "And the guard. The demo tries the one thing the agent must
never do — push to upstream date-fns — and the guard denies it. The same
run also shows the batch: the ten easiest functions, ported live, ten out
of ten passing, 68 Go subtests."

On screen, point at: `blocked-action: git push to upstream date-fns:
blocked — guard denied git push — rule G-DENY-3`, and the batch-10
table. Recording: `demo-session8.typescript`.

## Shot 6 — Proof and outro (2:35–end)

Narration: "Every claim in this video has a run directory behind it:
report, results, audit log with a SHA-256 chain. The code is public at
the repo linked in the submission."

On screen: `ls runs/`, open one `report.md`, then the Geek Room
submission page (`https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked`).

## Video status (08/12/2026)

- Recorded terminal sessions: `docs/demo-recording/demo-session*.typescript`
  (+ `.timing` files) — sessions 1–8, no keys in any of them (verified by
  grep). PNG screenshots rendered from the sessions: `shot-1-ab-isvalid.png`,
  `shot-2-format-fail.png`, `shot-3-refusal.png`,
  `shot-4a-classify-subset.png`, `shot-5-demo.png`.
- **mp4 EXISTS: `docs/demo-recording/demo-video-2026-12-08.mp4`** (25s,
  1280×720, h264). It is a slideshow of the five terminal screenshots
  (5s each), rendered with ffmpeg — NOT a screen capture. It shows the
  real recorded output, nothing staged. A true screen-capture re-record
  on a laptop would be better; this is the honest fallback. The Geek Room
  form has NO video field (9 fields: 7 required + Demo Link and PPT link,
  both optional) — the Demo Link can point at the repo's
  `docs/demo-recording/` directory or the mp4 itself.

## Checklist before recording

- [x] `SIE_API_KEY` set (live SIE for Shots 1, 4) — landed 07:44 08/12.
- [x] Live LLM is Fireworks Nexus (`FIREWORKS_API_KEY`); Lebrel is
      exhausted — do NOT claim a Lebrel arm anywhere.
- [ ] Terminal font large enough to read at 1080p; `go test` output visible.
- [ ] No keys, tokens, or `.env` contents visible on screen at any point.
- [ ] After recording, verify the video's numbers against the run
      directories before submitting — if a number in the video disagrees
      with a report, re-record the shot, do not edit the report.
