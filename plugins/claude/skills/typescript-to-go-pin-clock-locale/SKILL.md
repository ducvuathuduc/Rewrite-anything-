---
name: typescript-to-go-pin-clock-locale
description: Pin clock and locale for a TypeScript to Go port with Twinport. Replaces wall-clock, time-zone and locale reads with injected values so both sides run under the same pinned environment. Use when a TypeScript unit reads the clock or the locale.
---

# Pin the clock and the locale for a Go port

Invoke with `/twinport:typescript-to-go-pin-clock-locale` in Claude Code. This Skill edits code, so it ends at the parity gate.

The pinned defaults are the instant `2026-01-15T12:00:00.000Z`, the zone `UTC`, the locale `en-US` and the seed `1`.

## Steps

1. Call the `list_pairs` tool. Check that the result lists `typescript->go`. If it does not, stop and report the pairs it lists.
2. Call the `plan` tool with `{"repoRoot": ".", "pair": "typescript->go"}`. Find the clock, zone, locale and randomness reads in `<unit>`.
   `<unit>` is the unit name to pin.
3. In the Go port, take the time, zone and locale as parameters or from one injected clock. Never read the host values.
4. Change the source unit only if the user approves. Keep its public signature and give the new parameter a default.
5. Run `go build ./... && go vet ./...` in `<port dir>`. `<port dir>` is the port directory.
6. Call the `record` tool with `{"pair": "typescript->go", "unit": "<unit>", "configPath": "<config>"}`. `<config>` is the run configuration file.
7. Call the `replay` tool with `{"pair": "typescript->go", "unit": "<unit>", "tracePath": "<trace>", "portDir": "<port dir>"}`.
8. Call the `gate` tool with the same `pair`, `unit`, `tracePath` and `portDir`.

## Clock and locale reads in TypeScript to Go

- `new Date()` and `Date.now()` read the wall clock. `Intl` and `toLocaleString` read the host locale and zone.
- Two runs of the source under the pinned environment must give the same trace digest. If they do not, report the unit as not pinned.

## Definition of done

Run the parity gate after your last file change. Call the `gate` tool with `pair`, `unit`, `tracePath` and `portDir`.
Report the task done only when the `gate` result has verdict `parity`.
At any other verdict, report each divergence from the parity report, give the parity report path, and stop.
Take the verdict from the `gate` tool result only, never from your own reading of the code.
