# Benchmark evidence

Iteration 1 of the two-arm benchmark (Codex alone against Codex with Twinport) is published here. The held-out split of `bench/task-set.json` has 12 tasks, and each arm ran each task once.

- `benchmark-table.md`: the table with its caption, written by `node dist-scripts/scripts/bench-table.js` from the committed files below. Running it twice gives the same bytes.
- `table-numbers.json`: every number printed in the table, with the run ids it is computed from. The `benchmark.*` Evidence_Index entries cite it.
- `run-records.jsonl`: one record per run of Iteration 1, Dev and Test splits, both arms. Each record keeps its earlier score under `scoreHistory`.
- `transcripts/`: the redacted Codex transcripts of those runs.
- `held-out/`: the held-out traces of the 12 Test_Split tasks, opened after the runs stopped.

The runs used Twinport commit `40cca41`. Every run of both arms was scored again with `twinport-scorer/2` from the final port kept when the run ended (`scripts/bench-rescore.ts`), and no agent run was repeated. The Iteration_Log entry is in `../loop/iteration-log.jsonl`.
