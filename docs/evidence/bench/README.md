# Benchmark evidence

The scored two-arm benchmark run (a coding agent alone against the same agent with Twinport, on the held-out split of `bench/task-set.json`) is in progress. Nothing is published here yet.

When the run finishes, `scripts/bench-publish.ts` writes the run records, the redacted transcripts and the table numbers to this directory, and `scripts/bench-table.ts` writes `benchmark-table.md` from them. The README and the Docs Benchmark page print benchmark numbers only after that.
