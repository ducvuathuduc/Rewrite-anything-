---
title: Benchmark
summary: Read the benchmark status and see how a scored comparison will be reproduced.
---

# Benchmark

No scored benchmark run exists yet.

## Reproduce the benchmark

The benchmark compares plain Codex with Codex running Twinport. Both arms get the same task, prompt, model, reasoning effort and run budget.

After the agent exits, the scorer replays held-out cases that the agent never saw. Read the committed [task set](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/bench/task-set.json) before you start.

Run the commands from the repository root once the benchmark CLI and the table generator are built and you have current owner approval.

These reproduction commands are **not run**.

```bash
twinport bench --split test --repetitions 1
node dist-scripts/scripts/bench-table.js
```

The [language pair evidence](../language-pairs/) has the live ports and their gate reports.
