<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="site/assets/wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="site/assets/wordmark-light.svg">
    <img src="site/assets/wordmark-light.svg" alt="Twinport wordmark in pixel lettering with the tagline Port the code. Prove the port." width="224">
  </picture><br>
  <sub>Port the code. Prove the port.</sub>
</p>

<p align="center">
  <a href="#demo"><img alt="Demo recording" src="https://img.shields.io/badge/demo-recording-FF8A2A?style=for-the-badge&labelColor=0B0B0C"></a>
  <a href="https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked"><img alt="Infer-a-thon entry" src="https://img.shields.io/badge/Infer--a--thon-entry-D43DD0?style=for-the-badge&labelColor=0B0B0C"></a>
  <a href="https://nodejs.org/"><img alt="Node 20+" src="https://img.shields.io/badge/node-20%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white&labelColor=0B0B0C"></a>
  <a href="https://go.dev/"><img alt="Go 1.23+" src="https://img.shields.io/badge/go-1.23%2B-00ADD8?style=for-the-badge&logo=go&logoColor=white&labelColor=0B0B0C"></a>
  <a href="#development"><img alt="Tests: 1489 passing" src="https://img.shields.io/badge/tests-1489%20passing-2E7D32?style=for-the-badge&labelColor=0B0B0C"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-3A78FF?style=for-the-badge&labelColor=0B0B0C"></a>
</p>

# Twinport

> Built for the [Infer-a-thon](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked) (Agentic Engineering track) on [Superlinked SIE](https://superlinked.com/docs).

**Twinport, formerly Verifiable Migration Agent, ports deterministic functions between languages and checks the target against the source.**

In live LLM runs with StepFun step-5 pinned, both arms of the `isValid` A/B pass 5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-total--> Go tests in every run, and the with-SIE prompt costs 3,888<!--@ab-isValid-with-sie-run-mxegkwb4-416397-input-tokens--> input tokens against 801<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-input-tokens--> without SIE. On `format`, the hard case, no run passes every test after 3<!--@ab-format-with-sie-run-mxegllvt-730b55-repairs--> repairs, and the with-SIE pass share swings from run to run. Each arm has fewer than five runs, so these are single observations, not a measured effect.

**Use it with a live SIE key, a live LLM provider and a Go toolchain.** The target is date-fns pinned at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`. The legacy demo also has an offline mock LLM mode for rehearsals ([Results](#results)).

[Quick start](#quick-start) · [Results](#results) · [The idea](#the-idea) · [Usage](docs/usage.md) · [Evidence](docs/evidence/README.md) · [Security](SECURITY.md) · [Contributing](CONTRIBUTING.md)

> Alpha. The agent runs `go build` and `go test` on model-written Go code with your user permissions. Writes go to the sandbox output directory and each one needs `--approve`. Mock-LLM results published in this file: none. The results label live LLM runs and local replays.

<p align="center">
  <img src="docs/assets/results-chart.svg" width="900" alt="Results chart with three panels, tests passed (passed of total), total tokens (input plus output) and verify time in seconds, comparing the with-SIE arm against the without-SIE arm. isValid, N = 3 per arm. isValid, with SIE run 1: tests passed 5/5; total tokens 4,622; verify time 8.052 s. isValid, with SIE run 2: tests passed 5/5; total tokens 4,603; verify time 1.542 s. isValid, with SIE run 3: tests passed 5/5; total tokens 4,484; verify time 1.192 s. isValid, without SIE run 1: tests passed 5/5; total tokens 1,234; verify time 1.145 s. isValid, without SIE run 2: tests passed 5/5; total tokens 1,573; verify time 1.324 s. isValid, without SIE run 3: tests passed 5/5; total tokens 1,658; verify time 1.175 s. format, N = 4 per arm. format, with SIE run 1: tests passed 61/85; total tokens 42,730; verify time 1.427 s. format, with SIE run 2: tests passed 147/168; total tokens 42,078; verify time 2.091 s. format, with SIE run 3: tests passed 17/87; total tokens 42,688; verify time 2.276 s. format, with SIE run 4: tests passed 47/68; total tokens 43,127; verify time 2.146 s. format, without SIE run 1: tests passed 45/88; total tokens 36,816; verify time 1.489 s. format, without SIE run 2: tests passed failed; total tokens failed; verify time failed. format, without SIE run 3: tests passed 45/85; total tokens 38,514; verify time 2.238 s. format, without SIE run 4: tests passed 44/88; total tokens 37,952; verify time 2.093 s.">
</p>

## News

- **[2026.12.09]** Twinport added source recording and parity checks for the [language pairs](#language-pairs) below.
- **[2026.12.08]** The TypeScript-to-Go trial pinned StepFun step-5 for the comparable arms. See [Results](#results).

## Install

Use Node.js 20 or later and Git. To replay a Go port, use Go 1.23 or later. Twinport looks for `GO_BIN`, then `~/.local/go/bin/go`, then `go` on `PATH`.

Clone the repository and follow the CLI instructions before connecting an agent.

```bash
git clone https://github.com/ducvuathuduc/inferathon-migration-agent.git
cd inferathon-migration-agent
```

### Install in your agent

#### Claude Code

Add your Twinport clone as a marketplace, then install its plugin. Substitute your clone path for `<repo>`.

The local install is verified in the [Claude Code transcript](docs/evidence/install/claude-2026-12-09.txt). The placeholder command block is **not run** as shown.

~~~bash
claude plugin marketplace add "<repo>"
claude plugin install twinport@twinport
~~~

The GitHub marketplace form is **not verified**. Open a new Claude Code session and find the `port` skill and Twinport MCP tools.

#### Codex

##### Plugin

Add your Twinport clone as a marketplace, then install its plugin. Substitute your clone path for `<repo>`.

The local install is verified in the [Codex plugin transcript](docs/evidence/install/codex-plugin-2026-12-09.txt). The placeholder command block is **not run** as shown.

~~~bash
codex plugin marketplace add "<repo>"
codex plugin add twinport@twinport
~~~

The GitHub marketplace form is **not verified**.

##### Repo-local skills

From your project root, create `.agents/skills` and copy the Twinport skill directories into it. Substitute your Twinport clone path for `<repo>`.

The local setup is verified in the [Codex repo-local transcript](docs/evidence/install/codex-agents-skills-2026-12-09.txt). This portable command block is **not run** as shown.

~~~powershell
New-Item -ItemType Directory -Force .agents/skills | Out-Null
Copy-Item -Recurse "<repo>/plugins/codex/skills/*" .agents/skills/
codex mcp add twinport -- twinport-mcp
~~~

Copy the Twinport parity block from `plugins/codex/AGENTS.md` into your own `AGENTS.md`. Keep the rest of your project instructions.

#### Cursor

Add the Twinport entry to your project configuration or your user configuration. Set `SIE_API_KEY` in your environment if you use SIE.

##### Project configuration

Merge this entry into `.cursor/mcp.json` in your project. See the [Cursor project transcript](docs/evidence/install/cursor-2026-12-09.txt).

```json
{
  "mcpServers": {
    "twinport": {
      "command": "twinport-mcp",
      "args": [],
      "env": {
        "SIE_API_KEY": "${env:SIE_API_KEY}"
      }
    }
  }
}
```

Approve the server and list its tools. The transcript records both commands. This command block is **not run** in the site's command index.

~~~bash
cursor-agent mcp enable twinport
cursor-agent mcp list-tools twinport
~~~

##### Global configuration

Merge this entry into `~/.cursor/mcp.json` to use the server across projects. Global configuration and Cursor plugin directory loading are **not verified**.

```json
{
  "mcpServers": {
    "twinport": {
      "command": "twinport-mcp",
      "args": [],
      "env": {
        "SIE_API_KEY": "${env:SIE_API_KEY}"
      }
    }
  }
}
```

#### MCP

Add Twinport as a stdio server. The [local install transcript](docs/evidence/install/cli-mcp-2026-12-09.txt) records Claude Code connecting to it.

The command is **not run** in the site's command index.

~~~bash
claude mcp add twinport -- twinport-mcp
~~~

For another stdio client, set the command to `twinport-mcp` with no arguments. Pass keys through environment variables.

#### CLI

From your Twinport clone, build and pack the local package. Install the tarball to put `twinport` and `twinport-mcp` on your path.

The global install below was **not run**. The [local package transcript](docs/evidence/install/cli-mcp-2026-12-09.txt) verifies a prefixed install.

~~~bash
npm ci
npm run build
npm pack
npm install -g ./inferathon-migration-agent-0.1.0.tgz
~~~

Registry installation and `npx twinport` are **not verified**.

## Quick start

Replay the committed TypeScript-to-Go trace against the Go port. The source revision is date-fns `a9739fb3e5384a810e90d7376446f6d84ecc5029`.

```bash
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
git -C vendor/date-fns checkout a9739fb3e5384a810e90d7376446f6d84ecc5029
twinport gate --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --trace docs/evidence/pairs/ts-go/isValid/record-run/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace --port-dir docs/evidence/pairs/ts-go/isValid/port --budget 100 --approve
```

The parity report lists the recorded and fuzzed cases, any divergences, and the verdict. See the [recorded gate run](docs/evidence/pairs/ts-go/isValid/README.md).

For the original SIE trial, use `node dist/cli.js`. Set `SIE_API_KEY` and `STEPFUN_API_KEY` or `FIREWORKS_API_KEY` outside tracked files before a live run. See [legacy usage](docs/usage.md).

## Demo

<img src="docs/assets/demo.gif" alt="Terminal runs node dist/toolkit-cli.js gate for javascript-to-typescript index.js#escapeHtml. The verifier reports parity after replaying recorded and fuzzed cases, with zero divergences.">

The GIF shows run `cli-20261209-070857-6aaf7f`. Twinport replayed 135<!--@demo-gate-escapeHtml-replayed--> cases and found 0<!--@demo-gate-escapeHtml-divergences--> divergences. The gate ran locally on a port generated by StepFun `step-5` (live LLM). The recording trims the wait before the verdict. [Parity report](docs/evidence/cli-20261209-070857-6aaf7f/index.js_escapeHtml-ebc5ff98e839.parity.md) · [Terminal cast](demo/gif-cast.cast)

The earlier TypeScript-to-Go run with SIE and StepFun `step-5` (live LLM) passed 5<!--@gif-run-mxendsfx-d594f5-tests-passed-->/5<!--@gif-run-mxendsfx-d594f5-tests-total--> Go tests with 0<!--@gif-run-mxendsfx-d594f5-repairs--> repairs. [Run report](docs/evidence/run-mxendsfx-d594f5/report.md) · [Terminal cast](docs/demo-recording/isvalid.cast)

The full demo video is pending. The [shot list](docs/demo-video-script.md) records the original TypeScript-to-Go sequence. Its live results are in [Results](#results).

## The idea

Twinport records the original function, replays the same inputs against the port and fuzzes both with fresh inputs. The parity gate reports differences in returned values, error kinds and output. The diagram shows the original TypeScript-to-Go migration loop used for the SIE trial.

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

Twinport reads the source checkout and writes approved output to its sandbox. The audit log records the gate verdict and guard decisions.

## Results

Twinport checks single-process deterministic units. The refusal path stops units with a nondeterminism signal before the port step. Concurrency parity remains outside the checks.

### Language pairs

These live LLM ports used StepFun step-5. The counts are distinct units with a final parity verdict over distinct units run. Each link opens a run report. The [pair evidence index](docs/evidence/pairs/README.md) lists the attempts and final verdicts.

| Language pair | Status | Units at parity / units run | Evidence |
|---|---|---|---|
| TypeScript to Go | verified | 4/4 | [date-fns isValid](docs/evidence/pairs/ts-go/isValid/README.md) |
| Python to Go | verified | 3/3 | [inflection ordinal](docs/evidence/pairs/py-go/ordinal/README.md) |
| JavaScript to TypeScript | verified | 3/3 | [escapeHtml](docs/evidence/pairs/js-ts/escapeHtml/README.md) |
| Python to TypeScript | verified | 3/4 | [inflection ordinal](docs/evidence/pairs/py-ts/ordinal/README.md) |

### Codex benchmark

A scored comparison requires paired baseline and Toolkit runs on the held-out split. The scored benchmark was **not run**. There are no paired scores or failed scored runs to report.

The TypeScript-to-Go trial below links measured results to the individual live runs and to the [Evidence Index](docs/evidence/evidence-index.json). `npm run evidence-check` compares marked values with their source files and verifies audit chains.

### TypeScript to Go

#### With SIE against without SIE

The live LLM results below come from [docs/evidence/ab-table.md](docs/evidence/ab-table.md), which `npm run ab-table` generates. Group 2 is the comparable one: both arms used StepFun step-5. The chart above plots that group.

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

#### Demo run, cases 1 to 3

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
- **Case 2 failed the Go test suite in live LLM run `run-mxelt85a-03dabe`.** The StepFun step-5 calls returned Go code, and the run report records the remaining test failures. The mock LLM `format` fixture is for offline rehearsal.
- **The Python-to-TypeScript trial has a failed unit.** The integer edge cases for `ordinal` exceeded the configured target range. Its next attempt failed to build. See [the failed unit run](docs/evidence/pairs/py-ts/ordinal/README.md).

### Roadmap

- **Planned** Concurrency parity would check concurrent units. Twinport currently refuses units with a concurrency Nondeterminism_Signal through the Refuse_Path.
- **Planned** Shadow-mode traffic replay would compare a port against mirrored production inputs.
- **Planned** Drift detection after release would identify new differences between the source and deployed port.
- **Planned** I/O and database side-effect recording would compare external writes made by the port.
- **P1 attempted** Public-benchmark runs on RepoTransBench did not start because P0 verification was incomplete at the benchmark deadline.
- **Planned** Requirement 12, Python to C#, remains deferred until P0 verification.
- **Planned** Requirement 12, Python to Rust, remains deferred pending P0 verification and approval to install rustup.
- **Planned** Requirement 34, batch whole-module migration would check units in dependency order.
- **Planned** Requirement 35, a read-only local dashboard would show run verdicts and divergences.
- **Planned** Requirement 36, argument mutation capture would compare the post-call state of mutable inputs.
- **Planned** Requirement 30, the full demo video awaits the scored comparison and owner playback review.

## Compared with other tools

The closest open-source project is [go-anything](https://github.com/boracomet/go-anything), which also moves code to Go and checks the port against the original (source: [go-anything README](https://github.com/boracomet/go-anything), read 08/12/2026). It does three things better than this project:

- **Libraries ported.** Its README lists seven real-world ports, among them Prettier 3.10.1 with 59/59 real files matching byte for byte at 4.6% fallback, and ESLint 10.15.0 with its 90 rules at 11,149/11,149 identical runs and 3.4% fallback (source: [go-anything README, Real-world ports](https://github.com/boracomet/go-anything#real-world-ports), read 08/12/2026).
- **Record/replay differential checks.** Its `record` command runs the original on generated and given inputs and saves what each call returns, throws and prints, `diff` replays every recorded case against the Go port, and for a whole app `app replay` checks that every recorded case matches as the project removes fallbacks (source: [go-anything README](https://github.com/boracomet/go-anything), read 08/12/2026).
- **Fuzzing.** Its `fuzz` command sends fresh inputs from a new seed through both the original and the port, and exits 1 when a fresh case differs (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026).

Two other tools change code in bulk:

- [OpenRewrite](https://docs.openrewrite.org/) runs refactoring recipes on Lossless Semantic Trees for framework migrations, security fixes and style changes, and its docs name Java as its original focus (source: [docs.openrewrite.org](https://docs.openrewrite.org/), read 08/12/2026).
- [Codemod](https://docs.codemod.com/introduction) offers a CLI and a platform for large code maintenance work such as framework upgrades and design-system migrations (source: [docs.codemod.com](https://docs.codemod.com/introduction), read 08/12/2026).

The original TypeScript-to-Go trial and Twinport carry four controls that the go-anything, OpenRewrite and Codemod pages above do not describe (sources: [go-anything](https://github.com/boracomet/go-anything), [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), [OpenRewrite](https://docs.openrewrite.org/), [Codemod](https://docs.codemod.com/introduction), read 08/12/2026):

- **Measured with-SIE against without-SIE runs.** The same function is ported with SIE context and without it, every run is listed with its run id, and in the comparable group both arms use the pinned StepFun step-5 model. Evidence: [With SIE against without SIE](#with-sie-against-without-sie), generated from [docs/evidence/evidence-index.json](docs/evidence/evidence-index.json) entries such as `ab-isValid-with-sie-run-mxegkwb4-416397-input-tokens` and `ab-isValid-without-sie-run-mxegkwb6-4a8691-input-tokens`.
- **A refuse path before porting.** A function marked ambiguous is refused before any LLM call, and no file is written. The demo's Case 3 gets that mark from the Composite_Signal heuristic. go-anything refuses later in its loop: `enable` refuses while a recorded case differs, and `gate` refuses a port that fails a check (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026). Evidence: test "ambiguous function is refused and writes zero files" in [tests/run.test.ts](tests/run.test.ts), and Evidence_Index entries `demo-run-mxelt85a-03dabe-case3-output-files` and `demo-run-mxelt85a-03dabe-case3-llm-calls`.
- **A guard with an approval gate.** A local guard checks each write, command, git and network action against its rules. Writes outside the sandbox output directory are denied, and writes inside it wait for `--approve`. Evidence: tests "7. write without --approve is gated, not denied" and "2. write outside the sandbox denied" in [tests/guard.test.ts](tests/guard.test.ts), and the demo's denied `git push` under `G-DENY-3` in [its audit log](docs/evidence/run-mxelt85a-03dabe/audit.jsonl).
- **A SHA-256 audit chain.** Each audit line stores the SHA-256 of the previous line's hash plus its own event, so an edited line breaks the chain and the check names that line. go-anything also keeps a `go/audit.jsonl` log that its commands append to, and its docs do not describe hashing its lines (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026). Evidence: tests "appends JSON lines with a hash chain" and "detects a tampered line and names it" in [tests/audit.test.ts](tests/audit.test.ts).

## Models and providers

The original migration CLI calls SIE through one dispatcher in `src/sie/client.ts`. Endpoint shapes are in [docs/sie-api-notes.md](docs/sie-api-notes.md).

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

Twinport runs locally with your permissions. The guard checks writes and commands before the engine acts. The legacy CLI applies its own guard to the Go verifier and provider calls.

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

Twinport has 37 Skills and 6 Subagents in its generated Catalog. The parity engine, language adapters, MCP server and legacy migration CLI live under `src/`. The Catalog and evidence tooling live under `scripts/`. The rules for a change, including the honesty rules for published numbers, are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Infer-a-thon

Solo entry by Ung Quan Hy (Huynh Dieu Thanh) for the [Infer-a-thon](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked), Agentic Engineering track, built on Superlinked SIE. The submission deadline is 9 Dec 2026. The state of every submission asset is tracked in [docs/submission-checklist.md](docs/submission-checklist.md).

The original submission homepage is at [verifiable-migration-agent.pages.dev](https://verifiable-migration-agent.pages.dev/). The pitch deck is [docs/pitch-deck.pdf](docs/pitch-deck.pdf), built from [docs/pitch-deck/slides.md](docs/pitch-deck/slides.md).

## Contributing

Contributions and issues are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Trademarks

date-fns, Superlinked, StepFun, Fireworks, DeepSeek, GLM, Qwen and Go are names of their owners and appear here only to describe what the agent uses. This project is not affiliated with or endorsed by any of them.

## License

MIT. See [LICENSE](LICENSE).
