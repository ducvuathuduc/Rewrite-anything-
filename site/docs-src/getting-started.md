---
title: Getting started
summary: Replay a committed TypeScript-to-Go example and read the parity verdict.
---

# Getting started

Twinport checks that a port matches its source on recorded and fuzzed cases.

## Set up the CLI

Follow the [CLI install steps](../install/#cli). For the example, install Go and make it available on your path.

## Check a port

Replay the committed date-fns `isValid` trace against the Go port. Use the [date-fns revision recorded in the evidence](https://github.com/date-fns/date-fns/tree/a9739fb3e5384a810e90d7376446f6d84ecc5029).

Place the checkout in `vendor/date-fns` and run from the Twinport repository root.

This exact command line is marked **not run** in the command index. See the [recorded gate run](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/docs/evidence/pairs/ts-go/isValid/README.md).

```bash
twinport gate --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --trace docs/evidence/pairs/ts-go/isValid/record-run/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace --port-dir docs/evidence/pairs/ts-go/isValid/port --budget 100 --approve
```

## Read the verdict

Open the parity report path printed by the command. Read the case origins and any differences in returned values, errors or output.

A `parity` verdict means the port passed the recorded and fuzzed cases. See the [parity gate](../parity-engine/#parity-gate) for its other checks.

## Port your own unit

Pick a supported [language pair](../language-pairs/) and a deterministic function with examples you can replay. The [catalog](../catalog/) lists the port skill for each agent.
