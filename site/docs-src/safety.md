---
title: Safety
summary: Review approval, sandboxing, refusals, audit logs and secret scanning before you run Twinport.
---

# Safety

Review your run's scope before you allow Twinport to execute a harness or write a port.

## Guard

The guard denies writes outside the sandbox, credential file reads and git pushes. See the [guard test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/guard-engine.test.ts) for the approval and denial cases.

## Approval

Use `--approve` to allow the CLI to write in its run sandbox. Tool calls that need approval use the same guard.

## Audit log

Read the audit log to see guard decisions, toolchain runs and the gate verdict. Each event links to its predecessor by hash.

## Refuse path

The refuse path stops a unit when source inspection finds a nondeterminism signal. It records the signal and skips port generation.

See the [refusal integration test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/engine/engine-run.test.ts) for the report and audit entries.

## Secret scan

Keep keys in environment variables. Twinport redacts configured secret values from trace and log output before writing.

Check the output of the repository's secret scan before you publish artifacts.
