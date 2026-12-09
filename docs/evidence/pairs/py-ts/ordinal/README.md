# `inflection/__init__.py#ordinal`, python->typescript

- Repository: https://github.com/jpvanhal/inflection at commit `1d1699df2a988bc3038326d1663ee2510df33a69`, licence MIT (SPDX; `LICENSE` at that commit).
- Checkout: `git init` + `git fetch --depth 1 https://github.com/jpvanhal/inflection 1d1699df2a988bc3038326d1663ee2510df33a69` (no credentials) into `<home>\AppData\Local\twinport-bench\public-cache\inflection`, outside this repository.
- Final verdict: **failed** (`attempt-2/`, run `cli-20261209-025516-5c1e8c`: the target build exited with code 2).
- Port attempts: 3.

## Command

Run from the repository root with the keys of the ignored `.env` loaded into the process environment (values not printed or copied) and `GO_BIN` set to the Go binary. SIE_API_KEY was removed from the process environment for these runs, so each run is labelled "no SIE" (Requirement 10.10). Reason: with SIE, SIE extract returned HTTP 500 for this source file and stopped the run before any LLM call; see docs/evidence/pairs/py-go/ordinal/README.md and docs/evidence/pairs/py-go/ordinalize/README.md. The destination port directory was empty for every attempt.

```
node dist/toolkit-cli.js port --pair "python->typescript" --unit "inflection/__init__.py#ordinal" --repo "<home>\AppData\Local\twinport-bench\public-cache\inflection" --budget 100 --approve --port-dir docs/evidence/pairs/py-ts/ordinal/port --runs-dir runs
```

Retries rerun the same command with no feedback and no edits.

## Attempts

| Attempt | Run | Context | Model | Input tokens | Output tokens | Cases (real / generated) | Replayed | Divergences | Verdict | Estimated cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `attempt-1/` | `cli-20261209-025401-6e74b9` | no SIE | `step-5` | 6408 | 350 | 0 / 106 | 106 | 4 | failed (4 Divergences) | 0.007353 |
| `attempt-2/` | `cli-20261209-025516-5c1e8c` | no SIE | `step-5` | 6408 | 459 | 0 / 106 | 0 | 0 | failed (the target build exited with code 2) | 0.007647 |
| `attempt-3-stopped/` | `cli-20261209-025607-c0bca2` | no SIE | - | - | - | - | - | - | no verdict (run stopped by the operator before it finished) | - |

Totals over the attempts above, from their `cost-ledger.json` files: 12816 input tokens, 809 output tokens, estimated cost 0.015000 USD.

Toolchains (from `tool_call` events): python `Python 3.15.2`, node `v22.23.5`, tsc `Version 5.9.3`.

Each attempt directory holds the run's Audit_Log (`audit.jsonl`; `llm_call` names the model), Cost_Ledger (`cost-ledger.json` summary, `cost.jsonl` entries), Trace_File (`*.trace`), Parity_Report (`*.parity.json`, `*.parity.md`) and the generated port (`port/`); attempts at parity also hold the Patch_Artifact (`changes.patch`) and the pull-request body (`pr-body.md`).

## Why this Unit cannot reach parity on this pair

The `int` parameter gets Edge_Set values outside the Type_Map range of the TypeScript `number/bigint` row (`-9007199254740991` to `9007199254740991`): `-9223372036854775808`, `9223372036854775807`, `9007199254740992` and `9007199254740993`. The Fuzzer records each as "unrepresentable" without sending it, and Requirement 7.8 counts each as a Divergence, so attempt 1 failed with exactly these 4 Divergences whatever the port does. Attempt 2 failed the target build (`tsc` exit code 2: `inflection/__init__.ts(20,29): error TS2339: Property 'trim' does not exist on type 'never'.`). Attempt 3 was stopped at start by the operator, because a third port could not change the 4 unrepresentable Divergences; it has no verdict. The Python to TypeScript evidence uses Units with `str` parameters instead.

## Edits to the copies

Trace_Files, Parity_Reports, Cost_Ledgers, patches, pull-request bodies and ported files are byte-for-byte copies from the run directories. In each `audit.jsonl` the absolute worktree path is replaced with `<repo>`, the home directory with `<home>` and the Windows user name with `<user>`. Each source chain was checked intact with `AuditLog.verifyChain` first; after the replacement each line hash was recomputed with `chainHash` from `src/audit.ts`. No other edits.
