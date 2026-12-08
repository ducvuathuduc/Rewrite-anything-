<!-- DRAFT — FreeHand-style rewrite. Not live. Do not replace README.md with this file
     until the pending items (with-SIE migration rows, demo re-run) are filled in. -->

[![License: MIT](https://img.shields.io/badge/license-MIT-3A78FF?style=for-the-badge&labelColor=0B0B0C)](LICENSE)
[![Node](https://img.shields.io/badge/node-%3E%3D20-339933?style=for-the-badge&logo=node.js&logoColor=white&labelColor=0B0B0C)](https://nodejs.org/)
[![Go](https://img.shields.io/badge/go-1.27.4-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=0B0B0C)](https://go.dev/)
[![Tests](https://img.shields.io/badge/tests-52%20passing-2E7D32?style=for-the-badge&labelColor=0B0B0C)](#results)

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
> `https://api.superlinked.com`. The classifier does not separate difficulties
> (see [Results](#results)), so the full classification job is not run and the
> Case 3 pick stays an operator decision. With-SIE migration rows are pending:
> no full with-SIE `migrate` run exists yet. Nothing in this file claims a
> number that has not been measured.

| Function | Arm | Compile | Tests | Input tokens | Output tokens | Verify time | Repairs |
|---|---|---|---|---|---|---|---|
| isValid | without-SIE | pass | 5/5 | 0 | 0 | 440ms | 0 |
| isValid | with-SIE | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |
| format | without-SIE | pass | 105/105 | 0 | 0 | 905ms | 0 |
| format | with-SIE | PENDING | PENDING | PENDING | PENDING | PENDING | PENDING |

N=1 per arm, mock-LLM fixture. Tokens are 0/0 because the fixture makes no LLM
call. Time is the verifier duration (`go build` + `go test`), not whole-process
wall time. Full table: `runs/ab-table-2026-12-08.md`.

## News

- **[2026.12.08]** SIE endpoint shapes confirmed live; `HttpSIEClient.call()` wired
  (one dispatcher, five capabilities). Classification subset run on 12 functions.
- **[2026.12.08]** Demo LLM moved to Nexus Fireworks after Lebrel credits ran out;
  the reasoning-model token cap was fixed (`maxTokens` 32768).
- **[2026.12.08]** Repository made public:
  [github.com/ducvuathuduc/inferathon-migration-agent](https://github.com/ducvuathuduc/inferathon-migration-agent).
- **[2026.12.08]** Case 2 (`format`) end-to-end: 105/105 Go tests. Case 3 (`parse`)
  end-to-end: refused, zero files written.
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
npm test            # 52 tests, all must pass
npm run build

# 1. Build the plan (also prepares sie-jobs/classify-253/)
node dist/cli.js plan

# 2. Run the SIE classification job (needs SIE_API_KEY)
node dist/cli.js classify

# 3. Migrate one function (needs a live LLM + --approve)
node dist/cli.js migrate isValid --approve

# Offline rehearsal (no keys): mock LLM + labelled local scaffold
node dist/cli.js migrate isValid --mock-llm --approve --arm without-sie --difficulty trivial
node dist/cli.js demo --mock-llm --approve --local-context

# A/B arms for one function
node dist/cli.js ab isValid --approve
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

Measured Dec 8, 2026, on the pinned date-fns commit. All runs are in `runs/`.

| Function | Arm | Compile | Tests | Repairs | Verify time | Run |
|---|---|---|---|---|---|---|
| isValid | without-SIE, mock LLM | pass | 5/5 | 0 | 440ms | `run-mxdz03d1-67cf62` |
| format | without-SIE, mock LLM | pass | 105/105 | 0 | 905ms | `run-mxdyyiqu-f6a753` |
| parse | without-SIE, mock LLM | refused | — | — | — | `run-mxdyzdek-a6b41b` |
| parse | with-SIE, Fireworks LLM | refused | — | — | — | `run-mxdzrmsf-1c5dd1`, `run-mxdzn5cv-91c9a5` |

What the numbers are:

- `isValid`: 37 source lines, 24 test lines, deps `isDate`, `toDate`. Ported with
  0 repairs.
- `format`: 452 source lines, 1,022 test lines, 8 direct internal deps. The Go
  port mirrors 105 of the 108 TypeScript cases; the 3 not ported are listed in
  the run report and in `src/analyst/fixtures.ts` — custom locale, a localize
  preprocessor, and the `in`/TZDate context option, all JavaScript features with
  no Go equivalent in this port (en-US fixed locale).
- `parse`: 536 source lines, 2,554 test lines. Refused in every arm: zero files
  written, reason logged in the audit chain. The pick is the spec-plan §3.3
  candidate via operator override, not a classifier decision.
- Demo run `run-mxdyzxg1-35ec1c`: isValid 5/5, format 110/110 (shared sandbox:
  105 format + 5 isValid), Case 3 refused, blocked `git push` denied
  (rule G-DENY-3).
- Latest demo run `run-mxdzrn4o-8d6383`: isValid 5/5, Case 3 refused, `git push`
  blocked. `format` was skipped — the Lebrel call returned an empty completion;
  the demo has not yet been re-run on the Fireworks branch.

Where the numbers stop:

- **The SIE classifier does not separate difficulties.** Verified live Dec 8 on a
  12-function subset (`sie-jobs/classify-253/results-subset-2026-12-08.jsonl`):
  with bare labels all 12 score "medium" (0.88–0.98); `isValid` (12 lines, no
  deps) also scores medium 0.95. With label definitions in the text, all 12 flip
  to "ambiguous" 1.00. A DeBERTa zero-shot model scores everything "medium"
  0.68–0.74. The classifier has a prior toward "medium" and does not apply the
  project's label semantics, so the full 253-function job is not run and
  `plan.json` difficulties are not overwritten from classifier output. The client
  returns the model's real scores and never pretends they separate.
- **With-SIE migration rows are pending.** No full with-SIE `migrate` run for
  `isValid` or `format` exists yet, so the A/B table has no with-SIE migration
  numbers. The harness throws instead of faking SIE when no key exists.
- **The plan said 253 functions; the pinned commit has 248.** Measured:
  248 function directories with `index.ts` (250 top-level entries including the
  `_lib` helper container and the `tp` Temporal-variant container, plus 3
  top-level files). The planner excludes `_lib` and `tp`.
- **Lebrel is exhausted.** The demo LLM is Nexus Fireworks (`--fireworks-llm`,
  `api.fireworks.ai/inference/v1`, model `auto`, answered as
  `deepseek-v4p1-flash-1017-ultrafast`). The routed model reasons: with the old
  8192-token cap it spent the whole budget on reasoning and emitted zero content
  (finish reason "length"). The Fireworks branch uses `maxTokens: 32768`
  (verified: one `isValid` prompt → stop, 2408 chars of Go, ~7.8k reasoning
  tokens, $0.04).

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
- No telemetry. The agent talks only to the SIE API and the LLM provider you
  configure. Keys come from the environment; none are in the repo.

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
npm test            # 52 tests (vitest)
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
  sie/              SIEClient (5 methods), disk cache, classification job
  researcher.ts     SIE context assembly (+ labelled local scaffold)
  analyst/          LLM clients, mock LLM, prompts, generator, fixtures
  verifier/         go build + go test runner, output parser, behaviour diff
  ab.ts             with/without SIE measurement harness
  demo.ts           scripted demo steps (incl. blocked action)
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
Demo script: `docs/demo-video-script.md`. SIE endpoint notes:
`docs/sie-api-notes.md`. A/B table: `runs/ab-table-2026-12-08.md`.

## Contributing

Solo entry for the Infer-a-thon. Issues welcome; see `LICENSE`.

## Trademarks

date-fns, Superlinked, Fireworks and DeepSeek are trademarks of their owners and
are named here only to describe compatibility. This project is not affiliated
with or endorsed by date-fns, Superlinked, Fireworks or DeepSeek.

## License

MIT — see [LICENSE](LICENSE).
