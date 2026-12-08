# Review — weeksToDays (run run-mxe13ron-d72824)

- Function: weeksToDays (difficulty: (unknown))
- Arm: with-sie; model: fireworks/nexus-auto
- SIE calls: 1; LLM generate calls: 1 (5095 in / 666 out tokens)
- Verdict: build pass, tests 8/8, repairs 0, 467ms
- Audit chain: intact (9 lines)
- TS case names with no exact Go table entry (4): "converts weeks to days"; "uses floor rounding"; "handles border values"; "properly works with negative numbers" — a name diff (renamed/split entry) or a genuinely unported case; check the test file.

## How to review

1. Apply: `git apply weeksToDays-run-mxe13ron-d72824.patch` in an empty repo (adds `go/go.mod` + `go/weeksToDays.go` + `go/weeksToDays_test.go`).
2. Re-verify: `cd go && go test ./... -v` — expect the same pass count as above.
3. Check the port against the TypeScript source in `vendor/date-fns/pkgs/core/src/weeksToDays/index.ts` — behaviour must match exactly; the agent must not change behaviour to make tests pass.
4. The skipped cases above are the honest gap: they are TS cases the port does not cover, listed by name.

## What this patch is

Machine output of the Verifiable Migration Agent, rendered mechanically from the run's output files. No line was hand-edited.
