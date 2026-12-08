---
name: typescript-to-go-port-unit
description: Port one unit from TypeScript to Go with Twinport. Writes the Go code for one recorded TypeScript unit, replays the trace and finishes at the parity gate. Use when a TypeScript unit has a trace file and needs its Go port.
---

# Port one TypeScript unit to Go

Invoke with `/twinport:typescript-to-go-port-unit` in Claude Code. This Skill edits files, so it ends at the parity gate.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `typescript->go`. If it does not, stop and report the pairs it lists.
2. Find the trace file for `<unit>`. If there is none, run `typescript-to-go-record-behavior` first.
   `<unit>` is the unit name from the `plan` tool.
3. Read the source unit and every case in the trace file. The trace is the specification of the port.
4. Write the port as one `.go` file in `<port dir>`. Keep the unit name and parameter order.
   `<port dir>` is the directory that holds the Go port.
5. Write the full body. The parity gate fails on stub markers: `panic("not implemented")`, `// TODO` bodies and functions that return only zero values.
6. Run `go build ./... && go vet ./...` in `<port dir>`. Fix every build error before you go on.
7. Call the `replay` tool with `{"pair": "typescript->go", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
8. For each divergence, read the case input, the expected answer and the actual answer. Fix the port, then repeat step 6 and step 7.
9. Call the `gate` tool with `{"pair": "typescript->go", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.

## Rules

- Never edit the trace file or the source unit to make a case pass.
- Never add a branch that checks for one case input.
- Numbers: TypeScript `number` is a 64-bit float. Go `int` division truncates, and `int` overflow wraps without an error.
- Errors: follow the pair's Error_Map. Map a thrown `Error` or subclass to a returned `error` value.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
