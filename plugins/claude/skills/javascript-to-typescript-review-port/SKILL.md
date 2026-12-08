---
name: javascript-to-typescript-review-port
description: Review a port from JavaScript to TypeScript made with Twinport. Checks the parity report, the trace digest, the audit log and the TypeScript code for stubs and case-specific branches. Use before you accept a TypeScript port of a JavaScript unit.
---

# Review a JavaScript to TypeScript port

Invoke with `/twinport:javascript-to-typescript-review-port` in Claude Code. This Skill reads files and changes none.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `javascript->typescript`. If it does not, stop and report the pairs it lists.
2. Call the `gate` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
   `<unit>` is the unit name, `<trace>` the trace file path and `<port dir>` the port directory.
3. Call the `parity_report` tool with `{"reportPath": "<report>"}`. `<report>` is the parity report path from step 2.
4. Check the case counts by origin. Flag a report with 0 real inputs or 0 fuzzed cases.
5. Call the `audit_verify` tool with `{"auditPath": "<audit>"}`. `<audit>` is the audit log path of the run.
6. Read the port. Flag stub markers: `throw new Error("not implemented")` and `// TODO` bodies.
7. Flag any branch that compares an input with one literal value from the trace.
8. Flag any declared float tolerance that has no reason.

## Report

Give the user the verdict from step 2, the case counts, the audit chain result and each flag with its file and line.
Approve the port only at verdict `parity` with an intact audit chain and no flag.
Do not fix the port in this Skill. Name `javascript-to-typescript-replay-fix` as the next step instead.
