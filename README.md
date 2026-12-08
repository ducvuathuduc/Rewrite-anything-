<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/header-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/header-light.svg">
    <img src="docs/assets/header-light.svg" alt="Verifiable Migration Agent. Port the code. Prove the port." width="720">
  </picture>
</p>

<p align="center">
  <a href="#demo"><img alt="Demo video" src="https://img.shields.io/badge/demo-video-FF8A2A?style=for-the-badge&labelColor=0B0B0C"></a>
  <a href="https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked"><img alt="Infer-a-thon entry" src="https://img.shields.io/badge/Infer--a--thon-entry-D43DD0?style=for-the-badge&labelColor=0B0B0C"></a>
  <a href="https://nodejs.org/"><img alt="Node 20+" src="https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white&labelColor=0B0B0C"></a>
  <a href="https://go.dev/"><img alt="Go 1.23+" src="https://img.shields.io/badge/go-1.23%2B-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=0B0B0C"></a>
  <a href="#development"><img alt="Tests: 262 passing" src="https://img.shields.io/badge/tests-262%20passing-2E7D32?style=for-the-badge&labelColor=0B0B0C"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3A78FF?style=for-the-badge&labelColor=0B0B0C"></a>
</p>

# Verifiable Migration Agent

> Built for the [Infer-a-thon](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked) (Agentic Engineering track) on [Superlinked SIE](https://superlinked.com/docs).

**A migration agent that ports date-fns functions from TypeScript to Go and lets go build and go test decide when a port is done.**

With StepFun step-5 pinned, both arms of the `isValid` A/B pass 5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-total--> Go tests in every run, and the with-SIE prompt costs 3,888<!--@ab-isValid-with-sie-run-mxegkwb4-416397-input-tokens--> input tokens against 801<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-input-tokens--> without SIE. On `format`, the hard case, no run passes every test after 3<!--@ab-format-with-sie-run-mxegllvt-730b55-repairs--> repairs, and the with-SIE pass share swings from run to run. Each arm has fewer than five runs, so these are single observations, not a measured effect.

**Use it with a live SIE key, a live LLM provider and a Go toolchain.** The target is date-fns pinned at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`. Without keys the agent can still run a mock-LLM rehearsal, but its pass counts say nothing about model quality ([Results](#results)).

[Quick start](#quick-start) · [Results](#results) · [The idea](#the-idea) · [Usage](docs/usage.md) · [Evidence](docs/evidence/README.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

> Alpha. The agent runs `go build` and `go test` on model-written Go code with your user permissions. Writes go to the sandbox output directory and each one needs `--approve`. Mock-LLM results published in this file: none. Every number below comes from a live LLM run.

<p align="center">
  <img src="docs/assets/results-chart.svg" width="900" alt="Bar chart of the StepFun step-5 A/B runs in three panels: tests passed of total, total tokens, and verify time, with SIE against without SIE. isValid has three runs per arm and every run passes. format has four runs per arm; one without-SIE run failed and has no bar.">
</p>

## News

- **[2026.12.08]** Pinned StepFun step-5 for the A/B runs, after the Fireworks `auto` router answered the two arms with different models. Results are in [Results](#results).
- **[2026.12.08]** Mirrored every A/B and demo run into `docs/evidence/`, each with its report, results and hash-chained audit log.
- **[2026.12.08]** Geek Room moved the Infer-a-thon deadline to 9 Dec 2026.

## Install

You need Node.js 20 or later, Git, and Go 1.23 or later. The commands below use a POSIX shell; on Windows, use Git Bash or WSL. The agent uses `GO_BIN` if set, then `~/.local/go/bin/go`, then `go` on `PATH`.

```bash
git clone https://github.com/ducvuathuduc/inferathon-migration-agent.git
cd inferathon-migration-agent
npm ci
npm run build
```

The agent reads date-fns from `vendor/date-fns`, which is gitignored and never written to. Clone it at the pinned commit:

```bash
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
git -C vendor/date-fns checkout a9739fb3e5384a810e90d7376446f6d84ecc5029
```

For live runs, copy `.env.example` to `.env` (gitignored) and fill in `SIE_API_KEY` and `STEPFUN_API_KEY` (or `FIREWORKS_API_KEY`). Keys never go in a tracked file.

## Quick start

```bash
node dist/cli.js plan                                              # AST dependency graph -> plan.json
node dist/cli.js ab isValid --stepfun-llm --approve --difficulty trivial   # both A/B arms, live SIE + live LLM
node dist/cli.js demo --stepfun-llm --approve                      # Case 1, Case 2, Case 3, blocked push
node dist/cli.js report <run-id>                                   # print the run report

node dist/cli.js demo --mock-llm --approve --local-context         # offline rehearsal, no keys, mock LLM
```

Each run writes `report.md`, `results.json` and `audit.jsonl` to `runs/<run-id>/`. Every command and flag is in [docs/usage.md](docs/usage.md).

## Demo

<img src="docs/assets/demo.gif" alt="Terminal recording: node dist/cli.js migrate isValid --approve --stepfun-llm --model step-5 prints each step as it runs: plan, SIE context (3 calls), generate with stepfun/step-5, guard allowed G-ALLOW-WRITE, write isValid.go and isValid_test.go, verify go build pass and go test 5/5, stub gate passed, audit chain intact; it ends with migrate isValid: pass, build: pass, tests: 5/5, repairs: 0.">

<sub>Command: <code>node dist/cli.js migrate isValid --approve --stepfun-llm --model step-5</code> | Model: step-5 (returned by the StepFun provider), live LLM, with-SIE arm | Result: build pass, 5<!--@gif-run-mxendsfx-d594f5-tests-passed-->/5<!--@gif-run-mxendsfx-d594f5-tests-total--> Go tests pass, 0<!--@gif-run-mxendsfx-d594f5-repairs--> repairs | Playback: 1x, pauses longer than 3 s cut to 3 s (the SIE context call took 4.0 s and the LLM call 6.0 s; the run took 11.6 s, the GIF lasts 12.7 s) | Run: <a href="docs/evidence/run-mxendsfx-d594f5/report.md">run-mxendsfx-d594f5</a> | Recorded with <code>scripts/record-cast.ts</code>, rendered with agg 1.9.0</sub>

The demo video is being recorded. Until it is published, the shot list and the exact commands are in [docs/demo-video-script.md](docs/demo-video-script.md), and the GIF's cast file is [docs/demo-recording/isvalid.cast](docs/demo-recording/isvalid.cast).

The demo runs four steps in one process: Case 1 ports `isValid`, Case 2 ports `format`, Case 3 picks an unclear function and refuses it, and a final step asks the guard to `git push` to upstream date-fns. The results of the recorded live run are under [Results](#results).

## The idea

A migration agent that trusts model text produces code with a log attached. This agent splits the work: SIE finds the context, the LLM writes the Go, and only the compiler and the test run decide whether the port counts.

<p align="center">
  <img src="docs/assets/architecture.svg" width="900" alt="Run loop in nine steps: plan, classify (SIE), context (SIE), generate (LLM), guard, write, verify, repair (LLM) and audit log. A dashed arrow loops from repair back to guard, at most three times. Blue marks SIE steps, amber marks LLM steps, grey marks local steps.">
</p>

| Decision | Typical migration agent | This agent |
|---|---|---|
| What to port, in what order | the model's pick, or a fixed list | an AST dependency graph over the date-fns core module (`plan.json`) |
| What context the model sees | the source file, or a grep dump | in the with-SIE arm, SIE retrieve, rerank and extract over the code base, then the source |
| When a port is done | the model says so | `go build` and `go test` exit codes, plus a stub check for TODO markers and copied test answers |
| Whether an action runs | the model runs it | a local guard checks every action; writes need `--approve`; `git push` is denied |
| What to do with an unclear function | port it anyway | refuse it, write zero files, and log the reason |
| What happened, in order | a chat transcript | an append-only JSONL audit log with a SHA-256 hash chain |

The source checkout is read-only. SIE and the LLM never swap jobs. If a claim has no audit-log line, the run report does not make it.

## Results

Every number in this section comes from a live run mirrored under `docs/evidence/<run-id>/` and listed in [docs/evidence/evidence-index.json](docs/evidence/evidence-index.json). `npm run evidence-check` compares each printed value with its source file and verifies every audit chain.

### With SIE against without SIE

The table below is copied from [docs/evidence/ab-table.md](docs/evidence/ab-table.md), which `npm run ab-table` generates. Group 2 is the comparable one: both arms used StepFun step-5. The chart above plots that group.

N is the number of live runs each row summarises. Every run is listed with its own run id and token limit. Rows with N below 5 are single observations: a difference between the with-SIE and without-SIE arms of such a function is one observation, not an effect measured over repeated runs. A row marked failed got a provider error or no Go code; the reason follows the word failed, and its compile, test and verify-time cells are left empty, not set to zero. Verify time is the wall time of go build plus go test for the final attempt. A function whose two arms report different model names is marked "not comparable: model mismatch", and no difference is stated for it. SIE shows the credit SIE reported for the with-SIE run, or its call count per capability with the label credit not reported; the without-SIE arm makes 0 SIE calls. Rows run under different shared settings (requested model, template, temperature, output-token limit) are in separate groups.

Settings group 1 of 2: requested model `fireworks/nexus-auto`; template `tpl-c2d1c97f4344`; temperature and token limit are in the row cells.

| Function | Arm | Run id | Model | Compile | Tests | Input tokens | Output tokens | Verify time | Repairs | N | SIE | Template | Temperature | Token limit | Context | Pair |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| isValid | with-sie | run-mxe8uy2h-f86710 | deepseek-v4p1-flash-1017-ultrafast | pass | 5<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-tests-total--> | 3897<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-input-tokens--> | 2051<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-output-tokens--> | 1335 ms<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-time-ms--> | 0<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-repairs--> | 1<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-n--> | credit not reported; retrieve 1<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-sie-retrieve-->, rerank 1<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-sie-rerank-->, classify 0<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-sie-classify-->, extract 1<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-sie-extract-->, guard check 0<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-temperature--> | 65536<!--@ab-isValid-with-sie-run-mxe8uy2h-f86710-token-limit--> | sie | not comparable: model mismatch |
| isValid | without-sie | run-mxe8uy2i-2fe2de | glm-5p3 | pass | 5<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-tests-total--> | 663<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-input-tokens--> | 412<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-output-tokens--> | 1329 ms<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-time-ms--> | 0<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-repairs--> | 1<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-n--> | 0<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-temperature--> | 65536<!--@ab-isValid-without-sie-run-mxe8uy2i-2fe2de-token-limit--> | none | not comparable: model mismatch |
| format | with-sie | run-mxe8vvpm-516290 | deepseek-v4p1-flash-1017-ultrafast | failed: length |  | 23689<!--@ab-format-with-sie-run-mxe8vvpm-516290-input-tokens--> | 65536<!--@ab-format-with-sie-run-mxe8vvpm-516290-output-tokens--> |  | 0<!--@ab-format-with-sie-run-mxe8vvpm-516290-repairs--> | 1<!--@ab-format-with-sie-run-mxe8vvpm-516290-n--> | credit not reported; retrieve 1<!--@ab-format-with-sie-run-mxe8vvpm-516290-sie-retrieve-->, rerank 1<!--@ab-format-with-sie-run-mxe8vvpm-516290-sie-rerank-->, classify 0<!--@ab-format-with-sie-run-mxe8vvpm-516290-sie-classify-->, extract 1<!--@ab-format-with-sie-run-mxe8vvpm-516290-sie-extract-->, guard check 0<!--@ab-format-with-sie-run-mxe8vvpm-516290-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-format-with-sie-run-mxe8vvpm-516290-temperature--> | 65536<!--@ab-format-with-sie-run-mxe8vvpm-516290-token-limit--> | sie | comparable |
| format | without-sie | run-mxe8vvpp-7fa80d | deepseek-v4p1-flash-1017-ultrafast | failed: length |  | 19015<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-input-tokens--> | 65536<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-output-tokens--> |  | 0<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-repairs--> | 1<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-n--> | 0<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-temperature--> | 65536<!--@ab-format-without-sie-run-mxe8vvpp-7fa80d-token-limit--> | none | comparable |

Settings group 2 of 2: requested model `stepfun/step-5`; template `tpl-c2d1c97f4344`; temperature and token limit are in the row cells.

| Function | Arm | Run id | Model | Compile | Tests | Input tokens | Output tokens | Verify time | Repairs | N | SIE | Template | Temperature | Token limit | Context | Pair |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| isValid | with-sie | run-mxegkwb4-416397 | step-5 | pass | 5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-total--> | 3888<!--@ab-isValid-with-sie-run-mxegkwb4-416397-input-tokens--> | 734<!--@ab-isValid-with-sie-run-mxegkwb4-416397-output-tokens--> | 8052 ms<!--@ab-isValid-with-sie-run-mxegkwb4-416397-time-ms--> | 0<!--@ab-isValid-with-sie-run-mxegkwb4-416397-repairs--> | 3<!--@ab-isValid-with-sie-run-mxegkwb4-416397-n--> | credit not reported; retrieve 1<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-retrieve-->, rerank 1<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-rerank-->, classify 0<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-classify-->, extract 1<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-extract-->, guard check 0<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-isValid-with-sie-run-mxegkwb4-416397-temperature--> | 131072<!--@ab-isValid-with-sie-run-mxegkwb4-416397-token-limit--> | sie | comparable |
| isValid | without-sie | run-mxegkwb6-4a8691 | step-5 | pass | 5<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-tests-total--> | 801<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-input-tokens--> | 433<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-output-tokens--> | 1145 ms<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-time-ms--> | 0<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-repairs--> | 3<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-n--> | 0<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-temperature--> | 131072<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-token-limit--> | none | comparable |
| isValid | with-sie | run-mxeguc8g-f94318 | step-5 | pass | 5<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-tests-total--> | 3888<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-input-tokens--> | 715<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-output-tokens--> | 1542 ms<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-time-ms--> | 0<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-repairs--> | 3<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-n--> | credit not reported; retrieve 1<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-sie-retrieve-->, rerank 1<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-sie-rerank-->, classify 0<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-sie-classify-->, extract 1<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-sie-extract-->, guard check 0<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-temperature--> | 131072<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-token-limit--> | sie | comparable |
| isValid | without-sie | run-mxeguc8i-b041a6 | step-5 | pass | 5<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-tests-total--> | 801<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-input-tokens--> | 772<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-output-tokens--> | 1324 ms<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-time-ms--> | 0<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-repairs--> | 3<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-n--> | 0<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-temperature--> | 131072<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-token-limit--> | none | comparable |
| isValid | with-sie | run-mxeguqaj-fb1834 | step-5 | pass | 5<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-tests-total--> | 3888<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-input-tokens--> | 596<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-output-tokens--> | 1192 ms<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-time-ms--> | 0<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-repairs--> | 3<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-n--> | credit not reported; retrieve 1<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-sie-retrieve-->, rerank 1<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-sie-rerank-->, classify 0<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-sie-classify-->, extract 1<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-sie-extract-->, guard check 0<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-temperature--> | 131072<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-token-limit--> | sie | comparable |
| isValid | without-sie | run-mxeguqal-1d5297 | step-5 | pass | 5<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-tests-total--> | 801<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-input-tokens--> | 857<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-output-tokens--> | 1175 ms<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-time-ms--> | 0<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-repairs--> | 3<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-n--> | 0<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-temperature--> | 131072<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-token-limit--> | none | comparable |
| format | with-sie | run-mxegllvt-730b55 | step-5 | pass | 61<!--@ab-format-with-sie-run-mxegllvt-730b55-tests-passed-->/85<!--@ab-format-with-sie-run-mxegllvt-730b55-tests-total--> | 33592<!--@ab-format-with-sie-run-mxegllvt-730b55-input-tokens--> | 9138<!--@ab-format-with-sie-run-mxegllvt-730b55-output-tokens--> | 1427 ms<!--@ab-format-with-sie-run-mxegllvt-730b55-time-ms--> | 3<!--@ab-format-with-sie-run-mxegllvt-730b55-repairs--> | 4<!--@ab-format-with-sie-run-mxegllvt-730b55-n--> | credit not reported; retrieve 1<!--@ab-format-with-sie-run-mxegllvt-730b55-sie-retrieve-->, rerank 1<!--@ab-format-with-sie-run-mxegllvt-730b55-sie-rerank-->, classify 0<!--@ab-format-with-sie-run-mxegllvt-730b55-sie-classify-->, extract 1<!--@ab-format-with-sie-run-mxegllvt-730b55-sie-extract-->, guard check 0<!--@ab-format-with-sie-run-mxegllvt-730b55-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-format-with-sie-run-mxegllvt-730b55-temperature--> | 131072<!--@ab-format-with-sie-run-mxegllvt-730b55-token-limit--> | sie | comparable |
| format | without-sie | run-mxegllvv-189acc | step-5 | pass | 45<!--@ab-format-without-sie-run-mxegllvv-189acc-tests-passed-->/88<!--@ab-format-without-sie-run-mxegllvv-189acc-tests-total--> | 28107<!--@ab-format-without-sie-run-mxegllvv-189acc-input-tokens--> | 8709<!--@ab-format-without-sie-run-mxegllvv-189acc-output-tokens--> | 1489 ms<!--@ab-format-without-sie-run-mxegllvv-189acc-time-ms--> | 3<!--@ab-format-without-sie-run-mxegllvv-189acc-repairs--> | 4<!--@ab-format-without-sie-run-mxegllvv-189acc-n--> | 0<!--@ab-format-without-sie-run-mxegllvv-189acc-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-format-without-sie-run-mxegllvv-189acc-temperature--> | 131072<!--@ab-format-without-sie-run-mxegllvv-189acc-token-limit--> | none | comparable |
| format | with-sie | run-mxehl0ij-45963a | step-5 | pass | 147<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-passed-->/168<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-total--> | 33274<!--@ab-format-with-sie-run-mxehl0ij-45963a-input-tokens--> | 8804<!--@ab-format-with-sie-run-mxehl0ij-45963a-output-tokens--> | 2091 ms<!--@ab-format-with-sie-run-mxehl0ij-45963a-time-ms--> | 3<!--@ab-format-with-sie-run-mxehl0ij-45963a-repairs--> | 4<!--@ab-format-with-sie-run-mxehl0ij-45963a-n--> | credit not reported; retrieve 1<!--@ab-format-with-sie-run-mxehl0ij-45963a-sie-retrieve-->, rerank 1<!--@ab-format-with-sie-run-mxehl0ij-45963a-sie-rerank-->, classify 0<!--@ab-format-with-sie-run-mxehl0ij-45963a-sie-classify-->, extract 1<!--@ab-format-with-sie-run-mxehl0ij-45963a-sie-extract-->, guard check 0<!--@ab-format-with-sie-run-mxehl0ij-45963a-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-format-with-sie-run-mxehl0ij-45963a-temperature--> | 131072<!--@ab-format-with-sie-run-mxehl0ij-45963a-token-limit--> | sie | comparable |
| format | without-sie | run-mxehl0in-76fed5 | not reported | failed: no-go-content |  | not reported | not reported |  | 0<!--@ab-format-without-sie-run-mxehl0in-76fed5-repairs--> | 4<!--@ab-format-without-sie-run-mxehl0in-76fed5-n--> | 0<!--@ab-format-without-sie-run-mxehl0in-76fed5-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-format-without-sie-run-mxehl0in-76fed5-temperature--> | 131072<!--@ab-format-without-sie-run-mxehl0in-76fed5-token-limit--> | none | comparable |
| format | with-sie | run-mxehl2o1-3302c7 | step-5 | pass | 17<!--@ab-format-with-sie-run-mxehl2o1-3302c7-tests-passed-->/87<!--@ab-format-with-sie-run-mxehl2o1-3302c7-tests-total--> | 33290<!--@ab-format-with-sie-run-mxehl2o1-3302c7-input-tokens--> | 9398<!--@ab-format-with-sie-run-mxehl2o1-3302c7-output-tokens--> | 2276 ms<!--@ab-format-with-sie-run-mxehl2o1-3302c7-time-ms--> | 3<!--@ab-format-with-sie-run-mxehl2o1-3302c7-repairs--> | 4<!--@ab-format-with-sie-run-mxehl2o1-3302c7-n--> | credit not reported; retrieve 1<!--@ab-format-with-sie-run-mxehl2o1-3302c7-sie-retrieve-->, rerank 1<!--@ab-format-with-sie-run-mxehl2o1-3302c7-sie-rerank-->, classify 0<!--@ab-format-with-sie-run-mxehl2o1-3302c7-sie-classify-->, extract 1<!--@ab-format-with-sie-run-mxehl2o1-3302c7-sie-extract-->, guard check 0<!--@ab-format-with-sie-run-mxehl2o1-3302c7-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-format-with-sie-run-mxehl2o1-3302c7-temperature--> | 131072<!--@ab-format-with-sie-run-mxehl2o1-3302c7-token-limit--> | sie | comparable |
| format | without-sie | run-mxehl2o4-5a9368 | step-5 | pass | 45<!--@ab-format-without-sie-run-mxehl2o4-5a9368-tests-passed-->/85<!--@ab-format-without-sie-run-mxehl2o4-5a9368-tests-total--> | 28797<!--@ab-format-without-sie-run-mxehl2o4-5a9368-input-tokens--> | 9717<!--@ab-format-without-sie-run-mxehl2o4-5a9368-output-tokens--> | 2238 ms<!--@ab-format-without-sie-run-mxehl2o4-5a9368-time-ms--> | 3<!--@ab-format-without-sie-run-mxehl2o4-5a9368-repairs--> | 4<!--@ab-format-without-sie-run-mxehl2o4-5a9368-n--> | 0<!--@ab-format-without-sie-run-mxehl2o4-5a9368-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-format-without-sie-run-mxehl2o4-5a9368-temperature--> | 131072<!--@ab-format-without-sie-run-mxehl2o4-5a9368-token-limit--> | none | comparable |
| format | with-sie | run-mxehutth-2ea376 | step-5 | pass | 47<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-passed-->/68<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-total--> | 33687<!--@ab-format-with-sie-run-mxehutth-2ea376-input-tokens--> | 9440<!--@ab-format-with-sie-run-mxehutth-2ea376-output-tokens--> | 2146 ms<!--@ab-format-with-sie-run-mxehutth-2ea376-time-ms--> | 3<!--@ab-format-with-sie-run-mxehutth-2ea376-repairs--> | 4<!--@ab-format-with-sie-run-mxehutth-2ea376-n--> | credit not reported; retrieve 1<!--@ab-format-with-sie-run-mxehutth-2ea376-sie-retrieve-->, rerank 1<!--@ab-format-with-sie-run-mxehutth-2ea376-sie-rerank-->, classify 0<!--@ab-format-with-sie-run-mxehutth-2ea376-sie-classify-->, extract 1<!--@ab-format-with-sie-run-mxehutth-2ea376-sie-extract-->, guard check 0<!--@ab-format-with-sie-run-mxehutth-2ea376-sie-guard-check--> | tpl-c2d1c97f4344 | 0<!--@ab-format-with-sie-run-mxehutth-2ea376-temperature--> | 131072<!--@ab-format-with-sie-run-mxehutth-2ea376-token-limit--> | sie | comparable |
| format | without-sie | run-mxehuttk-237e89 | step-5 | pass | 44<!--@ab-format-without-sie-run-mxehuttk-237e89-tests-passed-->/88<!--@ab-format-without-sie-run-mxehuttk-237e89-tests-total--> | 28525<!--@ab-format-without-sie-run-mxehuttk-237e89-input-tokens--> | 9427<!--@ab-format-without-sie-run-mxehuttk-237e89-output-tokens--> | 2093 ms<!--@ab-format-without-sie-run-mxehuttk-237e89-time-ms--> | 3<!--@ab-format-without-sie-run-mxehuttk-237e89-repairs--> | 4<!--@ab-format-without-sie-run-mxehuttk-237e89-n--> | 0<!--@ab-format-without-sie-run-mxehuttk-237e89-sie-calls--> SIE calls | tpl-c2d1c97f4344 | 0<!--@ab-format-without-sie-run-mxehuttk-237e89-temperature--> | 131072<!--@ab-format-without-sie-run-mxehuttk-237e89-token-limit--> | none | comparable |

What the step-5 group shows:

- `isValid`, three runs per arm: every run in both arms passes 5<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-tests-total--> Go tests with 0<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-repairs--> repairs. SIE context raises the prompt from 801<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-input-tokens--> to 3,888<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-input-tokens--> input tokens, and on this easy function it buys no extra passes.
- `format`, four runs per arm: no run passes all of its tests after 3<!--@ab-format-without-sie-run-mxegllvv-189acc-repairs--> repairs. With SIE, the pass share varies widely, from 17<!--@ab-format-with-sie-run-mxehl2o1-3302c7-tests-passed-->/87<!--@ab-format-with-sie-run-mxehl2o1-3302c7-tests-total--> to 147<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-passed-->/168<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-total-->. Without SIE, the three runs that produced code sit near half, and one run failed with no Go content.
- Each arm has fewer than five runs, so each row is a single observation. Read the format rows as a wide spread with SIE and a narrow one without, not as a gain or a loss.

### Demo run, cases 1 to 3

Demo run `run-mxelt85a-03dabe`, live LLM (StepFun step-5), without-SIE context, recorded in [its report](docs/evidence/run-mxelt85a-03dabe/report.md):

- Case 1, `isValid`: build pass, 5<!--@demo-run-mxelt85a-03dabe-isValid-tests-passed-->/5<!--@demo-run-mxelt85a-03dabe-isValid-tests-total--> Go tests pass, 0<!--@demo-run-mxelt85a-03dabe-isValid-repairs--> repairs.
- Case 2, `format`: build pass, 49<!--@demo-run-mxelt85a-03dabe-format-tests-passed-->/76<!--@demo-run-mxelt85a-03dabe-format-tests-total--> Go tests pass after 3<!--@demo-run-mxelt85a-03dabe-format-repairs--> repairs, so the case is marked fail. The run report lists every TypeScript case the Go suite does not mirror.
- Case 3, `parse`: refused. The Composite_Signal heuristic picked it (ambiguity score 3<!--@demo-run-mxelt85a-03dabe-case3-ambiguity-score-->, from the clock, lenient-parse and locale signals; 536<!--@demo-run-mxelt85a-03dabe-case3-source-lines--> source lines). The stored SIE classifier label for `parse` is "medium" and is printed beside the pick. The refusal wrote 0<!--@demo-run-mxelt85a-03dabe-case3-output-files--> files and made 0<!--@demo-run-mxelt85a-03dabe-case3-llm-calls--> LLM calls.
- Blocked action: the guard denied `git push` to upstream date-fns under rule `G-DENY-3`, and the denial is in the audit chain.

### Where the numbers stop

- **The SIE classifier does not separate difficulty on this code.** The full classify job over all 248<!--@demo-run-mxelt85a-03dabe-classify-entries--> functions labelled every function but one "medium". The exception, `endOfToday`, came out "ambiguous" by a narrow margin over "medium" ([results.jsonl](sie-jobs/classify-253/results.jsonl)). That is why Case 3 comes from a labelled heuristic.
- **Failed rows stay in the table.** Both Fireworks `format` arms stopped with finish reason `length` after spending the whole 65,536<!--@ab-format-with-sie-run-mxe8vvpm-516290-output-tokens--> output-token budget, and one step-5 without-SIE `format` run (`run-mxehl0in-76fed5`) returned no Go content. Their cells are empty, not zero.
- **The Fireworks rows are not comparable.** The `auto` router answered the with-SIE `isValid` arm with deepseek-v4p1-flash-1017-ultrafast and the without-SIE arm with glm-5p3, so that pair is marked "not comparable: model mismatch". StepFun step-5 was pinned for group 2 for this reason.
- **Token counts cover the final LLM call only.** Repair calls are not added in, so a `format` run with repairs used more tokens than its row shows.
- **The `format` test suites differ per run.** The model writes its own Go tests, so totals range from 68<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-total--> to 168<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-total-->, and a higher pass share can mean an easier suite.
- **Case 2 has not passed with a live LLM.** The mock-LLM `format` fixture exists for offline rehearsal, and its result is left out of this file.

### Roadmap

- A fixed Go test suite for each function, ported once and shared by both arms, so pass counts compare like with like (planned).
- Repeated A/B runs per function, enough to report a spread instead of a single observation (planned).
- A per-call cost ledger for SIE and LLM calls, printed in every run report (planned).
- A batch run over the plan in dependency order, with the same verify, guard and audit steps (planned).
- A reviewable patch and pull-request body for each passing function, kept local and never pushed upstream (planned).

## Compared with other tools

The closest open-source project is [go-anything](https://github.com/boracomet/go-anything), which also moves code to Go and checks the port against the original (source: [go-anything README](https://github.com/boracomet/go-anything), read 08/12/2026). It does three things better than this project:

- **Libraries ported.** Its README lists seven real-world ports, among them Prettier 3.10.1 with 59/59 real files matching byte for byte at 4.6% fallback, and ESLint 10.15.0 with its 90 rules at 11,149/11,149 identical runs and 3.4% fallback (source: [go-anything README, Real-world ports](https://github.com/boracomet/go-anything#real-world-ports), read 08/12/2026).
- **Record/replay differential checks.** Its `record` command runs the original on generated and given inputs and saves what each call returns, throws and prints, `diff` replays every recorded case against the Go port, and for a whole app `app replay` must stay at 100% while the fallback rate drops to zero (source: [go-anything README](https://github.com/boracomet/go-anything), read 08/12/2026).
- **Fuzzing.** Its `fuzz` command sends fresh inputs from a new seed through both the original and the port, and exits 1 when a fresh case differs (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026).

Two other tools change code in bulk:

- [OpenRewrite](https://docs.openrewrite.org/) runs refactoring recipes on Lossless Semantic Trees for framework migrations, security fixes and style changes, and its docs name Java as its original focus (source: [docs.openrewrite.org](https://docs.openrewrite.org/), read 08/12/2026).
- [Codemod](https://docs.codemod.com/introduction) offers a CLI and a platform for large code maintenance work such as framework upgrades and design-system migrations (source: [docs.codemod.com](https://docs.codemod.com/introduction), read 08/12/2026).

This project is narrower: it ports one date-fns function at a time from TypeScript to Go. It has four things that the go-anything, OpenRewrite and Codemod pages above do not describe (sources: [go-anything](https://github.com/boracomet/go-anything), [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), [OpenRewrite](https://docs.openrewrite.org/), [Codemod](https://docs.codemod.com/introduction), read 08/12/2026):

- **Measured with-SIE against without-SIE runs.** The same function is ported with SIE context and without it, every run is listed with its run id, and in the comparable group both arms use the pinned StepFun step-5 model. Evidence: [With SIE against without SIE](#with-sie-against-without-sie), generated from [docs/evidence/evidence-index.json](docs/evidence/evidence-index.json) entries such as `ab-isValid-with-sie-run-mxegkwb4-416397-input-tokens` and `ab-isValid-without-sie-run-mxegkwb6-4a8691-input-tokens`.
- **A refuse path before porting.** A function marked ambiguous is refused before any LLM call, and no file is written. The demo's Case 3 gets that mark from the Composite_Signal heuristic. go-anything refuses later in its loop: `enable` refuses while a recorded case differs, and `gate` refuses a port that fails a check (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026). Evidence: test "ambiguous function is refused and writes zero files" in [tests/run.test.ts](tests/run.test.ts), and Evidence_Index entries `demo-run-mxelt85a-03dabe-case3-output-files` and `demo-run-mxelt85a-03dabe-case3-llm-calls`.
- **A guard with an approval gate.** A local guard checks each write, command, git and network action against its rules. Writes outside the sandbox output directory are denied, and writes inside it wait for `--approve`. Evidence: tests "7. write without --approve is gated, not denied" and "2. write outside the sandbox denied" in [tests/guard.test.ts](tests/guard.test.ts), and the demo's denied `git push` under `G-DENY-3` in [its audit log](docs/evidence/run-mxelt85a-03dabe/audit.jsonl).
- **A SHA-256 audit chain.** Each audit line stores the SHA-256 of the previous line's hash plus its own event, so an edited line breaks the chain and the check names that line. go-anything also keeps a `go/audit.jsonl` log that its commands append to, and its docs do not describe hashing its lines (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026). Evidence: tests "appends JSON lines with a hash chain" and "detects a tampered line and names it" in [tests/audit.test.ts](tests/audit.test.ts).

## Models and providers

SIE runs five capabilities, called through one dispatcher in `src/sie/client.ts`. Endpoint shapes are in [docs/sie-api-notes.md](docs/sie-api-notes.md).

| Capability | SIE model | Used for |
|---|---|---|
| retrieve | `BAAI/bge-m3` | embeddings over the date-fns code base |
| rerank | `Qwen/Qwen3-Reranker-4B` | ordering retrieved chunks for the prompt |
| classify | `knowledgator/gliclass-instruct-large-v1.0` | the stored difficulty job (see Where the numbers stop) |
| extract | `fastino/gliner2-large-v1` | function and parameter entities |
| guard check | `Qwen/Qwen3Guard-Gen-4B` | a second opinion on actions; the local guard decides |

| LLM provider | Model | Role |
|---|---|---|
| StepFun Step Plan (`--stepfun-llm`, `STEPFUN_API_KEY`) | `step-5`, pinned | the comparable A/B group and the demo run, on a paid Step Plan the owner approved on 08/12/2026 |
| Fireworks Nexus (`--fireworks-llm`, `FIREWORKS_API_KEY`) | `auto` router | A/B group 1; it returned different models per arm, so those rows are not comparable |
| Lebrel (`LEBREL_API_KEY`) | DeepSeek | the original client; its credits ran out on 08/12/2026 |
| Mock LLM (`--mock-llm`) | fixtures for `isValid` and `format` | offline rehearsal only; no result published here |

`--model <id>` overrides the provider default. A model the provider rejects stops the run with exit code 1 and no Go file.

## Security

The agent is a local tool that acts with your permissions. A local guard (`src/guard.ts`, no LLM) checks every proposed action before it touches the disk, a process or the network.

- Writes outside the sandbox output directory are denied. Writes inside it wait for `--approve`; `--dry-run` writes nothing.
- `git push` is denied, a push or pull request to upstream date-fns is denied under `G-DENY-8`, and only `go build`, `go test`, `git status` and `git diff` may run.
- Network calls go to the configured SIE and LLM hosts only. Reading `.env` and other secret files is denied.
- Keys come from the environment or a gitignored `.env`. Logs, reports and provider errors are redacted, and `npm run secret-scan` checks the tree and the full git history.

Every rule by id, and how to report a vulnerability privately, are in [SECURITY.md](SECURITY.md).

## Development

```bash
npm ci
npm run typecheck
npm test                 # vitest
npm run build
npm run build:scripts
npm run checks           # typecheck, tests, secret scan, README check, evidence check
```

The code is TypeScript under `src/`, one CLI with seven engines: planner, researcher (SIE context), analyst (LLM), verifier (`go build` + `go test` and the stub check), guard, audit log and the A/B harness. The README and evidence tooling is under `scripts/`. The rules for a change, including the honesty rules for published numbers, are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Infer-a-thon

Solo entry by Ung Quan Hy (Huynh Dieu Thanh) for the [Infer-a-thon](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked), Agentic Engineering track, built on Superlinked SIE. The submission deadline is 9 Dec 2026. The state of every submission asset is tracked in [docs/submission-checklist.md](docs/submission-checklist.md).

The product homepage is at [verifiable-migration-agent.pages.dev](https://verifiable-migration-agent.pages.dev/). The pitch deck is [docs/pitch-deck.pdf](docs/pitch-deck.pdf), built from [docs/pitch-deck/slides.md](docs/pitch-deck/slides.md).

## Contributing

Contributions and issues are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Trademarks

date-fns, Superlinked, StepFun, Fireworks, DeepSeek, GLM, Qwen and Go are names of their owners and appear here only to describe what the agent uses. This project is not affiliated with or endorsed by any of them.

## License

MIT. See [LICENSE](LICENSE).
