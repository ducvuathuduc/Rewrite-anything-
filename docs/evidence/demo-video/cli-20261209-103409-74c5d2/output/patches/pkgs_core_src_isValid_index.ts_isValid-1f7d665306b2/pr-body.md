# pkgs/core/src/isValid/index.ts#isValid: port (typescript->go)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 2 Real_Input, 122 Generated_Input, 0 unrecordable
- Cases replayed: 124 (2 Real_Input, 122 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: 59f6b5b21da355e484edfd58e5466e521896701730bc37d316acce254d19e07d
- Context: SIE

## Trace_File digest

59f6b5b21da355e484edfd58e5466e521896701730bc37d316acce254d19e07d

## Files

- go.mod
- isvalid.go

## Run id

cli-20261209-103409-74c5d2

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
