# Contributing

This project ports TypeScript functions from date-fns to Go, one function at a time, and checks each port with `go build` and `go test`. Contributions are welcome. Everyone who takes part follows the [Code of Conduct](CODE_OF_CONDUCT.md). Report security problems privately as described in [SECURITY.md](SECURITY.md), not in a public issue.

## Prerequisites

- Node.js 20 or later, with npm.
- Git.
- Go 1.23 or later. The test suite compiles and runs generated Go code, and so do `migrate`, `verify`, `ab` and `demo`. The agent uses the `GO_BIN` environment variable if set, then `~/.local/go/bin/go` if it exists, then `go` on `PATH`.
- A checkout of date-fns at the pinned commit in `vendor/date-fns`. The directory is gitignored, so a fresh clone does not have it. Create it from the repository root:

```sh
git clone https://github.com/date-fns/date-fns.git vendor/date-fns
git -C vendor/date-fns checkout a9739fb3e5384a810e90d7376446f6d84ecc5029
```

Treat `vendor/date-fns` as read-only. The agent reads its sources and never writes to it.

Without Go and `vendor/date-fns`, `npm ci`, `npm run typecheck` and `npm run build` still work. `npm test` then reports failures in the tests that compile Go or read the date-fns sources. Install both before you report a test failure.

The tests assume POSIX paths, as on Linux, macOS or WSL. On native Windows, several test files build fixture paths from `URL.pathname`, which produces an invalid drive path (`C:\C:\...`), so those tests fail even with every prerequisite installed. Use WSL on Windows until that is fixed.

## Set up and check your change

Run these from the repository root:

```sh
npm ci
npm run typecheck
npm run build
npm test
```

Before you open a pull request, run the full check set:

```sh
npm run checks
```

`npm run checks` runs the typecheck, compiles the scripts in `scripts/`, runs the tests with a JSON report, then runs the secret scan, the README check and the evidence check. Each step must exit 0. The README check follows external links, so it needs network access.

No command here needs an API key. Live runs need `SIE_API_KEY` and `FIREWORKS_API_KEY` (or `LEBREL_API_KEY`). Set them in your shell or in a local `.env` file, which git ignores. `.env.example` lists every variable name the agent reads. Never put a key value in a tracked file, a commit message, an issue or a log you paste.

## Scan for secrets before you commit

Run the secret scan on your staged files and the git history before every commit:

```sh
npm run build:scripts
npm run secret-scan
```

With no options, the scan covers the staged files, every commit reachable from local branches, remote-tracking branches and tags, and the tracked working tree. It exits 0 when it finds nothing, 1 when it finds a match, and 2 when it could not finish. It prints the path and line number of each match, never the matched value. If it reports a match, remove the value and leave that file out of the commit until the scan exits 0.

The repository ships a pre-commit hook in `.githooks/` that runs the same scan on staged files and history and refuses the commit on any non-zero result. Enable it once per clone:

```sh
git config core.hooksPath .githooks
```

## Honesty rules

Results in this repository are only worth something if they are true. Every change follows these rules:

1. Every published number cites a run id or an Evidence_Index entry.
2. Every number from a Mock_Fixture run (`--mock-llm`) carries the label "mock LLM".
3. Failed or lower-scoring rows stay in the AB table and the batch table unchanged. Do not remove or rewrite a row because it looks bad.
4. Generated Go output is never hand-edited. Fixes go through the Analyst and the repair loop only: change the prompt, the context or the agent code, then rerun the migration.

A pull request that breaks one of these rules will not be merged, even if its tests pass.

## Pull requests

- Work on a feature branch, not on `master`.
- Keep one change per pull request.
- Say which commands you ran and their exit codes. If a result changed, name the run id that produced the new number.
