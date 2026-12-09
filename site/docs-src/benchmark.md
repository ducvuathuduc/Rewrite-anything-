---
title: Benchmark
summary: Read the benchmark status and see how a scored comparison will be reproduced.
---

# Benchmark

No scored benchmark run exists yet.

## Reproduce the benchmark

The workflow compares plain Codex with Codex running Twinport. Both arms use the same task, prompt, model, reasoning effort and run budget.

The scorer replays held-out cases after the agent exits. Review the committed [task set](https://github.com/ducvuathuduc/inferathon-migration-agent/blob/f6ea5af/bench/task-set.json) before you run the benchmark.

Run the commands from the repository root after the benchmark CLI and table generator are available and you have current owner approval.

The reproduction commands are **not run**.

```bash
twinport bench --split test --repetitions 1
node dist-scripts/scripts/bench-table.js
```

See the [language pair evidence](../language-pairs/) for live ports and their gate reports.
