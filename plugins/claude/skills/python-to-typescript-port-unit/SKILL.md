---
name: python-to-typescript-port-unit
description: Port one unit from Python to TypeScript with Twinport. Writes the TypeScript code for one recorded Python unit, replays the trace and finishes at the parity gate. Use when a Python unit has a trace file and needs its TypeScript port.
---

# Port one Python unit to TypeScript

Invoke with `/twinport:python-to-typescript-port-unit` in Claude Code. This Skill edits files, so it ends at the parity gate.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `python->typescript`. If it does not, stop and report the pairs it lists.
2. Find the trace file for `<unit>`. If there is none, run `python-to-typescript-record-behavior` first.
   `<unit>` is the unit name from the `plan` tool.
3. Read the source unit and every case in the trace file. The trace is the specification of the port.
4. Write the port as one `.ts` file in `<port dir>`. Keep the unit name and parameter order.
   `<port dir>` is the directory that holds the TypeScript port.
5. Write the full body. The parity gate fails on stub markers: `throw new Error("not implemented")` and `// TODO` bodies.
6. Run `npx tsc --noEmit` in `<port dir>`. Fix every build error before you go on.
7. Call the `replay` tool with `{"pair": "python->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
8. For each divergence, read the case input, the expected answer and the actual answer. Fix the port, then repeat step 6 and step 7.
9. Call the `gate` tool with `{"pair": "python->typescript", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.

## Rules

- Never edit the trace file or the source unit to make a case pass.
- Never add a branch that checks for one case input.
- Numbers: Python `int` has no size limit, `//` floors and `round()` rounds half to even. TypeScript `number` loses integers above 2^53.
- Errors: follow the pair's Error_Map. Map a raised exception, such as `ValueError` to a thrown `Error` subclass.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
