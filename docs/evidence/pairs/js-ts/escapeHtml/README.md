# `index.js#escapeHtml`, javascript->typescript

- Repository: https://github.com/component/escape-html at commit `b42947eefa79efff01b3fe988c4c7e7b051ec8d8`, licence MIT (SPDX; `LICENSE` at that commit).
- Checkout: `git init` + `git fetch --depth 1 https://github.com/component/escape-html b42947eefa79efff01b3fe988c4c7e7b051ec8d8` (no credentials) into `<home>\AppData\Local\twinport-bench\public-cache\escape-html`, outside this repository.
- Final verdict: **parity** (`attempt-1/`, run `cli-20261209-024440-ea46ed`: 135 Case runs replayed with zero Divergences).
- Port attempts: 1.
- `port/` holds byte-for-byte copies of the files `twinport port` generated in run `cli-20261209-024440-ea46ed` (`attempt-1/port/`). No hand edits.

## Command

Run from the repository root with the keys of the ignored `.env` loaded into the process environment (values not printed or copied) and `GO_BIN` set to the Go binary. The destination port directory was empty for every attempt.

```
node dist/toolkit-cli.js port --pair "javascript->typescript" --unit "index.js#escapeHtml" --repo "<home>\AppData\Local\twinport-bench\public-cache\escape-html" --budget 100 --approve --port-dir docs/evidence/pairs/js-ts/escapeHtml/port --runs-dir runs
```

Retries rerun the same command with no feedback and no edits.

## Attempts

| Attempt | Run | Context | Model | Input tokens | Output tokens | Cases (real / generated) | Replayed | Divergences | Verdict | Estimated cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `attempt-1/` | `cli-20261209-024440-ea46ed` | SIE | `step-5` | 2638 | 313 | 29 / 106 | 135 | 0 | parity | 0.003483 |

Totals over the attempts above, from their `cost-ledger.json` files: 2638 input tokens, 313 output tokens, estimated cost 0.003483 USD (ledgers marked `incomplete: true`: SIE calls report no tokens and are unpriced).

Toolchains (from `tool_call` events): node `v22.23.5`, node `v22.23.5`, tsc `Version 5.9.3`.

Each attempt directory holds the run's Audit_Log (`audit.jsonl`; `llm_call` names the model), Cost_Ledger (`cost-ledger.json` summary, `cost.jsonl` entries), Trace_File (`*.trace`), Parity_Report (`*.parity.json`, `*.parity.md`) and the generated port (`port/`); attempts at parity also hold the Patch_Artifact (`changes.patch`) and the pull-request body (`pr-body.md`).

## Edits to the copies

Trace_Files, Parity_Reports, Cost_Ledgers, patches, pull-request bodies and ported files are byte-for-byte copies from the run directories. In each `audit.jsonl` the absolute worktree path is replaced with `<repo>`, the home directory with `<home>` and the Windows user name with `<user>`. Each source chain was checked intact with `AuditLog.verifyChain` first; after the replacement each line hash was recomputed with `chainHash` from `src/audit.ts`. No other edits.
