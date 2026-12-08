---
name: port
description: Port one unit end to end with Twinport on any registered language pair. Runs plan, record, port, replay, fuzz and gate in that order through the Twinport MCP tools. Stops at the first result that is not parity. Use when you want one unit ported and checked in one pass.
---

# Port one unit with Twinport

Invoke with `/twinport:port` in Claude Code. This Skill edits files and ends at the parity gate.

Run the steps in this order. Take every verdict from a tool result, never from your own reading of the code.
After each step, check the stop rule below before you start the next step.

## Steps

1. Call the `list_pairs` tool. Ask the user which listed pair to use if they did not name one. Call it `<pair>`.
2. Plan. Call the `plan` tool with `{"repoRoot": ".", "pair": "<pair>"}`. Pick `<unit>`, the unit the user named or the first leaf unit.
3. Record. Call the `record` tool with `{"pair": "<pair>", "unit": "<unit>", "configPath": "<config>"}`.
   `<config>` is the run configuration file that `twinport init` writes. Note the trace file path as `<trace>`.
4. Port. Write the target code for `<unit>` in `<port dir>`, the directory that holds the port. Write the full body, with no stub.
5. Replay. Call the `replay` tool with `{"pair": "<pair>", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
6. Fuzz. Call the `fuzz` tool with `{"pair": "<pair>", "unit": "<unit>", "seed": 1, "budget": 200, "portDir": "<port dir>"}`.
7. Gate. Call the `gate` tool with `{"pair": "<pair>", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.

## Stop rule

Stop at once when a step returns any of these:

- an error, "approval required" or "denied";
- a refusal of the unit, for example for a clock, locale or randomness read;
- a divergence count above 0, or a verdict other than `parity`, such as `failed` or `trace tampered`.

When you stop, run no later step and write no patch artifact.
Report the step that stopped, its verdict or error, and the parity report path if the result has one.
The user can then run a pair Skill, such as the replay-fix Skill for the pair, and start this Skill again.

## Finish

After step 7 returns `parity`, call the `parity_report` tool with `{"reportPath": "<report>"}`. `<report>` is the path from step 7.
Report the verdict, the case counts by origin, the fuzzer seed and the parity report path.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
