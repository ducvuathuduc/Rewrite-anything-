# Competitors — what exists, what this agent does differently

Checked 2026-12-08. Facts below are from the projects' own READMEs/repos
on that date; star counts move daily.

## Closest: go-anything (boracomet/go-anything)

- MIT, created 2026-12-02, **199 stars** (08/12), 21 forks. Tagline:
  "Rewrite your app in Go, piece by piece, checked against the original
  at every step." 12 languages (TS/JS, Python, Rust, Ruby, Java, C, PHP,
  C#, Kotlin, PowerShell, Swift).
- What it does: `record` runs the original on generated + given inputs
  and saves what each call returns/throws/prints; `gate` passes only
  when every recorded case matches, plus gofmt, `go vet`, `go test`, an
  `unsafe`/cgo check, a **stub check**, and a check for recorded answers
  pasted into the port. Whole apps via a front door + fallback rate;
  `obligations` lists what blocks a full lift; MCP server included.
- What it does **not** do (no mention anywhere in its README): no
  retrieval/reranking/extraction engine (no SIE, no embeddings); no
  difficulty classification of functions; no refuse path for functions
  whose behaviour cannot be pinned down; no with/without measurement of
  any context engine; no hash-chained audit log.
- Honest concession: its behaviour proof is **stronger** than ours.
  Recording the running original and replaying cases against the port
  proves behaviour; our verifier proves the port against the TS test
  suite by case name + `go test` — a real check, but static. What
  go-anything cannot tell you is whether its retrieval context helped
  (it has none) or which functions are safe to port first (it profiles
  by hotness under a workload, not by portability).

## Others (from the brief research, 08/12)

- **Codemod CLI / Moderne / OpenRewrite / Modelcode Morph** — rule-based
  codemods and recipes. Deterministic, no LLM, no retrieval, no
  measurement of anything.
- **AWS Transform / IBM Bob / Amazon Q Developer** — vendor migration
  agents. Closed, no public with/without measurement, no refusal story.
- **OpenHands / mini-SWE-agent / Aider** — general coding agents. They
  can port code, but migration is one task among many: no dependency
  ordering, no difficulty classification, no refusal, no A/B table.
- **Superlinked cookbook / SIE examples gallery** — show SIE calls, but
  no migration agent built on them and no measurement of the effect.

## The differentiation, stated plainly

Nobody else uses SIE as the context engine for a migration **and**
measures whether it helps. This agent does both, on the same functions,
with the numbers in `docs/ab-table-2026-12-08.md` (live isValid pair:
with-SIE 5/5, without-SIE 5/5 — the difference is in tokens, not pass
rate, at N=1; see the table's honesty notes) — plus a refuse path for
ambiguous functions, a composite difficulty signal when the classifier
cannot separate, a Potemkin/stub gate, and a hash-chained audit log
behind every claim. The classifier's negative result (247/248 "medium")
is reported, not hidden.

## What we took from go-anything

Its gate's stub check is the direct precedent for our Potemkin gate
(`src/verifier/index.ts`, `detectPotemkin`). Its record/replay idea is
the honest bar our static test-name diff does not reach — listed under
post-deadline work as differential fuzzing / record-replay, not claimed
as done.
