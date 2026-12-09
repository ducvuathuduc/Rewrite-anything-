---
title: Parity engine
summary: See what Twinport records, compares and requires before a port passes the gate.
---

# Parity engine

The parity engine runs your source and your port on the same cases and compares every answer. Each part below does one step.

## Scope

Twinport checks single-process, deterministic units only. Any nondeterminism signal sends the unit to the [refuse path](../safety/#refuse-path), which writes no files.

The engine keeps the refusal report and its audit record in the run directory.

The gate does not check concurrency parity.

## Recorder

The recorder runs your source function and saves each input with what came back: the return value, any error and any output. The trace file stores them with a content digest.

## Replayer

The replayer takes your trace and your port. It checks the digest first, then runs the port in the same pinned environment.

## Fuzzer

The fuzzer adds cases generated from the unit's signature and a seed. Keep the seed and the case budget to get the same inputs again.

## Parity gate

The parity gate checks that the port builds, that it has no stub markers, and that every replayed case gives the same answer. It reports `parity` only after a clean replay of at least one case.

The [gate integration test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/engine/engine-run.test.ts) replays a port whose answers changed and checks that the gate fails it.

## Stub gate

The stub gate fails a port that contains a known stub marker, even when every recorded answer matches. Its report names the file and the line.

The [stub gate test](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/tests/stub-gate-languages.test.ts) covers the markers for each target language.
