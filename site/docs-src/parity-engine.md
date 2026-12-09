---
title: Parity engine
summary: See what Twinport records, compares and requires before a port passes the gate.
---

# Parity engine

The parity engine checks your port against the source on recorded and fuzzed cases.

## Scope

Twinport checks single-process, deterministic units. Any nondeterminism signal sends the unit to the [refuse path](../safety/#refuse-path), which writes no files.

The engine keeps the refusal report and audit record in the run directory.

Concurrency parity is outside the scope of the gate.

## Recorder

Record the source's inputs and observations into a trace. The trace stores returned values, errors and output with a content digest.

## Replayer

Give the replayer your trace and port. It checks the digest, then runs the port under the same pinned environment.

## Fuzzer

Add generated cases from the unit signature and a seed. Keep the seed and case budget to repeat the same inputs.

## Parity gate

The parity gate checks build status, stub markers and the observations from each replayed case. It reports `parity` only after a clean replay with at least one case.

Read the [gate integration test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/engine/engine-run.test.ts) for a replay that finds changed observations.

## Stub gate

The stub gate fails a port if it finds a known stub marker, even when recorded outputs match. The report names the file and line.

See the [stub gate test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/stub-gate-languages.test.ts) for marker checks by target language.
