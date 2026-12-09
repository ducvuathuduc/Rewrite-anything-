# date-fns `isValid`, TypeScript to Go

- Source Unit: date-fns `pkgs/core/src/isValid/index.ts#isValid` at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`.
- Final verdict: **parity**, 126 Cases replayed, 0 Divergences (`gate-run/`).
- An earlier Go port of this Unit passed its 5 legacy tests and failed the Parity_Gate with 10 Divergences. It is kept in `legacy-port-caught/`.

## Port (`port/`, `port-run/`)

- `port/go.mod` and `port/isvalid.go` are byte-for-byte copies of the files `twinport port` generated in run `cli-20261209-022142-f212c7`. No hand edits.
- Command: `twinport port --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --budget 100 --approve --port-dir docs/evidence/pairs/ts-go/isValid/port --runs-dir runs`, with the destination port directory empty.
- LLM: StepFun `step-5`, 1 call, 2,468 input tokens and 271 output tokens (`llm_call` in `port-run/audit.jsonl`). Context: SIE (1 rerank call, 1 extract call).
- Attempts: 1. The first attempt reached verdict "parity" (124 Cases: 2 Real_Inputs from the test file, 122 Generated_Inputs), so no retry ran.
- `port-run/` also holds the run's Trace_File, Parity_Report, Cost_Ledger (`cost-ledger.json` summary, `cost.jsonl` entries; marked `incomplete: true`, estimated cost 0.003200 USD), the Patch_Artifact and the pull-request body.

## Record and gate (`record-run/`, `gate-run/`)

- `record-run/`: `twinport record --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --fixture docs/evidence/pairs/ts-go/isValid/real-inputs.fixture.jsonl --budget 100 --approve --runs-dir runs`, run `cli-20261209-022236-8589c0`. Trace_File digest `6800af8c78d29b39b3948f2be996bf7cf26a61b1b6534a4d55950d4f0099b2f0`: 4 Real_Inputs, 122 Generated_Inputs (22 Edge_Set Cases: 14 float and 8 datetime; 100 random Cases), 0 unrecordable.
- `gate-run/`: `twinport gate` with `--trace` set to that Trace_File, `--port-dir docs/evidence/pairs/ts-go/isValid/port`, `--budget 100`, run `cli-20261209-022259-b9beac`. Exit code 0, verdict "parity", 126 Case runs, 0 Divergences. No LLM call, no SIE call.

## Real_Inputs

`real-inputs.fixture.jsonl` holds the values of the 4 calls in the date-fns `isValid` test file, at the default Pinned_Environment (instant `2026-01-15T12:00:00.000Z`, zone UTC):

| Test call | Canonical_Value |
| --- | --- |
| `isValid(new Date())` | datetime, 1768478400000 ms (the pinned instant) |
| `isValid(new Date(2014, 1, 11).getTime())` | float 1392076800000 |
| `isValid(NaN)` | float NaN |
| `isValid(null)` | null |

`isValid(new Date(""))` is not recorded. The Canonical datetime holds an integer millisecond count, and the design has no form for an Invalid Date, so the Recorder cannot hold that value.

## Edits to the copies

The ported files, Trace_Files, Parity_Reports, Cost_Ledgers, patch and pull-request body are byte-for-byte copies from the run directories. In each `audit.jsonl` the absolute worktree path is replaced with `<repo>` (the home directory would be `<home>` and the Windows user name `<user>`). The source chains were checked intact first; after the replacement each line hash was recomputed with `chainHash` from `src/audit.ts`. No other edits.
