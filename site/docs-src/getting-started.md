---
title: Getting started
summary: Replay a committed TypeScript-to-Go example and read the parity verdict.
---

# Getting started

![Terminal recording: Twinport replays recorded cases against a port and prints the parity verdict.](../../assets/demo.gif)

Twinport records what your source function returns, replays the same inputs against your port and blocks the port if any answer changes. This page walks you through one committed example.

## Set up the CLI

Follow the [CLI install steps](../install/#cli). The example port is in Go, so install Go and put it on your path.

## Check a port

You will replay the committed date-fns `isValid` trace against its Go port. Check out the [date-fns revision recorded in the evidence](https://github.com/date-fns/date-fns/tree/a9739fb3e5384a810e90d7376446f6d84ecc5029) into `vendor/date-fns`.

Run the command from the Twinport repository root. The command index marks this exact command line **not run**; the [recorded gate run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/ts-go/isValid/README.md) shows the same check.

```bash
twinport gate --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --trace docs/evidence/pairs/ts-go/isValid/record-run/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace --port-dir docs/evidence/pairs/ts-go/isValid/port --budget 100 --approve
```

## Read the verdict

The command prints the path of a parity report. Open it to see where each case came from and any difference in return values, errors or output.

A `parity` verdict means the port gave the same answer on every recorded and fuzzed case. The [parity gate](../parity-engine/#parity-gate) section lists the other checks it runs.

## Port your own unit

Pick a supported [language pair](../language-pairs/) and a deterministic function with examples you can replay. The [catalog](../catalog/) lists the port skill for each agent.
