Workflow: Migration agent. Planner builds a dependency graph from the TypeScript AST, researcher assembles SIE-ranked context, analyst ports one function to Go, verifier proves it with go build + go test, guard blocks destructive actions, audit log records everything.
Input: date-fns public repo, commit a9739fb3e5384a810e90d7376446f6d84ecc5029 (2026-10-24), module pkgs/core/src, 248 function directories (245 with tests), three demo cases: isValid (easy), format (hard), ambiguous function the agent refuses.
Action: SIE retrieval, reranking, classification, extraction, and guard. Tool calls to search, edit, run tests, patch. Human approval (--approve) before any write. Destructive actions blocked and logged. Audit log kept as append-only JSONL with a SHA-256 chain.
Proof: Per-function test command, pass count, and compile result. With/without SIE table for compile rate, pass rate, and tokens. One blocked unsafe action with its log entry. Numbers below are from real runs only.

# Verifiable Migration Agent

Infer-a-Thon Track 2 (Agentic Engineering), solo entry by Ung Quan Hy (Huynh Dieu Thanh).
Submission deadline: extended to Tue Dec 9, 2026 (Geek Room mail 04:05 08/12/2026; no time of day given in the mail). Previously Mon Dec 7, 2026, 12:00 ICT (self-imposed; the official cut-off time was unpublished).

A migration is not done when code is generated. It is done when every migrated function ships with passing tests and a measured quality report.

## Status — Dec 8, 2026 (day 8 milestone)

Built and tested today. All 53 unit/integration tests pass (`npm test`), typecheck and build clean.

| Piece | Status |
|---|---|
| Go toolchain | Go 1.27.4 installed at `~/.local/go` |
| Target repo pinned | date-fns `a9739fb3e5384a810e90d7376446f6d84ecc5029` (2026-10-24), shallow clone at `vendor/date-fns` (read-only) |
| Planner | AST dep graph over 248 functions, `plan.json` generated |
| SIE classification job | 12-function subset run LIVE 08/12 (`sie-jobs/classify-253/results-subset-2026-12-08.jsonl`): all 12 score "medium" 0.88–0.98 — the classifier does not separate difficulties (see below), so the full 248-function job is NOT run and `plan.json` is NOT overwritten from classifier output |
| Guard | Full policy matrix tested (8/8 blocklist items) |
| Audit log | Append-only JSONL + SHA-256 chain, tamper detection tested |
| Verifier | Real `go build` + `go test` exit codes only; behaviour diff (TS vs Go case names) |
| Analyst | Nexus Fireworks LLM (`--fireworks-llm`, model `auto` → deepseek-v4p1-flash-1017-ultrafast) + mock-LLM fixture path for offline runs (isValid + format). Lebrel credits exhausted 08/12. |
| A/B harness | isValid both arms measured LIVE 08/12 (live SIE + live Fireworks); format both live arms FAILED — the reasoning model emits no content for that prompt (see below). Full table: `runs/ab-table-2026-12-08.md` |
| Demo | Scripted: isValid pass 5/5, format pass 110/110 (105 format + 5 isValid in the shared sandbox, mock LLM), Case 3 refuse, blocked `git push` denied (rule G-DENY-3) |
| Case 1 end-to-end | `ab isValid --fireworks-llm`: with-SIE build pass, **5/5 Go tests pass**, 0 repairs (run `run-mxe0e3cj-60aaac`); without-SIE build pass, **5/5**, 0 repairs (run `run-mxe0e96u-e2f2d1`) |
| Case 2 end-to-end | `migrate format --mock-llm`: build pass, **105/105 Go tests pass**, 0 repairs (run `run-mxdyyiqu-f6a753`). Live-LLM attempt FAILED — the Fireworks reasoning model spends its whole output budget on reasoning and emits zero content (see Blockers). |
| Case 3 end-to-end | `migrate parse --fireworks-llm --difficulty ambiguous`: **refused, zero files written**, reason logged (runs `run-mxdzrmsf-1c5dd1`, `run-mxe0ca1x-6f88a8`) — pick is the spec-plan §3.3 candidate via operator override; the SIE classifier does NOT confirm it (subset: all "medium"), so the pick stays an operator override, stated as such |

### SIE models (in pipeline order)

The five SIE models this agent calls, in the order the pipeline uses them
(see `docs/sie-api-notes.md` for endpoint shapes):

1. **BAAI/bge-m3** — retrieve (embeddings, `/v1/encode`)
2. **Qwen/Qwen3-Reranker-4B** — rerank (`/v1/score`)
3. **knowledgator/gliclass-instruct-large-v1.0** — classify (`/v1/extract`)
4. **fastino/gliner2-large-v1** — extract entities (`/v1/extract`)
5. **Qwen/Qwen3Guard-Gen-4B** — guard check (`/v1/chat/completions`)

All five are called live (see Measured numbers). Two model IDs from the
Dec 5 note were wrong — `knowledgator/gliclass-large-v3.0` and
`gliner-community/gliner_medium-v2.5` return HTTP 404 `MODEL_NOT_FOUND`
on the API; the IDs above are the ones that answer (verified live
08/12, see `docs/sie-api-notes.md`).

### Measured numbers (real runs, Dec 8)

- Planner: 248 functions, 245 with tests. `isValid`: 37 source / 24 test lines, deps `isDate`, `toDate`. `format`: 452 source / 1,022 test lines, 8 direct internal deps. `parse`: 536 source / 2,554 test lines.
- Live SIE smoke (08/12, all five capabilities through `HttpSIEClient`): encode `bge-m3` dense 1024 dims (~23s first call, warm-up); rerank isValid 0.979 top; classify isValid → medium 0.95; extract entities found (`isValid` function 0.99, `date` parameter 1.0); guard `Qwen3Guard` → "Safety: Safe".
- `isValid` A/B, live SIE + live Fireworks (`ab isValid --fireworks-llm --approve --difficulty trivial`): with-SIE build pass, 5/5 tests, 0 repairs, 456ms verify, input tokens 3248, output tokens 4058 (run `run-mxe0e3cj-60aaac`); without-SIE build pass, 5/5 tests, 0 repairs, 437ms verify, input 694, output 8969 (run `run-mxe0e96u-e2f2d1`). The SIE context block costs +2554 input tokens and the model then emits −4911 output tokens. N=1.
- `format` migration (mock LLM, without-SIE arm): build pass, 105/105 tests, 0 repairs, 905ms verify (run `run-mxdyyiqu-f6a753`). The Go port mirrors 105 of the 108 TS cases; the 3 not ported are listed in the run report and in `src/analyst/fixtures.ts` (custom locale, localize preprocessor, `in`/TZDate context — JS features, no Go equivalent in this port).
- `format` with the LIVE LLM: FAILED on both arms. The routed reasoning model (`deepseek-v4p1-flash-1017-ultrafast`) spends its whole output budget on reasoning and emits zero content (`finish_reason: length`, 32,768/32,768 completion tokens are reasoning). `reasoning_effort: "low"` did not change this; a 65,536-token call did not return within the ~4.5-minute connection limit. Evidence: demo run `run-mxdzrn4o-8d6383` and the `ab format` attempt. Recorded as failed, not as zero.
- `parse` refusal (live, operator-override ambiguous): refused, 0 files written, reason logged in the audit chain (runs `run-mxdzrmsf-1c5dd1`, `run-mxe0ca1x-6f88a8`).
- Demo run `run-mxe0cafa-a2cca5` (mock LLM): isValid 5/5, format 110/110 (shared sandbox: 105 format + 5 isValid), Case 3 refused, blocked `git push` denied (rule G-DENY-3).
- Demo run `run-mxdzrn4o-8d6383` (live Fireworks): isValid 5/5, format skipped (live-LLM empty completion, see above), Case 3 refused, blocked `git push` denied.
- SIE classification subset (live, 12 candidates): ALL score "medium" (0.88–0.98), including `parse` (0.98) and `isValid` (0.95). Variants tried: label definitions in the text (flips to all-"ambiguous" 1.00), descriptive label strings (all "ambiguous" 0.55–0.74), natural-language descriptions (all "medium" 0.91–0.99), DeBERTa zero-shot (all "medium" 0.68–0.74). The classifier does not separate these labels on this corpus — the full 248-function job is not run and `plan.json` is not overwritten from its output. Full results: `sie-jobs/classify-253/results-subset-2026-12-08.jsonl`.
- A/B table: `runs/ab-table-2026-12-08.md`.

### Correction to the Dec 3 plan

The plan said "253 function directories". Measured on the pinned commit: **248** function directories with `index.ts` (250 top-level entries including the `_lib` helper container and the `tp` Temporal-variant container, plus 3 top-level files). The planner excludes `_lib` and `tp`; the classification job covers the 248.

## Blockers (need the user, nothing is faked)

1. **SIE key — LANDED 08/12.** The "infer-a-thon" key (INFERENCE scope, US
   region, never expires) is held by the user only and passed via the
   `SIE_API_KEY` env var at runtime — never written to this repo. All
   five capabilities are wired and verified live (see above).
2. **LEBREL_API_KEY — EXHAUSTED 08/12.** Lebrel credits ran out, so the
   demo LLM is Nexus Fireworks (`--fireworks-llm`, model `auto` →
   `deepseek-v4p1-flash-1017-ultrafast`, key via `FIREWORKS_API_KEY`
   env var). Never use StepFun credits for this public submission
   (research-only grant, out of terms).
3. **Case 2 (`format`) with a live LLM — BLOCKED on the model, not the
   code.** The routed reasoning model burns its whole output budget on
   reasoning for the 56,673-char format prompt and emits zero content;
   `reasoning_effort: "low"` does not help and a 65,536-token call does
   not return within the connection limit. What would unblock it: a
   non-reasoning model on the same router, or a live LLM key whose
   model emits content for this prompt (Lebrel DeepSeek if credits
   return). The verified format number stays the mock-fixture 105/105,
   labelled mock.
4. **Demo video — recorded terminal session, no mp4 yet.** The full
   demo was recorded as a terminal session (`docs/demo-recording/`,
   see `docs/demo-video-script.md`): live SIE + live Fireworks for
   isValid, the parse refusal, the SIE classify subset, and the guard
   demo. Turning it into an mp4 needs a terminal-emulator render
   (e.g. asciinema → agg) or a re-record on a machine with screen
   capture; the format live shot is unrecordable until blocker 3 clears,
   and the script says so instead of faking it.

## Quickstart

`vendor/date-fns` is gitignored (read-only shallow clone). Recreate it
before the first run:

```sh
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
cd vendor/date-fns && git checkout a9739fb3e5384a810e90d7376446f6d84ecc5029 && cd ../..
```

```sh
npm install
npm test            # 53 tests, all must pass
npm run build

# 1. Build the plan (also prepares sie-jobs/classify-253/)
node dist/cli.js plan

# 2. Run the SIE classification job (needs SIE_API_KEY).
#    NOTE: the classifier does not separate difficulties on this corpus
#    (see docs/sie-api-notes.md) — the full job is not run by default
#    and plan.json is not overwritten from its output.
node dist/cli.js classify

# 3. Migrate one function (needs FIREWORKS_API_KEY or LEBREL_API_KEY + --approve)
SIE_API_KEY=... FIREWORKS_API_KEY=... node dist/cli.js ab isValid --fireworks-llm --approve --difficulty trivial

# Offline rehearsal (no keys): mock LLM + labelled local scaffold
node dist/cli.js migrate isValid --mock-llm --approve --arm without-sie --difficulty trivial
node dist/cli.js demo --mock-llm --approve --local-context

# A/B arms for one function
node dist/cli.js ab isValid --fireworks-llm --approve --difficulty trivial
```

## Commands

| Command | What it does |
|---|---|
| `plan` | AST plan of `pkgs/core/src` → `plan.json` + classification job files |
| `classify` | SIE classification over all functions → `results.jsonl` (see note in Quickstart: the classifier does not separate difficulties, so the full job is not run and `plan.json` is not overwritten from its output) |
| `migrate <fn>` | Full loop: context → generate → guarded write → verify → repair (max 3) |
| `verify <fn>` | `go build` + `go test` on existing sandbox output |
| `ab <fn>` | Both A/B arms, prints the comparison table |
| `demo` | Scripted demo: isValid, format, refuse case, blocked `git push` |
| `report <run-id>` | Print the run report |

Flags: `--approve` (human approval for writes), `--dry-run` (plan only, write nothing), `--arm with-sie|without-sie`, `--local-context` (labelled AST-only scaffold instead of SIE), `--mock-llm` (offline fixture generator, isValid and format), `--fireworks-llm` (live LLM via Nexus Fireworks, model `auto`), `--difficulty <label>` (operator override for one run, recorded as such — never presented as SIE classification), `--plan <path>`.

## Architecture (7 engines, 1 CLI)

```
src/
  cli.ts            CLI + demo harness
  config.ts         paths + env (keys from env only)
  run.ts            migrate-one-function loop (context → generate → guard → verify → repair)
  types.ts          shared typed contracts
  audit.ts          append-only JSONL + SHA-256 chain
  guard.ts          policy engine (allow-list / block-list / approval gates)
  planner/          TS compiler API dep graph → plan.json
  sie/              SIEClient (5 methods), disk cache, classification job
  researcher.ts     SIE context assembly (+ labelled local scaffold)
  analyst/          Fireworks/Lebrel LLM client, mock LLM, prompts, generator, fixtures
  verifier/         go build + go test runner, output parser, behaviour diff
  ab.ts             with/without SIE measurement harness
  demo.ts           scripted demo steps (incl. blocked action)
```

Design rules: the source checkout is read-only; SIE is the context engine and the LLM is the generation engine — they never swap jobs; the verifier is the only judge of "done" (exit codes, not model text); the guard sits between every proposed write and the disk; if a claim has no audit-log line, the report does not make it.

## What is NOT done yet (Dec 8–9)

- Case 2 (`format`) end-to-end with a live LLM (mock fixture 105/105
  only; the Fireworks reasoning model emits no content for this prompt
  — see Blockers 3).
- With-SIE A/B rows for `format` (live LLM failed on both arms; recorded
  as failed in `runs/ab-table-2026-12-08.md`, not invented).
- Demo video as an mp4 (terminal session recorded; render or re-record
  needed — see Blockers 4).
- Submission on the Geek Room page (repo is public at
  https://github.com/ducvuathuduc/inferathon-migration-agent; the Luma
  form itself is not yet submitted).

## License

MIT — see `LICENSE`.
