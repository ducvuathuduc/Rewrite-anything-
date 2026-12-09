# `pkgs/core/src/isLeapYear/index.ts#isLeapYear`, typescript->go

- Repository: https://github.com/date-fns/date-fns at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`, licence MIT (SPDX; `pkgs/core/LICENSE.md` at that commit).
- Checkout: `git init` + `git fetch --depth 1 https://github.com/date-fns/date-fns a9739fb3e5384a810e90d7376446f6d84ecc5029` (no credentials) into `<home>\AppData\Local\twinport-bench\public-cache\date-fns`, outside this repository.
- Final verdict: **parity** (`attempt-2/`, run `cli-20261209-024835-44bbac`: 128 Case runs replayed with zero Divergences).
- Port attempts: 2.
- `port/` holds byte-for-byte copies of the files `twinport port` generated in run `cli-20261209-024835-44bbac` (`attempt-2/port/`). No hand edits.

## Command

Run from the repository root with the keys of the ignored `.env` loaded into the process environment (values not printed or copied) and `GO_BIN` set to the Go binary. The destination port directory was empty for every attempt.

```
node dist/toolkit-cli.js port --pair "typescript->go" --unit "pkgs/core/src/isLeapYear/index.ts#isLeapYear" --repo "<home>\AppData\Local\twinport-bench\public-cache\date-fns" --budget 100 --approve --port-dir docs/evidence/pairs/ts-go/isLeapYear/port --runs-dir runs
```

Retries rerun the same command with no feedback and no edits.

## Attempts

| Attempt | Run | Context | Model | Input tokens | Output tokens | Cases (real / generated) | Replayed | Divergences | Verdict | Estimated cost (USD) |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| `attempt-1/` | `cli-20261209-024655-36a3ca` | SIE | `step-5` | 3645 | 686 | 0 / 129 | 128 | 8 | failed (8 Divergences) | 0.005497 |
| `attempt-2/` | `cli-20261209-024835-44bbac` | SIE | `step-5` | 3645 | 693 | 0 / 128 | 128 | 0 | parity | 0.005516 |

Totals over the attempts above, from their `cost-ledger.json` files: 7290 input tokens, 1379 output tokens, estimated cost 0.011013 USD (ledgers marked `incomplete: true`: SIE calls report no tokens and are unpriced).

Toolchains (from `tool_call` events): node `v22.23.5`, go `go version go1.27.4 windows/amd64`.

Each attempt directory holds the run's Audit_Log (`audit.jsonl`; `llm_call` names the model), Cost_Ledger (`cost-ledger.json` summary, `cost.jsonl` entries), Trace_File (`*.trace`), Parity_Report (`*.parity.json`, `*.parity.md`) and the generated port (`port/`); attempts at parity also hold the Patch_Artifact (`changes.patch`) and the pull-request body (`pr-body.md`).

## Edits to the copies

Trace_Files, Parity_Reports, Cost_Ledgers, patches, pull-request bodies and ported files are byte-for-byte copies from the run directories. In each `audit.jsonl` the absolute worktree path is replaced with `<repo>`, the home directory with `<home>` and the Windows user name with `<user>`. Each source chain was checked intact with `AuditLog.verifyChain` first; after the replacement each line hash was recomputed with `chainHash` from `src/audit.ts`. No other edits.
