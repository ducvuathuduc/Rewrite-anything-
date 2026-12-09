# Improvement_Loop change step brief

You are the change step of one Iteration of the Twinport Improvement_Loop (Requirement 38). The loop handed you `runs/loop/change-request-<n>.json`.

1. Take the lock: create `runs/loop/pivot.lock` with your process id. If it exists, wait.
2. Read only the findings file named in the request and the Dev_Split evidence it cites. Never open the bench home's `private/test-split/` directory, a Test_Split task, or any path the request lists as forbidden.
3. Edit only the allowed paths of the request: `templates/skills/**`, `templates/agents/**`, `src/adapters/**`, `src/engine/fuzzer.ts`, `src/engine/edge-set.ts`, `src/bench/**`. After a template change run `npm run catalog-gen` so `plugins/` matches the templates.
4. Do not write a Benchmark_Task id, a task repository URL, or a task's source file path and symbol into any of those files. The leak check fails the change if you do.
5. Do not change `SCORER_VERSION` or the scoring rule; a scorer change needs a new Baseline run.
6. Run `npm run checks` until it exits 0. Then make normal commits on the Pivot_Branch. No amend, rebase, reset or force push.
7. Write `runs/loop/change-done-<n>.json`: `{ "iteration": <n>, "commits": ["<40-hex sha>", ...], "summary": "<one paragraph>" }`.
8. Remove `runs/loop/pivot.lock`.
