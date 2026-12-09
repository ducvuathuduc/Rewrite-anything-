# Implementation Plan: polyglot-parity-toolkit (Twinport)

## Overview

This plan builds Twinport on the Pivot_Branch `feat/twinport` in the order the design fixes (Phase 0 branch and name, Phase 1 engine core, Phase 2 pairs, Phase 3 surfaces, Phase 4 site, Phase 5 benchmark and loop, Phase 6 demo, README and Merge_Gate), regrouped into the sections the Owner asked for: engine core, then the four pairs, MCP, plugins and Catalog, CLI, benchmark with Task_Set and Dev/Test split, Improvement_Loop, site and docs, demo media, README, Merge_Gate. Implementation language is TypeScript (Node 22) for the engine, CLI, MCP, Catalog, benchmark and site scripts; the runner harnesses are plain JavaScript (`.mjs`), Python 3 and Go.

Deadline: 9 Dec 2026. The Owner records the Merge_Gate deadline (UTC, earlier than 9 Dec 2026) in `bench/owner-approval.json` (task 23.1). If time runs short, cut in this order and move each cut to the README roadmap: (1) the Python to TypeScript pair (tasks 13.6, its Task_Set rows and its Catalog Skills), (2) the Catalog shrinks to the Requirement 17.3 minimum (24 Skills, 6 Subagents), (3) the Demo_Video (task 30.5, 30.6), shipping the GIF only. Requirements 1, 2 to 10, 22, 32 and 33 are never cut. If the Merge_Gate cannot pass before the deadline, `feat/submission-upgrade` and the live homepage stay as they are (Requirement 1.9).

Conventions used in every task:

- **Base** means `npm run typecheck && npm test && npm run build && npm run build:scripts`. "Accept" lists the commands Kiro runs on the task worktree before it commits. A task that adds a new check also lists that check.
- **Writer tags**: `[Kiro]` writes UI, site, visual work, hard logic (engine core, Differ Numeric_Policy, error precedence, Parity_Gate, Guard integration, claim check, benchmark scoring, loop orchestration) and the spec and brief work. `[Coder]` writes tests, wiring and boilerplate from a Kiro brief. `[Owner]` marks a step only the Owner can do.
- **Worktrees**: every task runs in `..\gg-wt\<task-id>` on branch `tw/<task-id>`, branched from the current `feat/twinport` head, created with `scripts/wt.ps1 <task-id>` (task 1.1). Two running tasks never share a worktree or a branch (Requirement 1.5).
- **Coder dispatch**: from the task worktree, `codebuddy -p "<brief>" --permission-mode acceptEdits --output-format text`. Every brief names the task id and requirement ids, the files it may touch, the files it must not touch, the acceptance commands (which Kiro has run once in this environment and seen work), and "do not commit, do not push, do not deploy". Use `-c` or `-r <id>` for a fix round. Max 2 fix rounds, then Kiro takes the task over.
- **Commits**: only Kiro commits, on `feat/twinport`, after reading the full diff and running every Accept command (Requirement 1.6). Kiro adds `package.json` script entries and `docs/evidence/evidence-index.json` entries itself at commit time (with `npm run evidence-add`), so parallel tasks never write those two files.
- **Keys**: no task writes a key value anywhere. Keys come from environment variables or the ignored `.env` only, and every evidence file passes `npm run secret-scan` before it is staged.
- **Mandatory tests**: tests that a requirement names (the parity test suite of Requirements 2 to 10 used by the Merge_Gate, the 1,000-run round trips of Requirement 4.5 and 4.6, the offline pair tests of 11.4, and the tests of 13.6, 13.7, 15.5, 16.5, 18.4, 32.6, 32.9, 1.7 and 38.9) are not optional. Only the fast-check property tests for design Properties 3 to 16 carry the `*` mark.

## Tasks

- [x] 1. Phase 0: Pivot_Branch, worktree layout, name constant and legacy guard
  - [x] 1.1 [Kiro] Create the Pivot_Branch `feat/twinport` and the worktree layout
    - Run `git status --porcelain` and `git rev-parse feat/submission-upgrade`; stop and ask the Owner if the head is not `9860492`
    - [Owner] decides what happens to the two uncommitted files of the earlier spec (`.kiro/specs/inferathon-submission-upgrade/tasks.md`, `tasks.meta.json`): commit them on `feat/submission-upgrade` as a non-spec commit, or keep them uncommitted. Kiro does not commit them on the Pivot_Branch
    - `git switch -c feat/twinport 9860492` in the main checkout (it becomes the integration checkout); `git worktree add --detach ..\gg-wt\legacy-9860492 9860492` as the Legacy_CLI baseline
    - Commit `.kiro/specs/polyglot-parity-toolkit/` as the first commit on `feat/twinport`
    - Write `scripts/wt.ps1` (create `..\gg-wt\<task-id>` on `tw/<task-id>` from the `feat/twinport` head, refuse if the path or branch exists, print `git worktree list`)
    - Check `git config core.hooksPath` returns `.githooks`; if not, ask the Owner to set it (Kiro does not change git config)
    - Accept: `git merge-base --is-ancestor 9860492 feat/twinport` exits 0; `git rev-parse feat/submission-upgrade` still prints `9860492…`; `git worktree list` shows the legacy worktree; `npm run checks` exits 0 on `feat/twinport`
    - _Requirements: 1.1, 1.2, 1.5, 32.4_

  - [x] 1.2 [Coder] Add the product-name constant, MCP SDK dependency and the `twinport` bin entry
    - Files: `src/product.ts` (display name `Twinport`, CLI name `twinport`, single constant per Requirement 23.3), `src/toolkit-cli.ts` (entry that prints `--help` and `--version` from the constant; commands are added in task 20), `package.json`, `package-lock.json`, `tests/product.test.ts`
    - Add `@modelcontextprotocol/sdk@1.32.2`, bump `zod` to `^3.25`; `bin` maps `twinport` to `dist/toolkit-cli.js` and keeps `migration-agent` to `dist/cli.js`
    - Must not touch: `src/cli.ts` and every other existing `src/` file
    - Accept: Base; `node dist/toolkit-cli.js --help` exits 0; `node dist/cli.js --help` keeps its `9860492` exit code (1, Requirement 1.7 and 18.5)
    - _Requirements: 18.5, 23.3, 23.8_

  - [x] 1.3 [Kiro] Run the USPTO search for "Twinport" and record it
    - Search case-insensitive; record date, query, live marks in Classes 9 and 42 and serial numbers in the Requirement 23 status block (spec edit, made in this task, not now)
    - If a matching live mark exists, report serial number and owner to the Owner and hold the rename (Requirement 23.7); if no result is recorded by the Merge_Gate, task 32.5 applies the former-name fallback (Requirement 23.9)
    - Accept: Requirement 23 status block names date, query and counts
    - _Requirements: 23.1, 23.6, 23.7, 23.9_

  - [x] 1.4 [Coder] Add the Legacy_CLI regression check against commit `9860492`
    - Files: `scripts/legacy-baseline.ts` (runs `node dist/cli.js` in `..\gg-wt\legacy-9860492` for help, invalid flags, `plan`, `report` and the Refuse_Path, with no LLM key in the environment, and writes exit codes), `tests/fixtures/legacy-cli/baseline.json`, `tests/legacy-cli-regression.test.ts`
    - The test runs the same argument lists against the current build and asserts identical exit codes and flag acceptance
    - Accept: Base; `npx vitest run tests/legacy-cli-regression.test.ts`
    - _Requirements: 1.7, 18.5, 23.8_

- [~] 2. Checkpoint: Phase 0
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs `npm run checks` on `feat/twinport`, confirms `feat/submission-upgrade` is unchanged and no deploy was made from `feat/twinport`

- [x] 3. Engine core: Canonical_Value, adapter interfaces and registry
  - [x] 3.1 [Kiro] Implement Canonical_Value and the engine data types
    - Files: `src/engine/canonical.ts` (tagged union, equality per Requirement 4.5, size order for the shrinker, shortest round-trip float text with `-0`), `src/engine/types.ts` (Case, Observation, UnitRef, UnitSignature, PinnedEnv, TraceEntry, ParityReport, Divergence per design Data Models)
    - Accept: Base
    - _Requirements: 2.1, 4.5, 4.7, 8.9_

  - [x] 3.2 [Kiro] Implement adapter interfaces and the adapter registry mechanism
    - Files: `src/adapters/types.ts` (SourceAdapter with discoverUnits, readSignature, harvestRealInputs, runCase; TargetAdapter with build, runCase; TypeMapRow, ErrorMapRow, ToolchainReq), `src/adapters/registry.ts` (`createRegistry(pairs)`, lookup, list of pair names, unknown-pair error listing every registered pair before any toolchain query, toolchain version query with a 10 s limit recorded in the Audit_Log, missing-toolchain stop with install hint, Type_Map and Error_Map table printing)
    - The registry is the only engine-side module allowed to name a language
    - Accept: Base
    - _Requirements: 2.1, 2.3, 2.4, 2.5, 2.6_

  - [x] 3.3 [Coder] Write fixture adapters, registry tests and the no-language-branch static check
    - Files: `tests/helpers/fixture-adapters.ts` (in-memory deterministic Source and Target adapters with planted behaviours: correct, one-operator mutant, alternating output, throw, timeout, no observation), `tests/adapters/registry.test.ts`, `tests/engine/no-language-branch.test.ts` (scans `src/engine/**` for comparisons against registered language names; exits non-zero on any hit)
    - Accept: Base; `npx vitest run tests/adapters tests/engine/no-language-branch.test.ts`
    - _Requirements: 2.2, 2.4, 2.5, 2.6_

- [x] 4. Engine core: runner harness, child-process runner and Pinned_Environment
  - [x] 4.1 [Kiro] Implement the child runner, harness protocol and run configuration
    - Files: `src/engine/harness-protocol.ts` (zod schemas for the Case line and Observation line), `src/engine/child-runner.ts` (spawn with only user-declared and toolchain variables, 10 s wall limit per Case, kill the process tree within 2 s with `taskkill /T /F` on Windows, `throw`/`timeout` Observation, 1,048,576-byte stdout cap), `src/engine/pinned-env.ts` (defaults, validation, zone × locale cross product up to 25, secret-flagged values not printed), `src/engine/run-config.ts` (case budget, float tolerances with reasons, message matching, validation before any recording)
    - Accept: Base
    - _Requirements: 2.7, 2.8, 3.2, 6.1, 6.2, 6.4, 6.8, 6.9, 7.10, 8.7, 32.1_

  - [x] 4.2 [Kiro] Extend the Guard and add the per-run sandbox output directory
    - Files: `src/guard.ts` (rules for every target language: write outside sandbox denied, `git push` denied, commit or checkout on the source checkout denied, key-file read denied incl. `..`, absolute and case variants, network to hosts other than SIE and LLM endpoints denied, write without `--approve` gated), `src/engine/sandbox.ts` (every write, exec, git and network action goes through `Guard.check` and is recorded with rule id and outcome in the Audit_Log)
    - Must not change existing rule ids or Legacy_CLI behaviour
    - Accept: Base; `npx vitest run tests/guard.test.ts tests/legacy-cli-regression.test.ts`
    - _Requirements: 3.8, 10.3, 10.9, 13.5_

  - [x] 4.3 [Kiro] Write the Pinned_Environment preambles for each harness
    - Files: `harness/node/preamble.mjs` (pin `Date.now`, no-arg `Date`, `performance.now`, `TZ`, default `Intl` locale, seeded `Math.random`, reapplied per Case), `harness/python/twinport_preamble.py` (`time.time`, `datetime.now`/`utcnow`, `TZ` + `time.tzset()` where available, `locale.setlocale`, `random.seed`), `harness/go/go.mod`, `harness/go/twinport/pin.go` (injected `now` seam, zone via `TZ`, locale tag, seeded `*rand.Rand`)
    - Accept: Base; `node --check harness/node/preamble.mjs`; `python -m py_compile harness/python/twinport_preamble.py`; `go vet ./...` in `harness/go` via `GO_BIN`
    - _Requirements: 6.3_

  - [x] 4.4 [Coder] Write the runner loops for Node, Python and Go
    - Files: `harness/node/runner.mjs` (awaits promises: fulfilled → return, rejected → throw, unsettled → timeout), `harness/python/twinport_runner.py`, `harness/go/runner/main.go.tmpl`; each reads one Case line from stdin, applies the preamble, runs the Unit once, writes one Observation line to stdout, diagnostics to stderr only
    - Must not touch: preamble files from 4.3
    - Accept: Base; the three syntax checks from 4.3 plus `node --check harness/node/runner.mjs` and `python -m py_compile harness/python/twinport_runner.py`
    - _Requirements: 2.1, 3.2, 3.3_

  - [x] 4.5 [Coder] Test the child runner, harness protocol, Pinned_Environment and Guard extension
    - Files: `tests/engine/child-runner.test.ts` (timeout kills child and grandchild within 2 s, next Case continues, a planted fake variable in the parent does not reach the child, stdout cap → unrecordable), `tests/engine/pinned-env.test.ts`, `tests/engine/run-config.test.ts`, `tests/harness/protocol.test.ts` (each runner on a fixture Unit under a pinned instant, zone, locale and seed), `tests/guard-engine.test.ts`
    - A missing toolchain fails the test with its name; it never skips
    - Accept: Base; `npx vitest run tests/engine tests/harness tests/guard-engine.test.ts`
    - _Requirements: 2.7, 2.8, 6.1, 6.2, 6.3, 6.4, 6.8, 6.9, 10.3, 11.7_

- [x] 5. Engine core: Trace_Codec
  - [x] 5.1 [Kiro] Implement the Trace_Codec
    - File: `src/engine/trace-codec.ts` (metadata line, one entry per line, LF only, escape every control character, deterministic map and set order, SHA-256 digest over entry lines, the ten named parse-error reasons with 1-based line numbers and zero entries, limits of Requirement 4.8, redaction of key values in stdout and recorded variables through `src/redact.ts` before writing)
    - Accept: Base
    - _Requirements: 3.5, 4.1, 4.2, 4.3, 4.4, 4.7, 4.8, 32.7_

  - [x] 5.2 [Coder] Write shared fast-check arbitraries
    - File: `tests/helpers/arbitraries.ts` (Canonical of every type with NaN, ±Infinity, −0, integers past ±2^53, lone surrogates, combining marks, decimals with trailing zeros, datetimes with and without zone, nested lists, maps and sets up to depth limits; Observation, Observation pairs, TraceEntry, UnitSignature, PinnedEnv)
    - Accept: Base
    - _Requirements: 4.5, 4.6_

  - [x] 5.3 [Coder] Property test for trace entry round trip (mandatory)
    - **Property 1: Trace entry round trip**
    - **Validates: Requirements 4.5**
    - File: `tests/engine/trace-entry-roundtrip.prop.test.ts`; at least 1,000 runs, failing seed printed, tag comment `Feature: polyglot-parity-toolkit, 1 - Trace entry round trip`
    - Accept: Base; `npx vitest run tests/engine/trace-entry-roundtrip.prop.test.ts`

  - [x] 5.4 [Coder] Property test for trace file canonical form and idempotence (mandatory)
    - **Property 2: Trace file canonical form and idempotence**
    - **Validates: Requirements 4.6, 4.4**
    - File: `tests/engine/trace-file-roundtrip.prop.test.ts`; at least 1,000 runs, failing seed printed
    - Accept: Base; `npx vitest run tests/engine/trace-file-roundtrip.prop.test.ts`

  - [x] 5.5 [Coder] Example tests for the Trace_Codec
    - File: `tests/engine/trace-codec.test.ts` (each malformed-file reason with its line number, the distinct pairs of Requirement 4.7, each limit of Requirement 4.8, planted fake key in stdout is written as `[redacted]`)
    - Accept: Base; `npx vitest run tests/engine/trace-codec.test.ts`
    - _Requirements: 4.2, 4.3, 4.7, 4.8, 32.7_

- [x] 6. Engine core: Recorder
  - [x] 6.1 [Kiro] Implement the Recorder
    - Files: `src/engine/recorder.ts` (Real_Inputs first in read order then Generated_Inputs from a CaseSource, dedupe equal Real_Inputs, skipped non-literal count, each Case run twice in separate children with a Nondeterminism_Signal and no Trace_File on any difference, one entry per (zone, locale), unrecordable Cases with reason, zero recorded Cases → non-zero exit and no Trace_File, writes only through `src/engine/sandbox.ts`), `src/engine/fixture-file.ts` (user fixture parsing with 1-based line errors and Unit_Signature checks)
    - Accept: Base
    - _Requirements: 3.1, 3.2, 3.4, 3.6, 3.7, 3.8, 3.9, 3.10, 6.4, 6.6_

  - [x] 6.2 [Coder] Example tests for the Recorder
    - File: `tests/engine/recorder.test.ts` (ordering, dedupe, alternating adapter → refusal, unrecordable listing, zero Cases, source checkout file list and SHA-256 unchanged, fixture file errors, promise outcomes)
    - Accept: Base; `npx vitest run tests/engine/recorder.test.ts`
    - _Requirements: 3.1, 3.3, 3.4, 3.7, 3.8, 3.9, 3.10, 6.6_

  - [x] 6.3 [Coder] Property test for Recorder determinism
    - **Property 4: Recorder determinism**
    - **Validates: Requirements 3.6**
    - File: `tests/engine/recorder-determinism.prop.test.ts`; at least 100 runs with fixture adapters
    - Accept: Base; `npx vitest run tests/engine/recorder-determinism.prop.test.ts`

- [x] 7. Engine core: Replayer
  - [x] 7.1 [Kiro] Implement the Replayer
    - File: `src/engine/replayer.ts` (digest check before any Case → "trace tampered" with both digests in the Audit_Log; build first → "build failed" with exit code and last 50 lines; skip unrecordable Cases and list them; replay each entry under its zone and locale; each Case twice on the target with a Nondeterminism_Signal on difference; missing target Observation carried as an adapter reason)
    - Accept: Base
    - _Requirements: 5.1, 5.7, 5.9, 5.10, 6.7_

  - [x] 7.2 [Coder] Example tests for the Replayer
    - File: `tests/engine/replayer.test.ts`
    - Accept: Base; `npx vitest run tests/engine/replayer.test.ts`
    - _Requirements: 5.1, 5.7, 5.9, 5.10, 6.7_

- [x] 8. Engine core: Differ, Numeric_Policy and Error_Map comparison
  - [x] 8.1 [Kiro] Implement the Differ and the Numeric_Policy
    - Files: `src/engine/numeric-policy.ts` (exact ints, decimal normalisation keeping sign, exact binary64 floats, NaN = NaN, −0 ≠ +0, declared absolute or relative tolerance folding −0/+0 and keeping NaN and infinity rules, "type" and "overflow" against Type_Map widths), `src/engine/differ.ts` (outcome, value, error kind via Error_Map, message only when matching is set, stdout after `\r\n` → `\n`, every Case compared, one Divergence per Case in the order outcome → unmapped error → error kind → error message, report fields of Requirement 9.7, numbers printed in Trace_Codec text)
    - Accept: Base
    - _Requirements: 5.2, 5.3, 8.1, 8.2, 8.3, 8.4, 8.5, 8.8, 8.9, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

  - [x] 8.2 [Coder] Example tests for the Differ
    - File: `tests/engine/differ.test.ts` (0.3 vs 0.30000000000000004, "1.50" = "1.5", "-0" ≠ "0", integer 1 vs float 1.0 → "type", Python `round(2.5)` = 2 vs JS `Math.round(2.5)` = 3, Python `-5 // 3` = −2 vs Go `-5 / 3` = −1, `int64` overflow, tolerance accepted and each rejected tolerance rule, CRLF stdout, unmapped error)
    - Accept: Base; `npx vitest run tests/engine/differ.test.ts`
    - _Requirements: 8.1, 8.2, 8.3, 8.5, 8.7, 8.8, 9.2, 9.5_

  - [x] 8.3 [Coder] Property test for self-parity
    - **Property 3: Self-parity (Differ reflexivity)**
    - **Validates: Requirements 5.8**
    - File: `tests/engine/differ-self-parity.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/differ-self-parity.prop.test.ts`

  - [x] 8.4 [Coder] Property test for numeric comparison
    - **Property 8: Numeric comparison under the policy**
    - **Validates: Requirements 8.1, 8.3, 8.4, 8.5**
    - File: `tests/engine/differ-numeric.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/differ-numeric.prop.test.ts`

  - [x] 8.5 [Coder] Property test for decimal normalisation
    - **Property 9: Decimal normalisation**
    - **Validates: Requirements 8.2**
    - File: `tests/engine/differ-decimal.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/differ-decimal.prop.test.ts`

  - [x] 8.6 [Coder] Property test for integer overflow detection
    - **Property 10: Integer overflow detection**
    - **Validates: Requirements 8.8**
    - File: `tests/engine/differ-overflow.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/differ-overflow.prop.test.ts`

  - [x] 8.7 [Coder] Property test for Divergence precedence
    - **Property 11: Divergence precedence**
    - **Validates: Requirements 9.1, 9.2, 9.3, 9.5, 9.6**
    - File: `tests/engine/differ-precedence.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/differ-precedence.prop.test.ts`

- [x] 9. Engine core: Fuzzer, Edge_Set and shrinker
  - [x] 9.1 [Kiro] Implement the Fuzzer
    - Files: `src/engine/prng.ts` (counter-based splitmix64), `src/engine/edge-set.ts` (exact lists of Requirement 7.2 to 7.5), `src/engine/fuzzer.ts` (one Case per Edge_Set value per parameter, integer tuples on the first two integer parameters, N random Cases with default 200 and range 0 to 100,000, unrepresentable Cases counted as Divergences), `src/engine/shrinker.ts` (greedy replay-based, at most 1,000 steps or 60 s, same diverging field; shrunk Case recorded into the Trace_File through the Recorder with the digest recomputed)
    - Accept: Base
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10_

  - [x] 9.2 [Coder] Example tests for the Fuzzer
    - Files: `tests/engine/fuzzer.test.ts` (Edge_Set values exact, tuples, budget and seed bounds, Parity_Report counts, shrink recorded and digest recomputed, unrepresentable listing), `tests/fixtures/fuzzer/golden-seed-1.json` (cross-machine golden Cases for seed 1)
    - Accept: Base; `npx vitest run tests/engine/fuzzer.test.ts`
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10_

  - [x] 9.3 [Coder] Property test for Fuzzer determinism
    - **Property 5: Fuzzer determinism**
    - **Validates: Requirements 7.9**
    - File: `tests/engine/fuzzer-determinism.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/fuzzer-determinism.prop.test.ts`

  - [x] 9.4 [Coder] Property test for Edge_Set coverage
    - **Property 6: Fuzzer Edge_Set coverage**
    - **Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6**
    - File: `tests/engine/fuzzer-coverage.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/fuzzer-coverage.prop.test.ts`

  - [x] 9.5 [Coder] Property test for shrinker monotonicity
    - **Property 7: Shrinker monotonicity**
    - **Validates: Requirements 7.7**
    - File: `tests/engine/shrinker.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/shrinker.prop.test.ts`

- [x] 10. Engine core: Parity_Gate and the guard, audit, refuse, stub and cost chain
  - [x] 10.1 [Kiro] Implement the Parity_Gate and the engine run
    - Files: `src/engine/parity-gate.ts` (verdict "parity" only on build 0, Stub_Gate clean, at least 1 Case replayed and zero Divergences; else "failed" with first failing check build → stub → no cases → divergence; "trace tampered"; verdict from exit codes and Differ output only), `src/engine/parity-report.ts` (every field of design ParityReport, numeric policy text, counts per zone and locale), `src/engine/refuse.ts` (Nondeterminism_Signal → Refuse_Path before any LLM call, zero files, zero tokens), `src/engine/engine-run.ts` (record → replay → diff → fuzz → gate, Audit_Log entry per verdict, Patch_Artifact through `src/patch.ts` only at "parity", Cost_Ledger zeros when no LLM or SIE call, "no SIE" label)
    - Accept: Base
    - _Requirements: 5.3, 5.4, 5.5, 5.6, 5.11, 5.12, 6.5, 8.6, 10.1, 10.2, 10.4, 10.5, 10.7, 10.10_

  - [x] 10.2 [Kiro] Extend the Stub_Gate markers to the P0 target languages
    - File: `src/verifier/stub-gate.ts` (Python `pass`-only body, `raise NotImplementedError`, JS/TS `throw new Error("not implemented")`, file and 1-based line in the result)
    - Accept: Base; `npx vitest run tests/stub-gate.test.ts`
    - _Requirements: 10.6_

  - [x] 10.3 [Coder] Example and integration tests for the gate and the engine run
    - Files: `tests/engine/parity-gate.test.ts`, `tests/engine/engine-run.test.ts` (fixture pipeline: correct port → "parity" with one Patch_Artifact; mutant → "failed" with named Case; tampered trace; build failure; Guard denial leaves files unchanged and returns the rule id; refusal records zero tokens), `tests/stub-gate-languages.test.ts`
    - Accept: Base; `npx vitest run tests/engine tests/stub-gate-languages.test.ts`
    - _Requirements: 5.3, 5.5, 5.6, 5.7, 5.11, 10.1, 10.2, 10.4, 10.5, 10.6, 10.7, 10.9_

  - [x] 10.4 [Coder] Property test for the Parity_Gate verdict
    - **Property 12: Parity_Gate verdict**
    - **Validates: Requirements 10.1, 5.3, 5.5**
    - File: `tests/engine/parity-gate.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/engine/parity-gate.prop.test.ts`

  - [x] 10.5 [Coder] Property test for audit chain integrity
    - **Property 16: Audit chain integrity**
    - **Validates: Requirements 10.2, 33.7**
    - File: `tests/audit-chain.prop.test.ts`; at least 100 runs over `src/audit.ts`
    - Accept: Base; `npx vitest run tests/audit-chain.prop.test.ts`

- [~] 11. Checkpoint: engine core
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks` and `npx vitest run tests/engine tests/adapters tests/harness`; confirms `feat/submission-upgrade` unchanged

- [x] 12. Four pairs: language adapters
  - [x] 12.1 [Coder] Implement the Node adapter for TypeScript and JavaScript
    - Files: `src/adapters/lang/node.ts` (discover Units and read signatures with the TypeScript compiler API, reusing `src/planner/` where it fits; JSDoc types for JavaScript; harvest literal test calls; TS target build with `tsc`; run Cases through `harness/node/runner.mjs`), `tests/adapters/node-adapter.test.ts`
    - Accept: Base; `npx vitest run tests/adapters/node-adapter.test.ts`
    - _Requirements: 2.1, 3.3, 3.4_

  - [x] 12.2 [Coder] Implement the Python adapter
    - Files: `src/adapters/lang/python.ts`, `harness/python/twinport_signature.py` (type hints via `ast`), `harness/python/twinport_harvest.py` (literal calls in pytest and unittest files), `tests/adapters/python-adapter.test.ts`
    - Accept: Base; `npx vitest run tests/adapters/python-adapter.test.ts`
    - _Requirements: 2.1, 3.4_

  - [x] 12.3 [Coder] Implement the Go target adapter
    - Files: `src/adapters/lang/go.ts` (build with the existing `GO_BIN` lookup from `src/verifier/index.ts`, render `harness/go/runner/main.go.tmpl` around the port, run Cases), `tests/adapters/go-adapter.test.ts`
    - Must not touch: `src/verifier/index.ts`
    - Accept: Base; `npx vitest run tests/adapters/go-adapter.test.ts`
    - _Requirements: 2.1, 5.9_

  - [x] 12.4 [Kiro] Implement the Nondeterminism_Signal scanners for the source languages
    - Files: `src/adapters/scan/node.ts`, `src/adapters/scan/python.ts`, `harness/python/twinport_scan.py` (threads, goroutine-like async work left unawaited, network, filesystem writes, unseeded randomness, clock or locale sources the adapter cannot pin; each signal with kind, file and 1-based line)
    - Accept: Base
    - _Requirements: 6.5, 10.4_

  - [x] 12.5 [Coder] Tests for the scanners
    - File: `tests/adapters/scan.test.ts` (one fixture per signal kind, date-fns `parse`-style locale and clock signals refused)
    - Accept: Base; `npx vitest run tests/adapters/scan.test.ts`
    - _Requirements: 6.5, 10.4_

- [x] 13. Four pairs: registration and offline parity tests
  - [x] 13.1 [Kiro] Register the four P0 Adapter_Pairs with their Type_Map and Error_Map
    - Files: `src/adapters/pairs/ts-go.ts`, `src/adapters/pairs/py-go.ts`, `src/adapters/pairs/js-ts.ts`, `src/adapters/pairs/py-ts.ts` (tables from design Data Models, `timeout` → `timeout`, toolchain variables and install hints), `src/adapters/index.ts` (default registry)
    - Accept: Base
    - _Requirements: 2.6, 9.1, 11.1_

  - [x] 13.2 [Coder] Test the pair tables
    - File: `tests/adapters/pair-tables.test.ts` (one Type_Map row per Canonical_Value type, integer widths, `timeout` entry, table printing lists every row)
    - Accept: Base; `npx vitest run tests/adapters/pair-tables.test.ts`
    - _Requirements: 2.6, 9.1_

  - [x] 13.3 [Coder] Offline parity test for TypeScript to Go (mandatory)
    - Files: `tests/pairs/ts-go.offline.test.ts`, `tests/fixtures/pairs/ts-go/` (source Unit, correct Go port, port with one changed arithmetic operator or constant)
    - Correct port → "parity"; mutant → "failed" naming at least one diverging Case; no network, no key; missing toolchain fails with its name
    - Accept: Base; `npx vitest run tests/pairs/ts-go.offline.test.ts`
    - _Requirements: 11.4, 11.7_

  - [x] 13.4 [Coder] Offline parity test for Python to Go (mandatory)
    - Files: `tests/pairs/py-go.offline.test.ts`, `tests/fixtures/pairs/py-go/` (use floor division so the mutant is the Go truncation case)
    - Accept: Base; `npx vitest run tests/pairs/py-go.offline.test.ts`
    - _Requirements: 11.4, 11.7_

  - [x] 13.5 [Coder] Offline parity test for JavaScript to TypeScript (mandatory)
    - Files: `tests/pairs/js-ts.offline.test.ts`, `tests/fixtures/pairs/js-ts/`
    - Accept: Base; `npx vitest run tests/pairs/js-ts.offline.test.ts`
    - _Requirements: 11.4, 11.7_

  - [x] 13.6 [Coder] Offline parity test for Python to TypeScript (mandatory; first item in the Deadline cut order)
    - Files: `tests/pairs/py-ts.offline.test.ts`, `tests/fixtures/pairs/py-ts/` (use `round()` half-even so the mutant is `Math.round`)
    - If the pair is cut, remove `src/adapters/pairs/py-ts.ts` from the default registry in the same commit and add the roadmap entry in task 32.4
    - Accept: Base; `npx vitest run tests/pairs/py-ts.offline.test.ts`
    - _Requirements: 11.4, 11.7, 11.8_

- [~] 14. Checkpoint: four pairs
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks` and `npx vitest run tests/pairs tests/adapters`

- [x] 15. MCP_Server
  - [x] 15.1 [Kiro] Implement the MCP_Server with nine tools, Guard gating and the session Audit_Log
    - Files: `src/mcp/server.ts` (`McpServer` + `StdioServerTransport`, stdout protocol only, diagnostics on stderr), `src/mcp/tools.ts` (zod schemas naming every field and whether it is required; `list_pairs`, `plan`, `record`, `replay`, `fuzz`, `gate`, `parity_report`, `audit_verify`, `evidence_check`), `src/mcp/session-log.ts` (one Audit_Log per process, entry before every response, redacted), `src/mcp/main.ts` (entry; approval only from the start-time `--approve` flag)
    - Launcher decision for the plugins: Kiro adds `bin` `twinport-mcp` → `dist/mcp/main.js` at commit time; plugin entries call `twinport-mcp` with no absolute path
    - Accept: Base; `node dist/mcp/main.js` answers a tools list request over stdio
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.8, 13.9, 13.10, 32.7_

  - [x] 15.2 [Coder] MCP client integration test (mandatory)
    - Files: `tests/helpers/mcp-client.ts`, `tests/mcp/mcp-client.test.ts` (start with Guard approval, nine tool names, record a fixture Unit, replay a port with one planted divergence, verdict "failed" with Divergence count ≥ 1, no network, no key, under 120 s)
    - Accept: Base; `npx vitest run tests/mcp/mcp-client.test.ts`
    - _Requirements: 13.1, 13.7, 13.10_

  - [x] 15.3 [Coder] MCP secret transcript test (mandatory)
    - File: `tests/mcp/mcp-secrets.test.ts` (planted test key value in the server environment, denied `.env` read incl. `..`, absolute and case variants, full transcript and session Audit_Log scanned by Secret_Scan with zero findings)
    - Accept: Base; `npx vitest run tests/mcp/mcp-secrets.test.ts`
    - _Requirements: 13.5, 13.6, 32.7_

  - [x] 15.4 [Coder] MCP error, approval and audit tests
    - File: `tests/mcp/mcp-errors.test.ts` (schema-invalid call names each field and the session keeps answering; approval field in arguments ignored; denied and needs-approval results carry the rule id; `audit_verify` reports the session chain intact; replay, fuzz and gate results match the written Parity_Report)
    - Accept: Base; `npx vitest run tests/mcp/mcp-errors.test.ts`
    - _Requirements: 13.3, 13.4, 13.8, 13.9, 13.10_

- [~] 16. Checkpoint: MCP
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks` and `npx vitest run tests/mcp`

- [x] 17. Plugins and Catalog: Catalog_Generator and plugin packages
  - [x] 17.1 [Kiro] Implement the Catalog_Generator and the Skill_Templates
    - Files: `src/catalog/generator.ts` (deterministic render, LF, no timestamp, path, user or machine name; missing parameter or render failure exits non-zero naming the template and parameter and leaves committed files unchanged; names from `src/product.ts`), `src/catalog/task-kinds.ts` (9 task kinds, 6 roles), `templates/skills/*.md.tmpl` (9 kinds plus the pair-agnostic `port` Skill of Requirement 14.5 that runs plan, record, port, replay, fuzz, gate through MCP and stops on any non-"parity" result), `templates/agents/*.md.tmpl` (6 roles)
    - Every Skill that edits files tells the agent to run the Parity_Gate after its last change and report done only at "parity"
    - Open count: the design says 36 Skills; Requirement 14.5 adds `port`. Kiro states the final count in the brief; surfaces print only the generator's output count (Requirement 17.3)
    - Accept: Base
    - _Requirements: 14.5, 14.6, 17.1, 17.2, 17.4, 17.7, 17.9, 23.3_

  - [x] 17.2 [Coder] Write the plugin shells and the catalog build, then render the plugins
    - Files: `src/catalog/plugin-shells.ts`, `src/catalog/build.ts` (generator + shells → output tree), `scripts/catalog-gen.ts`, `templates/plugins/claude/**` (`.claude-plugin/plugin.json`, one stdio `mcpServers` entry, no root `CLAUDE.md`), `templates/plugins/codex/**` (`.codex-plugin/plugin.json` with `skills: "./skills/"` and `mcpServers: "./.mcp.json"`, `.mcp.json`, `AGENTS.md` block with start and end markers), `templates/plugins/cursor/**` (`rules/twinport-parity.mdc` with `alwaysApply: true` and description, `mcp.json` with one stdio entry); generated `plugins/claude/**`, `plugins/codex/**`, `plugins/cursor/**`, `site/docs-src/skills-and-agents.md`
    - Keys named only by environment variable name
    - Must not touch: `src/catalog/generator.ts`, `templates/skills/**`, `templates/agents/**`
    - Accept: Base; `node dist-scripts/scripts/catalog-gen.js` twice gives no `git diff`; `npm run secret-scan`
    - _Requirements: 14.1, 14.2, 14.3, 14.7, 15.1, 15.2, 15.3, 15.5, 16.1, 16.4, 17.6, 32.6_

  - [x] 17.3 [Coder] Write the Catalog check
    - Files: `scripts/catalog-check.ts` (fresh render vs committed Catalog and docs page, missing and stray files, name and description rules, duplicate names, Codex vs Claude Skill sets and invocation-only differences, Parity_Gate instruction rule, printed counts in README, Homepage and Docs_Site equal to generator output), `tests/catalog/catalog-check.test.ts`
    - Accept: Base; `node dist-scripts/scripts/catalog-check.js` exits 0; a planted stray file makes it exit non-zero with the path
    - _Requirements: 15.6, 17.3, 17.5, 17.7, 17.8_

  - [x] 17.4 [Coder] Property test for Catalog determinism, counts and naming
    - **Property 13: Catalog determinism, counts and naming**
    - **Validates: Requirements 17.1, 17.2, 17.3, 17.4**
    - File: `tests/catalog/catalog.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/catalog/catalog.prop.test.ts`

  - [x] 17.5 [Coder] Offline plugin checks (mandatory)
    - Files: `tests/catalog/cursor-plugin.test.ts` (Requirement 16.5), `tests/catalog/codex-mcp-entry.test.ts` (start the MCP_Server from the Codex `.mcp.json` entry, nine tools within 10 s), `tests/catalog/no-literal-keys.test.ts` (manifests, `.mcp.json`, `mcp.json` and README and Docs MCP snippets reference keys by variable name only)
    - Accept: Base; `npx vitest run tests/catalog`
    - _Requirements: 15.5, 16.2, 16.5, 32.6_

- [x] 18. Plugins and Catalog: validation and install runs on this machine
  - [x] 18.1 [Kiro] Run `claude plugin validate` and record it
    - Run `claude plugin validate .` in `plugins/claude`; record command, Claude Code version, exit code and full output in `docs/evidence/plugins/claude-validate-<date>.txt`
    - Accept: exit 0 with zero errors; `npm run secret-scan`
    - _Requirements: 14.4_

  - [x] 18.2 [Kiro] Run the Claude Code, Codex and Cursor install steps once and record them
    - Files: `docs/evidence/install/claude-<date>.txt`, `docs/evidence/install/codex-plugin-<date>.txt`, `docs/evidence/install/codex-agents-skills-<date>.txt`, `docs/evidence/install/cursor-<date>.txt` (date, tool version, each command with exit code and output, the `port` Skill and nine tools listed; `cursor-agent mcp list-tools` within 60 s), redacted
    - A failing step stays in evidence; Docs and README mark it "not verified" or "unverified" (tasks 27.6, 32.4)
    - Accept: every recorded command exits 0 or is marked as failed; `npm run secret-scan`; `npm run evidence-check`
    - _Requirements: 14.8, 14.9, 15.4, 15.7, 16.3, 16.6_

- [~] 19. Checkpoint: plugins and Catalog
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks`, `node dist-scripts/scripts/catalog-check.js` and `claude plugin validate plugins/claude`

- [x] 20. Toolkit_CLI
  - [x] 20.1 [Kiro] Implement the CLI core: dispatch, `gate` and `port`
    - Files: `src/toolkit-cli.ts` (dispatch table), `src/toolkit-cli/commands/gate.ts` (prints verdict and report path; exit 0 only at "parity", 1 otherwise), `src/toolkit-cli/commands/port.ts`, `src/engine/port.ts` (plan → record → LLM port → replay → fuzz → gate for one Unit; toolchain query before any LLM call; SIE_Context when an SIE key is configured, "no SIE" otherwise; Cost_Ledger per Unit), `src/analyst/prompts.ts` (per-target porting prompts)
    - Accept: Base; `npx vitest run tests/legacy-cli-regression.test.ts`
    - _Requirements: 2.3, 5.6, 10.7, 10.8, 10.10, 18.2_

  - [x] 20.2 [Coder] Implement the remaining commands and flag plumbing
    - Files: `src/toolkit-cli/args.ts`, `src/toolkit-cli/help.ts`, `src/toolkit-cli/commands/init.ts`, `pairs.ts`, `plan.ts`, `record.ts`, `replay.ts`, `fuzz.ts`, `report.ts`, `audit-verify.ts`, and the registration lines in `src/toolkit-cli.ts`
    - Exit code 2 with usage on stderr for unknown command or flag, missing argument and missing path; `init` writes only the run configuration file and refuses to overwrite without `--approve`
    - Must not touch: `gate.ts`, `port.ts`, `src/engine/**`
    - Accept: Base; `node dist/toolkit-cli.js --help` lists every registered command
    - _Requirements: 2.5, 2.6, 18.3, 18.6, 18.7, 18.8_

  - [x] 20.3 [Coder] CLI tests (help test mandatory)
    - Files: `tests/cli/help.test.ts` (every flag of every command appears in its `--help` with a description and an example), `tests/cli/errors.test.ts`, `tests/cli/init.test.ts`, `tests/cli/no-llm.test.ts` (no LLM key in env, zero LLM calls), `tests/cli/gate-exit.test.ts`, and the bin cases in `tests/legacy-cli-regression.test.ts`
    - Accept: Base; `npx vitest run tests/cli tests/legacy-cli-regression.test.ts`
    - _Requirements: 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8, 1.7_

  - [x] 20.4 [Kiro] Record and gate the date-fns `isValid` Unit against the existing Go port
    - Run `twinport record` and `twinport gate` with every Real_Input from the date-fns `isValid` tests, every applicable Edge_Set value and a budget of at least 100; commit Trace_File, Parity_Report, Audit_Log and Cost_Ledger under `docs/evidence/pairs/ts-go/isValid/`
    - Accept: `twinport gate` exits 0 with verdict "parity"; `npm run evidence-check`; `npm run secret-scan`
    - _Requirements: 11.2_

  - [x] 20.5 [Kiro] Run live ports for at least three public Units per P0 pair
    - `twinport port` with a live LLM (keys from the environment), Units from public repos with URL, 40-character SHA and licence; zero hand edits; evidence under `docs/evidence/pairs/<pair>/<unit>/` with Trace_File, Parity_Report, Audit_Log (model name), Cost_Ledger and port; Python to TypeScript last
    - Accept: `npm run evidence-check`; `npm run secret-scan`; each Unit has a recorded verdict
    - _Requirements: 11.3, 11.5_

  - [x] 20.6 [Kiro] Run the CLI and MCP install commands once and record them
    - File: `docs/evidence/install/cli-mcp-<date>.txt` (date, Node version, each command with exit code and output)
    - Accept: `npm run evidence-check`; `npm run secret-scan`
    - _Requirements: 25.8, 26.7, 31.8_

- [~] 21. Checkpoint: CLI
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks`, `npx vitest run tests/cli tests/legacy-cli-regression.test.ts` and `npm run evidence-check`

- [x] 22. Benchmark: Task_Set sourcing, Held_Out_Traces and Dev/Test split
  - [x] 22.1 [Coder] Write the Task_Set schema and verifier
    - Files: `src/bench/task-set.ts` (fields, unique ids, 40-character SHA, OSI SPDX list, tags with source lines, split field and seed), `scripts/task-set-verify.ts` (clone without credentials, check the licence file at the pinned commit, print each failing task id and check), `tests/bench/task-set.test.ts`
    - Accept: Base; `npx vitest run tests/bench/task-set.test.ts`
    - _Requirements: 19.1, 19.2, 19.3, 19.7_

  - [x] 22.2 [Kiro] Source the real Task_Set
    - File: `bench/task-set.json` (20 to 40 tasks, at least 5 per shipped P0 pair, candidates from the design sourcing plan: date-fns, cpython `colorsys`/`calendar`/`fractions`, `ms`, lodash number helpers; each pair tagged with integer-division-or-remainder, rounding, date-time-or-locale and error-path with source lines)
    - Accept: `node dist-scripts/scripts/task-set-verify.js bench/task-set.json` exits 0
    - _Requirements: 19.1, 19.2, 19.3_

  - [x] 22.3 [Kiro] Implement and apply the seeded Dev/Test split
    - Files: `src/bench/split.ts` (seeded draw per pair, Test_Split 40 to 50 %, at least 2 tasks of each pair per split), `bench/task-set.json` (split and seed written)
    - Commit this before any run of Iteration 1; the commit time is checked by task 25.1
    - Accept: Base; `node dist-scripts/scripts/task-set-verify.js bench/task-set.json`
    - _Requirements: 19.5, 38.6_

  - [x] 22.4 [Coder] Tests for the split
    - File: `tests/bench/split.test.ts`
    - Accept: Base; `npx vitest run tests/bench/split.test.ts`
    - _Requirements: 38.6_

  - [x] 22.5 [Kiro] Record Held_Out_Traces into private storage
    - Files: `src/bench/held-out.ts`, `scripts/held-out-record.ts`, `bench/held-out-manifest.json` (task id and digest only)
    - Each trace has every Real_Input (at least 1) and at least 50 Generated_Inputs covering the Edge_Set, is recorded twice with equal digests and no Nondeterminism_Signal, and uses a seed different from every Toolkit_Arm Fuzzer seed; traces and Test_Split artefacts live under `%LOCALAPPDATA%\twinport-bench\private\`, outside the repo, the task snapshots and every path given to the loop's analysis and change steps
    - Kiro verifies on the first run that the Codex sandbox cannot read the private directory; if it can, Kiro stops and reports to the Owner before any scored run
    - Accept: Base; `node dist-scripts/scripts/held-out-record.js --verify` exits 0
    - _Requirements: 19.4, 19.6, 19.7, 38.8_

  - [x] 22.6 [Coder] Write the benchmark leak check (mandatory)
    - Files: `scripts/bench-leak-check.ts` (fails when a Skill template, Subagent template, adapter, Fuzzer, Edge_Set or `src/bench/**` file holds a Task_Set id, repo URL, or source file and symbol, excluding the Task_Set, Held_Out_Trace files and test fixtures; prints file, line and task id), `tests/bench/leak-check.test.ts`
    - Kiro adds it to `npm run checks` at commit time
    - Accept: Base; `node dist-scripts/scripts/bench-leak-check.js` exits 0; `npm run checks`
    - _Requirements: 38.9_

- [ ] 23. Benchmark: Benchmark_Harness on Codex CLI, scorer and Benchmark_Table
  - [x] 23.1 [Owner] Approve the benchmark setup in writing
    - Kiro drafts `bench/owner-approval.json` (Coding_Agent `codex` with the version from `codex --version`, model id `gpt-6.2-sol`, reasoning effort `high`, subscription plan name, Run-count cap 400, Merge_Gate deadline in UTC before 9 Dec 2026) and `bench/prices.json` (per-token prices labelled "estimated")
    - [Owner] approves the file contents in writing; Kiro commits both files before the first scored run
    - Accept: `git log -1 --format=%cI -- bench/owner-approval.json` is earlier than the first run start time
    - _Requirements: 20.5, 20.10_

  - [x] 23.2 [Coder] Write the Codex driver and transcript redaction
    - Files: `src/bench/codex-driver.ts` (`codex exec -m <model> -c model_reasoning_effort=<effort> --json -s workspace-write -C <snapshot> --skip-git-repo-check --ignore-user-config` with a per-arm `CODEX_HOME`; parse `turn.completed.usage`; "not reported" when absent; 1200 s limit and stop within 10 s), `src/bench/transcript-redact.ts` (authorization and API-key header values and key values from the environment or `.env` → `[redacted]`; on failure write no transcript and fail the task and arm with "transcript redaction"), `tests/fixtures/bench/fake-codex.mjs`, `tests/bench/codex-driver.test.ts`
    - Accept: Base; `npx vitest run tests/bench/codex-driver.test.ts`
    - _Requirements: 20.1, 20.4, 20.6, 20.10, 32.3, 32.8_

  - [-] 23.3 [Kiro] Implement the harness orchestration and the arm configuration check
    - Files: `src/bench/harness.ts` (equal N, prompt, budget, snapshot tree digest per arm; alternating first arm by Task_Set position; approval record required; cost cap and Run-count cap stop new runs and let running ones finish; failed runs kept, never rerun; unpaired tasks), `src/bench/arm-check.ts` (loadable plugins, Skills and MCP servers at project and user level; Baseline has no Toolkit component; Toolkit equals Baseline plus the Toolkit plugin and MCP server; mismatch → "arm configuration mismatch"), `src/bench/run-record.ts`
    - Accept: Base
    - _Requirements: 19.8, 20.1, 20.2, 20.4, 20.5, 20.6, 20.7, 20.8, 20.9_

  - [x] 23.4 [Kiro] Implement the scorer
    - File: `src/bench/scorer.ts` (replay the Held_Out_Trace through the Parity_Engine with one scorer version for both arms; parity only when the port builds and shows zero Divergences; missing or failing build → not at parity; ported source tests passed over total; Divergences_Caught and Escaped_Divergences)
    - Accept: Base
    - _Requirements: 20.3, 21.1_

  - [~] 23.5 [Kiro] Implement the Benchmark_Table generator
    - Files: `src/bench/table.ts`, `scripts/bench-table.ts` (columns of Requirement 21.1, "not reported" handling with omitted-run counts, every column for both arms, totals recomputed from summed counts, caption with Task_Set digest, agent and version, returned model name, run dates, iteration number and Toolkit commit; byte-identical on rerun; exits non-zero naming metric, arm, pair and run id when a number lacks an Evidence_Index entry, leaving the committed table unchanged)
    - Accept: Base
    - _Requirements: 19.5, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 21.8, 21.9, 38.10, 38.11_

  - [x] 23.6 [Coder] Property test for Benchmark_Table generation
    - **Property 14: Benchmark_Table generation**
    - **Validates: Requirements 21.1, 21.2, 21.8, 21.9**
    - File: `tests/bench/table.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/bench/table.prop.test.ts`

  - [x] 23.7 [Coder] Tests for the harness, scorer and transcript redaction
    - Files: `tests/bench/harness.test.ts` (no approval → zero runs and non-zero exit; caps; arm mismatch; order alternation; failed run kept; unpaired), `tests/bench/scorer.test.ts`, `tests/bench/transcript-redaction.test.ts` (planted fake key fixture reported with path and line, clean fixture passes)
    - Accept: Base; `npx vitest run tests/bench`
    - _Requirements: 20.2, 20.5, 20.6, 20.7, 20.8, 20.9, 32.3, 32.8, 32.9_

  - [x] 23.8 [Coder] Wire the `bench` command
    - Files: `src/toolkit-cli/commands/bench.ts`, the registration line in `src/toolkit-cli.ts`, `tests/cli/help.test.ts` (assert all 11 commands in top-level `--help`)
    - Accept: Base; `npx vitest run tests/cli`
    - _Requirements: 18.1_

  - [~] 23.9 [Kiro] Run one scored smoke task in both arms
    - One Dev_Split task, both arms, counted against the Run-count cap; check run records, redacted transcripts, Cost_Ledger and a generated table
    - Accept: `npm run evidence-check`; `npm run secret-scan`; `node dist-scripts/scripts/bench-table.js` exits 0
    - _Requirements: 20.1, 20.3, 20.4, 33.5_

- [~] 24. Checkpoint: benchmark
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks` (now including the leak check) and `npx vitest run tests/bench`

- [ ] 25. Improvement_Loop
  - [~] 25.1 [Kiro] Implement the resumable loop and the Iteration_Log
    - Files: `src/bench/iteration-log.ts` (append-only, hash chain through `src/audit.ts`, fields of Requirement 38.3), `src/bench/loop.ts` (state machine benchmark → analysis → change), `src/bench/analysis.ts` (findings from Dev_Split data only), `scripts/loop.ts` (entry)
    - State lives in `runs/loop/state.json` (ignored); the Iteration_Log lives at `docs/evidence/loop/iteration-log.jsonl`; the run counter is rebuilt from committed run records on every start, so a restart never resets it
    - Stops: at the Merge_Gate deadline from `bench/owner-approval.json` or when started runs reach 400, the loop starts no new run, step or Iteration, lets running runs finish within 1200 s, and records the current Iteration "incomplete" unless its benchmark step finished; a Task_Set digest change from Iteration 1 records "Task_Set changed" and stops; the split commit must predate Iteration 1
    - Baseline_Arm runs on the Test_Split once, and again after any change of Task_Set digest, scorer version, agent version, model id, effort or N
    - Accept: Base
    - _Requirements: 38.1, 38.3, 38.4, 38.6, 38.7, 38.8, 38.11, 38.12_

  - [~] 25.2 [Kiro] Implement the change-step handoff and write the sub-agent brief
    - Files: `src/bench/change-handoff.ts`, `bench/loop-change-brief.md`
    - The loop writes `runs/loop/change-request-<n>.json` (findings path, allowed paths: `templates/skills/**`, `templates/agents/**`, `src/adapters/**`, `src/engine/fuzzer.ts`, `src/engine/edge-set.ts`, `src/bench/**`; forbidden: the private directory and every Test_Split path), sets state `awaiting-change` and waits for `runs/loop/change-done-<n>.json` (commit SHAs and summary) up to 45 minutes; on timeout it records "no change: timeout" and continues
    - The brief tells the Kiro sub-agent to take `runs/loop/pivot.lock`, edit only allowed paths, add no task id, repo URL or file and symbol of a task, run `npm run checks` to exit 0, make normal commits on `feat/twinport` with no amend, rebase, reset or force push, write the change-done file and release the lock
    - Accept: Base
    - _Requirements: 38.1, 38.2, 38.8, 38.9_

  - [~] 25.3 [Coder] Tests for the loop and the Iteration_Log
    - Files: `tests/bench/loop.test.ts` (resume at the next Iteration and next planned run, cap 400 with a fake harness, deadline with a fake clock, in-progress runs finish, Task_Set change stops, path lists contain no private path, change timeout), `tests/bench/iteration-log.test.ts`
    - Accept: Base; `npx vitest run tests/bench/loop.test.ts tests/bench/iteration-log.test.ts`
    - _Requirements: 38.3, 38.4, 38.7, 38.8, 38.12_

  - [~] 25.4 [Coder] Extend the evidence check for the loop
    - Files: `scripts/evidence-check.ts`, `tests/evidence-check-loop.test.ts` (Cost_Ledger run id with no Iteration_Log entry, Iteration_Log run id with no run record, Iteration number gap, broken chain with 1-based line)
    - Accept: Base; `npx vitest run tests/evidence-check-loop.test.ts`; `npm run evidence-check`
    - _Requirements: 38.4, 38.5_

  - [~] 25.5 [Kiro] Launch the loop overnight and supervise it
    - Pre-checks: `bench/owner-approval.json` and the split are committed; `codex --version` matches the approval record and Codex is not upgraded while the loop runs; `git status --porcelain` is empty; `npm run checks` exits 0
    - Loop worktree: `git worktree add --detach ..\gg-wt\loop feat/twinport`; at the start of each benchmark step the loop runs `git checkout --detach feat/twinport`, `npm ci`, `npm run build` and `npm run build:scripts` there and records `git rev-parse HEAD` as the Iteration's Toolkit commit
    - Launch in the background from `..\gg-wt\loop`: `node dist-scripts/scripts/loop.js --resume --run-cap 400 --approval bench/owner-approval.json --iteration-log docs/evidence/loop/iteration-log.jsonl --state runs/loop/state.json`, with stdout and stderr to `runs/loop/loop-<utc>.log` (redacted)
    - Supervision: Kiro reads `runs/loop/state.json` every 15 minutes; on `awaiting-change` it dispatches one Kiro sub-agent with `bench/loop-change-brief.md` and the change-request file; Kiro's other merges into `feat/twinport` wait while `runs/loop/pivot.lock` exists; if the process dies, Kiro relaunches the same command (it resumes, and no finished or failed run is repeated)
    - Morning: confirm the loop exited at the deadline or the cap, the last entry's status, and that every run id appears in exactly one entry
    - Accept: `npm run evidence-check` exits 0; `npm run secret-scan`; `git merge-base --is-ancestor <each Iteration Toolkit commit> feat/twinport` exits 0
    - _Requirements: 20.5, 38.1, 38.2, 38.3, 38.4, 38.12_

  - [~] 25.6 [Kiro] Publish the last Completed Iteration's Test_Split results
    - Copy the Test_Split Held_Out_Traces, run records and redacted transcripts of the published runs into `docs/evidence/bench/` after the loop stops; generate `docs/evidence/bench/benchmark-table.md` from them, paired with Baseline_Arm Test_Split runs of equal digest, scorer, agent version, model, effort and N; add Evidence_Index entries; state the Iteration number and Toolkit commit next to the caption, and the "measured at that commit" note if change-step files differ at the Merge_Gate head
    - Accept: `node dist-scripts/scripts/bench-table.js` twice gives no diff; `npm run evidence-check`; `npm run secret-scan`
    - _Requirements: 21.2, 21.5, 33.5, 38.10, 38.11, 38.13_

- [~] 26. Checkpoint: Improvement_Loop
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks` and `npm run evidence-check`

- [ ] 27. Site and docs: Visual_System, Homepage and Docs_Site (parallel track from Phase 0)
  - [x] 27.1 [Kiro] Capture the Design_Reference and the Style_Reference
    - Files: `design-reference/` (gitignored; Crush home and one inner page at 1440 and 390 px with URL and capture date; 3 to 5 passages each from crush.charm.land, opencode.ai/docs and kilocode.ai/docs with URL and date), `.gitignore` (add `design-reference/`)
    - Accept: `git check-ignore design-reference/` reports it ignored; `git status --porcelain` shows only `.gitignore`
    - _Requirements: 24.1, 25.11_

  - [x] 27.2 [Kiro] Write the Style_Guide
    - File: `docs/style-guide.md` (maximum prose sentence length in words, second person and active voice, feature → one sentence → command block, each reference site cited by URL)
    - Accept: `npm run readme-check`; no 8-word run shared with the Style_Reference (checked again in 28.5)
    - _Requirements: 25.12_

  - [x] 27.3 [Kiro] Build the Visual_System, logo and pixel wordmark
    - Files: `site/styles.css` (every colour, type step and space as a custom property; dark default with luminance ≤ 0.02; light ≥ 0.85; pink primary hue 300 to 345°, purple secondary 250 to 299°, saturation ≥ 60 %; contrast 7:1 dark body, 4.5:1 light body, 3:1 large text and controls; ≥ 1024 px left nav, content, right TOC; 44 px tap areas; 16 px body), `site/theme.js` (toggle by click, tap, Enter or Space; `localStorage`; hidden without JS), `site/assets/logo-dark.svg`, `logo-light.svg`, `wordmark-dark.svg`, `wordmark-light.svg` (original, square cells on one grid), `site/fonts/*` (OFL, Apache 2.0 or MIT only), `site/CREDITS.md`
    - No Charm asset, font or copied text
    - Accept: Base; `npm run site-build`; open the Homepage at 390 × 844 and 1440 × 900 in both themes
    - _Requirements: 24.2, 24.3, 24.4, 24.5, 24.6, 24.7, 27.1, 27.2, 27.3, 27.6_

  - [x] 27.4 [Coder] Extend the site build into the docs generator
    - Files: `scripts/site-build.ts`, `scripts/lib/markdown.ts`, `site/templates/docs.html`, `tests/site-build-docs.test.ts` (seven pages from `site/docs-src/*.md`, left nav marking the current page, right TOC of every H2 and H3 with unique anchors, collapsed "On this page" `<details>` above the first H2 below 1024 px that works without JS, `llms.txt` with each page once, absolute URL and ≤ 160-character summary, existing Evidence_Index injection kept)
    - Must not touch: `site/styles.css`, `site/index.html`, `site/docs-src/**`
    - Accept: Base; `npm run site-build`; `npx vitest run tests/site-build-docs.test.ts`
    - _Requirements: 26.1, 26.2, 26.3, 26.6_

  - [-] 27.5 [Kiro] Write the Homepage
    - Files: `site/index.html`, `site/copy.js` (logo, wordmark, ≤ 90-character promise naming recorded and fuzzed Cases, install command with copy button and copied confirmation, Getting started link, Demo_Video link unless cut; sections in order: how parity works, Language_Pairs, agents, Catalog counts, measured results, safety, closing install; at least 3 capability statements linking to Docs sections; footer crediting Infer-a-thon and Superlinked SIE)
    - Until task 27.7 the results section shows the capability statements and Catalog counts only (Requirement 22.4)
    - Accept: Base; `npm run site-build`; phone-size check at 390 × 844
    - _Requirements: 22.3, 22.4, 22.5, 22.7, 22.9, 25.1, 25.2, 25.3, 25.4, 25.6, 25.7, 25.9, 25.10_

  - [x] 27.6 [Kiro] Write the Docs_Site pages
    - Files: `site/docs-src/getting-started.md`, `install.md` (one section each for Claude Code, Codex, Cursor with `.cursor/mcp.json` and `~/.cursor/mcp.json` snippets, MCP and CLI; "not run" or "not verified" labels from task 18.2 and 20.6 evidence), `language-pairs.md` (priority, verified flag, toolchain versions, full tables, known gaps, evidence links, "experimental" label rule), `parity-engine.md` (the three scope limits), `benchmark.md` (no-run state with reproduce commands), `safety.md`
    - Accept: Base; `npm run site-build`; `node dist-scripts/scripts/catalog-check.js`
    - _Requirements: 11.5, 11.6, 14.8, 15.4, 15.7, 16.2, 16.6, 26.1, 26.4, 26.5, 26.7, 26.8_

  - [~] 27.7 [Kiro] Put the published benchmark numbers on the Homepage and the Benchmark page
    - Files: `site/index.html`, `site/docs-src/benchmark.md` (only metrics where the Toolkit_Arm is equal or better, both arm values, N and task count, link to the full table; Benchmark page holds the full table and caption)
    - Accept: Base; `npm run site-build`; `npm run evidence-check`
    - _Requirements: 21.6, 22.3, 25.3, 26.5, 38.10, 38.13_

- [ ] 28. Site and docs: claim check, site check, overlap check, screenshots and preview deploy
  - [x] 28.1 [Kiro] Implement the claim check
    - Files: `scripts/claim-check.ts`, `scripts/lib/claims.ts` (Restricted_Claims and Banned_Word_List as whole words in visible text, alt text, titles, meta descriptions, captions and demo text inputs; measured-fraction exception; third-party citation and negated honesty statements only through `docs/claim-allowlist.json`, never on the Homepage; unbacked Homepage numbers fail; prints files scanned and accepted counts), `docs/claim-allowlist.json`
    - Kiro adds `claim-check` to `npm run checks` at commit time
    - Accept: Base; `node dist-scripts/scripts/claim-check.js` exits 0
    - _Requirements: 22.1, 22.2, 22.6, 22.8, 22.10, 22.11, 26.10_

  - [x] 28.2 [Coder] Property test for the claim check
    - **Property 15: Claim check**
    - **Validates: Requirements 22.6, 22.8, 22.10**
    - File: `tests/claim-check.prop.test.ts`; at least 100 runs
    - Accept: Base; `npx vitest run tests/claim-check.prop.test.ts`

  - [x] 28.3 [Coder] Example tests for the claim check
    - File: `tests/claim-check.test.ts` (each Restricted_Claim, "20/20 (100%)" accepted, bare "100%" rejected, allowlisted README sentence accepted, same sentence on the Homepage rejected)
    - Accept: Base; `npx vitest run tests/claim-check.test.ts`
    - _Requirements: 22.1, 22.6, 22.8, 22.10_

  - [x] 28.4 [Coder] Implement the site check
    - Files: `scripts/site-check.ts`, `scripts/lib/contrast.ts`, `tests/site-check.test.ts` (broken internal links, images and anchors; missing or empty-in-link `alt`; not exactly one `h1`; Homepage numbers without Evidence_Index entries or with differing values; commands without evidence or "not run"; missing pages and `llms.txt` errors; prose sentences over the Style_Guide maximum; credits and contrast; claim-check failures; file, line and rule for each failure)
    - Accept: Base; `npm run site-build`; `node dist-scripts/scripts/site-check.js` exits 0
    - _Requirements: 24.9, 25.5, 25.8, 25.13, 26.9, 27.4, 27.7_

  - [x] 28.5 [Kiro] Run the overlap check
    - Files: `scripts/overlap-check.ts`, `docs/evidence/site/overlap-<date>.json` (Style_Guide, README, Homepage and Docs text against every Style_Reference passage, case-insensitive, whitespace normalised; zero runs of 8 or more words)
    - Accept: `node dist-scripts/scripts/overlap-check.js` exits 0; `node dist-scripts/scripts/claim-check.js`
    - _Requirements: 24.3, 25.14_

  - [x] 28.6 [Kiro] Take the 12 site screenshots and the side-by-side layout record
    - Files: `docs/evidence/site/<page>-<width>-<theme>.png` (Homepage, Getting started, Benchmark at 390 × 844 and 1440 × 900, light and dark), `docs/evidence/site/layout-compare-<date>.md` (Homepage and one Docs page next to the Design_Reference shots, region order, no horizontal scroll at 390 px)
    - A screenshot with horizontal scroll, clipping or the wrong theme blocks "site done" and is recorded
    - Accept: each screenshot reviewed; `npm run secret-scan`
    - _Requirements: 24.8, 27.5, 27.8_

  - [~] 28.7 [Kiro] Deploy a preview of the new site
    - `npm run site-build`, then `npx wrangler pages deploy` to project `twinport` on a non-production branch (credentials from the environment or the existing wrangler login); within 10 minutes fetch the preview root, one Docs page and https://verifiable-migration-agent.pages.dev/ without following redirects; record status, Location, time, wrangler URL and commit SHA in `docs/evidence/deploy/preview-<date>.json`; headers equal `site/_headers` at `9860492`; on failure after 3 tries 30 s apart, roll back and report; if the project name is taken, stop and ask the Owner
    - Accept: preview root 200; `verifiable-migration-agent.pages.dev` still 200 with the submission build; `npm run secret-scan`
    - _Requirements: 28.1, 28.2, 28.4, 28.5, 28.6, 28.7_

- [~] 29. Checkpoint: site and docs
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks`, `npm run site-build`, `node dist-scripts/scripts/site-check.js` and `node dist-scripts/scripts/claim-check.js`

- [ ] 30. Demo media
  - [x] 30.1 [Kiro] Install the Demo_Tools and write their install records
    - Commands: `npx agent-screenplay init`, the `demo-video-skill` skill directory install, `npx skills add heygen-com/hyperframes`; ffmpeg and ffprobe through a package manager on this machine (30-minute limit, then "blocked")
    - Files: `docs/evidence/demo-tools/<tool>.json` (name, version, command, exit code, date and time, OS, outcome, "no paid plan used", changed agent config files), `.gitignore` (downloaded browsers, binaries and installed skill files)
    - Accept: `git status --porcelain` shows no downloaded file; `npm run secret-scan`
    - _Requirements: 29.1, 29.2, 29.4, 29.5, 29.8_

  - [x] 30.2 [Kiro] Run one smoke render per Demo_Tool
    - At most 10 seconds each; "working" only on exit 0 and a non-empty MP4 with duration > 0; file name, duration and resolution added to the record; non-zero exit, no output or over 10 minutes → "blocked"; all three blocked → record the cut and use the `scripts/record-cast.ts` + agg path
    - Accept: each record has an outcome; `npm run secret-scan`
    - _Requirements: 29.3, 29.6, 29.7_

  - [x] 30.3 [Kiro] Record and render the Demo_GIF
    - Files: `demo/gif-cast.cast`, `docs/assets/demo.gif` (one real `twinport gate` run from typed command to verdict, run id on screen ≥ 2 s, ≤ 60 s, ≤ 10 MB, ≥ 900 px wide), Evidence_Index entries for shown numbers
    - Secret_Scan runs on every text input before the render; a finding stops the render
    - Accept: `npm run secret-scan`; `npm run evidence-check`; size and width checked
    - _Requirements: 30.4, 30.5, 30.6, 32.2_

  - [x] 30.4 [Owner] Watch the Demo_GIF at 1x
    - [Owner] watches in full and gives pass or fail; Kiro records file name, SHA-256, review date and result in `docs/evidence/demo-review/demo-gif-<date>.json`; a visible key discards the recording and the shot is redone
    - Accept: review record says pass before the GIF is committed
    - _Requirements: 30.7, 30.8_

  - [~] 30.5 [Kiro] Render the six-shot Demo_Video (third item in the Deadline cut order)
    - Files: `demo/scenario.json` (agent-screenplay), `demo/cards/*.html` (HyperFrames title and Benchmark_Table headline cards), `demo/captions.json`; output MP4 60 to 150 s, ≥ 1920 × 1080, clips ≤ 60 s each; shots (a) to (f) from real runs with run ids on screen ≥ 2 s; hand-written port caption for all of shot (b) if it applies; speed multiplier and "trimmed" labels; committed if ≤ 50 MB, else uploaded to a public URL that plays without sign-in
    - Secret_Scan on every text input before the render
    - Accept: `npm run secret-scan`; `npm run evidence-check`; `node dist-scripts/scripts/claim-check.js` over the caption and card text
    - _Requirements: 30.1, 30.2, 30.3, 30.5, 30.6, 30.9, 30.10_

  - [~] 30.6 [Owner] Watch the Demo_Video at 1x
    - [Owner] watches in full and gives pass or fail; Kiro records file name, SHA-256, review date and result in `docs/evidence/demo-review/demo-video-<date>.json`; a visible key discards it; if cut, task 32.4 lists it in the roadmap and no link points to it
    - Accept: review record says pass before the video is committed or uploaded
    - _Requirements: 30.7, 30.8, 30.11_

- [~] 31. Checkpoint: demo media
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs `npm run checks` and confirms both review records

- [ ] 32. Evidence, secret hygiene and README
  - [x] 32.1 [Coder] Extend Secret_Scan to the new surfaces with fixtures (mandatory)
    - Files: `scripts/secret-scan.ts` (Plugin_Packages, Catalog, MCP session logs, Trace_Files, both arms' transcripts, Demo_Tools inputs, `site/` build output), `tests/fixtures/secret-scan/{plugin-manifest,mcp-session-log,trace-file,bench-transcript,demo-input}/{planted,clean}.*` (fake key values only), `tests/secret-scan-surfaces.test.ts`
    - Accept: Base; `npx vitest run tests/secret-scan-surfaces.test.ts`; `npm run secret-scan`
    - _Requirements: 32.2, 32.9_

  - [~] 32.2 [Coder] Extend the evidence check to the site, table and demo inputs
    - Files: `scripts/evidence-check.ts`, `tests/evidence-check-surfaces.test.ts` (README, built Homepage and Docs HTML, Benchmark_Table file, demo text inputs; marks invisible on render; every failure prints surface path, line, entry id, run id, file, field and both values; unreadable files listed; per-run file completeness; audit-chain verification of every Audit_Log)
    - Accept: Base; `npm run site-build`; `npm run evidence-check`
    - _Requirements: 33.1, 33.2, 33.3, 33.4, 33.5, 33.6, 33.7_

  - [x] 32.3 [Coder] Extend the README check for the Roadmap and install sections
    - Files: `scripts/readme-check.ts`, `scripts/lib/readme-structure.ts`, `tests/readme-check-roadmap.test.ts` (exactly one "Roadmap" section with the five items of Requirement 37.1; "Install in your agent" with Claude Code, Codex, Cursor, MCP and CLI subsections identical to the Docs Install page commands)
    - The current README has no Roadmap section, so Kiro commits this task together with task 32.4 to keep `npm run checks` green
    - Accept: Base; `npx vitest run tests/readme-check-roadmap.test.ts`
    - _Requirements: 31.2, 37.4_

  - [~] 32.4 [Kiro] Rewrite the README for Twinport
    - File: `README.md` (elements and 14 H2 headings of the earlier spec; "Verifiable Migration Agent" once above the first H2 as the former name; install subsections; Results with the Benchmark_Table, Language_Pairs table with "verified" or "experimental", TS→Go A/B section with every `<!--@` marker and value kept; Skill and Subagent counts from the generator; scope limits; "Where the numbers stop" listing lower metrics, failed runs and experimental pairs; competitor section; Roadmap with planned items and every cut or unfinished P1 item; "not run" labels; Demo_GIF and Demo_Video links)
    - Accept: `npm run readme-check`; `node dist-scripts/scripts/claim-check.js`; `npm run evidence-check`; `node dist-scripts/scripts/catalog-check.js`
    - _Requirements: 11.5, 11.8, 15.7, 16.6, 17.3, 17.10, 22.7, 23.5, 30.10, 31.1, 31.3, 31.4, 31.5, 31.6, 31.7, 31.8, 31.9, 37.1, 37.2, 37.3, 37.5, 38.10, 38.13_

  - [~] 32.5 [Kiro] Apply the rename across the remaining surfaces
    - Files: `package.json` (`name`), `tests/rename-surfaces.test.ts` (Coder may write the test; sets the constant to a test value and checks Catalog, plugins, MCP name, site build, `--help` and `--version` contain it and not "Twinport")
    - If task 1.3 has no recorded USPTO result by the Merge_Gate, keep "Verifiable Migration Agent" and `migration-agent` on every surface of Requirement 23.4 and add the rename to the roadmap
    - Accept: Base; `npx vitest run tests/rename-surfaces.test.ts`; `npx vitest run tests/legacy-cli-regression.test.ts`
    - _Requirements: 23.3, 23.4, 23.8, 23.9_

- [~] 33. Checkpoint: evidence and README
  - Ensure all tests pass, ask the user if questions arise.
  - Kiro runs Base, `npm run checks`, `npm run site-build`, `node dist-scripts/scripts/site-check.js` and `node dist-scripts/scripts/overlap-check.js`

- [ ] 34. Merge_Gate
  - [x] 34.1 [Coder] Write the Merge_Gate runner
    - Files: `scripts/merge-gate.ts`, `tests/merge-gate.test.ts`
    - Runs on a clean tree only: `npm run checks`; `npx vitest run tests/engine tests/adapters tests/harness tests/pairs` (parity suite); `claude plugin validate plugins/claude`; Catalog check; `npm run site-build` then site check; extended evidence check; Legacy_CLI regression test; `npm run secret-scan -- --history` over `git rev-list --all`; `git config core.hooksPath` equals `.githooks`; writes head SHA and each exit code to `docs/evidence/merge-gate/<sha>.json`
    - Accept: Base; `npx vitest run tests/merge-gate.test.ts`
    - _Requirements: 1.3, 1.8, 32.4_

  - [~] 34.2 [Kiro] Apply the Deadline cut order and finish the roadmap
    - Decide each cut in order (Python→TypeScript pair, Catalog to the minimum, Demo_Video), remove cut items from Homepage and Docs, add each to the README Roadmap with its requirement number, keep at least 24 Skills and 6 Subagents
    - Accept: `npm run readme-check`; `node dist-scripts/scripts/catalog-check.js`; `node dist-scripts/scripts/site-check.js`
    - _Requirements: 11.8, 17.10, 30.11, 37.2, 37.3_

  - [~] 34.3 [Kiro] Run the Merge_Gate and send the approval request
    - `git status --porcelain` empty; `node dist-scripts/scripts/merge-gate.js`; send the Owner the head SHA and every check's exit code, plus the screenshots of task 28.6 for the look approval; any failure or head change → fix and rerun the full gate
    - Accept: every Merge_Gate check exits 0 on the recorded SHA
    - _Requirements: 1.3, 1.4, 1.8, 24.8_

  - [~] 34.4 [Owner] Approve the merge, the look and the production deploy
    - [Owner] approves in writing the exact head SHA from 34.3, the site look (Requirement 24.8) and the production deploy (Requirement 28.3)
    - Accept: written approval names the same SHA
    - _Requirements: 1.4, 24.8, 28.3_

  - [~] 34.5 [Kiro] Merge and deploy to production
    - Merge `feat/twinport` into `feat/submission-upgrade` without force push; push the branch; deploy the production branch of project `twinport`; fetch the production root, one Docs page and https://verifiable-migration-agent.pages.dev/ (200, or 301 to the production URL); record in `docs/evidence/deploy/production-<date>.json`; roll back on failure after 3 tries 30 s apart
    - If the gate has not passed or approval is missing by 9 Dec 2026, do nothing: the Submission_Branch and live homepage stay as they are
    - Accept: `git merge-base --is-ancestor <approved SHA> feat/submission-upgrade` exits 0; recorded fetch statuses
    - _Requirements: 1.4, 1.9, 28.3, 28.4, 28.5, 28.6_

- [ ] 35. P1 work (only after every P0 requirement is verified; any commit here means rerunning task 34.3)
  - [~] 35.1 [Kiro] Add the Python to C# Adapter_Pair
    - Files: `src/adapters/lang/dotnet.ts`, `src/adapters/pairs/py-cs.ts`, `src/verifier/stub-gate.ts` (`throw new NotImplementedException()`), `tests/pairs/py-cs.offline.test.ts` (skipped with the toolchain name when the version query fails), `tests/fixtures/pairs/py-cs/`; Catalog renders the new pair with zero template changes
    - Accept: Base; `npx vitest run tests/pairs/py-cs.offline.test.ts`; `node dist-scripts/scripts/catalog-check.js`
    - _Requirements: 12.2, 12.3, 12.4, 12.5, 12.6_

  - [~] 35.2 [Kiro] Add the Python to Rust Adapter_Pair after the Owner approves a rustup install
    - [Owner] approves the rustup install in writing first
    - Files: `src/adapters/lang/rust.ts`, `src/adapters/pairs/py-rs.ts`, `src/verifier/stub-gate.ts` (`todo!()`, `unimplemented!()`), `tests/pairs/py-rs.offline.test.ts`, `tests/fixtures/pairs/py-rs/`
    - Accept: Base; `npx vitest run tests/pairs/py-rs.offline.test.ts`; `node dist-scripts/scripts/catalog-check.js`
    - _Requirements: 12.1, 12.3, 12.4, 12.5, 12.6_

  - [~] 35.3 [Kiro] Capture argument mutation
    - Files: `src/engine/differ.ts`, `src/engine/recorder.ts`, `src/engine/replayer.ts`, `harness/node/runner.mjs`, `harness/python/twinport_runner.py`, `tests/engine/mutation.test.ts`
    - Accept: Base; `npx vitest run tests/engine`
    - _Requirements: 36.1, 36.2, 36.3, 36.4_

  - [~] 35.4 [Kiro] Batch whole-module migration
    - Files: `src/engine/batch.ts`, `src/toolkit-cli/commands/port.ts`, `tests/engine/batch.test.ts` (dependency order, blocked Units with zero LLM calls, cycles, batch report totals, exit codes)
    - Accept: Base; `npx vitest run tests/engine/batch.test.ts`
    - _Requirements: 34.1, 34.2, 34.3, 34.4, 34.5, 34.6_

  - [~] 35.5 [Kiro] Read-only local dashboard
    - Files: `src/dashboard/server.ts`, `src/dashboard/page.ts`, `src/toolkit-cli/commands/report.ts`, `tests/dashboard.test.ts` (127.0.0.1 only, GET and HEAD only, unreadable runs listed, port in use exits non-zero, run files unchanged)
    - Accept: Base; `npx vitest run tests/dashboard.test.ts`
    - _Requirements: 35.1, 35.2, 35.3, 35.4, 35.5, 35.6, 35.7_

  - [~] 35.6 [Kiro] Run a public-benchmark subset
    - Files: `bench/public-subset.json`, `docs/evidence/bench/public/` (RepoTransBench or RustRepoTrans subset: name, release or commit, task ids, count, the benchmark's own metric, Evidence_Index entries; runs count against the 400-run cap)
    - Accept: `npm run evidence-check`; `node dist-scripts/scripts/claim-check.js`
    - _Requirements: 38.14, 37.1_

## Notes

- Tasks marked with `*` are optional fast-check property tests (design Properties 3 to 16). Properties 1 and 2 (tasks 5.3, 5.4) are mandatory because Requirement 4.5 and 4.6 require 1,000-run round-trip checks.
- Each task references requirement clauses for traceability; each property task names its design property.
- Parallel tracks, each in its own worktree: the engine track (tasks 3 to 13), the site and visual track (27.1 to 27.4, 28.1, 28.3, 28.4 start right after Phase 0), and the catalog and plugins track (17.1 starts after 3.2). The demo tool installs (30.1, 30.2) also run early. Keep the number of running Coder tasks within Crew's concurrency limit.
- Kiro serialises every commit to `feat/twinport`. While the Improvement_Loop holds `runs/loop/pivot.lock`, other merges wait.
- Known open points for Kiro to settle in the briefs: the final Skill count (36 per design vs 37 with the `port` Skill of Requirement 14.5), and whether the Codex sandbox can read the private Held_Out_Trace directory (task 22.5 stops before scored runs if it can).
- Nothing in this plan deploys to production or merges into `feat/submission-upgrade` before task 34.4.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "1.4", "27.1"] },
    { "id": 2, "tasks": ["3.1", "27.2", "30.1"] },
    { "id": 3, "tasks": ["3.2", "22.1", "27.3", "30.2"] },
    { "id": 4, "tasks": ["3.3", "4.1", "4.2", "4.3", "17.1", "27.4"] },
    { "id": 5, "tasks": ["4.4", "5.1", "28.1", "28.4"] },
    { "id": 6, "tasks": ["4.5", "5.2", "5.5", "6.1", "8.1", "17.4", "28.2", "28.3"] },
    { "id": 7, "tasks": ["5.3", "5.4", "6.2", "6.3", "7.1", "8.2", "8.3", "8.4", "8.5", "8.6", "8.7", "9.1"] },
    { "id": 8, "tasks": ["7.2", "9.2", "9.3", "9.4", "9.5", "10.1", "10.2", "12.1", "12.2", "12.3", "12.4"] },
    { "id": 9, "tasks": ["10.3", "10.4", "10.5", "12.5", "13.1"] },
    { "id": 10, "tasks": ["13.2", "13.3", "13.4", "13.5", "13.6", "15.1", "17.2", "22.2"] },
    { "id": 11, "tasks": ["15.2", "15.3", "15.4", "17.3", "17.5", "20.1", "22.3"] },
    { "id": 12, "tasks": ["18.1", "20.2", "22.4", "22.5", "22.6", "34.1"] },
    { "id": 13, "tasks": ["18.2", "20.3", "20.4"] },
    { "id": 14, "tasks": ["20.5", "20.6", "23.1", "23.2", "23.4"] },
    { "id": 15, "tasks": ["23.3", "27.5", "27.6", "30.3", "32.1"] },
    { "id": 16, "tasks": ["23.5", "23.7", "23.8", "25.1", "30.4"] },
    { "id": 17, "tasks": ["23.6", "23.9", "25.2", "25.3", "25.4"] },
    { "id": 18, "tasks": ["25.5", "32.2"] },
    { "id": 19, "tasks": ["25.6"] },
    { "id": 20, "tasks": ["27.7", "30.5", "32.3", "32.4"] },
    { "id": 21, "tasks": ["28.5", "28.6", "30.6", "32.5"] },
    { "id": 22, "tasks": ["28.7"] },
    { "id": 23, "tasks": ["34.2"] },
    { "id": 24, "tasks": ["34.3"] },
    { "id": 25, "tasks": ["34.4"] },
    { "id": 26, "tasks": ["34.5"] },
    { "id": 27, "tasks": ["35.1", "35.4", "35.5", "35.6"] },
    { "id": 28, "tasks": ["35.2", "35.3"] }
  ]
}
```
