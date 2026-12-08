---
name: javascript-to-typescript-plan-module
description: Plan a module for a JavaScript to TypeScript port with Twinport. Lists every unit with its signature and the order to port them in. Use when you start porting a JavaScript module to TypeScript and need to pick the first unit.
---

# Plan a JavaScript module for a TypeScript port

Invoke with `/twinport:javascript-to-typescript-plan-module` in Claude Code. This Skill reads code through the Twinport MCP server and changes no file.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `javascript->typescript`. If it does not, stop and report the pairs it lists.
2. Call the `plan` tool with `{"repoRoot": ".", "pair": "javascript->typescript"}`. Use the repository root as a relative path.
3. Read the units in the result. Keep the dependency order the `plan` tool returns.
4. For each unit, note its source file, its signature and the units it calls.
5. Mark every unit that reads the clock, the locale, randomness or the network. Run `javascript-to-typescript-pin-clock-locale` on those units before you port them.
6. Pick the first unit to port. Choose a leaf: a unit that calls no other unplanned unit.

## Report

Give the user a table with one row per unit, in dependency order.
List the unit name, source file, signature, called units and any clock, locale or randomness note.
Name the first unit to port and the next Skill to run: `javascript-to-typescript-record-behavior`.

## Hazards for JavaScript to TypeScript

- Numbers: Both sides use 64-bit floats. A type annotation that adds `Math.trunc`, `parseInt` or `|0` changes the answer.
- Clock and locale: `new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.
- Errors: the source signals failure with a thrown `Error` or a thrown non-`Error` value. The port uses a thrown `Error` of the same class and message.
