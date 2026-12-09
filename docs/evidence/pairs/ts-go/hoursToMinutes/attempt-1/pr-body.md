# pkgs/core/src/hoursToMinutes/index.ts#hoursToMinutes: port (typescript->go)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 9 Real_Input, 114 Generated_Input, 0 unrecordable
- Cases replayed: 123 (9 Real_Input, 114 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: bd6c88c4b68029bde27ded9e9c3069cae8d692f4765ad04e61680f0e053db779
- Context: SIE

## Trace_File digest

bd6c88c4b68029bde27ded9e9c3069cae8d692f4765ad04e61680f0e053db779

## Files

- go.mod
- hourstominutes.go

## Run id

cli-20261209-024440-2b82f4

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
