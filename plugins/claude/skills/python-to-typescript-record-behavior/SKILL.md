---
name: python-to-typescript-record-behavior
description: Record behavior of one Python unit before a Python to TypeScript port with Twinport. Captures what the source returns, throws and prints for each input into a trace file. Use before you port a Python unit to TypeScript.
---

# Record a Python unit before the TypeScript port

Invoke with `/twinport:python-to-typescript-record-behavior` in Claude Code. This Skill writes only a trace file and audit log entries.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `python->typescript`. If it does not, stop and report the pairs it lists.
2. Find the run configuration file in the repository root. If there is none, stop and ask the user to run `twinport init`.
3. Call the `record` tool with `{"pair": "python->typescript", "unit": "<unit>", "configPath": "<config>"}`.
   `<unit>` is the unit name from the `plan` tool. `<config>` is the run configuration file path.
4. If the result is "approval required" or "denied", stop. Report the guard rule id to the user.
5. Read the result. Note the trace file path, its digest and the case counts by origin.
6. If the real-input count is 0, report it. A trace with only generated cases misses the cases the source tests check.

## Report

Give the user the trace file path, the digest and the case counts by origin.
Name the next Skill to run: `python-to-typescript-port-unit`.
Do not edit the trace file. The parity gate reports a changed trace as `trace tampered`.

## Hazards for Python to TypeScript

- Numbers: Python `int` has no size limit, `//` floors and `round()` rounds half to even. TypeScript `number` loses integers above 2^53.
- Clock and locale: `datetime.now()` and `time.time()` read the wall clock. `locale` and `strftime` read the host locale.
