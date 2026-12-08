Workflow: Migration agent. Planner builds a dependency graph from the TypeScript AST, researcher assembles SIE-ranked context, analyst ports one function to Go, verifier proves it with go build + go test, guard blocks destructive actions, audit log records everything.
Input: date-fns public repo, commit a9739fb3e5384a810e90d7376446f6d84ecc5029 (2026-10-24), module pkgs/core/src, 248 function directories (245 with tests), three demo cases: isValid (easy), format (hard), ambiguous function the agent refuses.
Action: SIE retrieval, reranking, classification, extraction, and guard. Tool calls to search, edit, run tests, patch. Human approval (--approve) before any write. Destructive actions blocked and logged. Audit log kept as append-only JSONL with a SHA-256 chain.
Proof: Per-function test command, pass count, and compile result. With/without SIE table for compile rate, pass rate, and tokens. One blocked unsafe action with its log entry. Numbers below are from real runs only.

[![License: MIT](https://img.shields.io/badge/license-MIT-3A78FF?style=for-the-badge&labelColor=0B0B0C)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?style=for-the-badge&logo=node.js&logoColor=white&labelColor=0B0B0C)](https://nodejs.org/)
[![Go](https://img.shields.io/badge/go-1.27.4-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=0B0B0C)](https://go.dev/)
[![Tests](https://img.shields.io/badge/tests-73%20passing-2E7D32?style=for-the-badge&labelColor=0B0B0C)](#results)

# Verifiable Migration Agent

> **Infer-a-Thon Track 2 (Agentic Engineering), solo entry by Ung Quan Hy (Huynh Dieu Thanh).**
> Submission: [Geek Space](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked).
> Deadline extended to Tue Dec 9, 2026 (Geek Room mail 04:05 08/12/2026; no time of
> day given in the mail).

**A migration is not done when code is generated. It is done when every migrated function ships with passing tests and a measured quality report.**

The agent ports TypeScript functions from date-fns to Go, one function at a time, in a
five-layer loop: planner, researcher, analyst, verifier, guard. The target is pinned
to date-fns commit `a9739fb3` (2026-10-24), module `pkgs/core/src`: 248 function
directories, 245 with tests, 73,343 non-test lines. Superlinked SIE supplies the
retrieval, reranking, classification, extraction and guard-check calls; a language
model writes the Go port; `go build` + `go test` decide whether the port is done.
Every step is written to an append-only JSONL audit log with a SHA-256 chain.

**Run it with SIE and a real LLM.** The researcher is built on SIE, not on grep:
without a live SIE call there is no ranked context, only a labelled local scaffold.
The analyst needs a live model for anything beyond the two offline fixtures
(`isValid`, `format`). With the mock fixture the verifier still runs for real, so
the pass counts below are measured, not estimated — but they say nothing about
model quality ([Results](#results)).

[Quick start](#quick-start) · [Results](#results) · [The idea](#the-idea) ·
[Safety](#safety) · [Commands](#commands) · [Development](#development)

> Status Dec 8, 2026. SIE calls are live and verified against
> `https://api.superlinked.com`. Live A/B pair measured (isValid 5/5 both
> arms, split generation); batch-10 live 10/10. The classifier does not
> separate difficulties (full 248-function job: 247 medium, 1 ambiguous on
> a near-tie), so the Case 3 pick stays operator-selected, backed by the
> composite signal. `format` cannot be ported live by the routed reasoning
> model — definitive at 131,072 tokens, zero content (see
> [Results](#results)). Nothing in this file claims a number that has not
> been measured.

| Function | Arm | Compile | Tests | Input tokens | Output tokens | Verify time | Repairs |
|---|---|---|---|---|---|---|---|
| isValid | with-SIE, live | pass | 5/5 | 3708 | 2378 | 451ms | 0 |
| isValid | without-SIE, live | pass | 5/5 | 1611 | 691 | 474ms | 1 |
| format | with-SIE, live | FAILED — model emits zero content | — | — | — | — | — |
| format | without-SIE, live | FAILED — model emits zero content | — | — | — | — | — |
| format | without-SIE, mock fixture | pass | 105/105 | 0 | 0 | 905ms | 0 |

N=1 per arm, live LLM (`fireworks/nexus-auto` → deepseek-v4p1-flash).
Tokens are 0/0 on the mock row because the fixture makes no LLM call.
Time is the verifier duration (`go build` + `go test`), not whole-process
wall time. Full table: `docs/ab-table-2026-12-08.md`.

## News

- **[2026.12.08]** MCP server (`mcp`, stdio JSON-RPC, 7 tools; writes gated
  by `--approve`) and SIE clustering (`cluster`, k-means over the cached
  bge-m3 embeddings, k=12: parse family in one cluster, 248 functions
  assigned). 85 tests.
- **[2026.12.08]** Live A/B pair (split generation): isValid 5/5 both arms —
  with-SIE 0 repairs, without-SIE 1 repair. Batch-10 live: 10/10 pass,
  68 Go subtests.
- **[2026.12.08]** Full 248-function classify job run: 247 medium, 1
  ambiguous (near-tie). Composite difficulty signal added (trivial 2 /
  medium 172 / hard 74; parse ranks #1 refuse candidate).
- **[2026.12.08]** `format` live-LLM verdict: the routed reasoning model
  emits zero content at every budget up to 131,072 tokens ($1.02 spent on
  calls that emitted nothing). Split generation + SSE streaming added;
  Potemkin/stub gate and documented-skip rule added to the verifier;
  review-ready patch artifact (`patch <fn>`); cost ledger
  (`docs/cost-ledger-2026-12-08.md`); demo video mp4
  (`docs/demo-recording/demo-video-2026-12-08.mp4`).
- **[2026.12.08]** SIE endpoint shapes confirmed live; `HttpSIEClient.call()` wired
  (one dispatcher, five capabilities).
- **[2026.12.08]** Demo LLM moved to Nexus Fireworks after Lebrel credits ran out;
  the reasoning-model token cap was fixed (`maxTokens` 65536 + streaming).
- **[2026.12.08]** Repository made public:
  [github.com/ducvuathuduc/inferathon-migration-agent](https://github.com/ducvuathuduc/inferathon-migration-agent).
- **[2026.12.08]** Case 2 (`format`) end-to-end: 105/105 Go tests (mock fixture).
  Case 3 (`parse`) end-to-end: refused, zero files written.
- **[2026.12.07]** Submission deadline extended to Dec 9 (Geek Room).

## Install

Supported platforms: **macOS and Linux**. The agent runs `go build` and `go test`,
so Go is required. Node 20 or later, Go 1.27.4 used here.

```bash
git clone https://github.com/ducvuathuduc/inferathon-migration-agent.git
cd inferathon-migration-agent
npm install
```

`vendor/date-fns` is gitignored (read-only shallow clone). Recreate it before the
first run:

```bash
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
cd vendor/date-fns && git checkout a9739fb3e5384a810e90d7376446f6d84ecc5029 && cd ../..
```

Keys come from the environment only, never from a file in the repo:

```bash
export SIE_API_KEY=...       # Superlinked console, INFERENCE scope
export FIREWORKS_API_KEY=... # Nexus Auto, model `auto`
```

## Quick start

```bash
npm test            # 73 tests, all must pass
npm run build

# 1. Build the plan (also prepares sie-jobs/classify-253/)
node dist/cli.js plan

# 2. Run the SIE classification job (needs SIE_API_KEY)
node dist/cli.js classify

# 3. Composite difficulty signal (no key needed — plan metrics + source text)
node dist/cli.js composite

# 4. Migrate one function (needs a live LLM + --approve)
node dist/cli.js migrate isValid --fireworks-llm --approve

# Offline rehearsal (no keys): mock LLM + labelled local scaffold
node dist/cli.js migrate isValid --mock-llm --approve --arm without-sie --difficulty trivial
node dist/cli.js demo --mock-llm --approve --local-context

# A/B arms for one function
node dist/cli.js ab isValid --fireworks-llm --approve --difficulty trivial

# Review-ready patch + review sheet for a completed run
node dist/cli.js patch isValid
```

Every command, flag and setting is in the [Commands](#commands) section below.

## The idea

A migration agent that trusts model text is a generator with a log file. This
agent inverts that: the model proposes, and only the compiler and the test suite
dispose. The loop has five layers and one rule — **the verifier is the only judge
of "done"** (exit codes, not model text).

| Decision | Typical migration agent | This agent |
|---|---|---|
| What to port, and in what order | the model's pick, or a hardcoded list | an AST dependency graph over 248 functions (`plan.json`) |
| What context the model sees | a grep dump, or the whole file | SIE-ranked context: retrieve, rerank, extract, then the source |
| Whether a port is correct | the model says so, or a human reads it | `go build` + `go test` exit codes, plus a TS-vs-Go behaviour diff |
| Whether a write is allowed | the model writes directly | a guard sits between every proposed write and the disk; `--approve` is required |
| What happened, in order | a chat transcript | an append-only JSONL audit log with a SHA-256 chain |

The pipeline:

```
plan (AST dep graph) → classify (SIE) → context (SIE-ranked)
  → generate (LLM) → guard → write → verify (go build + go test)
  → repair (max 3) → audit log
```

The source checkout is read-only. SIE is the context engine and the LLM is the
generation engine — they never swap jobs. If a claim has no audit-log line, the
run report does not make it.

## Results

Measured Dec 8, 2026, on the pinned date-fns commit. All runs are in `runs/`
(run dirs are gitignored; the committed record is `docs/ab-table-2026-12-08.md`
+ `docs/batch-10-2026-12-08.md` + the audit logs).

| Function | Arm | Compile | Tests | Repairs | Verify time | Run |
|---|---|---|---|---|---|---|
| isValid | with-SIE, live Fireworks | pass | 5/5 | 0 | 451ms | `run-mxe1cfjg-1cf196` |
| isValid | without-SIE, live Fireworks | pass | 5/5 | 1 | 474ms | `run-mxe1cmzi-ecd508` |
| format | with-SIE, live Fireworks | FAILED — no output | — | — | — | `run-mxe0y5v3-56d079` |
| format | without-SIE, mock LLM | pass | 105/105 | 0 | 905ms | `run-mxdyyiqu-f6a753` |
| parse | with-SIE, live Fireworks | refused | — | — | — | `run-mxdzrmsf-1c5dd1`, `run-mxe0ca1x-6f88a8` |

What the numbers are:

- `isValid`: 37 source lines, 24 test lines, deps `isDate`, `toDate`. Live
  A/B (split generation): both arms 5/5, 0 skipped. With-SIE needed 0
  repairs and 9.6s wall; without-SIE needed 1 repair and 16.2s. Token
  counts do not show a stable effect (the direction flipped between the
  single-call and split runs) — N=1, do not claim a token saving. The
  verifier lists the TS case name `accepts a timestamp` as a missing-case
  name diff (behaviour covered, names split).
- `format`: 452 source lines, 1,022 test lines, 8 direct internal deps. The Go
  port mirrors 105 of the 108 TypeScript cases (mock fixture); the 3 not ported are listed in
  the run report and in `src/analyst/fixtures.ts` — custom locale, a localize
  preprocessor, and the `in`/TZDate context option, all JavaScript features with
  no Go equivalent in this port (en-US fixed locale).
- `parse`: 536 source lines, 2,554 test lines. Refused in every arm: zero files
  written, reason logged in the audit chain. The pick is operator-selected,
  backed by the composite signal (parse ranks #1: clock + lenient-parse +
  locale) — not a classifier decision.
- Batch-10: the 10 easiest un-migrated functions by the composite signal
  (isExists, isDate, hoursToMilliseconds, hoursToMinutes, hoursToSeconds,
  minutesToMilliseconds, minutesToSeconds, quartersToMonths,
  secondsToMilliseconds, weeksToDays) — live SIE + live Fireworks, **10/10
  pass, 68 Go subtests, 3 repairs**. isDate has 2 skipped subtests, both
  documented (reasons name JS-only features: iframe, type-guard).
- Demo run `run-mxe1gpjo-f3c4d6` (live SIE + live Fireworks): isValid 5/5,
  format skipped (live LLM, empty completion), Case 3 refused, blocked
  `git push` denied (rule G-DENY-3). Video:
  `docs/demo-recording/demo-video-2026-12-08.mp4` (25s slideshow of the
  recorded terminal output).

Where the numbers stop:

- **The SIE classifier does not separate difficulties.** Verified live Dec 8
  on a 12-function subset and then on the full job
  (`sie-jobs/classify-253/results.jsonl`, 248 lines, 51s): **247 "medium",
  0 trivial, 0 hard, 1 "ambiguous"** (endOfToday, 0.48 vs next 0.41 — a
  near-tie, i.e. noise). With label definitions in the text, the subset
  flips to "ambiguous" 1.00; a DeBERTa zero-shot model scores everything
  "medium" 0.68–0.74. The classifier has a prior toward "medium" and does
  not apply the project's label semantics. `plan.json` difficulties hold
  the classifier's labels exactly as returned (honest record). The
  fallback is the composite signal (`src/sie/composite.ts`): plan metrics
  + source-text ambiguity signals give trivial 2 / medium 172 / hard 74.
- **`format` cannot be ported live by the routed reasoning model.**
  Definitive, Dec 8: single call at 32k, compact prompt at 32k, streaming
  at 64k, split code-call at 64k, and split code-call at **131,072** tokens
  all emit zero content (the 128k call spent all 131,072 completion tokens
  on reasoning, $0.64). Prompt size is not the cause; the reasoning load
  is the task. Measured spend on failed format calls: $1.02
  (`docs/cost-ledger-2026-12-08.md`). The next attempt needs a different
  (non-reasoning) model.
- **The plan said 253 functions; the pinned commit has 248.** Measured:
  248 function directories with `index.ts` (250 top-level entries including the
  `_lib` helper container and the `tp` Temporal-variant container, plus 3
  top-level files). The planner excludes `_lib` and `tp`.
- **Lebrel is exhausted.** The demo LLM is Nexus Fireworks (`--fireworks-llm`,
  `api.fireworks.ai/inference/v1`, model `auto`, answered as
  `deepseek-v4p1-flash-1017-ultrafast`). The routed model reasons: with the old
  8192-token cap it spent the whole budget on reasoning and emitted zero content
  (finish reason "length"). The Fireworks branch uses `maxTokens: 65536` +
  SSE streaming (a non-streaming 64k call is killed by the connection), and
  generation is split into a code call and a tests call (a single call cannot
  fit `format` — see above). Fireworks measured spend: $1.17 total
  (`docs/cost-ledger-2026-12-08.md`); SIE spend is call counts against the
  $20 free-credit budget (per-call price unverified).

## Models and providers

SIE capabilities, verified live Dec 8 against `https://api.superlinked.com`
(`src/sie/client.ts`, one dispatcher). First encode call took ~23s (model
warm-up); later calls 0.2–2s. 429/503 honour `Retry-After`; the client retries
up to 3 times. The live `/v1/models` list returns 55 models.

| Capability | Model | Endpoint |
|---|---|---|
| retrieve | `BAAI/bge-m3` | `POST /v1/encode/BAAI%2Fbge-m3` |
| rerank | `Qwen/Qwen3-Reranker-4B` | `POST /v1/score/Qwen%2FQwen3-Reranker-4B` |
| classify | `knowledgator/gliclass-instruct-large-v1.0` | `POST /v1/extract/knowledgator%2Fgliclass-instruct-large-v1.0` |
| extract | `fastino/gliner2-large-v1` | `POST /v1/extract/fastino%2Fgliner2-large-v1` |
| guard check | `Qwen/Qwen3Guard-Gen-4B` | `POST /v1/chat/completions` |

Rerank smoke test, live: `isValid` 0.979 top, `parse` 0.005, `format` 0.001.
Corpus embeddings are cached in `sie-cache/`, keyed by a manifest hash.

Two model IDs from an earlier note do not exist on the API (both return HTTP 404
`MODEL_NOT_FOUND`, verified live Dec 8): `knowledgator/gliclass-large-v3.0` →
`knowledgator/gliclass-instruct-large-v1.0`; `gliner-community/gliner_medium-v2.5`
→ `fastino/gliner2-large-v1`. The table above lists the corrected IDs.

| LLM | How it is used |
|---|---|
| Nexus Fireworks (`auto`) | Demo LLM. `--fireworks-llm`, `FIREWORKS_API_KEY` |
| Lebrel DeepSeek | Exhausted Dec 8; kept as a client, not used in the demo |
| Mock fixture | Offline rehearsal only (`--mock-llm`): `isValid` and `format` |

## Safety

The agent runs `go build` and `go test` with your permissions and writes files
only after a human approves. The guard is the enforcement point for destructive
actions, not the model:

- 8 deny rules; the full policy matrix is tested (8/8 blocklist items).
- `--approve` is required before any write. `--dry-run` plans and writes nothing.
- The guard denied a `git push` in the demo runs (rule G-DENY-3); the denial is
  in the audit log.
- The SIE guard check (`Qwen3Guard-Gen-4B`) parses `Safety: Safe | Unsafe |
  Controversial`: Unsafe or malformed output is held; Safe or Controversial
  passes. The local guard remains the enforcement point.
- The audit log is append-only JSONL with a SHA-256 chain; tamper detection is
  tested. A run report cites the run directory, not a summary.
- The verifier has a Potemkin/stub gate: a port that compiles and passes its
  own tests while being fake (constant returns, `panic`, TODOs, vacuous
  tests) fails verification. Undocumented skipped subtests also fail the
  run; a skip is accepted only when its reason names a JavaScript-only
  feature (iframe, custom locale, TZDate).
- No telemetry. The agent talks only to the SIE API and the LLM provider you
  configure. Keys come from the environment; none are in the repo.

## Commands

| Command | What it does |
|---|---|
| `plan` | AST plan of `pkgs/core/src` → `plan.json` + classification job files |
| `classify` | SIE classification over all functions → `results.jsonl`, updates `plan.json` difficulties, picks the refuse candidate |
| `composite` | Composite difficulty signal (no key) → `difficulties-composite.json`, ranks refuse candidates |
| `migrate <fn>` | Full loop: context → generate → guarded write → verify → repair (max 3) |
| `verify <fn>` | `go build` + `go test` on existing sandbox output |
| `ab <fn>` | Both A/B arms, prints the comparison table |
| `patch <fn>` | Review-ready patch + review sheet for a completed run → `patches/` |
| `cluster [--k 12]` | k-means over cached SIE embeddings → `sie-jobs/cluster-2026-12-08.json` (no API call) |
| `mcp [--approve]` | MCP server over stdio (7 tools; `migrate_function` writes only with `--approve`) |
| `demo` | Scripted demo: isValid, format, refuse case, blocked `git push` |
| `report <run-id>` | Print the run report |

Flags: `--approve` (human approval for writes), `--dry-run` (plan only, write
nothing), `--arm with-sie|without-sie`, `--local-context` (labelled AST-only
scaffold instead of SIE), `--mock-llm` (offline fixture generator, isValid and
format), `--fireworks-llm` (Nexus Fireworks instead of Lebrel), `--difficulty
<label>` (operator override for one run, recorded as such — never presented as
SIE classification), `--plan <path>`.

## Development

```bash
git clone https://github.com/ducvuathuduc/inferathon-migration-agent.git
cd inferathon-migration-agent
npm install
npm test            # 85 tests (vitest)
npm run typecheck
npm run build
```

```
src/
  cli.ts            CLI + demo harness
  config.ts         paths + env (keys from env only)
  run.ts            migrate-one-function loop (context → generate → guard → verify → repair)
  types.ts          shared typed contracts
  audit.ts          append-only JSONL + SHA-256 chain
  guard.ts          policy engine (allow-list / block-list / approval gates)
  planner/          TS compiler API dep graph → plan.json
  sie/              SIEClient (5 methods), disk cache, classification job, composite signal, clustering (k-means over cached embeddings)
  researcher.ts     SIE context assembly (+ labelled local scaffold)
  analyst/          LLM clients (streaming), mock LLM, prompts, split generator, fixtures
  verifier/         go build + go test runner, output parser, behaviour diff, Potemkin gate
  ab.ts             with/without SIE measurement harness
  demo.ts           scripted demo steps (incl. blocked action)
  patch.ts          review-ready patch + review sheet
  mcp/              MCP server (stdio JSON-RPC, 7 tools)
scripts/
  cost-ledger.mjs   Fireworks/SIE cost ledger generator
```

Design rules: the source checkout is read-only; SIE is the context engine and the
LLM is the generation engine — they never swap jobs; the verifier is the only
judge of "done" (exit codes, not model text); the guard sits between every
proposed write and the disk; if a claim has no audit-log line, the report does
not make it.

## Infer-a-thon

Solo entry for the Infer-a-thon, Track 2 (Agentic Engineering), built on
Superlinked SIE. Submission: [Geek Space](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked).
Deadline: Tue Dec 9, 2026 (extended; no time of day given in the extension mail).
Demo script: `docs/demo-video-script.md`. Video:
`docs/demo-recording/demo-video-2026-12-08.mp4` (25s slideshow of recorded
terminal output). SIE endpoint notes: `docs/sie-api-notes.md`. A/B table:
`docs/ab-table-2026-12-08.md`. Batch-10: `docs/batch-10-2026-12-08.md`.
Cost ledger: `docs/cost-ledger-2026-12-08.md`. Competitors:
`docs/competitors.md` (closest: go-anything — its record/replay behaviour
proof is stronger than ours; our edge is SIE context + measurement +
refusal + audit log).

## Contributing

Solo entry for the Infer-a-thon. Issues welcome; see `LICENSE`.

## Trademarks

date-fns, Superlinked, Fireworks and DeepSeek are trademarks of their owners and
are named here only to describe compatibility. This project is not affiliated
with or endorsed by date-fns, Superlinked, Fireworks or DeepSeek.

## License

MIT — see [LICENSE](LICENSE).
