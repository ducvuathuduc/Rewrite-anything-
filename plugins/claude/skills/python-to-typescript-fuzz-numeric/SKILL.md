---
name: python-to-typescript-fuzz-numeric
description: Fuzz numeric edges of a Python to TypeScript port with Twinport. Runs seeded differential fuzzing on zero, negatives, limits, NaN and rounding cases and fixes the TypeScript port where answers differ. Use after a Python to TypeScript port passes replay.
---

# Fuzz the numeric edges of a TypeScript port

Invoke with `/twinport:python-to-typescript-fuzz-numeric` in Claude Code. This Skill can edit the port, so it ends at the parity gate.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `python->typescript`. If it does not, stop and report the pairs it lists.
2. Call the `fuzz` tool with `{"pair": "python->typescript", "unit": "<unit>", "seed": 1, "budget": 200, "portDir": "<port dir>"}`.
   `<unit>` is the unit name and `<port dir>` the port directory.
3. If the divergence count is 0, skip to step 7.
4. Call the `parity_report` tool with `{"reportPath": "<report>"}`. `<report>` is the parity report path from step 2.
5. Read the shrunk input of each divergence. Find the numeric rule the port breaks.
6. Fix the port, run `npx tsc --noEmit` in `<port dir>`, and repeat step 2 with the same seed.
7. Call the `gate` tool with `{"pair": "python->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.

## Numeric rules for Python to TypeScript

- Python `int` has no size limit, `//` floors and `round()` rounds half to even. TypeScript `number` loses integers above 2^53.
- Check division by zero, the smallest and largest integer, negative zero, NaN and infinity.
- Check rounding of halves, such as 0.5, 1.5 and -2.5.
- A float tolerance needs a reason in the run configuration file. Never widen it to hide a divergence.

## Rules

- Report the seed and the budget with every result, so the user can repeat the run.
- Never add a branch that checks for one fuzzed input.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
