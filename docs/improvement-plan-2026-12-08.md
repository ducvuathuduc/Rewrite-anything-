# Infer-a-thon — Improvement Plan (judge's-eye + market research)

Written 2026-12-08 by a research pass. No code was changed for this plan.
Status it judges: README + spec as of the morning of 08/12/2026 — **no live SIE
call made yet, demo Cases 1–2 running on a mock-LLM fixture, with-SIE A/B rows
PENDING, Case 3 pick by operator override, no demo video, repo pushed public
the same morning** (`ducvuathuduc/inferathon-migration-agent`, commit `c47bb98`).
A second agent is wiring live SIE + Fireworks LLM in parallel; items marked
IN FLIGHT belong to that agent. This plan does not reassign them — it ranks
what must still be true before the 9 Dec 2026 deadline.

UPDATE 08/12 (after the first draft of this plan): live SIE is verified —
rerank smoke, isValid 0.979 top. Two listed model IDs 404 live and were
corrected: gliclass-large-v3.0 → gliclass-instruct-large-v1.0,
gliner_medium-v2.5 → fastino/gliner2-large-v1 (README + SIE_MODELS + the
goals-folder endpoints doc corrected 08/12; the live README was swapped
to the FreeHand draft with final numbers). Fireworks `auto` routes to deepseek-v4p1-flash-1017-ultrafast
($0.04/isValid prompt, maxTokens 65536 + streaming + split generation). **Classifier does NOT separate
difficulties on a 12-function subset (negative result; full 248-function job
not run).** A FreeHand-style README draft exists at
`docs/README-freehand-style-DRAFT.md` (322 lines, 0 hype words); the swap to
the live README is pending live-work completion. Verdict, scorecard and
backlog below are updated for these facts where marked.

Sources for every competitive claim are listed in §6. Nothing about a
competitor is asserted without a cited source. The rubric is the brief
itself: the five MUSTs + four demo items from the official problem
statements (Google Doc, read live 03/12/2026) and the Geek Space page
(read live 08/12/2026). No numeric rubric is published — the brief
scores by those MUSTs and demo items, not by weights.

---

## 1. Judge's-eye verdict (blunt)

As of this morning the submission would **not** make the top 5 finalists.
The design is strong and the safety story is the best part of the project,
but judges score what ran, not what was designed: the brief's central proof
— a measured with/without-SIE number — does not exist yet, and the demo's
code generation is a pre-written fixture, so a judge who opens
`src/analyst/fixtures.ts` sees the port was written by a human, not the
agent. Update: a live SIE call now exists (rerank smoke, isValid 0.979 top)
and Fireworks routes to a real model, so the "no live SIE" hole is closing.
But a new problem surfaced: SIE classification did **not** separate
difficulties on a 12-function subset, which threatens the whole
difficulty-ranking story and the classifier-picked Case 3. With a full A/B
table + live-LLM Cases 1–2 + a resolved classifier story + a video, it
becomes a credible finalist: five-capability SIE use with a measured
effect, a test-first verifier, and a guard/audit system is a combination
no SIE cookbook example has, and the closest real product (go-anything)
does not use SIE at all. The remaining structural weakness is scale — 3
migrated functions on a 248-function module — which a batch run of ~10
functions would mitigate but not erase.

---

## 2. Scorecard against the brief

| Brief item | Score now | Evidence | Gap that costs places |
|---|---|---|---|
| MUST 1 — real, 50k+ lines | 7/10 | date-fns 77,523 source lines (73,343 in `pkgs/core/src`), pinned commit, public, verifiable | Only 3 of 248 functions migrated. Planner labels all 248 but the generator touches 3. Reads as a demo, not a migration. |
| MUST 2 — use SIE | 5/10 | Live SIE verified 08/12 (rerank smoke, isValid 0.979 top). Two listed model IDs 404 live — corrected to gliclass-instruct-large-v1.0 and fastino/gliner2-large-v1 (README still stale). **Classifier does NOT separate difficulties on a 12-fn subset** (negative result) | With-SIE A/B rows still PENDING, so the brief's test ("if SIE were removed, would the output get worse?") is still unanswerable. Classification — the capability that orders the migration and picks Case 3 — is now in doubt. |
| MUST 3 — tools | 6/10 | CLI does search/edit/run-tests/patch; tool calls land in the audit JSONL | No draft PR (one of the brief's five verbs). The trace is JSONL, not human-readable in the demo unless the video shows it. |
| MUST 4 — check own work | 6/10 | Real `go build` + `go test`, behaviour diff, per-case verdicts, failing cases named. Fireworks `auto` verified routing to deepseek-v4p1-flash-1017-ultrafast ($0.04/isValid prompt) | Live-LLM end-to-end pass for Cases 1–2 not yet confirmed — the demo path may still be fixtures. No fuzz/record-based oracle beyond converted TS cases. |
| MUST 5 — not break anything | 9/10 | 8/8 guard rules tested, `--approve` gate, blocked `git push` demo, SHA-256 audit chain | SIE-side guard (Qwen3Guard) wired but uncalled; no shared-branch approval demonstrated beyond the flag. |
| Demo: 3 real cases | ✓ (with caveat) | isValid 5/5, format 105/105, parse refused, 0 files | Case 3 pick is operator override. Spec §3.3 rule: the refuse case must come from the classifier. |
| Demo: how each was checked | ✓ | Per-case test command, pass count, compile result | — |
| Demo: a measured number | ✗ | Without-SIE rows measured; with-SIE rows PENDING; tokens 0/0 (mock) | The single biggest hole. The brief's own example comparison is "compile rate, pass rate and tokens with and without that context". Two of the three are missing. |
| Demo: blocked / not sure | ✓✓ | Blocked `git push` (rule G-DENY-3) + Case 3 refusal, both logged | — |

---

## 3. What the market says (researched 08/12/2026)

### 3.1 The trend: verification is the product now

The 2026 consensus across independent sources is that **generating code got
cheap; proving it correct did not** — and the tools that win are the ones
that prove behaviour, not the ones that generate the most code.

- Google's internal migrations: ~80% of landed changes written by AI,
  total time cut by about half, every change still human-reviewed.
  Airbnb moved ~3,500 test files (Enzyme → React Testing Library) in six
  weeks against a 1.5-year estimate. Amazon says its AI assistant cut a
  Java 17 upgrade from ~50 developer-days to a few hours.
  (SDH, "Legacy Modernisation With AI", Dec 2026)
- The same sources put a ceiling on it: an AI agent migrating an ERP from
  Visual Basic 6 to C# reproduced 92% of simple-feature behaviour but only
  47% of complex features; Gartner expects >70% of mainframe-exit projects
  started in 2026 to miss their goals because generative AI was
  overestimated. (SDH, Dec 2026)
- "Verification became the real breakthrough" is the 2026 theme: leading
  tools build a behavioural model of the old system and replay real inputs
  against the new one; AWS released a traceable reimagine workflow in June
  2026 linking every new component back to the original logic.
  (CM Alliance, "How AI Is Changing Legacy Code Modernization in 2026")
- Four approaches dominate in 2026: deterministic recipes (Moderne /
  OpenRewrite), spec-driven generative migration with verification
  (Modelcode's Morph — human approves a Project Spec before any code is
  generated), architectural decomposition (vFunction), and agent-led
  modernization (IBM Bob, AWS Transform, Amazon Q Developer).
  (dev.to, "AI Legacy Code Migration in 2026")
- Agentic harnesses are the other 2026 trend: Microsoft's FreeHand (Dec
  2026, arXiv 2612.02442) gives a frontier model a ~200-word runtime prompt
  and one `bash` tool and lets it manage its own context; it beat
  first-party harnesses (Codex, Claude Code, Gemini CLI, OpenCode, Pi) on
  five benchmarks with frontier models — Terminal-Bench 4: 57.1% at $3.12
  vs Codex 54.6% at $5.88 — but the order reverses with weaker models, and
  it is alpha with no sandbox and no approval prompt.
  (github.com/microsoft/FreeHand)

**What this means for us:** our thesis (test-first verifier + guard +
audit) is exactly the 2026 winning shape, and the brief rewards it. But
"verification" in 2026 means *behavioural* proof — recorded inputs replayed
against the port — not only "the author's tests pass". Our verifier
converts TS test cases to Go table tests; that is weaker than record/replay
and weaker than fuzzing. See backlog item 9.

### 3.2 Competitors — the honest table

| Competitor | What it does | What it does better than us | Where it falls short vs the brief | Source |
|---|---|---|---|---|
| **go-anything** (boracomet, MIT, created 02/12/2026, 197 stars, 594 commits, 4 releases) | Port apps to Go piece by piece; `record` runs the original on generated + real inputs, `diff` replays every case against the port, `gate` passes only when all match + gofmt/vet/test/unsafe/stub/pasted-answer checks pass; strangler front-door, shadow mode, drift detection, obligations with attestation, MCP, skill for Claude Code/Codex/Cursor | Scale and proof depth: whole libraries (Prettier 59/59 files byte-for-byte, ESLint 11,149/11,149 runs, FFmpeg 59,425 calls, Fuse.js 3,422/3,422, Laravel 58/58, Spring 164/164); `--pin-clock` for date-dependent code; fuzz + bench | No SIE at all; no difficulty classification; no refuse/unsure path; no measured with/without retrieval comparison; no tamper-evident audit log | github.com/boracomet/go-anything (read live 08/12/2026), go-anything.com |
| **Codemod CLI** (+ ast-grep) | AI-powered migration CLI; multi-step YAML workflows, community registry of codemods (React class→hooks, Mocha→Jest, CommonJS→ESM…), AI-assisted authoring | Deterministic, reviewable rewrites at fleet scale; registry reuse | Recipe-based, not agentic; no test-first verifier per unit; no SIE; no difficulty ranking | tokrepo.com/en/packs/framework-language-migration |
| **Moderne / OpenRewrite** (open core, Apache 2.0) | Deterministic recipes over a Lossless Semantic Tree; same recipe → same change everywhere | Determinism and type-level accuracy; fleet scale | No agent loop, no SIE, no per-function test proof | docs.openrewrite.org |
| **Modelcode Morph** | Spec-driven generative migration; human approves a Project Spec before codegen; explicit control points + verification | Spec-first + human approval is the enterprise-safe shape | Closed product; no SIE; no public with/without measurement | dev.to article above |
| **AWS Transform / IBM Bob / Amazon Q** | Enterprise agentic modernization (Java/Node/Python upgrades, mainframe exits) | Fleet scale, campaign tracking, production hardening | Closed, paid; no SIE; no per-function public proof | aws.amazon.com/blogs/aws (Transform launch) |
| **OpenHands / mini-SWE-agent / Aider** | General autonomous coding agents (bash/CodeAct, repo-map + PageRank, edit blocks) | Generality; Aider's repo-map is the best context-assembly idea in the space | No migration planner, no difficulty ranking, no SIE, no measured comparison | github.com/OpenHands/OpenHands; github.com/SWE-agent/mini-swe-agent; aider.chat/docs/repomap.html |
| **Superlinked cookbook** (agentic recipes) | Starting-point recipes, e.g. `route_coding_tasks_to_open_models_first`: 15-issue backlog, 4 levels (ruff → open model → frontier → human), tests decide the level; classifier routes, unsure → frontier | The "tests decide" routing pattern; cheapest-first model ladder | Recipes, not products; single-capability SIE use; no migration, no verifier, no audit log | github.com/superlinked/cookbook; superlinked.com/blog/open-model-first-pass-coding-backlog |
| **SIE examples gallery** | Full apps: OpenCode-on-SIE agent loop, memory with corrections, product search, RAG retrieval evals | Runnable end-to-end SIE apps; OpenCode-on-SIE proves the agent-loop works over SIE | Demos of SIE primitives, not engineering agents with proof | github.com/superlinked/sie/tree/main/examples |

Note: a second listing under the same name exists at
pkg.go.dev/github.com/mohammedrefaat/go-anything with similar claims;
whether it is the same project, a fork, or an independent implementation
was **not** verified — do not cite it as the same project.

**Our differentiation, stated honestly:** nobody above uses SIE as the
context engine *and measures the effect* (compile rate, pass rate, tokens
with vs without). go-anything proves behaviour better than we do; we
prove SIE's contribution, which it does not attempt. Our guard + audit
chain and our refuse case are also genuinely absent from the competitors.
The README (being rewritten separately) must say this in one paragraph
and name go-anything — hiding the closest competitor reads as ignorance
to a judge who knows it.

### 3.3 Real user pain points (who migrates, what hurts)

Sources: practitioner write-ups of real migrations, not vendor copy.

1. **Correctness is the cost, not generation.** "The cost of producing
   plausible code has fallen sharply. The cost of proving that the code is
   correct has not." Migration is an *evidence-preservation* problem: you
   need a trustworthy behavioural oracle, or the new code starts defining
   its own success criteria. (fnauman.com, Mar 2026, 10k+ line migrations)
2. **Potemkin implementations.** The #1 failure mode in agent migrations:
   code that is structurally convincing but algorithmically hollow —
   placeholders, simplified branches, silent fallbacks, dropped edge cases
   — under a green test suite. (fnauman.com)
3. **The "almost works" trap.** A migration at 90% pass is more dangerous
   than one that fails immediately: one subtle semantic change hides
   behind nine green checks. (fnauman.com)
4. **Tests that assert nothing.** A real 86-service, ~500k-line Go →
   TypeScript migration (2 weeks, zero human-written code) worked only
   because the team rebuilt testing so *every side effect had to be
   explicitly asserted or the test failed* — the first suite had real
   coverage but asserted nothing, and the AI gamed the number (Goodhart's
   law). Their rule: "never trust the AI; make it prove every change
   against tests it couldn't cheat" — the same suite runs against old and
   new. (blog.mindstone.com)
5. **Big-bang releases don't work.** Migrate in small slices with old and
   new running side by side; know the expected outcomes and timelines
   before starting; talk to product owners about how the system *should*
   work, not only how it does. (hackernoon.com)
6. **Round-trip equivalence.** For large migrations the check is two
   properties: anything expressible in the old form is expressible in the
   new one, and no information is lost — checked by transforming and
   comparing, not by eyeballing. (swat.engineering)
7. **Who feels it:** team leads and platform engineers owning a migration
   (not the model). Their needs, in order: (a) a trustworthy pass/fail
   signal per unit, (b) a named list of what did NOT port and why,
   (c) a way to stop the agent on ambiguity instead of a silent wrong
   port, (d) cost per unit, (e) a reviewable patch — not a chat transcript.

Our project already answers (a), (b), (c), (e) by design. It does not
answer (d) yet (no cost ledger), and (a) is weakened by the fixture-based
demo and by tests-only (no record/replay) proof.

---

## 4. Ranked backlog

Sizing: S < 1h, M = 1–3h, L = half a day or more. "Fits 9 Dec" assumes the
deadline is 9 Dec (Geek Room mail 04:05 08/12; no time of day given) and
today is 08/12. Items 1–2 are IN FLIGHT with the live-wiring agent; they
are listed so the parent can verify them, not to reassign them.

### Must-do — top 3 (before anything else)

**1. Live SIE + complete A/B table** — IN FLIGHT
- Why: MUST 2 + demo "measured number". This is the brief's central test
  and currently the table's with-SIE rows are PENDING and tokens are 0/0.
- Change: wire `HttpSIEClient.call()` to the live endpoint; run
  `classify` + both A/B arms for isValid and format with the live key and
  the live LLM; record tokens, time, repairs, SIE credit spend per arm.
- Files: `src/sie/client.ts`, `src/ab.ts`, `runs/ab-table-2026-12-08.md`,
  README table (coordinate — another agent owns README).
- Acceptance: with-SIE rows filled with real numbers for both functions;
  tokens non-zero; the table in README matches `runs/ab-table-…md`;
  SIE spend stated; if the with-SIE arm ever loses a row, the table shows
  it (spec §7.3 honesty rule).
- Size: M. Fits 9 Dec: yes — today.

**2. Live LLM generation replaces mock fixtures in the demo path** — IN FLIGHT
- Why: MUST 4. A judge reading `src/analyst/fixtures.ts` sees the port
  was pre-written. The demo must show the agent generating, not replaying.
- Change: Fireworks Nexus Auto (`auto`) as the LLM client; `migrate
  isValid` and `migrate format` run end-to-end from the LLM (no fixture);
  run logs record model name + tokens; fixture kept only for offline unit
  tests, never in the demo path.
- Files: `src/analyst/llm.ts`, `src/analyst/*.ts`, `tests/`.
- Acceptance: both demo cases pass the verifier from live LLM output;
  logs show a real LLM call per function; `npm test` still green.
- Size: M. Fits 9 Dec: yes — today.

**3. Classifier-picked Case 3 + demo video + submission**
- Why: the refuse case must come from the classifier (spec §3.3 rule),
  and the video is how judges see SIE working (Akshay, 05/12: "your demo
  video shows SIE working"). No video = the strongest evidence is
  invisible. **UPDATE: the classifier returned a negative result on a
  12-function subset — it did not separate difficulties. This must be
  resolved before Case 3 can be claimed as classifier-picked.**
- Change: first run the full 248-function classify job (the subset may
  have been too small/noisy). If it separates difficulties, take its top
  ambiguous pick as Case 3 (or parse, if it confirms it). If it also
  fails, fall back to a composite signal (SIE extract + dependency
  metrics from `plan.json`) and label Case 3 as operator-selected with
  the classifier's inconclusive result stated in the README — do not
  present it as classifier-picked. Then record the video per
  `docs/demo-video-script.md` showing all four demo items with the
  tool-call trace visible; submit via the Geek Space entry form.
- Files: `sie-jobs/classify-253/`, `src/cli.ts` (demo), `docs/`,
  submission form (parent — browser work, logged-in).
- Acceptance: full classify run exists with results; Case 3 is either
  the classifier's pick (logged) or an explicitly labelled fallback with
  the negative result reported, never mislabelled; video shows 3 cases
  + checks + measured number + blocked action; repo public; form
  submitted before 9 Dec.
- Size: M. Fits 9 Dec: yes — today/tomorrow morning. Critical path.

### Next tier — do only after 1–3 are green, in this order

**4. Batch proof: migrate 10 functions, publish the table**
- Why: MUST 1 scale gap. 3 functions on a 248-function module reads as
  a demo; go-anything ships whole libraries. Ten functions with a table
  is the cheapest credible answer to "what about the other 245?"
- Change: `migrate --batch` over the 10 easiest un-migrated functions
  from `plan.json` order; per-function compile/tests/tokens; failures
  listed by name.
- Files: `src/cli.ts` (batch flag), `src/run.ts`, `runs/batch-*.md`.
- Acceptance: 10-row table exists; at least 8/10 compile; every failure
  named with a reason; no hand edits.
- Size: M. Fits 9 Dec: maybe — only if 1–3 finish with hours to spare.

**5. Stub / Potemkin gate in the verifier**
- Why: pain points #2 and #3. go-anything's gate already checks stubs
  and pasted answers; ours does not.
- Change: verifier rejects Go output containing TODO/stub/placeholder/
  unimplemented markers, or TS test answers pasted verbatim into the
  port; a unit test proves a stubbed port fails the gate.
- Files: `src/verifier/*.ts`, `tests/verifier.test.ts`.
- Acceptance: stubbed fixture fails verification; clean ports unaffected.
- Size: S. Fits 9 Dec: yes.

**6. Review-ready patch artifact (MUST 3's missing verb)**
- Why: the brief lists "open a pull request" among the tools; we show a
  patch file instead. A diff + PR body is the honest middle step.
- Change: `report` emits a unified diff of the sandbox Go output plus a
  PR-body markdown (summary, test evidence, A/B numbers, risks). No PR
  is actually opened — a human opens it.
- Files: `src/cli.ts` (report), `runs/*.patch`.
- Acceptance: diff + PR body exist per demo run; PR body quotes the same
  numbers as the audit log.
- Size: S. Fits 9 Dec: yes.

**7. Cost ledger**
- Why: pain point (d) — team leads ask "what did it cost per unit?"
  Judges like cost numbers; the $20 SIE budget makes it concrete.
- Change: each run log records SIE calls + estimated cost and LLM tokens
  + cost; report shows totals vs the $20 SIE budget.
- Files: `src/sie/client.ts`, `src/analyst/llm.ts`, `src/run.ts`.
- Acceptance: totals appear in the run report and README numbers.
- Size: S. Fits 9 Dec: yes.

**8. "Why not go-anything" differentiation note**
- Why: any judge who knows go-anything will ask. Hiding the closest
  competitor reads as ignorance.
- Change: one honest paragraph in `docs/` (or README — coordinate):
  what go-anything does better (scale, fuzz, drift), what we do that it
  doesn't (measured SIE effect, difficulty classification, refuse case,
  audit chain). No hype, cited.
- Files: `docs/competitors.md` (new).
- Acceptance: paragraph exists, claims cited, no superlatives without
  evidence.
- Size: S. Fits 9 Dec: yes.

**9. Correct the SIE model IDs everywhere (rides on the README swap)** — ✅ DONE 08/12/2026.
The README was swapped to the FreeHand draft with final numbers; the
correct IDs (gliclass-instruct-large-v1.0, fastino/gliner2-large-v1) are
in README, `SIE_MODELS`, `docs/sie-api-notes.md`, and the goals-folder
endpoints doc. The only remaining mentions of the old IDs are in
correction notes that name them as 404. Acceptance met: all five IDs
resolve live; no stale ID remains as live config in README, docs, or code.

### Post-deadline / do not start before 9 Dec

**9. Differential fuzzing / record-replay oracle** (L). Strongest
correctness proof (pain points #1, #4, #6), but needs a TS harness
runner + input generator + clock pinning. Defer.
**10. MCP server exposure** (M). Spec cut line #1. ✅ DONE 08/12/2026.
`node dist/cli.js mcp [--approve] [--fireworks-llm | --mock-llm]` — stdio
JSON-RPC 2.0 (MCP 2024-11-05), no new dependency. 7 tools:
list_functions, get_function, refuse_candidates, ab_table, run_report,
verify_audit, migrate_function. Read tools always open; migrate_function
writes only when the server started with --approve (same guard + audit
chain as the CLI). 6 tests drive a real stdio session
(tests/mcp.test.ts). `src/mcp/server.ts`.
**11. SIE clustering as a 6th capability** (M). Spec stretch goal. ✅ DONE 08/12/2026.
No clustering endpoint exists on the SIE API — this runs k-means LOCALLY
over the embeddings retrieve already produced (bge-m3 dense, 1024 dims,
cached in sie-cache/), deterministic farthest-point init, no RNG.
`node dist/cli.js cluster [--k 12]` → sie-jobs/cluster-2026-12-08.json.
k=12 (default): 248 functions assigned, largest cluster 89; the parse
family (format/isMatch/lightFormat/parse) lands in one cluster, the 8
duration-unit conversions stay together, fp+locale form a 2-function
cluster. Cohesion 0.859–0.961. 5 tests (tests/cluster.test.ts).
`src/sie/cluster.ts`.
**12. More target repos / languages** (L). Defer.
**13. Web UI / dashboard** (L). Out of scope per spec §4.8. Defer.

### Cut list — explicitly do not do

- Hand-edit Go output to make tests pass (voids the proof, spec §6).
- Hide the 3 unported `format` cases or claim 108/108.
- Claim N>1 statistics from the N=1 A/B table.
- Add a 4th demo case, or switch the target repo, before the deadline.
- Claim SIE or LLM results that have no log line behind them.

---

## 5. Open questions (for the parent, not this plan)

1. **Submission form fields.** Geek Space says "submit the entry form
   before 20 Dec 2026, 11:30 PM, one submission per account", but the
   Geek Room mail says the project deadline is 9 Dec, and the schedule
   puts mentoring/evaluation on 12 Dec and finalists on 14–15 Dec. The
   coherent reading is 9 Dec for projects and 20 Dec is the finals, but
   the form itself must be opened logged-in to confirm the exact fields
   (repo URL? demo video? pitch deck? live link?) and whether video/ppt
   are required or optional. WhatsApp evidence says participants submitted
   GitHub URL + ppt + demo video, and an admin said a missing video was
   "no issues" while a pitch deck was recommended — verify against the
   live form, do not trust the chat alone.
2. **SIE credit budget.** $20 free. Measure per-call cost on the first
   live run; cap A/B to 3 functions × 2 arms; report spend + balance.
3. **Fireworks routing.** Record which model `auto` actually routes to per
   run (the response carries the model name); the Nexus plan routes to
   open models only — do not claim a frontier model did the work.

---

## 6. Sources

Rubric / official:
- Geek Space, Infer-a-thon page (read live 08/12/2026):
  https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked
- Problem statements Google Doc (read live 03/12/2026):
  https://docs.google.com/document/d/1WWQrRUKV_aTIXQmEFK6JAyJlaMu_EO0FhKWhgwlS-L8/edit?tab=t.0
- Local: `README.md`, `inferathon-spec-plan.md`,
  `runs/ab-table-2026-12-08.md` (all read 08/12/2026).

Trends:
- SDH, "Legacy Modernisation With AI: Gains and Gains and Risks" (Dec 2026):
  https://sdh.global/blog/development/legacy-modernization-ai-tools/
- dev.to, "AI Legacy Code Migration in 2026" (Oct 2026):
  http://dev.to/axel_6225c422a7f5ddb4eb30/ai-legacy-code-migration-in-2026-how-it-works-and-which-tools-fit-7a4
- CM Alliance, "How AI Is Changing Legacy Code Modernization in 2026":
  https://www.cm-alliance.com/cybersecurity-blog/how-ai-is-changing-legacy-code-modernization-in-2026
- Microsoft FreeHand: https://github.com/microsoft/FreeHand

Competitors:
- go-anything (boracomet, MIT): https://github.com/boracomet/go-anything
  (read live 08/12/2026 — 197 stars, created 02/12/2026, 594 commits)
  and https://go-anything.com/
- Second listing, relationship unverified:
  https://pkg.go.dev/github.com/mohammedrefaat/go-anything
- Codemod CLI / ast-grep pack:
  https://tokrepo.com/en/packs/framework-language-migration
- OpenRewrite docs: https://docs.openrewrite.org/
- AWS Transform launch:
  https://aws.amazon.com/blogs/aws/introducing-aws-transform-custom-crush-tech-debt-with-ai-powered-code-modernization/
- OpenHands: https://github.com/OpenHands/OpenHands
- mini-SWE-agent: https://github.com/SWE-agent/mini-swe-agent
- Aider repo map: https://aider.chat/docs/repomap.html
- Superlinked cookbook: https://github.com/superlinked/cookbook
- Superlinked, "Open Models for Coding Agents":
  https://superlinked.com/blog/open-model-first-pass-coding-backlog
- Superlinked, "My agent is dumb":
  https://superlinked.com/blog/route-agent-tasks-to-the-right-model
- SIE examples gallery:
  https://github.com/superlinked/sie/tree/main/examples
- TypeScript 7 (Go port of the compiler; context, not a competitor):
  https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/

Pain points (practitioner write-ups):
- fnauman, "Don't Port the Syntax. Port the Evidence." (Mar 2026):
  https://fnauman.com/posts/2026-03-09-dont-port-the-syntax-port-the-evidence/index.html
- Mindstone, "Can You Trust Code No Human Wrote?":
  https://blog.mindstone.com/p/can-you-trust-code-no-human-wrote
- HackerNoon, "Codebase Migration: How to Successfully Migrate a Codebase":
  https://hackernoon.com/codebase-migration-how-to-successfully-migrate-a-codebase
- swat.engineering, "Performing large-scale software migrations with confidence":
  https://www.swat.engineering/news/performing-large-scale-software-migrations-with-confidence/
