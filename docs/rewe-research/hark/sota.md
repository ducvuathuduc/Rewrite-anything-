# Twinport — SOTA, benchmarks and evaluation plan (research as of 2026-12-10)

Scope: Twinport = behaviour-parity harness for coding agents (record original → agent ports → replay + fuzz → gate). Pairs: TS→Go, Py→Go, JS→TS, Py→TS; wanted: Java version upgrades.
Goal under test: on a wide public benchmark (~100 tasks), agent+Twinport keeps ≥90% behaviour and costs less than the same agent alone, and ranks near the top.

Source legend: **[F]** = page opened with web_fetch this session (numbers quoted from it). **[S]** = numbers taken from a search-result excerpt only (not opened; re-check before publishing).

---

## 0. Headline findings (read this first)

1. **No public benchmark covers Twinport's four pairs at repo level with ~100 tasks and published agent baselines.** The closest:
   - **RepoMod-Bench** (21 repos, hidden implementation-agnostic tests, agent baselines; Go targets; one TS→Py) [F]
   - **SWE Refactor Bench** (20 tasks; exactly one Py→Go and one JS→TS; leaderboard with $/task) [F]
   - **RepoTransBench** (1,897 samples, has Python→Go; no TS/JS→TS; its tests are LLM-written — ReCodeAgent excluded it for that reason) [F, ReCodeAgent §4.1.1]
   - **PolyHumanEval** (164 functions × 14 languages incl. Python, JS, TS, Go; MIT) — the only cheap way to get n≥100 per pair for all four pairs, but function-level and with old baselines only [S]
2. **Java upgrade benchmarks exist and are strong:** MigrationBench (Java 8→17/21; 300 "selected" repos, public leaderboard accepting submissions) [F] and FreshBrew (228 repos, 8→17/21, ICSE'26) [F]. **No public Java 9→23 (or 11→25) benchmark was found**; 8→17/21 is the nearest standard.
3. **The bar to beat is high and recent.** Repo-level SOTA numbers: ReCodeAgent 86.5% test pass rate at $15.3/project (Claude 4.5 Sonnet) [F]; Bosun "Parity" workflow 93% on RepoMod-Bench at €9.50/run vs 74% for plain Codex on the same model [F]; ACToR 98.2% validation pass on C→Rust [S]. Go Anything (open source, Nov–Dec 2026) is a near-clone of Twinport's idea for *→Go [F].
4. **Self-reported "parity" is not trusted any more.** A Nov 2026 re-test of 11 C→Rust translators found 160 defects; the tools' own checks had accepted 86 defective translations, 81 of them because the check never ran an exposing input [F]. Bosun found 205 of 411 fixed behaviour differences were not exercised by the benchmark's hidden tests [F]. → Twinport's credibility depends on **held-out** escaped-divergence measurement and a mutation-tested harness.
5. **Cheap models are weak at migration alone** (DeepSeek-V3.1 = 6.33% maximal migration on MigrationBench vs 53.33% Claude Sonnet 4.5) [F]. That gap is Twinport's best story: "harness lifts a cheap model".
6. ⚠️ **gpt-5-mini is deprecated with shutdown on 2026-12-11** (tomorrow) per llmcost.tech / LiteLLM [S]. Do not build the eval on it. DeepSeek V3.2 list price $0.28 in / $0.42 out per 1M [S]; gpt-5-mini $0.25 / $2.00 [S].

---

## A. Competitors / prior art

| System | Approach | Verification | Published results | Cost | Weakness vs Twinport / threat |
|---|---|---|---|---|---|
| **Go Anything** (boracomet, OSS MIT/Apache) [F] https://go-anything.com/ | record → bridge → agent writes Go → diff → gate → lift; MCP + skill for Claude Code/Codex/Cursor/Gemini/OpenCode | Replays every recorded case (returns, throws, side effects); `gate` blocks copied answers, unsafe code, missing tests | Fuse.js 3,422/3,422 cases; Prettier doc printer 2,300/2,300; ESLint 2,073/2,073; FFmpeg libavutil 59,425/59,425 across 12 modules; Prettier Go port 13.8× faster on 59 files | Free | **Most direct competitor** (same record/replay/gate idea, *→Go only, 11 source langs "tested", none "verified"). No fuzzing claim, no published A/B vs agent-alone, no benchmark score. Twinport differentiators to prove: fuzz+shrink, TS/JS targets, A/B cost numbers. |
| **Bosun Parity** [F] https://blog.bosun.ai/repomod-bench-parity/ | Survey/plan → per-slice write proof first → implement in fresh context → repair with typed diffs (2 passes max) → conform/finalize | Records stdout, stderr, exit code, files read/written, processes, signals, final state of original; replays on port | RepoMod-Bench 93% all 21, 88% on 12 cases ≥50K LOC (best of 3 runs, GPT-6.1 Sol); same-model Codex control 74% / 55% | €9.50/run, 2 h avg; €600 for 63 runs; control €0.80, 9 min | Commercial, closed workflow; best-of-3 vs paper single runs; 2 cases regraded. Shows the published ceiling for "proof-in-loop" on RepoMod. |
| **ReCodeAgent** (UIUC + Amazon, ASE'26) [F] https://arxiv.org/html/2604.07341v4 | 4 agents: Analyzer, Planner (fragments, name map, skeleton, bottom-up plan), Translator, Validator; LSP + tree-sitter MCP tools | Translated + generated tests; hidden validated developer tests; function-level I/O validation | 118 projects, 4,583 units, 4 pairs (C→Rust, Go→Rust, Java→Py, Py→JS): 99.4% compile, 86.5% TPR (vs 25.7% prior tools); function validation 97.8% vs 66.9%. Ablations: −Analyzer −22.7%, −Planner −25.3%, −Validator −30.3% | $15.3 / 57 min per project avg (Claude 4.5 Sonnet) | Self-written tests; one run each; contamination acknowledged. Good published baseline + ablation template. |
| **CodeMeepo** (Oct 2026) [S] https://arxiv.org/html/2610.34633v1 | Milestone-gated slices + independent checks + perf phase | Full suite as final milestone | Beats ReCodeAgent on every subject: 1,166/1,180 Java→Py tests, 63/63 C→Rust, 105/105 daemon (ReCodeAgent 1,029/47/53) | n/a | Newest SOTA claim; only 9 subjects. |
| **MatchFixAgent** (ICML'26) [S] | Language-agnostic validation + repair agent | Agentic equivalence verdicts + test gen | Verdicts for 99.2% of pairs; agrees with prior tools on 72.8% | n/a | Validation-only; useful as comparator for Twinport's gate. |
| **AlphaTrans** (FSE'25) [S] https://arxiv.org/abs/2410.24117 | Program-analysis decomposition, translate fragments in **reverse call order**, skeleton | GraalVM in-isolation + translated tests | 10 Java→Py projects: 96.40% fragments syntactically OK; 27.03% runtime-validated, 25.14% functionally equivalent; 34 h avg per project | DeepSeekCoder-33B | Slow; tests coupling. Successor **TRAM** (mock-based isolation) → 43.1% FE vs 25.14% [S]. |
| **Oxidizer** (PLDI'25) [S] https://arxiv.org/abs/2412.08035 | Feature-mapping rules + type-compatibility checks + I/O-equivalence repair, Go→Rust | I/O pairs recorded from source tests; mocks | 73% functions I/O-equivalent avg; **without feature map 0% equivalent**; without type check 61% | ~$1.1/project (ReCodeAgent Table 3) [F] | Strong evidence that **mapping tables** matter more than anything else. |
| **Skel** (PLDI'25) [S] | Program skeletons, Py→JS | Whole-program tests | 9 programs, ~95% fragments auto-translated | ~$0.3/project [F, ReCodeAgent T3] | Small programs only. |
| **Syzygy** [S] | Dual code+test C→Rust, dependency order, dynamic analysis | LLM-made equivalence tests | Zopfli (~3K LOC) translated | n/a | Re-test found empty-input defect it never tested [F]. |
| **VERT** (ASE'25) [S] | rWasm oracle + LLM candidate | bolero fuzz + Kani BMC | Claude-2+VERT: PBT pass 31%→54%, BMC 1%→42% | n/a | Re-test: 48 defective functions passed bolero, 21 passed Kani; Kani assertion unreachable in all 21 [F]. |
| **FLOURINE, SACTOR, RustMap, C2SaferRust, RustAssure, His2Trans, PtrTrans, AdaTrans, ACTOR** | C→Rust pipelines (fuzzing, FFI E2E tests, KLEE, project tests) | various | — | — | All 11 re-tested systems shipped defective translations; 86 accepted by own checks [F] https://arxiv.org/html/2611.23839v1 |
| **ACToR** (adversarial translator vs discriminator) [S] https://arxiv.org/html/2510.03879v3 | GAN-style: translator passes tests; discriminator builds differential fuzzer to find new failing inputs | Differential fuzzing C vs Rust binaries | 63 CLI utils, >90% pass; Sonnet-4.5: 89.2%→98.2% after 10 iters; up to +36.7% vs coverage-driven test gen | $201 for 6 programs; README: $20–30 per 500-LOC project, 2–3 h [S] | **Closest method to Twinport's fuzz loop** → cite and beat on cost. |
| **TransAgent** (FSE'26) [S] | Multi-agent, fine-grained execution alignment | Tests | CA e.g. Py→Java 89.5% vs UniTrans 56.2% (function level, DeepSeek-coder-6.7b) | cheap | Function-level only. |
| **Amazon Q / AWS Transform** [S] https://aws.amazon.com/blogs/devops/amazon-q-developer-just-reached-a-260-million-dollar-milestone | Java 8/11→17/21 upgrades: deterministic tools + LLM, build/test loop | Build + existing unit tests | Internal: "4,500 years" saved, $260M/yr; 1,000 apps in 2 days (~10 min avg) | Free tier 1,000 LOC/job, 2,000 LOC/month | Only "build + existing tests"; no behaviour diff. |
| **GitHub Copilot modernization** [S] https://learn.microsoft.com/en-us/azure/developer/java/migration/github-copilot-app-modernization-for-java-coding-agent | Plan → stepwise transform → build/test each step → CVE scan; Java 8/11/17/21/25, .NET, JS/TS deps | `mvn clean test` 100% pass or ≥ baseline; CVE check | No published benchmark numbers found | Any Copilot plan | Workshop notes its CVE check misses transitive deps [S]. No behaviour diff. |
| **OpenRewrite / Moderne** [S] https://moderne.ai/blog/scale-coding-agents-deterministically-across-repositories | Deterministic LST recipes (UpgradeToJava25 etc.), agents pick/write recipes | Recipe tests + project build/tests | MigrationBench: OpenRewrite 2.00% maximal / 16.33% minimal [F-paper excerpt S]; FreshBrew: 7.0% JDK17 success [F abstract; table S] | OSS + commercial | Deterministic but low end-to-end success alone; good **complement** (run recipe first, Twinport proves behaviour). |
| **Google internal LLM migrations** [S] https://arxiv.org/abs/2504.09691 | Change-location discovery + LLM + human review | Unit tests must pass | 39 migrations, 595 changes, 74.45% LLM-generated; ~50% time saved (self-reported) | internal | Not reproducible; time savings are perception-based. |
| **Mechanical Orchard Imogen** [S] https://www.mechanical-orchard.com/research/mainframe-modernization-is-a-verification-problem | Capture production I/O ("replica packets"), characterization tests, "diamond pattern" (same input → COBOL and Java) | Byte-level equivalence vs running original | Case studies only | Enterprise | Same philosophy (behaviour-first) at mainframe scale; validates Twinport's thesis. |
| **Codemod.com** [S] | Agent builds deterministic codemods (`npx codemod ai`), campaigns | Tests + dry-run | No benchmark numbers | Free + enterprise | Framework/dependency upgrades, not cross-language. |
| **Grit.io** [S] | GritQL + agents | — | — | — | Acquired by Honeycomb Apr 2025; product sunset; GritQL open source → donated to Biome. Not a live competitor. |
| **Refactyl** (JS→TS) [S] https://www.refactyl.com/benchmark | Compiler-feedback loop | tsc errors + `any` density | Claims ts-migrate converted 0/5 repos; raw LLMs up to 40 `any`/KLOC | Paid | Typing only, no runtime parity. |
| **AgenticTyper** (JS→TS) [S] https://arxiv.org/html/2602.21251v1 | Iterative tsc error fixing, transpilation comparison for behaviour | tsc + transpiled-JS comparison | 633 type errors resolved; $22.85 (75K LOC) / $2.08 (6K LOC) | — | 2 proprietary repos only. |
| **Diffblue, Morph, Kodezi, Tusk/approval tests** | — | — | **Not researched this session** (no source opened). Diffblue has a Nov 2026 article on migrating when the old system is the spec [S]. | — | Fill in later if needed. |

---

## B. Benchmarks

| Benchmark | Size / unit | Pairs relevant to Twinport | Correctness judged by | License / download | SOTA / baselines (method, model) | Cost to run (est.) |
|---|---|---|---|---|---|---|
| **RepoMod-Bench** (Modelcode AI, Feb 2026) [F] https://arxiv.org/html/2602.22518 , code https://github.com/Modelcode-ai/mcode-benchmark | 21 repos, 1.6M LOC, 11,616 tests; repo-level; CLI/REST only | TS→Py (charcoal-cli 15.8K), C→Go, Rust→Go, C++→Go, Go→Py, Go→Rust, JS→Rust… (no TS→Go, no Py→Go) | **Hidden, implementation-agnostic system tests** (stdin/stdout, HTTP) copied in only at eval; 4 h limit; anti-wrapper prompt | Permissive OSS sources | Paper: Claude Code+Opus 4.5 48.2%, OpenCode+GPT-5.2 43.0%, OpenCode+Opus 42.0%, Codex+GPT-5.2 30.4%; small <10K LOC 91.3%, large >50K 15.3%. Bosun Parity 93% (best-of-3) [F] | Medium/large repos need hours of frontier model; ~€0.80–€13/run in Bosun's runs [F] |
| **SWE Refactor Bench** (Einsia, Aug 2026) [F] https://github.com/Einsia/SWE-Refactor-Bench | 20 whole-repo migrations (867K LOC), 520 graded runs | **lang03 sqlparse Py→Go (4,024 LOC)**, **lang07 JSONata JS→TS strict (6,376 logic lines)** | 3 stages: migration audit (LLM, 136 gates) → frozen behavioural tests (40 pts) → 6 adversarial verifier agents, 1 h each (60 pts) | Apache-2.0 (tasks keep upstream licences) | 28/520 runs accepted (5.4%); 13/20 tasks unsolved by anyone. Top: Claude Opus 5 xhigh 47.0 at $74.9/task; GPT-5.6 Sol max 28.5 at $143.5/task [S, benchlm]. Homepage shows lang03 best = 0, lang07 best = 100 [S] | Expensive (6–30 h budgets, stage-3 needs 6 model-hours) |
| **RepoTransBench** (TSE 2026) [F via ReCodeAgent; numbers S] https://github.com/DeepSoftwareAnalytics/RepoTransBench | 1,897 samples, 13 pairs, repo-level | **Python→Go** (Python has 684 samples over 4 targets), JS→Python, Java→Go | Auto-generated executable tests (LLM-built, not human-validated — ReCodeAgent excluded it) | Dataset CC-BY (IEEE DataPort) [S] | Best 32.8% success (RepoTransAgent+Claude); dynamic→static <10% [S]; Python→Go row shows 18.7–19.9% SR for best configs [S] | Cheap per sample (avg 2,394 lines), Docker provided |
| **PolyHumanEval** (APSEC'24) [S] https://github.com/q4x3/poly-humaneval | 164 problems × 14 langs incl. **Python, JS, TS, Go**; function-level | **All four pairs** (Py→Go, TS→Go, JS→TS, Py→TS) | Rule-generated equivalent test programs per language (TestDSL) | MIT | Only old open models (CodeLlama/StarCoder; e.g. X→Python ~76–86%) | Very cheap (cents per task with DeepSeek) |
| **CRUST-bench** (COLM'25) [F] https://crust-bench.github.io/ | 100 C repos (avg 958 LOC) | C→Rust only (not Twinport's pairs) | Given safe-Rust interfaces + Rust tests | Open | gpt-5 (high): 26% pass@1 → 43% compiler repair → 70% test repair; SWE-agent(Claude 3.7) 32% | Cheap; 13/100 test suites had errors (fixed later) [S] |
| **MigrationBench** (Amazon, KDD) [F] https://amazon-science.github.io/MigrationBench/leaderboard | full 5,102 / **selected 300** Maven repos, Java 8→17 (21) | **Java upgrade** | Build + all tests pass + class major version + test methods invariant + test count non-decreasing (+ latest major deps for "maximal") | HF datasets AmazonScience/*; eval code on GitHub | Max: Claude Sonnet 4.5 53.33 (hybrid, 52.55 LLM calls) · GLM-5 45.33 · Qwen3-Coder-480B 22.33 · **DeepSeek-V3.1 6.33**. Min: Claude Sonnet 4.5 71.67 (33.68 calls) · Qwen3-Coder-30B 44.14. OpenRewrite 2.00 max / 16.33 min [S]. **Accepts submissions.** | ~34–59 LLM calls/repo |
| **FreshBrew** (Google, ICSE'26) [F] https://arxiv.org/abs/2510.04852 | 228 repos (build on JDK 8, fail on 17, high coverage) | **Java upgrade 8→17 and 8→21** | Compile + original tests unmodified + coverage drop ≤5 pts (anti reward-hacking) | CC-BY paper; code github.com/mrcabbage972/freshbrew | Gemini 2.5 Flash 52.3% (JDK17)/49.8% (JDK21); GPT-4.1 47.1/44.2; DeepSeek-V3 10.7/12.4; Qwen3 15.9/12.8; OpenRewrite 7.0/7.5 [table S] | Cheap-ish, but Maven builds dominate wall time |
| **TypeWeaver** set (ECOOP'23) [S] | 513 JS packages | **JS→TS** | tsc type-check only (no runtime) | Artifact on Zenodo | best: 21% packages / 69% files type-check | Cheap |
| **TransRepo-bench** (Microsoft) [S] | Java→C# repos + skeletons + unit tests | none | Unit tests | GitHub microsoft/TransRepo | — | — |
| **ClassEval-T** (ISSTA'25) [S] | 94 classes, Py/Java/C++ | none | Tests | GitHub wLinHoo/ClassEval-T | class-level CA drops sharply vs method-level | Cheap |
| **TransCoder-test / AVATAR / CodeTransOcean / G-TransEval / xCodeEval / CodeNet** [S, via RepoMod & RepoTransBench related work] | function/file level; C++/Java/Python mostly | Go appears only in CodeNet/xCodeEval/Avatar-Verified | tests or similarity | various | Saturated by frontier models | Cheap but low signal |
| **ScarfBench** (Spring↔Jakarta↔Quarkus, 204 tasks) [S]; **JMigBench** (Java 8→11 function pairs, CodeBLEU) [S]; **TimeMachine-bench** (Python dependency-update migration) [S] | — | framework/upgrade | — | — | — | Optional extras |
| MigrationEval, EvoCodeBench, xlang SWE-bench migration sets | **Not found / not opened** this session | | | | | |

### Which can give ~100 tasks for Twinport's pairs + Java?
- **Function-level, all 4 pairs, n≥100 each, cheap: PolyHumanEval** (164 per pair). Weak "real-world" credibility, and its tests are visible/public → must add Twinport's held-out traces as the real oracle.
- **Repo-level Go/TS targets with hidden tests: RepoMod-Bench** (21; usable subset ≈ the 9 cases <25K LOC plus a few medium). Not 100.
- **Py→Go repo-level volume: RepoTransBench Python→Go** (~171 samples [inferred from 684/4]) — enough for n≈100, but its tests are LLM-written; use them only with Twinport-independent held-out differential checks.
- **Java upgrade n≈100: FreshBrew (228)** or **MigrationBench-selected (300)** — sample 100 stratified; both have published agent baselines and MigrationBench has a live leaderboard.
- **Headline-quality hard tasks: SWE Refactor Bench lang03 (Py→Go) + lang07 (JS→TS)** — 2 tasks, but a leaderboard with $/task.

---

## C. Recommended evaluation suite and protocol

### C1. Suite (target ≈ 400 tasks, ≥100 per claim)
| Tier | Source | Tasks | Purpose |
|---|---|---|---|
| T1 function | PolyHumanEval: Py→Go, TS→Go, JS→TS, Py→TS | 4 × 100 (seeded sample of 164) | n≥100 per pair, cheap, CIs |
| T2 real units | Twinport's existing held-out task set (date-fns, inflection, escape-html, cpython…) extended to ≥100 units from real libraries | 100+ | "real code" claim, held-out traces already hashed in `bench/held-out-manifest.json` |
| T3 repo | RepoMod-Bench small+medium (≤25K LOC: hello-world-api, task-mgmt-api, bcal, tokei, toml, charcoal-cli TS→Py, httpie-xh, jmespath, gitleaks) + SWE Refactor lang03, lang07 + RepoTransBench Py→Go sample 30 | ~40 | leaderboard comparability (RepoMod paper, Bosun, SWE-Refactor) |
| T4 Java upgrade | FreshBrew 100 (stratified) **and/or** MigrationBench-selected 100 → JDK 17 and 21 | 100 | leaderboard submission (MigrationBench accepts) |

Twinport for T4 = record behaviour on JDK 8 build, replay on upgraded build (same inputs, compare returns/exceptions/stdout) — this adds a behaviour check that neither benchmark's "tests pass" metric has.

### C2. Arms (same model, same agent, same budget)
- **A0** agent alone (e.g., Codex CLI or Claude Code or OpenCode, default config).
- **A1** agent + Twinport (MCP/skills; gate must pass before "done").
- Optional **A2** agent + "generic test loop" (agent writes its own tests) — isolates Twinport's value from "any verification".
- Models: one cheap (DeepSeek V3.2 or V4-Flash, StepFun step-5) + one frontier (for leaderboard). **Do not use gpt-5-mini (shutdown 2026-12-11) [S].**

### C3. Metrics
- **Behaviour-preserving rate** on a *held-out* oracle the arm never saw: benchmark hidden tests + independent differential replay with a different fuzz seed (Twinport already separates seeds: held-out seed 7 vs toolkit seeds).
- **Escaped divergences** per task (held-out cases wrong after the arm declared done) — Twinport README already reports 610 vs 1,191 on 12 tasks.
- **Harness power**: mutation score of the held-out harness (plant operator/constant mutants; report % caught), as the re-test paper recommends [F].
- **Pass@1** (single run, no best-of-k) for headline; report best-of-3 separately if comparing to Bosun.
- **$ cost** (list price × tokens incl. cached), **tokens in/out**, **wall time**, **#LLM calls** (MigrationBench reports this), **#agent loop iterations**.
- **Shortcut/reward-hack flags**: subprocess/FFI wrappers (RepoMod saw Codex exec the original on 5/10 tasks pre-constraint [F]), test deletion/coverage drop (FreshBrew), copied answers (Go Anything gate), no-op migrations (SWE-Refactor "Blindness").
- **Cost per behaviour-preserving task** = total $ / #tasks passing held-out oracle — the single number for "more accurate AND cheaper".

### C4. Statistics
- n≥100 per pair/claim; paired design (same task both arms) → McNemar test on pass/fail, Wilson 95% CI per arm, paired bootstrap CI on Δpass and Δ$.
- Seeds fixed and published; task split frozen before runs (Twinport already does this: seed 20261209).
- 3 runs per task on a ≥30-task subset to estimate run-to-run variance (RepoMod shows huge agent variance, e.g., charcoal-cli 0.5% vs 99.5% [F]).
- Pre-register: primary endpoint = held-out behaviour-preserving rate; secondary = cost per passing task.

### C5. Honest expectations
- "≥90% behaviour" is achievable at function level (T1/T2) and on RepoMod small/medium (agents already 91.3% on <10K LOC [F]); **not** credible on large repos or SWE-Refactor (5.4% accept rate) — scope claims accordingly.
- "Top of leaderboard": realistic targets are (a) MigrationBench submission with a cheap model beating DeepSeek-V3.1's 6.33 by a wide margin and approaching GLM-5's 45.33; (b) RepoMod-Bench same-model A/B like Bosun's (74%→93%). Beating Bosun's 93% with a cheap model is unlikely.

---

## D. Methods most likely to make Twinport more accurate AND cheaper (evidence-ranked)

1. **Language feature-mapping / type-and-error mapping tables** (e.g., JS `Number` ↔ Go float64/int, `Date` range, NaN/±0, string UTF-16 vs UTF-8 indices, Python int bigints, exceptions → Go errors). Oxidizer: removing feature map drops equivalence from 73% to **0%** [S]. Go Anything's Fuse.js case: `math.Pow` ≠ V8 pow, 79/3,422 cases differ in last bit [F]. Cheap to apply, prevents whole classes of loops.
2. **Counterexample-guided repair with shrunk diffs, capped passes.** Bosun: typed difference + original recording, 2 repair passes then move on [F]. Twinport already shrinks; add a hard cap and "move on" to stop wasted loops.
3. **Adversarial discriminator (fuzz targeted at the port)** — ACToR +36.7% over coverage-driven test gen [S]; SWE-Refactor stage 3 uses 6 agent verifiers to find hidden diffs [F]. Run cheaply: small model writes input generators, the harness executes.
4. **Early, per-slice verification + dependency (call-graph) ordering.** AlphaTrans reverse call order [S]; ReCodeAgent planner removal −25.3% TPR, validator removal −30.3%, trajectories +28% longer [F]; SACTOR function-by-function FFI checks [S]. Verifying leaves first means each failure is local → fewer tokens per fix.
5. **Skeleton + name mapping before bodies** (ReCodeAgent, Skel, TransRepo, EvoC2Rust) — compile-checkable early; cuts "early exit"/scope-gap failures that RepoMod saw on large repos (e.g., 10–12 of 52+ taskwarrior commands) [F]. Add a **coverage-of-API gate** (every exported symbol of the original exists and is exercised).
6. **Mock/stub isolation of unported callees** — TRAM mock-based isolation 43.1% vs 25.14% FE [S]; Go Anything bridge keeps unported parts on the original [F]. Lets Twinport verify a unit before its dependencies are ported.
7. **Test-time selection among k cheap candidates using the recorded trace** (generate 2–3 ports with a cheap model, keep the one with fewest divergences). Cheaper than escalating to a frontier model; RepoMod iterative refinement alone gave +11.0 pp avg [F].
8. **Deterministic first, LLM second for Java upgrades**: run OpenRewrite `UpgradeToJava17/21/25` recipe, then agent fixes remaining build/test failures; Twinport replays JDK-8 behaviour on the new build. Recipes alone score low (2–16% MigrationBench, 7% FreshBrew) but remove most mechanical edits cheaply.
9. **Anti-shortcut gates** (already partly in Twinport's Guard): forbid exec of original binary, FFI to source, test deletion, coverage drop >5 pts, copied answer tables. These protect the metric and are required for credibility.
10. **Context tools instead of file crawling** (LSP hover/definition, file-structure) — ReCodeAgent uses them to cut exploration tokens [F]; Twinport's SIE reranker plays this role.

---

## E. Twinport's current evidence vs what reviewers will expect
- Current README: 12 held-out tasks, parity 7/12 with Twinport vs 4/12 alone; escaped divergences 610 vs 1,191 (Codex) — **n=12 is too small for a CI**; extend to the T1+T2 suite above.
- Live ports: 13/14 units at parity with StepFun step-5 (self-check; needs held-out re-test + harness mutation score).
- Pricing file assumes gpt-6.2-sol at $2 in / $10 out per 1M ("estimated", ChatGPT team plan) — report billed vs list separately.

---

## F. URLs actually fetched this session [F]
- https://arxiv.org/html/2602.22518 (RepoMod-Bench)
- https://bosun.ai/benchmark/repomod/ and https://blog.bosun.ai/repomod-bench-parity/ (Bosun Parity)
- https://arxiv.org/html/2611.23839v1 (Re-testing 11 C→Rust translators)
- https://go-anything.com/ (Go Anything)
- https://github.com/Einsia/SWE-Refactor-Bench (SWE Refactor Bench)
- https://arxiv.org/html/2604.07341v4 (ReCodeAgent)
- https://amazon-science.github.io/MigrationBench/leaderboard (MigrationBench leaderboard)
- https://arxiv.org/abs/2510.04852 (FreshBrew abstract)
- https://crust-bench.github.io/ (CRUST-bench leaderboard)

All other numbers are from search excerpts [S] and should be opened before being quoted publicly.

## G. Gaps / not established
- Diffblue, Morph, Kodezi, Tusk/approval-test tools: not researched.
- MigrationEval, EvoCodeBench, SWE-bench-style migration sets: not found.
- No public Java 9→23 / 11→25 behaviour benchmark found.
- No public TS→Go repo-level benchmark with hidden tests found (Go Anything's ports are demos, not a benchmark).
- RepoTransBench Python→Go exact sample count not opened (≈171 inferred).
