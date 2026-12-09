# index.js#default: port (javascript->typescript)

## Summary

Twinport recorded the original Unit, replayed every recorded Case against the port and fuzzed it; the Parity_Gate verdict is "parity" with 0 Divergences.

## Parity_Report summary

- Verdict: parity
- Cases recorded: 3 Real_Input, 106 Generated_Input, 0 unrecordable
- Cases replayed: 109 (3 Real_Input, 106 Generated_Input); not replayed: 0
- Fuzzer seed: 1
- Divergences: 0
- Numeric policy: exact
- Trace_File digest: 8f4096981cfa691ab579283714256d9d9a35770bd356277b32621e0ac32e0d98
- Context: SIE

## Trace_File digest

8f4096981cfa691ab579283714256d9d9a35770bd356277b32621e0ac32e0d98

## Files

- index.ts

## Run id

cli-20261209-024755-7c4623

## Risks

- Parity covers the recorded and generated Cases only.
- Review the port before merging.

Opened by a human from this artifact; the agent does not push or open pull requests.
