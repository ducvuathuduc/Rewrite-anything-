# pkgs/core/src/minutesToHours/index.ts#minutesToHours: port (typescript->go)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 8 Real_Input, 114 Generated_Input, 0 unrecordable
- Cases replayed: 122 (8 Real_Input, 114 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: 503b8a31c87bbc54fd96388842b37faeb8276ece60a19004e9ceb86d9e708d04
- Context: SIE

## Trace_File digest

503b8a31c87bbc54fd96388842b37faeb8276ece60a19004e9ceb86d9e708d04

## Files

- go.mod
- minutestohours.go

## Run id

cli-20261209-024610-8d16da

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
