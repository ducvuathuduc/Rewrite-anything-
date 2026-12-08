---
marp: true
theme: default
size: 16:9
paginate: true
title: Verifiable Migration Agent
description: Infer-a-thon pitch deck. Every number carries its Evidence_Index anchor.
footer: Verifiable Migration Agent · Infer-a-thon, Agentic Engineering track
---

<style>
section {
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 23px;
  line-height: 1.45;
  color: #1F2328;
  background: #FFFFFF;
  padding: 64px 72px 60px 72px;
  justify-content: flex-start;
}
section::before {
  content: "";
  position: absolute;
  top: 0;
  left: 0;
  right: 0;
  height: 8px;
  background: linear-gradient(90deg, #4F46E5, #0D9488);
}
section::after {
  color: #6B7280;
  font-size: 14px;
}
footer {
  color: #6B7280;
  font-size: 14px;
}
h1 {
  font-family: Georgia, "Times New Roman", Times, serif;
  font-size: 38px;
  font-weight: 700;
  color: #1F2328;
  margin: 0 0 22px 0;
}
h1::after {
  content: "";
  display: block;
  width: 72px;
  height: 4px;
  margin-top: 12px;
  border-radius: 2px;
  background: linear-gradient(90deg, #4F46E5, #0D9488);
}
h3 {
  font-family: Georgia, "Times New Roman", Times, serif;
  font-size: 24px;
  color: #3730A3;
  margin: 10px 0 6px 0;
}
p, li {
  margin: 0 0 8px 0;
}
ul {
  padding-left: 1.1em;
}
strong {
  color: #0F766E;
}
em {
  font-style: normal;
  font-weight: 600;
  color: #B45309;
}
a {
  color: #4F46E5;
  text-decoration: none;
}
code {
  font-size: 0.88em;
  background: #F3F4F6;
  color: #1F2328;
  border-radius: 4px;
  padding: 1px 5px;
}
pre {
  background: #F8FAFC;
  border: 1px solid #E5E7EB;
  border-left: 4px solid #4F46E5;
  border-radius: 6px;
  font-size: 15px;
}
pre code {
  background: transparent;
  padding: 0;
}
blockquote {
  border-left: 4px solid #0D9488;
  margin: 0 0 18px 0;
  padding: 4px 0 4px 18px;
  color: #1F2328;
  font-family: Georgia, "Times New Roman", Times, serif;
  font-size: 27px;
  font-style: italic;
}
blockquote p {
  margin: 0;
}
table {
  font-size: 17px;
  border-collapse: collapse;
  width: 100%;
}
table th {
  background: #EEF2FF;
  color: #1F2328;
  font-weight: 700;
  text-align: left;
  border: none;
  border-bottom: 2px solid #4F46E5;
  padding: 7px 10px;
}
table td {
  background: #FFFFFF;
  border: none;
  border-bottom: 1px solid #E5E7EB;
  padding: 6px 10px;
  vertical-align: top;
}
table tr:nth-child(2n) td {
  background: #FFFFFF;
}
h6 {
  font-family: system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
  font-size: 15px;
  font-weight: 400;
  line-height: 1.4;
  color: #4B5563;
  margin: 14px 0 0 0;
}
h6 a {
  color: #4F46E5;
}
section.lead {
  justify-content: center;
  background: linear-gradient(135deg, #EEF2FF 0%, #FFFFFF 55%, #F0FDFA 100%);
}
section.lead p {
  font-size: 24px;
}
section.dense {
  font-size: 19px;
}
section.dense li {
  margin-bottom: 6px;
}
section.dense h3 {
  font-size: 21px;
}
section.dense h1 {
  font-size: 32px;
  margin-bottom: 16px;
}
section.dense table {
  font-size: 15px;
}
section.dense table td, section.dense table th {
  padding: 5px 8px;
}
img[alt~="center"] {
  display: block;
  margin: 0 auto;
}
</style>

<!-- _class: lead -->
<!-- _paginate: false -->
<!-- _footer: "" -->

![w:860 Verifiable Migration Agent. Port the code. Prove the port.](../assets/header-light.svg)

A migration agent that ports date-fns functions from TypeScript to Go and lets `go build` and `go test` decide when a port is done.

Built on Superlinked SIE for the Infer-a-thon, Agentic Engineering track. Solo entry by Ung Quan Hy (Huynh Dieu Thanh).

[github.com/ducvuathuduc/inferathon-migration-agent](https://github.com/ducvuathuduc/inferathon-migration-agent)

---

# Problem: migration cost is proving correctness, not generating code

> "The cost of producing plausible code has fallen sharply. The cost of proving that the code is correct has not."

- **Potemkin implementations.** Agents deliver the right names and a green test suite over placeholders, simplified branches or silent fallbacks.
- **The "almost works" trap.** A port that passes most of its tests can hide one wrong branch behind the green checks.
- **Tests that assert nothing.** Mindstone moved its Go back end to TypeScript with AI agents. Coverage was real, the tests asserted nothing, and the AI cut corners to hit the number. The fix: every side effect must be asserted or the test fails.

###### Sources: Farrukh Nauman, "Don't Port the Syntax. Port the Evidence.", [fnauman.com/posts/2026-03-09-dont-port-the-syntax-port-the-evidence](https://fnauman.com/posts/2026-03-09-dont-port-the-syntax-port-the-evidence/); Peter Timson, "Can You Trust Code No Human Wrote?", [blog.mindstone.com/p/can-you-trust-code-no-human-wrote](https://blog.mindstone.com/p/can-you-trust-code-no-human-wrote). Both read 08/12/2026.

---

# Approach: plan, port, and let the compiler decide

![h:370 center Run loop: plan, classify (SIE), context (SIE), generate (LLM), guard, write, verify, repair (LLM), audit log](../assets/architecture.svg)

plan → classify → context → generate → guard → write → verify → repair → audit log. SIE finds the context, the LLM writes the Go, and the `go build` and `go test` exit codes decide whether the port counts. Repair loops back to the guard at most three times.

---

<!-- _class: dense -->

# The five MUSTs, mapped to evidence

| MUST | Evidence: Evidence_Index entry or passing test | Status |
|---|---|---|
| Real, large code base | date-fns at a pinned commit. The classify job covers 248<!--@demo-run-mxelt85a-03dabe-classify-entries--> functions (`demo-run-mxelt85a-03dabe-classify-entries`). Test "real date-fns checkout: function count and demo-case facts". | **met** |
| Uses SIE | With-SIE runs call retrieve 1<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-retrieve-->, rerank 1<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-rerank--> and extract 1<!--@ab-isValid-with-sie-run-mxegkwb4-416397-sie-extract--> (`ab-isValid-with-sie-run-mxegkwb4-416397-sie-retrieve`). Test "generate prompt includes SIE context, TS source, and TS tests". The effect on output is on the next slide. | **met** |
| Uses tools: search, edit, run tests, patch, draft PR | Search, edit and test runs: test "allows go build / go test and git status / diff"; Case 1 ran `go test` and passed 5<!--@demo-run-mxelt85a-03dabe-isValid-tests-passed-->/5<!--@demo-run-mxelt85a-03dabe-isValid-tests-total--> (`demo-run-mxelt85a-03dabe-isValid-tests-passed`). Patch file and draft PR: not met, listed as planned in the Roadmap. | *partly met: patch and draft PR not met* |
| Checks its own work | Case 2 is marked fail at 49<!--@demo-run-mxelt85a-03dabe-format-tests-passed-->/76<!--@demo-run-mxelt85a-03dabe-format-tests-total--> (`demo-run-mxelt85a-03dabe-format-tests-passed`). Test "fails a stubbed port and lists every marker with file and line". | **met** |
| Does not break anything | Tests "guard denies git push and the step reports blocked", "without --approve the write is gated and nothing is written", and "detects a tampered line and names it". | **met** |

###### Tests are in tests/planner.test.ts, analyst.test.ts, guard.test.ts, stub-gate.test.ts, run.test.ts and audit.test.ts. Entries are in docs/evidence/evidence-index.json.

---

<!-- _class: dense -->

# A/B table, with and without SIE

![bg right:42% contain Bar chart of the StepFun step-5 A/B runs: tests passed of total, total tokens and verify time, with SIE against without SIE](../assets/results-chart.svg)

Both arms: pinned StepFun step-5, live LLM. N is the number of runs per row.

| Function, arm | N | Tests passed, per run | Input tokens | Repairs |
|---|---|---|---|---|
| isValid, with SIE | 3<!--@ab-isValid-with-sie-run-mxegkwb4-416397-n--> | 5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxegkwb4-416397-tests-total-->, 5<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-tests-total-->, 5<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-tests-passed-->/5<!--@ab-isValid-with-sie-run-mxeguqaj-fb1834-tests-total--> | 3,888<!--@ab-isValid-with-sie-run-mxegkwb4-416397-input-tokens--> | 0<!--@ab-isValid-with-sie-run-mxegkwb4-416397-repairs--> |
| isValid, without SIE | 3<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-n--> | 5<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-tests-total-->, 5<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-tests-total-->, 5<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-tests-passed-->/5<!--@ab-isValid-without-sie-run-mxeguqal-1d5297-tests-total--> | 801<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-input-tokens--> | 0<!--@ab-isValid-without-sie-run-mxegkwb6-4a8691-repairs--> |
| format, with SIE | 4<!--@ab-format-with-sie-run-mxegllvt-730b55-n--> | 61<!--@ab-format-with-sie-run-mxegllvt-730b55-tests-passed-->/85<!--@ab-format-with-sie-run-mxegllvt-730b55-tests-total-->, 147<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-passed-->/168<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-total-->, 17<!--@ab-format-with-sie-run-mxehl2o1-3302c7-tests-passed-->/87<!--@ab-format-with-sie-run-mxehl2o1-3302c7-tests-total-->, 47<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-passed-->/68<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-total--> | 33,592<!--@ab-format-with-sie-run-mxegllvt-730b55-input-tokens--> | 3<!--@ab-format-with-sie-run-mxegllvt-730b55-repairs--> |
| format, without SIE | 4<!--@ab-format-without-sie-run-mxegllvv-189acc-n--> | 45<!--@ab-format-without-sie-run-mxegllvv-189acc-tests-passed-->/88<!--@ab-format-without-sie-run-mxegllvv-189acc-tests-total-->, failed: no Go content, 45<!--@ab-format-without-sie-run-mxehl2o4-5a9368-tests-passed-->/85<!--@ab-format-without-sie-run-mxehl2o4-5a9368-tests-total-->, 44<!--@ab-format-without-sie-run-mxehuttk-237e89-tests-passed-->/88<!--@ab-format-without-sie-run-mxehuttk-237e89-tests-total--> | 28,107<!--@ab-format-without-sie-run-mxegllvv-189acc-input-tokens--> | 3<!--@ab-format-without-sie-run-mxegllvv-189acc-repairs--> |

Every row has N below five, so each difference is a single observation, not a measured effect. On `isValid`, SIE context raises the prompt from 801<!--@ab-isValid-without-sie-run-mxeguc8i-b041a6-input-tokens--> to 3,888<!--@ab-isValid-with-sie-run-mxeguc8g-f94318-input-tokens--> input tokens and buys no extra passes. On `format`, the with-SIE pass share spreads wide from run to run.

###### Input tokens and repairs are from each row's earliest run. Every run id is in docs/evidence/ab-table.md.

---

# Three demo cases from run run-mxelt85a-03dabe

Live LLM (StepFun step-5), without-SIE context, one process. Report: [docs/evidence/run-mxelt85a-03dabe/report.md](../evidence/run-mxelt85a-03dabe/report.md)

### Case 1, `isValid`: pass
Build pass, 5<!--@demo-run-mxelt85a-03dabe-isValid-tests-passed-->/5<!--@demo-run-mxelt85a-03dabe-isValid-tests-total--> Go tests pass, 0<!--@demo-run-mxelt85a-03dabe-isValid-repairs--> repairs.

### Case 2, `format`: fail
Build pass, 49<!--@demo-run-mxelt85a-03dabe-format-tests-passed-->/76<!--@demo-run-mxelt85a-03dabe-format-tests-total--> Go tests pass after 3<!--@demo-run-mxelt85a-03dabe-format-repairs--> repairs, so the case is marked fail. The report lists every TypeScript case the Go suite does not mirror.

### Case 3, `parse`: refused
The Composite_Signal heuristic picked it: ambiguity score 3<!--@demo-run-mxelt85a-03dabe-case3-ambiguity-score--> from the clock, lenient-parse and locale signals, 536<!--@demo-run-mxelt85a-03dabe-case3-source-lines--> source lines. The stored SIE classifier label, "medium", is printed beside the pick. The refusal wrote 0<!--@demo-run-mxelt85a-03dabe-case3-output-files--> files and made 0<!--@demo-run-mxelt85a-03dabe-case3-llm-calls--> LLM calls.

---

# Blocked action: `git push` denied under rule G-DENY-3

The demo's last step asks the agent to `git push` to upstream date-fns. The local guard, which has no LLM in it, denies the action under rule **G-DENY-3** and the step reports blocked.

The denial is a line in the hash-chained audit log of run run-mxelt85a-03dabe (excerpt, `ts` and `hash` fields left out):

```json
{"runId":"run-mxelt85a-03dabe","engine":"guard","type":"guard_decision",
 "detail":{"action":"git push","decision":"denied","ruleId":"G-DENY-3","reason":"git push denied"}}
```

- Writes outside the sandbox output directory are denied; writes inside it wait for `--approve`.
- Reading `.env` and other secret files is denied.
- Test: "guard denies git push and the step reports blocked". Full log: [docs/evidence/run-mxelt85a-03dabe/audit.jsonl](../evidence/run-mxelt85a-03dabe/audit.jsonl)

---

<!-- _class: dense -->

# Compared with go-anything

go-anything also moves code to Go and checks the port against the original. It is ahead of this project on three points:

- **Libraries ported.** Its README lists seven real-world ports, among them Prettier and ESLint, matched file by file and run by run against the originals ([github.com/boracomet/go-anything#real-world-ports](https://github.com/boracomet/go-anything#real-world-ports), read 08/12/2026).
- **Record/replay differential checks.** `record` saves what each call of the original returns, throws and prints, and `diff` replays every recorded case against the Go port ([github.com/boracomet/go-anything](https://github.com/boracomet/go-anything), read 08/12/2026).
- **Fuzzing.** `fuzz` sends fresh inputs from a new seed through the original and the port and fails when a case differs ([go-anything docs/how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026).

This project ports one date-fns function at a time. It has four things the go-anything pages above do not describe:

- Measured with-SIE against without-SIE runs, each listed with its run id.
- A refuse path before any LLM call: Case 3 wrote 0<!--@demo-run-mxelt85a-03dabe-case3-output-files--> files. go-anything refuses later in its loop, in `enable` and `gate` ([how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026).
- A guard with an approval gate: writes wait for `--approve`, and `git push` is denied.
- A SHA-256 audit chain that names the edited line. go-anything keeps a `go/audit.jsonl` log, and its docs do not describe hashing its lines ([how-it-works.md](https://github.com/boracomet/go-anything/blob/main/docs/how-it-works.md), read 08/12/2026).

---

<!-- _class: dense -->

# Limits and failures

- **The SIE classifier does not separate difficulty on this code.** The classify job over 248<!--@demo-run-mxelt85a-03dabe-classify-entries--> functions labelled all but one "medium". Case 3 therefore comes from a labelled heuristic.
- **Case 2 has not passed with a live LLM.** `format` stops at 49<!--@demo-run-mxelt85a-03dabe-format-tests-passed-->/76<!--@demo-run-mxelt85a-03dabe-format-tests-total--> after 3<!--@demo-run-mxelt85a-03dabe-format-repairs--> repairs.
- **Failed rows stay in the table.** Both Fireworks `format` arms stopped at the 65,536<!--@ab-format-with-sie-run-mxe8vvpm-516290-output-tokens--> output-token budget, and one step-5 without-SIE `format` run returned no Go content. Their cells are empty, not zero.
- **The Fireworks rows are not comparable.** The `auto` router answered the two `isValid` arms with different models, so step-5 was pinned for the comparable group.
- **Token counts cover the final LLM call.** Repair calls are not added in.
- **The `format` test suites differ per run.** The model writes its own Go tests, so totals range from 68<!--@ab-format-with-sie-run-mxehutth-2ea376-tests-total--> to 168<!--@ab-format-with-sie-run-mxehl0ij-45963a-tests-total-->, and a higher pass share can mean an easier suite.
- **Small samples.** Every A/B row has N below five.
- **No patch file or draft PR yet.**

---

# Next steps

From the README Roadmap. Nothing here is built yet.

- A fixed Go test suite for each function, ported once and shared by both arms, so pass counts compare like with like (planned).
- Repeated A/B runs per function, enough to report a spread instead of a single observation (planned).
- A per-call cost ledger for SIE and LLM calls, printed in every run report (planned).
- A batch run over the plan in dependency order, with the same verify, guard and audit steps (planned).
- A reviewable patch and pull-request body for each passing function, kept local and never pushed upstream (planned).

###### Code, evidence and every run id: [github.com/ducvuathuduc/inferathon-migration-agent](https://github.com/ducvuathuduc/inferathon-migration-agent)
