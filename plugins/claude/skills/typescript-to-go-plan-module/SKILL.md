---
name: typescript-to-go-plan-module
description: Plan a module for a TypeScript to Go port with Twinport. Lists every unit with its signature and the order to port them in. Use when you start porting a TypeScript module to Go and need to pick the first unit.
---

# Plan a TypeScript module for a Go port

Invoke with `/twinport:typescript-to-go-plan-module` in Claude Code. This Skill reads code through the Twinport MCP server and changes no file.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `typescript->go`. If it does not, stop and report the pairs it lists.
2. Call the `plan` tool with `{"repoRoot": ".", "pair": "typescript->go"}`. Use the repository root as a relative path.
3. Read the units in the result. Keep the dependency order the `plan` tool returns.
4. For each unit, note its source file, its signature and the units it calls.
5. Mark every unit that reads the clock, the locale, randomness or the network. Run `typescript-to-go-pin-clock-locale` on those units before you port them.
6. Pick the first unit to port. Choose a leaf: a unit that calls no other unplanned unit.

## Report

Give the user a table with one row per unit, in dependency order.
List the unit name, source file, signature, called units and any clock, locale or randomness note.
Name the first unit to port and the next Skill to run: `typescript-to-go-record-behavior`.

## Hazards for TypeScript to Go

- Numbers: TypeScript `number` is a 64-bit float. Go `int` division truncates, and `int` overflow wraps without an error.
- Clock and locale: `new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.
- Errors: the source signals failure with a thrown `Error` or subclass. The port uses a returned `error` value.
