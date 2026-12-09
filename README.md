<div align="center">

<img src="docs/assets/readme/logo.png" alt="Twinport logo: a pink and purple pixel mark on a dark rounded tile" width="200">

# Twinport: port the code, prove the port

**Let your coding agent move code to another language, and block the port until it gives the same answers.**

Twinport records what a function returns, throws and prints, lets your agent write the port,<br />then replays and fuzzes those cases against it and blocks any port that answers differently.

[![GitHub stars](https://img.shields.io/github/stars/ducvuathuduc/inferathon-migration-agent?style=flat-square&logo=github)](https://github.com/ducvuathuduc/inferathon-migration-agent)
[![npm version](https://img.shields.io/npm/v/twinport?style=flat-square&label=npm)](#get-started)
[![MIT license](https://img.shields.io/badge/license-MIT-bb9cff?style=flat-square)](LICENSE)
[![Tests](https://img.shields.io/badge/tests-1530%20passing-2E7D32?style=flat-square)](CONTRIBUTING.md)

<a href="https://preview.twinport.pages.dev/docs/getting-started/"><img alt="Get started" src="https://img.shields.io/badge/Get%20started-ff80d9?style=for-the-badge" height="40"></a> <a href="https://preview.twinport.pages.dev/"><img alt="Docs" src="https://img.shields.io/badge/Docs-bb9cff?style=for-the-badge" height="40"></a> <a href="https://preview.twinport.pages.dev/docs/benchmark/"><img alt="Benchmark" src="https://img.shields.io/badge/Benchmark-16151c?style=for-the-badge" height="40"></a>

<br />

<img src="docs/assets/readme/hero.png" alt="Two windows on a pink and blue background. Left, a coding agent asked to port date-fns isValid to Go answers that Twinport blocked the port: it passes 5 of 5 of its own Go tests, but 10 of 118 replayed cases differ, and for 1e21 the TypeScript original returns false while the Go port returns true. Right, the twinport gate output: verdict failed, 10 divergences, exit code 1." width="1000" />

<sub>Twinport checking a Go port of date-fns <code>isValid</code> for an agent. The gate output is from run <code>cli-20261209-013720-5ba510</code>.</sub>

</div>

## What Twinport does

Need a function in Go or TypeScript that behaves exactly like the one you have? Ask your coding agent to port it with Twinport. Twinport first runs the original on the inputs from its tests and on generated edge cases, and records every answer. When the agent has written the port, Twinport replays each recorded case against it, fuzzes both versions with fresh inputs, and lets the port land only when every answer matches.

Twinport plugs into Claude Code, Codex and Cursor with 37<!--@homepage-catalog-skills--> Skills, 6<!--@homepage-catalog-subagents--> Subagents and an MCP server with 9<!--@mcp-tools-count--> tools, and the same steps run from your terminal. Recording, replay and fuzzing run on your computer. Each run leaves a parity report that names every case where the port answered differently, and an audit log you can verify.

## Get started

With [Node.js](https://nodejs.org/) 20 or later, install the command-line tool:

```bash
npm install -g twinport
```

You also need the toolchain of each language you port: Go 1.23 or later for Go, and Python for Python sources. Set `STEPFUN_API_KEY` so Twinport can ask StepFun step-5 for the port, and `SIE_API_KEY` if you want Superlinked SIE to add code context.

From the root of the project you want to port, list the language pairs, pick a unit, then port and check it:

```bash
npx twinport pairs
npx twinport plan --pair "typescript->go" --repo .
npx twinport port --pair "typescript->go" --unit isValid --port-dir port --approve
```

`twinport port` asks the LLM for the port and then runs the gate. For a port you already have, `twinport gate` runs the same checks and exits 0 only at verdict "parity". Every flag is in `twinport <command> --help`.

To use Twinport from your agent, add the plugin or the MCP server. Replace `<repo>` with the path to a clone of this repository:

```bash
claude plugin marketplace add "<repo>" && claude plugin install twinport@twinport
codex plugin marketplace add "<repo>" && codex plugin add twinport@twinport
claude mcp add twinport -- twinport-mcp
```

For Cursor, merge the `twinport` server entry into `.cursor/mcp.json`. The [install guide](https://preview.twinport.pages.dev/docs/install/) has the steps for each agent and links the recorded install transcripts.

## Showcases

Each example started with one request to an agent or one `twinport` command. Read the case study to see the trace, the parity report and the audit log behind it.

### date-fns isValid: catch a Go port that passed its own tests

<a href="docs/evidence/pairs/ts-go/isValid/legacy-port-caught/README.md"><img src="docs/assets/readme/caught.png" alt="Left, go test output for a Go port of isValid: 5 of 5 of its own tests pass. Right, the Twinport gate on the same port: 118 cases replayed, 10 divergences, each a large float where the original returns false and the port returns true." width="800" /></a>

A Go port passed 5<!--@gif-run-mxendsfx-d594f5-tests-passed-->/5<!--@gif-run-mxendsfx-d594f5-tests-total--> of the Go tests written with it. Twinport replayed 118<!--@legacy-port-caught-replayed--> cases and blocked it over 10<!--@legacy-port-caught-divergences--> wrong answers, such as `1e21`, a timestamp outside the JavaScript date range. [Read the case study](docs/evidence/pairs/ts-go/isValid/legacy-port-caught/README.md)

### date-fns isValid: port it again and reach parity

<a href="docs/evidence/pairs/ts-go/isValid/README.md"><img src="docs/assets/readme/isvalid-parity.png" alt="Left, the agent reports that StepFun step-5 wrote the Go port in one LLM call and Twinport found 0 divergences in 126 cases; the port checks that a timestamp is within 8640000000000000. Right, the gate output: verdict parity, 126 case runs replayed with zero divergences." width="800" /></a>

StepFun step-5 wrote a new Go port in one LLM call. This one rejects out-of-range timestamps like the original, and Twinport replayed 126 cases with 0 divergences. [Read the case study](docs/evidence/pairs/ts-go/isValid/README.md)

### inflection dasherize: port Python to Go

<a href="docs/evidence/pairs/py-go/dasherize/README.md"><img src="docs/assets/readme/py-go-dasherize.png" alt="Left, the agent reports 106 cases replayed with 0 divergences for the Go port of dasherize. Right, the generated Go code and recorded inputs such as an empty string, an emoji, Hebrew text and a 10,000 character string." width="800" /></a>

Port `dasherize` from the Python inflection library to Go. The first attempt matched the original on all 106 cases, including emoji, Hebrew text and a 10,000-character string. [Read the case study](docs/evidence/pairs/py-go/dasherize/README.md)

### escape-html escapeHtml: port JavaScript to TypeScript

<a href="docs/evidence/pairs/js-ts/escapeHtml/README.md"><img src="docs/assets/readme/js-ts-escapehtml.png" alt="Left, the agent reports 135 cases replayed with 0 divergences for the TypeScript port of escapeHtml. Right, the generated switch statement and recorded inputs with quotes, each turned into &quot;." width="800" /></a>

Port `escapeHtml` to TypeScript and replay 135 cases, 29 of them taken from the library's own tests, with 0 divergences. [Read the case study](docs/evidence/pairs/js-ts/escapeHtml/README.md)

### inflection humanize: port Python to TypeScript

<a href="docs/evidence/pairs/py-ts/humanize/README.md"><img src="docs/assets/readme/py-ts-humanize.png" alt="Left, the agent reports 106 cases replayed with 0 divergences for the TypeScript port of humanize. Right, the generated TypeScript function and recorded inputs with the original answers." width="800" /></a>

Port `humanize` from inflection to TypeScript. The first attempt matched the original on all 106 cases. [Read the case study](docs/evidence/pairs/py-ts/humanize/README.md)

### Benchmark: Codex with and without Twinport

<a href="docs/evidence/bench/benchmark-table.md"><img src="docs/assets/readme/benchmark.png" alt="Bar chart for 12 held-out tasks. Codex with Twinport reached parity on 7 of 12 runs, Codex alone on 4 of 12. The final ports still got 610 held-out cases wrong with Twinport and 1191 without." width="800" /></a>

Codex ran 12<!--@benchmark.toolkit.total.n--> held-out porting tasks once alone and once with Twinport. With Twinport it reached parity on 7<!--@benchmark.toolkit.total.parity-count--> runs against 4<!--@benchmark.baseline.total.parity-count-->, and its final ports got 610<!--@benchmark.toolkit.total.escaped-divergences--> held-out cases wrong against 1191<!--@benchmark.baseline.total.escaped-divergences-->. [Read the case study](docs/evidence/bench/benchmark-table.md)

The second `isValid` port and the `dasherize`, `escapeHtml` and `humanize` ports came from `twinport port` with zero hand edits. The [pair evidence index](docs/evidence/pairs/README.md) lists every attempt with its verdict, tokens and cost.

## How Twinport works

1. **Twinport records** the original function. It runs the inputs from the function's tests and a set of generated edge cases, and saves each return value, error and printed output to a trace file.
2. **Your agent writes the port**, or `twinport port` asks StepFun step-5 for it. With an SIE key, Superlinked SIE ranks the related source with `Qwen/Qwen3-Reranker-4B` and extracts entities from it with `fastino/gliner2-large-v1` to give the model context.
3. **Twinport replays and fuzzes** the port. Every recorded case runs against it, then both versions get new seeded inputs, and each difference is shrunk to a small input.
4. **The gate decides.** The port lands only at verdict "parity". Otherwise the parity report lists each differing case with both answers, and the command fails.

A local guard checks every action first: writes need `--approve`, and `git push` is denied. A unit that reads the clock or other changing state is refused before any LLM call. Each step goes into an append-only audit log with a SHA-256 hash chain, and `twinport audit verify` checks it.

## What you can port

Twinport checks single-process, deterministic functions in four language pairs. Live ports with StepFun step-5 reached parity for 13<!--@live-pairs-total-parity--> of 14<!--@live-pairs-total-attempted--> units across these pairs.

| Language pair | Example | Units at parity |
|---|---|---|
| TypeScript to Go | [date-fns `isValid`](docs/evidence/pairs/ts-go/isValid/README.md) | 4<!--@live-pairs-ts-go-parity-->/4<!--@live-pairs-ts-go-attempted--> |
| Python to Go | [inflection `dasherize`](docs/evidence/pairs/py-go/dasherize/README.md) | 3<!--@live-pairs-py-go-parity-->/3<!--@live-pairs-py-go-attempted--> |
| JavaScript to TypeScript | [escape-html `escapeHtml`](docs/evidence/pairs/js-ts/escapeHtml/README.md) | 3<!--@live-pairs-js-ts-parity-->/3<!--@live-pairs-js-ts-attempted--> |
| Python to TypeScript | [inflection `humanize`](docs/evidence/pairs/py-ts/humanize/README.md) | 3<!--@live-pairs-py-ts-parity-->/4<!--@live-pairs-py-ts-attempted--> |

Twinport works with Claude Code, Codex and Cursor, and with any other agent that can start a local MCP server over stdio. See [language pairs](https://preview.twinport.pages.dev/docs/language-pairs/) for the type and error maps of each pair.

## Also in the box

- **A command-line tool.** `twinport record`, `port`, `gate` and `audit verify` run each step on its own. See [getting started](https://preview.twinport.pages.dev/docs/getting-started/).
- **An MCP server.** `twinport-mcp` gives any MCP client the same steps as tools ([tool list](docs/evidence/mcp/tools-list-2026-12-09.json)).
- **Plugins for Claude Code, Codex and Cursor.** The Skills and Subagents walk an agent through recording, porting and gating. See the [catalog](https://preview.twinport.pages.dev/docs/catalog/).
- **A benchmark harness.** It runs an agent on a [task set](bench/task-set.json) with and without Twinport and scores the final ports on held-out cases. See the [benchmark](https://preview.twinport.pages.dev/docs/benchmark/).

## Questions

Wondering which functions Twinport can check, what leaves your computer, or why a port was blocked? The [parity engine](https://preview.twinport.pages.dev/docs/parity-engine/) and [safety](https://preview.twinport.pages.dev/docs/safety/) pages have the answers. Twinport sends the unit's source only to the LLM provider you set, and to SIE when `SIE_API_KEY` is set. Anything else is welcome in [GitHub issues](https://github.com/ducvuathuduc/inferathon-migration-agent/issues).

## Documentation

Start with the website's [getting started guide](https://preview.twinport.pages.dev/docs/getting-started/). For exact options and results:

- [Install](https://preview.twinport.pages.dev/docs/install/): the CLI, the MCP server and the plugin for each agent.
- [Language pairs](https://preview.twinport.pages.dev/docs/language-pairs/): type maps, error maps and the live ports of each pair.
- [Parity engine](https://preview.twinport.pages.dev/docs/parity-engine/): recording, replay, fuzzing and the parity report.
- [Safety](https://preview.twinport.pages.dev/docs/safety/): the guard rules, the refusal path and the audit log.
- [Benchmark](https://preview.twinport.pages.dev/docs/benchmark/) and [catalog](https://preview.twinport.pages.dev/docs/catalog/): the full benchmark table, and every Skill and Subagent.

Report vulnerabilities through [SECURITY.md](SECURITY.md).

## Community

- **[GitHub issues](https://github.com/ducvuathuduc/inferathon-migration-agent/issues)**: report a bug, or ask for a language pair.
- **[Pull requests](https://github.com/ducvuathuduc/inferathon-migration-agent/pulls)**: share a port you checked with Twinport, with its parity report.

## Contributing

We'd love your help with Twinport. [Open an issue](https://github.com/ducvuathuduc/inferathon-migration-agent/issues) to report a bug or suggest a pair, or [send a pull request](https://github.com/ducvuathuduc/inferathon-migration-agent/pulls) to improve the code or the docs. See [CONTRIBUTING.md](CONTRIBUTING.md) for the rules on published numbers and the [Code of Conduct](CODE_OF_CONDUCT.md).

```bash
npm ci
npm run build && npm run build:scripts
npm run checks           # typecheck, tests, secret scan, README, evidence and catalog checks
```

`node dist-scripts/scripts/readme-figures.js` redraws the images in this README from the evidence files.

## License

[MIT](LICENSE)

date-fns, escape-html, inflection, Superlinked, StepFun, Qwen, Go, Claude Code, Codex and Cursor are names of their owners and appear here only to describe what Twinport uses or supports. This project is not affiliated with or endorsed by any of them.
