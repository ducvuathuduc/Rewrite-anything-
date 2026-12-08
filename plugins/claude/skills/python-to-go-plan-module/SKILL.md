---
name: python-to-go-plan-module
description: Plan a module for a Python to Go port with Twinport. Lists every unit with its signature and the order to port them in. Use when you start porting a Python module to Go and need to pick the first unit.
---

# Plan a Python module for a Go port

Invoke with `/twinport:python-to-go-plan-module` in Claude Code. This Skill reads code through the Twinport MCP server and changes no file.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `python->go`. If it does not, stop and report the pairs it lists.
2. Call the `plan` tool with `{"repoRoot": ".", "pair": "python->go"}`. Use the repository root as a relative path.
3. Read the units in the result. Keep the dependency order the `plan` tool returns.
4. For each unit, note its source file, its signature and the units it calls.
5. Mark every unit that reads the clock, the locale, randomness or the network. Run `python-to-go-pin-clock-locale` on those units before you port them.
6. Pick the first unit to port. Choose a leaf: a unit that calls no other unplanned unit.

## Report

Give the user a table with one row per unit, in dependency order.
List the unit name, source file, signature, called units and any clock, locale or randomness note.
Name the first unit to port and the next Skill to run: `python-to-go-record-behavior`.

## Hazards for Python to Go

- Numbers: Python `int` has no size limit and `//` floors toward negative infinity. Go `int64` overflows and `/` truncates toward zero.
- Clock and locale: `datetime.now()` and `time.time()` read the wall clock. `locale` and `strftime` read the host locale.
- Errors: the source signals failure with a raised exception, such as `ValueError`. The port uses a returned `error` value.
