---
name: javascript-to-typescript-record-behavior
description: Record behavior of one JavaScript unit before a JavaScript to TypeScript port with Twinport. Captures what the source returns, throws and prints for each input into a trace file. Use before you port a JavaScript unit to TypeScript.
---

# Record a JavaScript unit before the TypeScript port

Invoke with `/twinport:javascript-to-typescript-record-behavior` in Claude Code. This Skill writes only a trace file and audit log entries.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `javascript->typescript`. If it does not, stop and report the pairs it lists.
2. Find the run configuration file in the repository root. If there is none, stop and ask the user to run `twinport init`.
3. Call the `record` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "configPath": "<config>"}`.
   `<unit>` is the unit name from the `plan` tool. `<config>` is the run configuration file path.
4. If the result is "approval required" or "denied", stop. Report the guard rule id to the user.
5. Read the result. Note the trace file path, its digest and the case counts by origin.
6. If the real-input count is 0, report it. A trace with only generated cases misses the cases the source tests check.

## Report

Give the user the trace file path, the digest and the case counts by origin.
Name the next Skill to run: `javascript-to-typescript-port-unit`.
Do not edit the trace file. The parity gate reports a changed trace as `trace tampered`.

## Hazards for JavaScript to TypeScript

- Numbers: Both sides use 64-bit floats. A type annotation that adds `Math.trunc`, `parseInt` or `|0` changes the answer.
- Clock and locale: `new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.
