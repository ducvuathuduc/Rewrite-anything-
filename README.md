Workflow: Migration agent. Planner builds a dependency graph from the TypeScript AST, researcher assembles SIE-ranked context, analyst ports one function to Go, verifier proves it with go build + go test, guard blocks destructive actions, audit log records everything.
Input: date-fns public repo, commit a9739fb3e5384a810e90d7376446f6d84ecc5029 (2026-10-24), module pkgs/core/src, 248 function directories (245 with tests), three demo cases: isValid (easy), format (hard), classifier-picked ambiguous function (refuse).
Action: SIE retrieval, reranking, classification, extraction, and guard. Tool calls to search, edit, run tests, patch. Human approval (--approve) before any write. Destructive actions blocked and logged. Audit log kept as append-only JSONL with a SHA-256 chain.
Proof: Per-function test command, pass count, and compile result. With/without SIE table for compile rate, pass rate, and tokens. One blocked unsafe action with its log entry. Numbers below are from real runs only.

# Verifiable Migration Agent

Infer-a-Thon Track 2 (Agentic Engineering), solo entry by Ung Quan Hy (Huynh Dieu Thanh).
Submission deadline: extended to Tue Dec 9, 2026 (Geek Room mail 04:05 08/12/2026; no time of day given in the mail). Previously Mon Dec 7, 2026, 12:00 ICT (self-imposed; the official cut-off time was unpublished).

A migration is not done when code is generated. It is done when every migrated function ships with passing tests and a measured quality report.

## Status — Dec 8, 2026 (day 8 milestone)

Built and tested today. All 52 unit/integration tests pass (`npm test`), typecheck and build clean.

| Piece | Status |
|---|---|
| Go toolchain | Go 1.27.4 installed at `~/.local/go` |
| Target repo pinned | date-fns `a9739fb3e5384a810e90d7376446f6d84ecc5029` (2026-10-24), shallow clone at `vendor/date-fns` (read-only) |
| Planner | AST dep graph over 248 functions, `plan.json` generated |
| SIE classification job | Prepared for all 248 functions (`sie-jobs/classify-253/`): function list, prompts, result schema — NOT run (no SIE key) |
| Guard | Full policy matrix tested (8/8 blocklist items) |
| Audit log | Append-only JSONL + SHA-256 chain, tamper detection tested |
| Verifier | Real `go build` + `go test` exit codes only; behaviour diff (TS vs Go case names) |
| Analyst | Lebrel DeepSeek client (env key) + mock-LLM fixture path for offline runs (isValid + format) |
| A/B harness | Both arms run and recorded (tested with recorded SIE responses); real without-SIE rows measured Dec 8, with-SIE rows PENDING (no key) — see `runs/ab-table-2026-12-08.md` |
| Demo | Scripted: isValid pass 5/5, format pass 110/110 (105 format + 5 isValid in the shared sandbox), Case 3 refuse, blocked `git push` denied (rule G-DENY-3) |
| Case 1 end-to-end | `migrate isValid --mock-llm`: build pass, **5/5 Go tests pass**, 0 repairs |
| Case 2 end-to-end | `migrate format --mock-llm`: build pass, **105/105 Go tests pass**, 0 repairs (run `run-mxdyyiqu-f6a753`) |
| Case 3 end-to-end | `migrate parse --mock-llm --difficulty ambiguous`: **refused, zero files written**, reason logged (run `run-mxdyzdek-a6b41b`) — pick is the spec-plan §3.3 candidate via operator override; SIE classification will confirm or replace it when the key lands |

### SIE models (in pipeline order)

The five SIE models this agent calls, in the order the pipeline uses them
(see `docs/sie-api-notes.md` for endpoint shapes):

1. **BAAI/bge-m3** — retrieve (embeddings, `/v1/encode`)
2. **Qwen/Qwen3-Reranker-4B** — rerank (`/v1/score`)
3. **knowledgator/gliclass-large-v3.0** — classify (`/v1/extract`)
4. **gliner-community/gliner_medium-v2.5** — extract entities (`/v1/extract`)
5. **Qwen/Qwen3Guard-Gen-4B** — guard check (`/v1/chat/completions`)

No SIE call has been made yet — every model above is wired but uncalled
until `SIE_API_KEY` lands. Nothing in this README claims a live SIE result.

### Measured numbers (real runs, Dec 8)

- Planner: 248 functions, 245 with tests. `isValid`: 37 source / 24 test lines, deps `isDate`, `toDate`. `format`: 452 source / 1,022 test lines, 8 direct internal deps. `parse`: 536 source / 2,554 test lines.
- `isValid` migration (mock LLM, without-SIE arm): build pass, 5/5 tests, 0 repairs, 440ms verify (run `run-mxdz03d1-67cf62`).
- `format` migration (mock LLM, without-SIE arm): build pass, 105/105 tests, 0 repairs, 905ms verify (run `run-mxdyyiqu-f6a753`). The Go port mirrors 105 of the 108 TS cases; the 3 not ported are listed in the run report and in `src/analyst/fixtures.ts` (custom locale, localize preprocessor, `in`/TZDate context — JS features, no Go equivalent in this port).
- `parse` refusal (mock LLM, without-SIE arm, operator-override ambiguous): refused, 0 files written, reason logged in the audit chain (run `run-mxdyzdek-a6b41b`).
- Demo run `run-mxdyzxg1-35ec1c`: isValid 5/5, format 110/110 (shared sandbox: 105 format + 5 isValid), Case 3 refused, blocked `git push` denied (rule G-DENY-3).
- A/B table: without-SIE rows measured (see above); with-SIE rows PENDING — no key, no numbers invented. Full table: `runs/ab-table-2026-12-08.md`.

### Correction to the Dec 3 plan

The plan said "253 function directories". Measured on the pinned commit: **248** function directories with `index.ts` (250 top-level entries including the `_lib` helper container and the `tp` Temporal-variant container, plus 3 top-level files). The planner excludes `_lib` and `tp`; the classification job covers the 248.

## Blockers (need the user, nothing is faked)

1. **SIE Default key — MISSING.** Re-checked 08/12/2026 across all 3 Gmail accounts (dieuthanh, edu, namh): still no SIE key mail. Without it: `classify` fails cleanly, SIE-dependent migration steps stop with a typed error, and the researcher never silently substitutes grep for SIE. When the key lands in `.env` as `SIE_API_KEY`, also confirm the endpoint shapes from the console — see `docs/sie-api-notes.md` (the one function to wire is `HttpSIEClient.call()`).
2. **LEBREL_API_KEY — MISSING.** No key on this machine. Without it, `migrate` fails cleanly; `--mock-llm` runs the offline fixture path (isValid and format). Never use StepFun credits for this public submission (research-only grant, out of terms).

## Quickstart

`vendor/date-fns` is gitignored (read-only shallow clone). Recreate it
before the first run:

```sh
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
cd vendor/date-fns && git checkout a9739fb3e5384a810e90d7376446f6d84ecc5029 && cd ../..
```

```sh
npm install
npm test            # 52 tests, all must pass
npm run build

# 1. Build the plan (also prepares sie-jobs/classify-253/)
node dist/cli.js plan

# 2. Run the SIE classification job (needs SIE_API_KEY)
node dist/cli.js classify

# 3. Migrate one function (needs LEBREL_API_KEY + --approve)
node dist/cli.js migrate isValid --approve

# Offline rehearsal (no keys): mock LLM + labelled local scaffold
node dist/cli.js migrate isValid --mock-llm --approve --arm without-sie --difficulty trivial
node dist/cli.js demo --mock-llm --approve --local-context

# A/B arms for one function
node dist/cli.js ab isValid --approve
```

## Commands

| Command | What it does |
|---|---|
| `plan` | AST plan of `pkgs/core/src` → `plan.json` + classification job files |
| `classify` | SIE classification over all functions → `results.jsonl`, updates `plan.json` difficulties, picks the refuse candidate |
| `migrate <fn>` | Full loop: context → generate → guarded write → verify → repair (max 3) |
| `verify <fn>` | `go build` + `go test` on existing sandbox output |
| `ab <fn>` | Both A/B arms, prints the comparison table |
| `demo` | Scripted demo: isValid, format, refuse case, blocked `git push` |
| `report <run-id>` | Print the run report |

Flags: `--approve` (human approval for writes), `--dry-run` (plan only, write nothing), `--arm with-sie|without-sie`, `--local-context` (labelled AST-only scaffold instead of SIE), `--mock-llm` (offline fixture generator, isValid and format), `--difficulty <label>` (operator override for one run, recorded as such — never presented as SIE classification), `--plan <path>`.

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
  analyst/          Lebrel LLM client, mock LLM, prompts, generator, fixtures
  verifier/         go build + go test runner, output parser, behaviour diff
  ab.ts             with/without SIE measurement harness
  demo.ts           scripted demo steps (incl. blocked action)
```

Design rules: the source checkout is read-only; SIE is the context engine and the LLM is the generation engine — they never swap jobs; the verifier is the only judge of "done" (exit codes, not model text); the guard sits between every proposed write and the disk; if a claim has no audit-log line, the report does not make it.

## What is NOT done yet (Dec 8–9)

- Live SIE classification run (blocked on key + endpoint shapes). Case 3's
  pick is the spec-plan candidate until the classifier confirms or replaces it.
- Case 2 (`format`) end-to-end with a real LLM (mock fixture only so far).
- With-SIE A/B rows (need the SIE key).
- Demo video (script drafted in `docs/demo-video-script.md` — record once SIE is live).
- Public repo (prepared locally, not pushed — see below) and submission.

## License

MIT — see `LICENSE`.
