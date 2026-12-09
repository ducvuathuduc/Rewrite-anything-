# pkgs/core/src/isValid/index.ts#isValid: port (typescript->go)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 4 Real_Input, 114 Generated_Input, 0 unrecordable
- Cases replayed: 118 (4 Real_Input, 114 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: cbaa5cabe60e9b19b63d119541d9da5e1c46c87b84c1c4d697c13514f59a7ae5
- Context: SIE

## Trace_File digest

cbaa5cabe60e9b19b63d119541d9da5e1c46c87b84c1c4d697c13514f59a7ae5

## Files

- go.mod
- isvalid.go

## Run id

cli-20261209-103535-1c5aee

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
