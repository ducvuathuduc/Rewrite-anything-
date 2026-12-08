---
name: javascript-to-typescript-replay-fix
description: Replay and fix divergences in a JavaScript to TypeScript port with Twinport. Replays the recorded trace against the TypeScript port and fixes each case whose answer differs. Use when a TypeScript port of a JavaScript unit has divergences.
---

# Replay a TypeScript port and fix its divergences

Invoke with `/twinport:javascript-to-typescript-replay-fix` in Claude Code. This Skill edits the port, so it ends at the parity gate.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `javascript->typescript`. If it does not, stop and report the pairs it lists.
2. Call the `replay` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
   `<unit>` is the unit name, `<trace>` the trace file path and `<port dir>` the port directory.
3. If the divergence count is 0, skip to step 7.
4. Call the `parity_report` tool with `{"reportPath": "<report>"}`. `<report>` is the parity report path from step 2.
5. Group the divergences by field: return value, error kind, error message or printed output. Fix the group with the most cases first.
6. Run `npx tsc --noEmit` in `<port dir>`, then repeat step 2.
7. Call the `gate` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.

## Where divergences come from

- Numbers: Both sides use 64-bit floats. A type annotation that adds `Math.trunc`, `parseInt` or `|0` changes the answer.
- Clock and locale: `new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.
- Errors: the source signals failure with a thrown `Error` or a thrown non-`Error` value. The port must use a thrown `Error` of the same class and message.

## Rules

- Never edit the trace file to make a case pass.
- Never add a branch that checks for one case input.
- Stop after 5 replay rounds with the same divergence count. Report the remaining divergences.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
