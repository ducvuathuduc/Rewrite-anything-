# Legacy Go port of `isValid`, caught by Twinport

This folder keeps a Go port that passed the legacy check and failed the Twinport Parity_Gate.

## Port

- Source Unit: date-fns `pkgs/core/src/isValid/index.ts#isValid` at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`.
- `port/isValid.go` is a byte-for-byte copy of `goArtifact.code` in `docs/evidence/run-mxendsfx-d594f5/results.json` (run `run-mxendsfx-d594f5`, arm `with-sie`, model `stepfun/step-5`).
- `port/go.mod` is not part of that run. It was written for the gate build, with the module name `datefns-port` that the legacy test log shows.

## Legacy check

The legacy agent ran `go build` and `go test` on this port: build pass, 5 of 5 tests passed (`verdict.testsPassed` and `verdict.testsTotal` in that `results.json`).

## Twinport verdict

- `record-run/audit.jsonl`: `twinport record`, run `cli-20261209-013639-389a11`, pair `typescript->go`, source checkout `vendor/date-fns`, fixture file `docs/evidence/pairs/ts-go/isValid/real-inputs.fixture.jsonl`, seed 1, 100 random Cases. It wrote the Trace_File `pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace`: 4 Real_Inputs (from the fixture file; 3 non-literal test calls skipped), 114 Generated_Inputs, digest `cbaa5cabe60e9b19b63d119541d9da5e1c46c87b84c1c4d697c13514f59a7ae5`.
- `gate-run/audit.jsonl`: `twinport gate` on that Trace_File against `port/`, run `cli-20261209-013720-5ba510`. Verdict **failed** (check: divergence), 10 Divergences, 118 Cases replayed.
- `pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.parity.json` and `.parity.md` are the Parity_Report of the gate run. `cost-ledger.json` is its Cost_Ledger (no LLM call, no SIE call, cost 0).

## Inputs that diverge

All 10 are Generated_Inputs of type float. The source returns `false` and the port returns `true` for each:

`1.7976931348623157e308`, `1e21`, `5.746320989931188e70`, `9.314598220104038e104`, `5.537131382421558e211`, `1.5463924896349972e236`, `1.3353840630150638e250`, `-3.759388290763052e98`, `7.084096660258053e102`, `-1.2297705726988214e101`.

## Cause

In JavaScript, `new Date(x)` for a finite number with `|x| > 8.64e15` is an Invalid Date, so `isValid(x)` returns `false`. The Go port rejects only NaN and ±Inf for a `float64`, and it returns `true` for every integer type, so it accepts timestamps outside the JavaScript date range. The 5 legacy tests use no such value.

## Edits to the copies

The Trace_File, the Parity_Report files and the Cost_Ledger are byte-for-byte copies from the run directories. In both `audit.jsonl` files the absolute worktree path is replaced with `<repo>` (the home directory would be `<home>` and the Windows user name `<user>`). The source chains were checked intact first; after the replacement each line hash was recomputed with `chainHash` from `src/audit.ts`. No other edits.
