---
name: typescript-to-go-record-behavior
description: Record behavior of one TypeScript unit before a TypeScript to Go port with Twinport. Captures what the source returns, throws and prints for each input into a trace file. Use before you port a TypeScript unit to Go.
---

# Record a TypeScript unit before the Go port

Invoke with `/twinport:typescript-to-go-record-behavior` in Claude Code. This Skill writes only a trace file and audit log entries.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `typescript->go`. If it does not, stop and report the pairs it lists.
2. Find the run configuration file in the repository root. If there is none, stop and ask the user to run `twinport init`.
3. Call the `record` tool with `{"pair": "typescript->go", "unit": "<unit>", "configPath": "<config>"}`.
   `<unit>` is the unit name from the `plan` tool. `<config>` is the run configuration file path.
4. If the result is "approval required" or "denied", stop. Report the guard rule id to the user.
5. Read the result. Note the trace file path, its digest and the case counts by origin.
6. If the real-input count is 0, report it. A trace with only generated cases misses the cases the source tests check.

## Report

Give the user the trace file path, the digest and the case counts by origin.
Name the next Skill to run: `typescript-to-go-port-unit`.
Do not edit the trace file. The parity gate reports a changed trace as `trace tampered`.

## Hazards for TypeScript to Go

- Numbers: TypeScript `number` is a 64-bit float. Go `int` division truncates, and `int` overflow wraps without an error.
- Clock and locale: `new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.
