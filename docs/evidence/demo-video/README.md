# Demo_Video runs (task 30.5)

Every terminal shot in `docs/assets/demo-video.mp4` comes from a run recorded on 9 Dec 2026 in the `tw/video` worktree, with `vendor/date-fns` at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`, Node v22.23.5 and Go 1.27.4. Keys came from the main checkout's `.env` into the process environment and appear in no file here.

| Shot | Run | Command | Result |
| --- | --- | --- | --- |
| (b) | `cli-20261209-103206-0723bd` | `codex exec` (Codex CLI 0.172.0, Twinport plugin installed in a throwaway `CODEX_HOME`) asked to port `pkgs/core/src/isValid/index.ts#isValid`; Codex ran `twinport port --pair 'typescript->go' --unit 'pkgs/core/src/isValid/index.ts#isValid' --repo 'vendor/date-fns' --port-dir 'runs/video-port' --runs-dir 'runs' --budget 100 --approve` | parity, 124 Case runs, 0 Divergences. SIE rerank (`Qwen/Qwen3-Reranker-4B`) and extract (`fastino/gliner2-large-v1`), then one StepFun `step-5` call, 2468 input and 309 output tokens |
| (c) | `cli-20261209-103332-9b4ebb` | `twinport record` with `real-inputs.fixture.jsonl`, seed 1, budget 100 | 4 Real_Inputs, 122 Generated_Inputs; Trace_File digest `6800af8c…b2f0`, the same as `pairs/ts-go/isValid/record-run` |
| (c) | `cli-20261209-103409-74c5d2` | `twinport fuzz` on the port from (b), seed 1, budget 100 | parity, 124 Case runs, 0 Divergences |
| (d) | `cli-20261209-103525-9968ae` | `twinport gate` on `pairs/ts-go/isValid/legacy-port-caught/port` with that folder's Trace_File | failed (divergence), 10 Divergences in 118 Cases; Divergence 2 is the input `1e21` |
| (e) | `cli-20261209-103535-1c5aee` | `twinport gate` on the port from (b) with the same Trace_File as (d) | parity, 118 Case runs, 0 Divergences |

The legacy Go code in (d) is `goArtifact.code` of run `run-mxendsfx-d594f5` (StepFun `step-5`), which passed its 5 Go tests; its `go.mod` was written by hand (see `pairs/ts-go/isValid/legacy-port-caught/README.md`).

## Files

- `<run id>/`: the run's Audit_Log, Parity_Report, Cost_Ledger, Trace_File, Patch_Artifact and port, copied from `runs/<run id>/`.
- `recordings/`: each command's stdout and stderr lines with the second they arrived, as `[seconds, stream, text]`. `b-agent.jsonl` is the Codex `--json` event stream; `b-prompt.txt` is the prompt.
- `demo/tools/build-casts.mjs` turns the recordings into `demo/video-*.cast`, and `demo/video-segments.json` lists each segment's speed. agg renders the casts, HyperFrames adds the title, run id, speed label and caption (`demo/cards/*.html`), and ffmpeg joins the six clips.

## Edits to the copies

In each `audit.jsonl` the absolute worktree path is replaced with `<repo>` and the home directory with `<home>`. Each source chain was checked intact first, and every line hash was then recomputed with `chainHash` from `src/audit.ts`. In `recordings/` the same paths are replaced, and the throwaway Codex home is shown as `<codex-home>` and the PATH shim folder as `<shims>`. All other files are byte-for-byte copies.

## What the video changes on screen

- `twinport` on screen is the PATH shim for `node dist/toolkit-cli.js`. The recorded commands for (c), (d) and (e) were run as `node dist/toolkit-cli.js ...`, with the arguments shown.
- The Codex shot prints one line per `--json` event: agent messages, the start of each command and its exit code, and the full output of the `twinport port` command only. Codex's two stderr notices (PATH aliases in a temp folder, reading stdin) are left out.
- Paths are shown relative to the repository root. Prompts, verdicts and run ids are coloured.
- Waits play at 4x or 8x, with the multiplier on screen for the whole sped-up part. After each command line the frame holds 1 to 2.5 s before the output starts. Nothing is trimmed.
