---
title: Safety
summary: Review approval, sandboxing, refusals, audit logs and secret scanning before you run Twinport.
---

# Safety

Before Twinport runs a test harness or writes a port, check what the run is allowed to touch.

## Guard

The guard denies writes outside the sandbox, reads of credential files and git pushes. The [guard test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/guard-engine.test.ts) covers the approved and the denied cases.

## Approval

Pass `--approve` to let the CLI write in its run sandbox. Tool calls that need approval go through the same guard.

## Audit log

The audit log records guard decisions, toolchain runs and the gate verdict. Each event stores the hash of the event before it, so an edited line breaks the chain.

## Refuse path

The refuse path stops a unit when source inspection finds a nondeterminism signal. It records the signal and skips port generation.

The [refusal integration test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/engine/engine-run.test.ts) checks the refusal report and its audit entries.

## Secret scan

Keep keys in environment variables. Twinport removes configured secret values from trace and log output before it writes them.

Run the repository's secret scan and read its output before you publish any artifact.
