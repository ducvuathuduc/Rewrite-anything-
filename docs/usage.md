# Usage

Every command runs from the repository root after `npm ci` and `npm run build`. The CLI is `node dist/cli.js <command> [flags]`.

## Commands

| Command | What it does |
|---|---|
| `plan` | Builds an AST dependency graph of date-fns `pkgs/core/src` into `plan.json` and prepares the SIE classification job files in `sie-jobs/classify-253/`. |
| `classify` | Runs the SIE classification job over every function in the plan. Needs `SIE_API_KEY`. The classifier does not separate difficulty on this code, so `plan.json` is not overwritten from its output. |
| `migrate <fn>` | Runs the full loop for one function: context, generate, guarded write, verify, and up to three repairs. |
| `verify <fn>` | Runs `go build` and `go test` on the Go code already in the sandbox for one function. |
| `ab <fn>` | Runs the with-SIE arm and the without-SIE arm for one function with the same model, template, temperature and token limit, and prints the comparison. |
| `demo` | Runs the scripted demo: Case 1 `isValid`, Case 2 `format`, Case 3 (picked and refused), and a blocked `git push`. |
| `report <run-id>` | Prints the report of a run. |

## Flags

| Flag | Effect |
|---|---|
| `--approve` | Approves file writes inside the sandbox. Without it, every write waits and nothing is written. |
| `--dry-run` | Plans the run and writes nothing. |
| `--arm with-sie\|without-sie` | Picks the context arm for `migrate`. The default is `with-sie`. |
| `--stepfun-llm` | Uses the StepFun Step Plan with model `step-5`, unless `--model` or `STEPFUN_MODEL` says otherwise. Needs `STEPFUN_API_KEY`. |
| `--fireworks-llm` | Uses the Fireworks Nexus router with model `auto`. Needs `FIREWORKS_API_KEY`. The router can answer two calls with different models. |
| `--model <id>` | Sets the provider model id. A model the provider rejects stops the run with exit code 1 and no Go file. |
| `--mock-llm` | Uses the offline fixtures for `isValid` and `format`. Results are labelled "mock LLM" and say nothing about model quality. |
| `--local-context` | Replaces SIE context with a labelled local scaffold built from the AST. |
| `--difficulty trivial\|medium\|hard\|ambiguous` | Sets the difficulty for `migrate` and `ab`, or the Case 3 pick for `demo`. The run records it as an operator override, never as an SIE result. |
| `--plan <path>` | Uses a different `plan.json`. |

## Examples

Live A/B for one function, with `SIE_API_KEY` and `STEPFUN_API_KEY` set:

```bash
node dist/cli.js ab isValid --stepfun-llm --approve --difficulty trivial
node dist/cli.js ab format --stepfun-llm --approve --difficulty hard
```

Offline rehearsal with no keys:

```bash
node dist/cli.js migrate isValid --mock-llm --approve --arm without-sie --difficulty trivial
node dist/cli.js demo --mock-llm --approve --local-context
```

## Where the output goes

Each run gets a directory `runs/<run-id>/` (gitignored) with three files:

- `report.md`: the human-readable run report, including the compile result, the Go tests passed of total, and every TypeScript case the Go suite does not mirror.
- `results.json`: the same data in machine-readable form, including the model, template, temperature and token limit.
- `audit.jsonl`: one line per event (LLM call, SIE call, guard decision, write, verdict). Each line's SHA-256 hash chains to the line before it, so `npm run evidence-check` can find the first changed line.

To publish a run, mirror it into `docs/evidence/` with `npm run evidence-add -- <run-id>`. The script runs the secret scan on the copy before it prints any `git add` line.

## Keys

The agent reads `SIE_API_KEY`, `STEPFUN_API_KEY`, `FIREWORKS_API_KEY` and `LEBREL_API_KEY` from the environment, or from a local `.env` file that git ignores. `.env.example` lists every variable the code reads, with empty key values.
