---
name: javascript-to-typescript-map-errors
description: Map errors for a JavaScript to TypeScript port with Twinport. Makes the TypeScript port fail on the same inputs as the JavaScript unit, with the error kind and message the pair's Error_Map expects. Use when replay shows error-kind or message divergences.
---

# Map JavaScript errors to TypeScript errors

Invoke with `/twinport:javascript-to-typescript-map-errors` in Claude Code. This Skill edits the port, so it ends at the parity gate.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `javascript->typescript`. If it does not, stop and report the pairs it lists.
2. Run `twinport pairs javascript->typescript` and read its Error_Map table. Each row maps a source error kind to a target error kind.
3. Call the `replay` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
   `<unit>` is the unit name, `<trace>` the trace file path and `<port dir>` the port directory.
4. Call the `parity_report` tool with `{"reportPath": "<report>"}`. `<report>` is the parity report path from step 3.
5. List the divergences where one side returns and the other fails, or where the error kind or message differs.
6. Fix each one in the port. The source signals failure with a thrown `Error` or a thrown non-`Error` value. The port uses a thrown `Error` of the same class and message.
7. Run `npx tsc --noEmit` in `<port dir>`, then repeat step 3 until no error divergence is left.
8. Call the `gate` tool with `{"pair": "javascript->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.

## Rules

- Keep the error message text of the source. The parity gate compares it.
- If a source error kind has no Error_Map row, stop and report it. Do not invent a mapping.
- Never catch an error and return a default value to hide a divergence.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
