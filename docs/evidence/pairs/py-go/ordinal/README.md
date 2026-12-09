# `inflection/__init__.py#ordinal`, python->go

- Repository: https://github.com/jpvanhal/inflection at commit `1d1699df2a988bc3038326d1663ee2510df33a69`, licence MIT (SPDX; `LICENSE` at that commit).
- Checkout: `git init` + `git fetch --depth 1 https://github.com/jpvanhal/inflection 1d1699df2a988bc3038326d1663ee2510df33a69` (no credentials) into `<home>\AppData\Local\twinport-bench\public-cache\inflection`, outside this repository.
- Final verdict: **parity** (`attempt-1/`, run `cli-20261209-025354-7add7b`: 110 Case runs replayed with zero Divergences).
- Port attempts: 1; plus 3 run(s) stopped before any LLM call, see "Runs stopped before the port" below.
- `port/` holds byte-for-byte copies of the files `twinport port` generated in run `cli-20261209-025354-7add7b` (`attempt-1/port/`). No hand edits.

## Command

Run from the repository root with the keys of the ignored `.env` loaded into the process environment (values not printed or copied) and `GO_BIN` set to the Go binary. SIE_API_KEY was removed from the process environment for these runs, so each run is labelled "no SIE" (Requirement 10.10). Reason: with SIE, SIE extract returned HTTP 500 for this source file and stopped the run before any LLM call; see docs/evidence/pairs/py-go/ordinal/README.md and docs/evidence/pairs/py-go/ordinalize/README.md. The destination port directory was empty for every attempt.

```
node dist/toolkit-cli.js port --pair "python->go" --unit "inflection/__init__.py#ordinal" --repo "<home>\AppData\Local\twinport-bench\public-cache\inflection" --budget 100 --approve --port-dir docs/evidence/pairs/py-go/ordinal/port --runs-dir runs
```

Retries rerun the same command with no feedback and no edits.

## Attempts

| Attempt | Run | Context | Model | Input tokens | Output tokens | Cases (real / generated) | Replayed | Divergences | Verdict | Estimated cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `attempt-1/` | `cli-20261209-025354-7add7b` | no SIE | `step-5` | 6470 | 120 | 0 / 110 | 110 | 0 | parity | 0.006794 |

Totals over the attempts above, from their `cost-ledger.json` files: 6470 input tokens, 120 output tokens, estimated cost 0.006794 USD.

Toolchains (from `tool_call` events): python `Python 3.15.2`, go `go version go1.27.4 windows/amd64`.

Each attempt directory holds the run's Audit_Log (`audit.jsonl`; `llm_call` names the model), Cost_Ledger (`cost-ledger.json` summary, `cost.jsonl` entries), Trace_File (`*.trace`), Parity_Report (`*.parity.json`, `*.parity.md`) and the generated port (`port/`); attempts at parity also hold the Patch_Artifact (`changes.patch`) and the pull-request body (`pr-body.md`).

## Runs stopped before the port

- `aborted-sie-500/cli-20261209-024440-87892e/`: run `cli-20261209-024440-87892e`, context SIE, 0 LLM calls, SIE calls: rerank success, extract failed. Result: `inflection/__init__.py#ordinal: SIE extract failed: SIE: SIE 500 on /v1/extract/fastino%2Fgliner2-large-v1 (attempt 4/4)`
- `aborted-sie-500/cli-20261209-024716-38190d/`: run `cli-20261209-024716-38190d`, context SIE, 0 LLM calls, SIE calls: rerank success, extract failed. Result: `inflection/__init__.py#ordinal: SIE extract failed: SIE: SIE 500 on /v1/extract/fastino%2Fgliner2-large-v1 (attempt 4/4)`
- `aborted-sie-500/cli-20261209-024854-45f720/`: run `cli-20261209-024854-45f720`, context SIE, 0 LLM calls, SIE calls: rerank success, extract failed. Result: `inflection/__init__.py#ordinal: SIE extract failed: SIE: SIE 500 on /v1/extract/fastino%2Fgliner2-large-v1 (attempt 4/4)`

With SIE the port step called SIE extract (`fastino/gliner2-large-v1`) for this Unit and got HTTP 500 on all 4 tries, so the run stopped before any LLM call. The same error repeated for every Python Unit tried with SIE, while the TypeScript and JavaScript Units ran with SIE at the same time. The Python runs were therefore made without SIE (Requirement 10.10 labels them "no SIE"). These stopped runs are not counted as port attempts.

## Edits to the copies

Trace_Files, Parity_Reports, Cost_Ledgers, patches, pull-request bodies and ported files are byte-for-byte copies from the run directories. In each `audit.jsonl` the absolute worktree path is replaced with `<repo>`, the home directory with `<home>` and the Windows user name with `<user>`. Each source chain was checked intact with `AuditLog.verifyChain` first; after the replacement each line hash was recomputed with `chainHash` from `src/audit.ts`. No other edits.
