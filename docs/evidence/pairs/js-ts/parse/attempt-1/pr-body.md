# index.js#parse: port (javascript->typescript)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 63 Real_Input, 120 Generated_Input, 0 unrecordable
- Cases replayed: 183 (63 Real_Input, 120 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: d86ae3d46d676b66f2122e20f65632e4a0e581e1ec49a84a15d598c1e938efc0
- Context: SIE

## Trace_File digest

d86ae3d46d676b66f2122e20f65632e4a0e581e1ec49a84a15d598c1e938efc0

## Files

- index.ts

## Run id

cli-20261209-024637-8583b9

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
