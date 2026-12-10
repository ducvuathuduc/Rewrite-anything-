# Twinport technical audit

Audited: `github.com/ducvuathuduc/inferathon-migration-agent`, local clone `work/twinport-audit`, `master` = `feat/twinport` @ `485a2ea`. Also checked `origin/wip/differential-fuzzing` (0fe9e0e) and `origin/feat/submission-upgrade` (9860492).
Date: Thu 2026-12-10, Asia/Saigon. Nothing was pushed and no paid API was called. The only network call was one fetch of the contest page.

Method: I read the code, ran `npm ci`, `npm run build`, `tsc --noEmit`, the whole vitest suite (file by file), the CLI (`--help`, `pairs`, `plan`, `record`, `gate`) and an offline JS→TS gate on the repo's fixture. I also re-analysed every committed benchmark artefact: `docs/evidence/bench/run-records.jsonl` (45 runs), 12 held-out traces and 26 toolkit transcripts. Every number below was computed from those files unless it is marked *inferred*.

---

## 0. Headline findings

1. **Most of the 7/12 gap is caused by the benchmark oracle, not by porting quality.** The held-out traces call untyped Python functions with `str`, `None`, `bool` and `float` arguments. They then score the Go/TS port on whether it reproduces Python's `TypeError`. The task prompt tells the agent the opposite: "Parameters and the result use the target types of the Type_Map". Two numbers show this exactly:
   - `pygo-calendar-leapdays`: **224 divergences = exactly the 224 held-out cases whose argument types never appear in a real input.** The toolkit-arm agent checked its port on 28,656 well-typed cases against CPython, and all of them passed.
   - `pygo-calendar-monthrange`: **244 = 224 out-of-domain cases + 20 `IllegalMonthError` cases.** `IllegalMonthError` is a `ValueError` subclass, but the Error_Map matches exact class names only, so *no port can ever pass those 20 cases*.
   - Together these two tasks account for 468 of the toolkit arm's 610 "escaped bugs", and the two arms show identical counts on them (224/224, 244/244).
2. **In the toolkit arm, Twinport mostly did not run.** The MCP `plan` tool timed out after 300 s 14 times and the MCP server crashed ("Transport closed") 18 times across 26 toolkit runs. On the test split, the `gate` tool reached a verdict in only **3 of 12 runs** (ms-parse, pretty-ms, rgb-to-hls), and all 3 passed held-out. **All 5 toolkit failures were runs where the MCP chain broke before `record`/`gate`.**
   - Root cause: `plan` scans the whole repo and spawns one Python process per function signature. I measured 43 s for 198 stdlib files (1,125 units) on Linux. CPython has ~10× that, on Windows. For date-fns it builds one TypeScript program over the whole tree (*inferred*: memory blow-up, and the server crashes).
3. **The cost doubled because of turns, not because of output.** Toolkit $8.05 vs baseline $4.49. The difference is almost all **cached input**: 42.6 M vs 17.8 M tokens ($4.26 vs $1.78). Output only went from $1.30 to $1.70. Every extra tool round-trip re-sends the full context: the six-step MCP chain, retries after timeouts and crashes, and 37 skill descriptions. The 300 s waits added about 70 min of wall time across the 26 toolkit runs.
4. **The benchmark doesn't measure what the README says it measures.**
   - The A/B uses **Codex + gpt-6.2-sol**, not StepFun step-5 or SIE.
   - n = 12, one run per arm. The McNemar exact p-value is **0.25** (3 discordant pairs, all toolkit wins).
   - The 95% Wilson intervals overlap: toolkit 0.32–0.81, baseline 0.14–0.61.
   - "Escaped bugs" is a sum of diverging cases, so one root cause in one task counts as 224 "bugs".
   - "Divergences caught" is 0 in 25 of 26 toolkit runs, because the gate reports were never produced or harvested.
5. **`twinport port` (StepFun) is single-shot.** It runs plan → record → **one** LLM call → replay/fuzz/gate. The counterexample-guided repair loop only exists in the legacy date-fns CLI (`src/run.ts`, max 3 repairs).
6. **Type inference for Python sources is switched off.** `src/adapters/lang/python.ts:251` accepts `evidence` but ignores it. Every unannotated parameter becomes `null|bool|int|float|str`. The Node adapter already infers types from real inputs, which is why JS/TS tasks behave and Python tasks don't.
7. **Tests: 1,515 collected and run here, 1,466 passed, 49 failed.** `tests/verifier.test.ts` (≥8 tests) cannot load. That fits the "1532" badge, but the suite is not hermetic. Every failure is environmental: no Go, no `en_US` C locale, no `vendor/date-fns`, an MCP start-up of 18 s against a 10 s budget. The summed file time is about 835 s on 2 vCPU.
8. **There is no OS sandbox for untrusted code.** The source unit and the LLM-written port both run as plain child processes with the user's rights. The protection is an env scrub, a 10 s kill and the Guard, and the Guard only covers Twinport's own actions, not what the port does.

---

## 1. Architecture map

### 1.1 Modules (src/, ~27.8 k lines of TS)

| Area | Files | Role |
|---|---|---|
| **Engine (core, language-neutral)** | `src/engine/*` (22 files) | `canonical.ts`/`trace-codec.ts`: tagged values (`{"t":"int","v":"…"}`), JSONL Trace_File. `fuzzer.ts` + `edge-set.ts`: seeded splitmix64 edge, tuple and random cases. `recorder.ts`: runs the source on real + generated inputs. `replayer.ts`: runs the port. `differ.ts`: outcome/error-kind/value/stdout/mutation compare. `numeric-policy.ts`: int bounds and float tolerance. `shrinker.ts`. `parity-gate.ts`: verdict. `parity-report.ts`: JSON/MD. `child-runner.ts`: one process per Case, 10 s limit. `sandbox.ts` + `../guard.ts`: write/exec/network policy and audit. `engine-run.ts`: the orchestrator. `port.ts`: the LLM port step. |
| **Adapters** | `src/adapters/lang/{node,python,go}.ts`, `pairs/{ts-go,py-go,js-ts,py-ts}.ts`, `scan/*` | Per language: discover units, read the signature, harvest real inputs from tests, run a case, build. Per pair: Type_Map and Error_Map. Scanners find nondeterminism (clock, random, network, fs, locale, threads) for the refuse path. |
| **Harnesses** | `harness/node/{runner,preamble}.mjs`, `harness/python/twinport_{runner,preamble,signature,harvest,scan}.py`, `harness/go/runner/main.go.tmpl` | Child-side runners. The preamble pins clock, zone, locale and seed. |
| **MCP** | `src/mcp/{server,tools,main,session-log}.ts` | 9 tools: `list_pairs, plan, record, replay, fuzz, gate, parity_report, audit_verify, evidence_check` (stdio). |
| **Toolkit CLI** | `src/toolkit-cli.ts`, `src/toolkit-cli/commands/*` | `twinport init/pairs/plan/record/replay/fuzz/gate/port/bench/report/audit verify`. |
| **Plugins and skills** | `templates/{skills,agents}` → `npm run catalog-gen` → `plugins/{claude,codex,cursor}` | 37 Codex skills (4 pairs × ~9 kinds: plan-module, record-behavior, port-unit, replay-fix, fuzz-numeric, map-errors, pin-clock-locale, …) and `AGENTS.md`. |
| **SIE / LLM** | `src/sie/client.ts`, `src/analyst/{llm,prompts}.ts` | SIE rerank/classify/extract. OpenAI-compatible chat client (StepFun step-5, Fireworks). In `twinport port`, SIE only reranks source chunks into the prompt (top 5 of ≤12). |
| **Benchmark** | `src/bench/*` (19 files), `scripts/bench-*.ts`, `bench/*.json` | Codex driver, two arms, held-out vault (sealed SHA-256 manifest), scorer v2, table and analysis, improvement loop with leak check. |
| **Legacy (date-fns→Go "migration-agent")** | `src/cli.ts`, `run.ts`, `ab.ts`, `demo.ts`, `researcher.ts`, `planner/index.ts` (hard-codes `pkgs/core/src`), `verifier/*`, `analyst/fixtures.ts` (1,635 lines of mock fixtures), `plan.json`, `sie-jobs/` | About 4.7 k lines still built, tested and shipped as the `migration-agent` bin in the npm package. The only repair loop lives here. |
| **Evidence and site tooling** | `scripts/*` (28), `src/evidence/*`, `docs/evidence/**` (48 MB), `site/`, `demo/` | Claim, README, evidence and secret checks, chart generation, site build. |

### 1.2 Data flow (one unit)

```
plan (discover units + signatures)
  → record: signature (+ type evidence) → Fuzzer plan (edge/tuple/random, seed)
            + Real_Inputs harvested from source tests / fixture
            → source runner per Case per zone×locale (pinned env) → Trace_File (JSONL + digest)
  → port:   (twinport port) prompt = source + signature + ≤20 trace lines + SIE chunks → ONE LLM call → files in sandbox
            (agent path) the agent writes code itself and calls the MCP tools
  → replay: build port (go build GOPROXY=off / tsc) → target runner per Case → Differ
  → fuzz:   new seeded cases, record+replay, shrink each divergence
  → gate:   Stub_Gate + decideVerdict(build exit, cases, divergences, nondeterminism) → Parity_Report (+ patch at parity)
```

### 1.3 How the A/B benchmark is built and scored

- **Task set:** `bench/task-set.json`, 4 pairs. Dev split 14 tasks, test (held-out) split 12 tasks (3 per pair). All units are single small functions from date-fns, CPython stdlib (`calendar`, `colorsys`, `_pydatetime`, `fractions`), ms, pretty-ms, lodash and moment.
- **Held-out traces:** recorded with seed 7, sealed by digest in `bench/held-out-manifest.json`, opened after the runs (`docs/evidence/bench/held-out/*.trace`). Each holds 10–80 real cases + 172–276 generated cases.
- **Arms:** `codex exec -m gpt-6.2-sol -c model_reasoning_effort=high`, Codex 0.172.0, 20-minute wall limit, Windows host. Both arms get a byte-identical prompt (`src/bench/prompt.ts`). The toolkit arm adds the Twinport plugin (skills + MCP). Each run's inventory also shows ~25 user-scope skills (AWS bundle, listed twice) plus a `codex_apps` MCP in **both** arms, so the environment was not clean.
- **Scoring** (`src/bench/scorer.ts`, `twinport-scorer/2`): replay the held-out trace on the final port. Parity means build OK and 0 divergences. "Escaped divergences" is the count of diverging held-out cases. "Divergences caught" (toolkit only) counts gate-report divergences fixed by the end. Exact numeric compare, Error_Map by exact class name, no message match.
- **Cost:** `bench/prices.json`, OpenAI list prices: $2/M input, $0.10/M cached input, $10/M output. These are estimates; the runs went through a ChatGPT Team plan.

### 1.4 Is the benchmark sound?

| Issue | Evidence | Severity |
|---|---|---|
| The oracle contradicts the task contract (typed target, untyped oracle) | Out-of-domain cases (argument types never seen in a real input) make up 224/250 of leapdays, 224/254 of monthrange, 272/380 of rgb-to-hls, 276/356 of hsv-to-rgb, 198/356 of check-date-fields and 78/252 of days-before-year. A typed Go port receives a `str` as "input cannot be built" → `missing` → divergence (`differ.ts:136`). | **Critical** |
| Some cases are impossible for any port | Exception subclasses are not mapped (`IllegalMonthError`, `OverflowError`), and the Error_Map matches by exact name (`differ.ts:expectedTargetKind`). | **Critical** |
| n = 12, 1 repetition, no CI | McNemar exact p = 0.25. Wilson 95%: toolkit [0.32, 0.81], baseline [0.14, 0.61]. | High |
| The metric is "summed diverging cases" | 610 = 224+244+114+18+10. Two tasks make up 77% of it. It is not a bug count. | High |
| The measured system is not the pitched system | Codex/gpt-6.2-sol drove both arms. StepFun step-5 and SIE were not involved. | High |
| The toolkit didn't run in most runs | gate verdict reached in 3/12 test runs. 14 plan timeouts and 18 MCP crashes across 26 runs. | High |
| Contamination | All tasks come from extremely popular open-source code (CPython stdlib, date-fns, ms, lodash, moment) and are well known to frontier models. | Medium |
| Non-representative units | Tiny pure functions. Nothing at module or repo scale, no stateful classes, no I/O. | Medium |
| Dirty agent environment | User-scope AWS skills and an extra MCP in both arms add context and cost to both. | Low–Med |
| "Divergences caught" pipeline broken | 0 in 25/26 toolkit runs (ord2ymd: 89). | Medium |
| Dev-split signal ignored | Dev: toolkit 6/14 vs baseline 5/7. On `getquarter` the toolkit made it worse (24 div vs 0) after the MCP crashed. | Medium |

---

## 2. Root causes: why 7/12, and why cost doubled

### 2.1 Per-task table (test split)

| Task | Baseline div | Toolkit div | Out-of-domain cases* | Unwinnable (unmapped error, in-domain) | Toolkit MCP outcome | Verdict cause |
|---|---:|---:|---:|---:|---|---|
| tsgo differenceInCalendarDays | 206 | 0 | 110 (float vs date) | 0 | plan crashed, agent validated alone | toolkit win (real) |
| tsgo getDecade | 0 | 0 | 44 | 0 | crashed ×3 | tie |
| tsgo roundToNearestMinutes | 69 | 0 | 0 (54 unrecordable) | 0 | crashed ×2 | toolkit win |
| pygo leapdays | 224 | 224 | **224** | 0 | plan timed out (300 s) | **oracle artefact** |
| pygo monthrange | 244 | 244 | **224** | **20** IllegalMonthError | plan timed out | **oracle artefact + unmapped error** |
| pygo rgb_to_hls | 304 | 0 | 272 | 0 | full chain → gate parity | toolkit win (the agent emulated Python TypeErrors behind `interface{}`) |
| pyts hsv_to_rgb | 114 | 114 | 276 | 0 (6 OverflowError are out-of-domain) | plan + record timed out | identical counts → likely out-of-domain (*inferred*) |
| pyts _check_date_fields | 20 | 18 | 198 | 0 | plan timed out, record "invalid arguments" | likely TypeError-message/kind emulation (*inferred*) |
| pyts _days_before_year | 10 | 10 | 78 | 0 | plan + record timed out | identical counts → likely bool/float coercion cases (*inferred*) |
| jsts ms.parse / prettyMs / absFloor | 0 | 0 | 0 | 0 | parse, prettyMs: full chain; absFloor crashed | tie |

\* "Out-of-domain" means the case has an argument whose canonical type never occurs at that position in the trace's real inputs. Computed from the committed traces.

**Interpretation:**
- Leapdays and monthrange would flip to parity in **both** arms under an in-domain oracle with hierarchy-aware error mapping. That alone gives roughly baseline 6/12 and toolkit 9/12 (*inferred*: the ports were not committed, so I could not re-score them).
- The 3 pyts failures have identical or near-identical counts in both arms, so they are most likely the same out-of-domain artefact. The ports aren't in the repo, so I can't confirm it.
- The toolkit's real, demonstrable wins came from the agent actually reaching `gate`: rgb-to-hls, and the TS→Go date tasks where the agent's own testing helped.

### 2.2 Why the MCP chain failed

| Symptom | Count (26 toolkit runs) | Cause |
|---|---|---|
| `plan` "timed out awaiting tools/call after 300s" | 14 | `tools.ts:537` `plan` calls `discoverUnits(repoRoot)` over the **whole repo**, then `readSignature` for every unit, sequentially. The Python adapter spawns `twinport_signature.py` once per unit. I measured 43 s for 198 stdlib files and 1,125 units on Linux. CPython's `Lib/` is ~10× that, and Windows process spawn is much slower → >300 s. `plan` has no `unit`/`file` filter. |
| "Transport closed" (server died) | 18, mostly TS→Go (date-fns) | *Inferred:* `NodeSourceAdapter.discoverUnits` builds `ts.createProgram` over every file and per-file signature caches → memory/CPU blow-up. MCP start-up is also heavy: the repo's own test measured **18.2 s against a 10 s budget** here, which suggests eager loading of the TypeScript compiler. |
| `record` "invalid arguments" / "not found" | 23 tool errors | The skills tell the agent to call tools with a `configPath`, `tracePath` or `unit` form it doesn't have. The unit id format (`file#symbol`) is easy to get wrong, and there is no fuzzy resolution. |

### 2.3 Why cost doubled (test split, 12 runs each)

| | Baseline | Toolkit | Δ |
|---|---:|---:|---:|
| Uncached input | 0.70 M ($1.40) | 1.04 M ($2.09) | +$0.69 |
| **Cached input** | **17.8 M ($1.78)** | **42.6 M ($4.26)** | **+$2.48** |
| Output | 0.13 M ($1.30) | 0.17 M ($1.70) | +$0.40 |
| Wall time | 5,844 s | 7,863 s | +2,019 s |

About 70% of the extra cost is cached-context re-reads. These grow as turns × context size, and the toolkit adds turns in three ways:
- A 6-call protocol: `list_pairs → plan → record → replay → fuzz → gate → parity_report`. The skills even ask for `list_pairs` first, every time.
- Recovery turns after timeouts and crashes, plus shell fallbacks. ms.parse ran 45 shell commands.
- Long JSON tool results: absolute Windows paths, full report payloads.

Even the clean toolkit runs cost 2–4× their baselines: ms.parse $0.54 vs $0.26, pretty-ms $0.90 vs $0.36. **The protocol itself is too chatty**, separate from the failures.

### 2.4 Other accuracy limits found in code

- `twinport port` has **no repair loop**. A failed gate just ends the run (`src/engine/port.ts`). It also shows the model only `DEFAULT_TRACE_SAMPLE = 20` trace lines, the first 20 rather than the divergent ones.
- Python signature inference ignores evidence (`python.ts:251-253`). The Node adapter does use it (`node.ts:486`).
- The Error_Map is exact-name only. There's no exception-hierarchy (MRO) fallback, and no per-unit override for custom exceptions.
- Default pinned locale `en-US` requires an installed `en_US` C locale. On minimal Linux or CI images every Python case becomes "unrecordable", with no reason printed (reproduced: `record … calendar.py#leapdays` → "all 62 Case run(s) unrecordable").
- There's one process per Case: 61 cases took 16 s offline (≈ 260 ms/case). At 100 projects × many units, this dominates wall time.

---

## 3. Fixes ranked by expected gain

Gains are estimates for the current 12-task set, on top of each other where noted.

| # | Fix | Parity gain | Cost effect | Effort |
|---|---|---|---|---|
| **1** | **Contract-aware input domain.** Infer each parameter's domain from real inputs, call sites, docstrings and, for typed targets, the **port's own signature**. Generated cases outside it become `out-of-contract`: reported, never gating, with an opt-in `--strict-dynamic`. Turn on the evidence path in `python.ts`. Apply the same rule in the scorer, so the oracle matches the prompt's Type_Map contract. | +2 tasks certain (leapdays, monthrange with #2), +0–3 likely (pyts). ~470+ of 610 "escaped" disappear. | Fewer cases, and agents stop emulating `TypeError` messages, so fewer turns. | M |
| **2** | **Hierarchy-aware Error_Map.** The Python harness reports the exception MRO, and the Differ matches the first mapped ancestor (IllegalMonthError → ValueError). Allow per-unit overrides in config. | +monthrange's 20 cases; removes a class of unwinnable cases | none | S |
| **3** | **Fix MCP `plan` and server stability.** `plan(unit?|file?)` by default, lazy and paginated, with cached signatures (keyed by file hash) and a batch signature call (one Python process for N units). Hard 10 s budget with partial results. Lazy-import `typescript`. One persistent TS LanguageService per repo, not a program per call. Add a crash guard (catch-all + respawn). | The toolkit actually runs in 12/12 runs, not 3/12. The 5 failures were all MCP-broken runs. | Removes 14×300 s waits and recovery turns: about −25–35% toolkit tokens (*inferred*) | M |
| **4** | **One-call `check` tool.** It does build → record (cached) → replay → fuzz → shrink → gate and returns a **compact** result: verdict, counts, and at most 3 clustered minimal counterexamples in readable form. Keep the fine-grained tools for experts. Cut the skills from 37 to one Twinport skill plus a per-pair reference loaded on demand. | Small direct gain; fewer agent mistakes with ids and paths | Biggest cost lever: about −40–60% cached input; aim for toolkit ≤ baseline | M |
| **5** | **Counterexample-guided repair loop in `twinport port` and in the skill.** Prompt = current port + ≤3 shrunk divergent cases + the Type_Map/Error_Map row involved. Ask for a minimal diff. Cap at 3 rounds, early-exit on parity, cheap model for repairs, escalate to the strong model only on a stall (same cluster twice). | Big for real logic bugs (ord2ymd, round_to_figures, getQuarter-type tasks) | Cheap model per repair; early exit | M |
| **6** | **Deterministic scaffolding (`twinport scaffold`).** Generate `go.mod`, the package, error sentinels, the exported name, param/return types from Type_Map/Error_Map, and the test harness. The LLM fills in only the body. | Removes layout and contract mistakes | −1–3 turns per task | S |
| **7** | **Record and build caching.** Key traces by (source digest, signature, seed, env, budget). Use a persistent worker per unit (a JSON-lines loop) instead of one process per case, and keep the Go build cache warm. | — | 10–50× faster gate (*inferred* from 260 ms/case spawn) | M |
| **8** | **Benchmark protocol v3.** ≥60 tasks (≥15/pair) incl. less-famous or private code. ≥3 repetitions per arm. Paired McNemar/bootstrap CIs. Report per-task pass, distinct root-cause clusters, in-contract vs out-of-contract, and a "toolkit actually used" rate. Clean `CODEX_HOME` with no user skills. Fix the Divergences_Caught harvest. Include StepFun step-5 `twinport port` as its own arm. | Makes any claim defensible | — | M |
| **9** | **Hermetic, portable harness.** Fall back to `C.UTF-8` plus an explicit locale emulation flag. Print the actual unrecordable reason, grouped. Use toolchain containers, or skip with a clear message. Commit a slim date-fns fixture so `verifier`/`planner` tests load. | Avoids silent "0 recordable cases" | — | S |
| **10** | **OS sandbox for case execution.** Linux: bubblewrap/nsjail or Docker with `--network none`, a read-only root, a tmpfs work dir and rlimits (CPU, mem, nproc, fsize). Windows: Job Objects with memory/process limits + AppContainer, or WSL. | Safety; no accuracy change | slight | M |

Further steps towards SOTA, scale and version upgrades:
- **Whole module or repo.** Order units by call graph, leaf first. The current planner is date-fns-only and `plan` reports "discovery order". Gate each unit, then **record at the module's public API** and replay integration traces.
- **Version upgrades (e.g. Java 9→23).** Add a same-language pair `java@9->java@23`: an identity Type_Map, a JShell/reflection runner, record on JDK 9 and replay on JDK 23. Do the mechanical changes first with deterministic recipes (*background*: OpenRewrite-style rewrites), then let Twinport gate behaviour. Exact equality is natural here because the types match.
- **Agentic-property mining.** Derive per-unit domain contracts from tests and docstrings, and show them to the agent before it writes code.
- **Evaluation suites and prior art.** See the sibling file `work/twinport-research/sota.md`, which has fetched sources and a proposed ~400-task suite.
- **Realistic targets.** ≥90% behaviour-preserving on ~100 rewritten projects is only measurable once #1, #2 and #8 are done. The current numbers cannot say whether Twinport is near it. Cost below the baseline is plausible after #3 + #4 + #6, because the baseline's own validation loops (custom scripts, 28 k-case checks) also cost turns. *Inferred*; it needs a run.

---

## 4. CLI and log UX

### 4.1 Problems seen in real output

1. **Spec jargon leaks to users:** `Parity_Gate`, `Pinned_Environment`, `Trace_File`, `Edge_Set`, `Real_Input`, `Generated_Input`, `Case run(s)`, `Unrecordable` appear in help, reports and errors.
2. **A failed gate shows nothing actionable inline.** It prints `verdict: failed (divergence) / reason: 13 Divergences` plus 5 file paths. To see a counterexample the user has to open a markdown file.
3. **The report is unreadable for humans.** Inputs look like `({"t":"float","v":"2.5"}, {"t":"float","v":"12"})` instead of `lineTotal(2.5, 12)`. 13 divergences from **one** wrong constant are listed as 13 separate sections, with no clustering ("1 root cause: results 0.888× expected when qty ≥ 10").
4. **Silent root causes:** `record … no recordable cases (all 62 Case run(s) unrecordable)` hides the real reason, which is that `en_US` isn't installed.
5. **Contradictory help:** `twinport port --port-dir`: "Destination port directory; only read. The patch at verdict parity applies to it."
6. **Duplicate or noisy text:** `pairs` prints `toolchains: node, node, tsc`. The `plan` signature lines print `null | bool | int | float | str` for every parameter, five times on a single line.
7. **Run ids use UTC dates** (`cli-20261209-183539` created at 01:35 on 10 Dec local), so they're confusing next to local time.
8. **No progress or timing** during a 16 s gate, and no per-stage timing at the end.

### 4.2 Proposed output (TTY; `--json` keeps the machine form)

```
twinport gate  src/pricing.js#lineTotal  (javascript → typescript)
  ✓ build            0.9s
  ✓ record   61 cases (3 from tests, 58 generated)   cached
  ✗ replay   13 / 61 differ                          4.2s
  ✓ fuzz     +30 cases, shrunk 13 → 1 cluster        2.1s

FAILED  1 root cause, 13 cases

  #1  value differs when qty ≥ 10   (13 cases)
      lineTotal(2.5, 12)
        source  27
        port    24          ← port is 0.889× source
      smallest: lineTotal(1, 10) → 9 vs 8

  Next: fix the discount branch, then rerun:
    twinport gate --unit lineTotal --port-dir ../port   (≈5s with cache)

  Report  runs/2026-12-10_0135_lineTotal/report.md
```

Principles: verdict first. Group by root cause, using divergence-signature clustering (kind + field + path + sign or ratio of the delta + input region). Show ≤3 smallest cases in the target language's syntax. Give one next command. Use local time in run ids. Use `--verbose` for paths and digests, and a plain-English glossary in `--help`. Print out-of-contract cases as their own dimmed line ("140 cases outside the inferred contract (str/None into int params), not gating").

---

## 5. Code quality, dead code, tests, security

### 5.1 Code quality and dead code
- **Legacy code still shipped:** `migration-agent` bin, `src/cli.ts`, `run.ts`, `ab.ts`, `demo.ts`, `researcher.ts`, `planner/index.ts` (hard-codes `pkgs/core/src` and date-fns layout), `verifier/*`, `analyst/fixtures.ts` (1,635 lines of mock LLM output), `plan.json`, `sie-jobs/`. That's about 4.7 k lines plus fixtures, date-fns-specific and confusing next to Twinport. Move it to `legacy/` or remove it from the npm `files`.
- **Branches:**
  - `wip/differential-fuzzing`: one WIP commit, a 266-line isValid-only oracle pilot. It is 228 commits behind and fully superseded by the Twinport engine. Archive or delete it.
  - `feat/submission-upgrade`: fully merged into master (ancestor check passes).
- **Comment and process overhead:** 475 "Requirement x.y" references in `src/`, plus `.kiro/specs` (2.4 k lines). That's fine for traceability, but the comments read as spec glue rather than explaining intent. The evidence/claim/readme tooling (28 scripts, 48 MB of `docs/`) is large compared with the product.
- **Repo weight:** `.git` 50 MB, `docs/` 48 MB (transcripts, media, evidence). Consider Git LFS or release assets.
- **Good engineering worth keeping:** deterministic seeded fuzzing, tagged canonical values with bigint ints, a Differ with a clear precedence order, sealed held-out digests, a SHA-256 audit chain, env scrubbing of provider keys, and a leak check against benchmark ids.

### 5.2 Tests (verified)
- 136 test files. **1,515 tests collected and run** + `tests/verifier.test.ts` (≥8 `it`, fails to import because `vendor/date-fns` is git-ignored). That's consistent with the 1,532 badge.
- Here (2 vCPU, Linux, Node 22.23, Python 3.12, no Go): **1,466 passed, 49 failed, all environmental.** No Go: 20+ failures. No `en_US` locale: Python runner and preamble failures. Missing `vendor/date-fns`: planner, stub-gate and verifier. MCP start-up 18.2 s against a 10 s assertion.
- **Runtime:** summed per-file time about **835 s**. The full suite doesn't finish in 115 s on 2 cores. Slowest files: `cli/gate-port` 79 s, `cli/no-llm` 62 s, `engine/port` 58 s, `catalog.prop` 57 s, `catalog-check` 56 s.
- **Gaps:**
  - There is no test that `plan` returns within a time budget on a large repo, which is the regression that broke the benchmark.
  - Nothing checks that oracle cases are inside the prompt contract.
  - No test covers Error_Map subclass handling.
  - No end-to-end MCP test against a CPython- or date-fns-sized tree.
  - The tests don't skip cleanly when a toolchain is missing; they fail.

### 5.3 Security of running untrusted ports
- `child-runner.ts` spawns the source unit and the port as ordinary processes. It does:
  - scrub env vars (keys dropped),
  - enforce a 10 s wall limit and kill the process group / `taskkill /T`,
  - cap stdout at 1 MiB,
  - build Go with `GOPROXY=off`.
- **Missing:** filesystem isolation (a port can read `~/.ssh` or delete files), network isolation (the Guard's host allow-list applies only to Twinport's own calls), memory, process and file-size rlimits, and seccomp. Python harvest and record also **import arbitrary repo modules**, so their import side effects run.
- The static nondeterminism scanner is heuristic and doesn't replace isolation. For "~100 rewritten projects", which means untrusted code at scale, an OS sandbox (#10) is required.

### 5.4 Not SOTA (summary)
Single-shot LLM port. No CEGIS-style repair with shrunk counterexamples sent back to the model. No contract or domain inference for dynamic sources. A per-case process model. A whole-repo plan. No call-graph ordering outside date-fns. Exact-name error mapping. An n=12 single-run evaluation. See `sota.md` for literature-backed methods.

---

## 6. The contest: Infer-a-thon

- **What it is:** "Infer-a-thon with Superlinked", organised by Geek Room × Superlinked on Geek Space. It's a global, online hackathon with a $1,500 / ₹1.5 lakh+ prize pool and teams of 1–4.
  - Twinport is entered in **Track 2: Agentic Engineering** ("agents that do real engineering work: coding, testing, SRE, migrations … must use SIE for at least one supporting capability").
  - Rules on the page: mock APIs are fine, go beyond LLM wrappers, originality matters, the project must be functional. One winning team per track.
  - Source: https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked (fetched 10/12/2026). Repo spec: `.kiro/specs/inferathon-submission-upgrade/requirements.md`.
- **Status:** the page now shows **"Submissions closed"**. The repo's checklist (`docs/submission-checklist.md`) recorded a binding deadline of **9 Dec 2026** from the Geek Room mail.
- **Next dates** (page calendar times are IST; converted to Asia/Saigon, +1:30):
  - **Mentoring and evaluation round:** 12 Dec (IST), i.e. Sat 12 Dec 01:30 → Sun 13 Dec 01:29 ICT.
  - **Finalists (top 5 per track):** 14–15 Dec.
  - **Finals and winner announcements:** 20 Dec, until 23:30 IST (21 Dec 01:00 ICT).
- The problem brief and evaluation criteria ("five MUSTs and four demo items", per the repo spec) were released on 5 Dec. They are not on the public page, and I didn't read the logged-in brief.
- **Implication:** the code can't be resubmitted, but the 12 Dec evaluation and any finals demo can present corrected numbers. Fixes #1–#3 are fast to land and change the story the most. Present them as a **scorer correction applied equally to both arms**, with the old table kept for transparency.

---

## 7. What I could not establish

- I couldn't re-score the final ports under an in-domain oracle. The ports aren't committed, and the transcripts only hold file paths. The flips for pyts tasks are inferred from identical counts.
- Go isn't installed here, so Go tests and Go replay didn't run.
- The cause of the "Transport closed" crashes is inferred from the code path (whole-repo TS program) and the measured slow start-up. I didn't reproduce it on a full date-fns checkout.
- I didn't verify the README demo numbers beyond the benchmark table.

## Files
- This report: `/workspace/projects/264206e4-e91f-4403-b481-b4b35f0d23d8/work/twinport-research/audit.md`
- Clone audited (build output `dist/` and `node_modules/` were created locally; no source edits): `/workspace/projects/264206e4-e91f-4403-b481-b4b35f0d23d8/work/twinport-audit`
- Sibling research (not mine, referenced): `work/twinport-research/sota.md`, `relate.md`
