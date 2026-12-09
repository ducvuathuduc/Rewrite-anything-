<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="site/assets/wordmark-dark.svg">
    <source media="(prefers-color-scheme: light)" srcset="site/assets/wordmark-light.svg">
    <img src="site/assets/wordmark-light.svg" alt="Twinport wordmark in pixel lettering with the tagline Port the code. Prove the port." width="224">
  </picture><br>
  <sub>Port the code. Prove the port.</sub>
</p>

<p align="center">
  <a href="https://twinport-preview.twinport.pages.dev/"><img alt="Project page" src="https://img.shields.io/badge/project_page-Twinport-ff80d9?style=flat"></a>
  <a href="LICENSE"><img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-bb9cff?style=flat"></a>
  <a href="https://nodejs.org/"><img alt="Node 20+" src="https://img.shields.io/badge/node-%3E%3D20-339933?style=flat&logo=nodedotjs&logoColor=white"></a>
  <a href="#development"><img alt="Tests: 1532 passing" src="https://img.shields.io/badge/tests-1532%20passing-2E7D32?style=flat"></a>
</p>

# Twinport

> Twinport was called Verifiable Migration Agent. It is an entry in the [Infer-a-thon](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked) (Agentic Engineering track), built on [Superlinked SIE](https://superlinked.com/docs).

**A port that changes one recorded or fuzzed answer does not land.**

Twinport records what a function returns, throws and prints, has an LLM port it, then replays and fuzzes the port against the original. In live runs with StepFun step-5, 13<!--@live-pairs-total-parity-->/14<!--@live-pairs-total-attempted--> units across four language pairs reached verdict "parity" with zero hand edits. A Go port of date-fns `isValid` that passed 5<!--@gif-run-mxendsfx-d594f5-tests-passed-->/5<!--@gif-run-mxendsfx-d594f5-tests-total--> of its own Go tests was blocked with 10<!--@legacy-port-caught-divergences--> divergences.

**Use it with a live LLM provider and the toolchain of each language you port.** SIE context is optional for `twinport`. The TypeScript-to-Go A/B numbers hold only with a live SIE key, a live LLM, Go 1.23 or later and date-fns at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029` ([Results](#results)).

[Quick start](#quick-start) · [Docs](https://twinport-preview.twinport.pages.dev/docs/getting-started/) · [Benchmark](#benchmark) · [Security](#security) · [Changelog](#news)

> Alpha. Twinport runs the source program, `go build`, `go test` and the other pair toolchains with your user permissions. Every write goes to a sandbox directory and needs `--approve`. No result in this file comes from the mock LLM.

<p align="center">
  <img src="docs/assets/readme-header-results.png" width="900" alt="Left panel: live LLM ports with StepFun step-5 and zero hand edits that reached verdict parity, 13 of 14 units: TypeScript to Go 4 of 4, Python to Go 3 of 3, JavaScript to TypeScript 3 of 3, Python to TypeScript 3 of 4 with 1 failed. Right panel: a Go port of date-fns isValid passed 5 of 5 of its own go tests, then the Twinport parity gate replayed 118 cases, found 10 divergences and blocked it. Bottom panel: benchmark Iteration 1 on 12 held-out tasks with one run per task in each arm; Codex with Twinport reached parity on 7 of 12 runs and Codex alone on 4 of 12; the final ports still got 610 held-out cases wrong with Twinport and 1191 without."><br>
  <sub>Source: <a href="docs/evidence/pairs/verdict-counts.json">pairs/verdict-counts.json</a>, <a href="docs/evidence/pairs/ts-go/isValid/legacy-port-caught/README.md">legacy-port-caught</a> and <a href="docs/evidence/bench/benchmark-table.md">benchmark-table.md</a>, drawn by <code>scripts/readme-figures.ts</code>.</sub>
</p>

## News

- **[2026.12.09]** Twinport records, ports and gates functions across four [language pairs](#language-pairs), with an MCP server and plugins for Claude Code, Codex and Cursor.
- **[2026.12.08]** The TypeScript-to-Go A/B trial pinned StepFun step-5 for both arms. See [Results](#typescript-to-go).

## Install

Use Node.js 20 or later and Git, plus the toolchain of each language you port: Go 1.23 or later for Go, Python for Python sources. Twinport looks for Go at `GO_BIN`, then `~/.local/go/bin/go`, then `go` on `PATH`.

```bash
git clone -b feat/submission-upgrade https://github.com/ducvuathuduc/inferathon-migration-agent.git twinport && cd twinport && npm ci && npm run build && npm install -g .
```

This puts `twinport` and `twinport-mcp` on your path. The GitHub form above is **not run**. The same steps from a local clone are recorded in the [one-line install transcript](docs/evidence/install/one-line-2026-12-09.txt).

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

```bash
twinport pairs                                          # the four language pairs, with type and error maps
twinport plan --pair "typescript->go" --repo .          # units in a source checkout, with signatures
twinport gate --pair "typescript->go" --unit isValid --port-dir port --approve
                                                        # record, replay, fuzz; exits 0 only at "parity"
twinport port --pair "typescript->go" --unit isValid --port-dir port --approve
                                                        # the LLM writes the port, then the same gate runs
twinport audit verify --audit <run-dir>/audit.jsonl     # check the run's SHA-256 hash chain
```

Every flag is in `twinport <command> --help`. To replay committed evidence, gate the recorded `isValid` trace against its committed Go port:

```bash
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
git -C vendor/date-fns checkout a9739fb3e5384a810e90d7376446f6d84ecc5029
twinport gate --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --trace docs/evidence/pairs/ts-go/isValid/record-run/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace --port-dir docs/evidence/pairs/ts-go/isValid/port --budget 100 --approve
```

<p align="center">
  <img src="docs/assets/demo.gif" width="900" alt="Terminal runs node dist/toolkit-cli.js gate for javascript-to-typescript index.js#escapeHtml. The verifier reports parity after replaying recorded and fuzzed cases, with zero divergences."><br>
  <sub>Run <code>cli-20261209-070857-6aaf7f</code>: the gate replays 135<!--@demo-gate-escapeHtml-replayed--> cases of a StepFun step-5 port and finds 0<!--@demo-gate-escapeHtml-divergences--> divergences. The wait before the verdict is trimmed. Source: <a href="docs/evidence/cli-20261209-070857-6aaf7f/index.js_escapeHtml-ebc5ff98e839.parity.md">parity report</a>, <a href="demo/gif-cast.cast">terminal cast</a>.</sub>
</p>

## Demo

The GIF in [Quick start](#quick-start) is the Owner-approved recording of one gate run. The full demo video is not published yet; the [Roadmap](#roadmap) lists it.

The original TypeScript-to-Go agent is still in the repository as `migration-agent` (`node dist/cli.js`). Its recorded run `run-mxendsfx-d594f5` wrote the Go `isValid` port with 0<!--@gif-run-mxendsfx-d594f5-repairs--> repairs, and Twinport later blocked that port ([run report](docs/evidence/run-mxendsfx-d594f5/report.md), [terminal cast](docs/demo-recording/isvalid.cast), [legacy usage](docs/usage.md)).

## The idea

Twinport treats the original program as the specification. It records the original, ports one unit, replays every recorded case against the port, fuzzes both with fresh inputs, and lands the port only at verdict "parity".

<p align="center">
  <img src="docs/assets/how-it-works.png" width="900" alt="Five steps from left to right: Record the original on real inputs and Edge_Set values into a Trace_File; Port, where the LLM writes the target with optional SIE rerank and extract context and the Guard checks each action; Replay every recorded Case and diff values, error kinds and output; Fuzz both programs with seeded inputs and shrink each difference; Gate, verdict parity only when nothing differs. Parity means twinport gate exits 0 and the port lands. Failed means the port is blocked and the report names each Case with both outputs. The Refuse_Path stops nondeterministic units before the port step, and the Audit_Log records every step in a SHA-256 hash chain."><br>
  <sub>The <code>twinport port</code> pipeline, as implemented in <code>src/engine/</code>. Drawn by <code>scripts/readme-figures.ts</code>.</sub>
</p>

| Decision | Typical migration | Twinport |
|---|---|---|
| When a port is done | the model says so, or the port's own tests pass | every recorded and fuzzed case matches the original's return value, error kind and output |
| Which inputs are checked | the tests someone wrote for the port | real inputs from the source tests, Edge_Set values and seeded random cases |
| What context the model sees | the source file, or a grep dump | the source, plus SIE rerank and extract results when an SIE key is set |
| What to do with a nondeterministic unit | port it anyway | refuse it before the port step, write zero files, and log the reason |
| Whether an action runs | the model runs it | a local guard checks every action; writes need `--approve`; `git push` is denied |
| What happened, in order | a chat transcript | an append-only JSONL audit log with a SHA-256 hash chain |

Twinport ships as a CLI, an MCP server with 9<!--@mcp-tools-count--> tools ([tool list](docs/evidence/mcp/tools-list-2026-12-09.json)), and plugins for Claude Code, Codex and Cursor.

## Results

Twinport checks single-process deterministic units only. Units with a nondeterminism signal go to the refusal path before the port step. Concurrency parity is not checked.

### Language pairs

Every port below came from `twinport port` with StepFun step-5 and has zero hand edits. The [pair evidence index](docs/evidence/pairs/README.md) lists every attempt, its verdict, tokens and cost.

| Language pair | Status | Units at parity / units run | Evidence |
|---|---|---|---|
| TypeScript to Go | verified | 4<!--@live-pairs-ts-go-parity-->/4<!--@live-pairs-ts-go-attempted--> | [date-fns isValid](docs/evidence/pairs/ts-go/isValid/README.md) |
| Python to Go | verified | 3<!--@live-pairs-py-go-parity-->/3<!--@live-pairs-py-go-attempted--> | [inflection ordinal](docs/evidence/pairs/py-go/ordinal/README.md) |
| JavaScript to TypeScript | verified | 3<!--@live-pairs-js-ts-parity-->/3<!--@live-pairs-js-ts-attempted--> | [escapeHtml](docs/evidence/pairs/js-ts/escapeHtml/README.md) |
| Python to TypeScript | verified | 3<!--@live-pairs-py-ts-parity-->/4<!--@live-pairs-py-ts-attempted--> | [inflection ordinal (failed)](docs/evidence/pairs/py-ts/ordinal/README.md) |

### A port that passed its own tests

The legacy agent's Go port of `isValid` built and passed 5<!--@gif-run-mxendsfx-d594f5-tests-passed-->/5<!--@gif-run-mxendsfx-d594f5-tests-total--> of the Go tests it wrote. Twinport replayed 118<!--@legacy-port-caught-replayed--> cases against it and found 10<!--@legacy-port-caught-divergences--> divergences, so the gate blocked it. Every divergence is a float timestamp beyond the JavaScript date range: the original returns `false` and the port returns `true` ([evidence](docs/evidence/pairs/ts-go/isValid/legacy-port-caught/README.md)).

### Benchmark

Codex 0.172.0 ran each of the 12<!--@benchmark.toolkit.total.n--> held-out tasks of [bench/task-set.json](bench/task-set.json) twice, once alone and once with Twinport installed. Both arms used gpt-6.2-sol at high reasoning effort with the same prompt and time limit. The scorer then built each final port and replayed held-out cases that neither run saw. Each task got one run per arm, so N is 12<!--@benchmark.toolkit.total.n--> runs per arm. Every final port built in both arms (12<!--@benchmark.toolkit.total.compile-count-->/12<!--@benchmark.toolkit.total.compile-n--> and 12<!--@benchmark.baseline.total.compile-count-->/12<!--@benchmark.baseline.total.compile-n-->). The table below gives the totals of both arms; with one run per task, every per-task difference is a single observation. The runs belong to Iteration 1<!--@benchmark.both.total.iteration--> at Twinport commit `40cca41` and were scored with `twinport-scorer/2`; later Twinport changes are not measured. [benchmark-table.md](docs/evidence/bench/benchmark-table.md) has every metric of both arms with its caption, and [docs/evidence/bench/](docs/evidence/bench/README.md) has the run records, redacted transcripts and held-out traces.

| Metric | Codex with Twinport | Codex alone |
|---|---|---|
| Runs at parity | 7<!--@benchmark.toolkit.total.parity-count-->/12<!--@benchmark.toolkit.total.parity-n--> (0.58<!--@benchmark.toolkit.total.parity-rate-->) | 4<!--@benchmark.baseline.total.parity-count-->/12<!--@benchmark.baseline.total.parity-n--> (0.33<!--@benchmark.baseline.total.parity-rate-->) |
| Held-out cases the final port still gets wrong (lower is better) | 610<!--@benchmark.toolkit.total.escaped-divergences--> | 1191<!--@benchmark.baseline.total.escaped-divergences--> |

### TypeScript to Go

#### With SIE against without SIE

These live LLM runs used the original `migration-agent` on date-fns. [docs/evidence/ab-table.md](docs/evidence/ab-table.md) holds the same rows, generated by `npm run ab-table`. Group 2 is the comparable one: both arms used StepFun step-5.

N is the number of live runs each row summarises. With N below 5, every row is a single observation. A failed row got a provider error or no Go code, and its empty cells are not zeros. Verify time is the wall time of `go build` plus `go test` for the final attempt. The without-SIE arm makes 0 SIE calls.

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

- **Twinport makes a benchmark run more expensive.** Over 12<!--@benchmark.toolkit.total.n--> runs per arm, Codex with Twinport used 43,653,309<!--@benchmark.toolkit.total.input-tokens--> input tokens against 18,509,274<!--@benchmark.baseline.total.input-tokens--> and 170,176<!--@benchmark.toolkit.total.output-tokens--> output tokens against 130,117<!--@benchmark.baseline.total.output-tokens-->. Its estimated cost was $8.0512<!--@benchmark.toolkit.total.cost-usd--> against $4.4865<!--@benchmark.baseline.total.cost-usd-->, and its wall time 7862<!--@benchmark.toolkit.total.wall-seconds--> s against 5844<!--@benchmark.baseline.total.wall-seconds--> s.
- **The benchmark is small.** It has one run per task per arm. No task has a ported source-test suite, so the tests column is 0<!--@benchmark.toolkit.total.tests-passed-->/0<!--@benchmark.toolkit.total.tests-total-->. The toolkit arm's Divergences caught is 0<!--@benchmark.toolkit.total.divergences-caught-->. The provider returned no model name or cost, so cost is estimated from tokens. Scorer version 1 could not call a Go port with a variadic options parameter, so every run of both arms was scored again with version 2 from its kept final port; no agent run was repeated.
- **One unit failed.** Python to TypeScript `ordinal` has an `int` parameter whose Edge_Set values fall outside the TypeScript `number` range, so it cannot reach parity on that pair ([run](docs/evidence/pairs/py-ts/ordinal/README.md)).
- **Python ports ran without SIE.** SIE extract returned HTTP 500 on `inflection/__init__.py`, so every Python run used "no SIE" ([pair index](docs/evidence/pairs/README.md)).
- **The SIE classifier does not separate difficulty on this code.** The classify job over all 248<!--@demo-run-mxelt85a-03dabe-classify-entries--> date-fns functions labelled every function but one "medium" ([results.jsonl](sie-jobs/classify-253/results.jsonl)). Case 3 therefore comes from a labelled heuristic.
- **Failed A/B rows stay in the table.** Both Fireworks `format` arms stopped at the 65,536<!--@ab-format-with-sie-run-mxe8vvpm-516290-output-tokens--> output-token limit, and step-5 run `run-mxehl0in-76fed5` returned no Go content.
- **The Fireworks rows are not comparable.** The `auto` router answered the two `isValid` arms with different models.
- **A/B token counts cover the final LLM call only.** Repair calls are not added in.
- **The `format` test suites differ per run.** The model writes its own Go tests, so totals range from 68<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-total--> to 168<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-total-->.
- **Case 2 failed in live LLM run `run-mxelt85a-03dabe`.** The run report lists the remaining test failures.

### Roadmap

- **Planned** Concurrency parity would check concurrent units. Twinport currently refuses units with a concurrency Nondeterminism_Signal through the Refuse_Path.
- **Planned** Shadow-mode traffic replay would compare a port against mirrored production inputs.
- **Planned** Drift detection after release would identify new differences between the source and deployed port.
- **Planned** I/O and database side-effect recording would compare external writes made by the port.
- **P1 attempted** Public-benchmark runs on RepoTransBench did not start because P0 verification was incomplete at the benchmark deadline.
- **Planned** Requirement 12, Python to C# and Python to Rust, remains deferred until P0 verification; Rust also needs approval to install rustup.
- **Planned** Requirement 34, batch whole-module migration would check units in dependency order.
- **Planned** Requirement 35, a read-only local dashboard would show run verdicts and divergences.
- **Planned** Requirement 36, argument mutation capture would compare the post-call state of mutable inputs.
- **Planned** Requirement 30, the full demo video awaits the scored comparison and owner playback review.

## Compared with other tools

The closest open-source project is [go-anything](https://github.com/boracomet/go-anything), which also moves code to Go and checks the port against the original (source: [go-anything README](https://github.com/boracomet/go-anything), read 08/12/2026). It does more than Twinport in three areas:

- **Libraries ported.** Its README lists seven real-world ports, among them Prettier 3.10.1 with 59/59 real files matching byte for byte at 4.6% fallback, and ESLint 10.15.0 with 11,149/11,149 identical runs and 3.4% fallback (source: [go-anything README, Real-world ports](https://github.com/boracomet/go-anything#real-world-ports), read 08/12/2026).
- **Whole-app replay.** Its `app replay` checks every recorded case of a whole app while fallbacks are removed (source: [go-anything README](https://github.com/boracomet/go-anything), read 08/12/2026). Twinport gates one unit at a time.
- **Scale of fuzzing.** Its `fuzz` command runs fresh seeds against ports of whole libraries (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026).

[OpenRewrite](https://docs.openrewrite.org/) runs refactoring recipes on Lossless Semantic Trees, with Java as its original focus, and [Codemod](https://docs.codemod.com/introduction) runs large code maintenance work such as framework upgrades (sources: [docs.openrewrite.org](https://docs.openrewrite.org/), [docs.codemod.com](https://docs.codemod.com/introduction), read 08/12/2026). Neither page describes a behaviour check against the original program.

Twinport carries four controls that the go-anything, OpenRewrite and Codemod pages above do not describe (same sources, read 08/12/2026):

- **Four language pairs behind one gate.** TypeScript to Go, Python to Go, JavaScript to TypeScript and Python to TypeScript share one record, replay, fuzz and gate engine. Evidence: [Language pairs](#language-pairs) and the offline parity tests in `tests/pairs/`.
- **A refuse path before porting.** A unit with a nondeterminism signal is refused before any LLM call, and no file is written. go-anything refuses later in its loop: `enable` refuses while a recorded case differs (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026). Evidence: test "ambiguous function is refused and writes zero files" in [tests/run.test.ts](tests/run.test.ts).
- **A guard with an approval gate.** Writes outside the sandbox output directory are denied, and writes inside it wait for `--approve`. Evidence: [tests/guard.test.ts](tests/guard.test.ts) and the denied `git push` under `G-DENY-3` in [this audit log](docs/evidence/run-mxelt85a-03dabe/audit.jsonl).
- **A SHA-256 audit chain.** Each audit line stores the hash of the previous line plus its own event, so an edited line breaks the chain and `twinport audit verify` names it. go-anything keeps a `go/audit.jsonl` log, and its docs do not describe hashing its lines (source: [go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026). Evidence: [tests/audit.test.ts](tests/audit.test.ts).

## Models and providers

SIE is called through one client, `src/sie/client.ts`. Endpoint shapes are in [docs/sie-api-notes.md](docs/sie-api-notes.md). The audit logs in `docs/evidence/` record the model id of every SIE call.

| SIE capability | Model | Where it is called | Recorded in |
|---|---|---|---|
| rerank | `Qwen/Qwen3-Reranker-4B` | `twinport port` (`src/engine/port.ts`) and the legacy with-SIE arm (`src/researcher.ts`) | TypeScript-to-Go and JavaScript-to-TypeScript port runs, every with-SIE A/B run |
| extract | `fastino/gliner2-large-v1` | the same two places | the same runs; it returned HTTP 500 on the Python source |
| retrieve | `BAAI/bge-m3` | the legacy with-SIE arm only (`src/researcher.ts`) | every with-SIE A/B run |
| classify | `knowledgator/gliclass-instruct-large-v1.0` | `migration-agent classify` (`src/sie/classify-job.ts`) | the stored job in `sie-jobs/classify-253/` |
| guard check | `Qwen/Qwen3Guard-Gen-4B` | defined in the client; no recorded run calls it | none (0 calls in every A/B row) |

| LLM provider | Model | Role |
|---|---|---|
| StepFun Step Plan (`STEPFUN_API_KEY`) | `step-5`, pinned | every Twinport port, A/B group 2 and the demo run |
| Fireworks Nexus (`FIREWORKS_API_KEY`) | `auto` router | A/B group 1, not comparable |
| Mock LLM (`--mock-llm`, legacy CLI) | fixtures for `isValid` and `format` | offline rehearsal only; no result published here |

Without `SIE_API_KEY`, `twinport port` runs with local context only and labels the run "no SIE" in its report, cost ledger and audit log.

## Security

Twinport runs locally with your permissions. The guard checks writes and commands before the engine acts.

- Writes outside the sandbox output directory are denied. Writes inside it wait for `--approve`.
- `git push` is denied, and a push or pull request to an upstream source repository is denied.
- Network calls go to the configured SIE and LLM hosts only. Reading `.env` and other secret files is denied.
- Keys come from the environment or a gitignored `.env`. Logs, traces and reports are redacted, and `npm run secret-scan` checks the tree and the git history.

Every rule by id, and how to report a vulnerability privately, are in [SECURITY.md](SECURITY.md).

## Development

```bash
npm ci
npm run typecheck
npm test                 # vitest
npm run build
npm run build:scripts
npm run checks           # typecheck, tests, secret scan, README check, evidence check, catalog check
```

The suite has 1532 passing tests. Twinport has 37<!--@homepage-catalog-skills--> Skills and 6<!--@homepage-catalog-subagents--> Subagents in its generated Catalog. The parity engine, language adapters, MCP server and legacy CLI live under `src/`. The Catalog, evidence and README tooling live under `scripts/`; `node dist-scripts/scripts/readme-figures.js` redraws the two README figures from evidence. The rules for a change, including the honesty rules for published numbers, are in [CONTRIBUTING.md](CONTRIBUTING.md).

## Infer-a-thon

Solo entry by Ung Quan Hy (Huynh Dieu Thanh) for the [Infer-a-thon](https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked), Agentic Engineering track, built on Superlinked SIE. The submission deadline is 9 Dec 2026. The state of every submission asset is in [docs/submission-checklist.md](docs/submission-checklist.md). The original submission homepage is at [verifiable-migration-agent.pages.dev](https://verifiable-migration-agent.pages.dev/), and the pitch deck is [docs/pitch-deck.pdf](docs/pitch-deck.pdf).

## Contributing

Contributions and issues are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) and the [Code of Conduct](CODE_OF_CONDUCT.md).

## Trademarks

date-fns, Superlinked, StepFun, Fireworks, DeepSeek, GLM, Qwen, Go, Claude Code, Codex and Cursor are names of their owners and appear here only to describe what Twinport uses or supports. This project is not affiliated with or endorsed by any of them.

## License

MIT. See [LICENSE](LICENSE).
