# pkgs/core/src/isLeapYear/index.ts#isLeapYear: port (typescript->go)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 0 Real_Input, 128 Generated_Input, 0 unrecordable
- Cases replayed: 128 (0 Real_Input, 128 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: e1419c452edd19043dc4b89cd16b0cd8aaa2de3e01a5ee96774a901b0b30a13b
- Context: SIE

## Trace_File digest

e1419c452edd19043dc4b89cd16b0cd8aaa2de3e01a5ee96774a901b0b30a13b

## Files

- go.mod
- isleapyear.go

## Run id

cli-20261209-024835-44bbac

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
