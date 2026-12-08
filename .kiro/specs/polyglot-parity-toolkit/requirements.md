# Requirements Document

## Introduction

This spec turns `ducvuathuduc/inferathon-migration-agent` from a single-purpose agent (date-fns functions, TypeScript to Go) into a toolkit for developers who rewrite code from one language into another and need every business rule and every calculation to come out the same. The toolkit plugs into coding agents (Claude Code, Codex, Cursor and any MCP client) through three surfaces: a plugin package with generated skills and subagents, an MCP server, and a CLI harness. Its core is a behavioral parity engine: it records what the original code returns, throws and prints on generated and real inputs, replays the same cases against the port, and blocks the port on any difference.

The existing parts stay and become engine stages: the TS AST planner, Superlinked SIE context (retrieve, rerank, classify, extract, guard check), LLM generation (StepFun step-5, Fireworks), the `go build` / `go test` verifier with the stub gate, the guard with `--approve` and denied `git push`, the SHA-256 hash-chained audit log, the refuse path, the A/B harness, the evidence trail (`docs/evidence/` and `npm run evidence-check`), the patch writer and the cost ledger.

The design phase reviews similar open-source repos for implementation patterns before it fixes the architecture. Candidates are go-anything, OpenRewrite, Codemod, Crush, OpenCode, Kilo Code, agent plugin examples for Claude Code, Codex and Cursor, and differential and property-testing tools such as Hypothesis and fast-check. The findings, with links and the pattern taken or rejected, go in `design.md`.

Context at the start of this spec (read 08/12/2026):

- Branch `feat/submission-upgrade`, commit `9860492`, pushed. The live homepage is https://verifiable-migration-agent.pages.dev/ (static site in `site/`, deployed with wrangler to Cloudflare Pages).
- Hackathon: Infer-a-thon (Superlinked), Agentic Engineering track. Project deadline 9 Dec 2026; this spec was written on 8 Dec 2026. The current submission must stay submittable at every moment of this work.
- `package.json` scripts include `checks` (typecheck, scripts build, vitest JSON run, secret scan, README check, evidence check), `ab-table`, `chart-gen` and `site-build`. Dev dependencies already include `fast-check` 4.11.0 and `vitest`.
- The earlier spec `.kiro/specs/inferathon-submission-upgrade/` defines the evidence trail (its Requirement 1), A/B honesty rules (Requirement 2), demo media rules (Requirement 5), stub gate (Requirement 6), patch artifact (Requirement 7), README layout and writing standard (Requirements 10 to 13), secret hygiene (Requirement 15) and the homepage (Requirement 19). This spec reuses those rules and names the requirement it reuses where it does.

### Toolchains on this machine (checked 08/12/2026)

| Toolchain | State | Effect on scope |
|---|---|---|
| Go | 1.27.4 at `~/.local/go/bin/go.exe`, not on `PATH`; the agent's `GO_BIN` lookup finds it | Go targets are feasible |
| Python | 3.15.2 (`python`, `py`), pip 26.2.2; `hypothesis` not installed (6.170.33 available on PyPI) | Python sources are feasible |
| Node.js | 22.23.5; TypeScript 5.9 is a project dependency | JavaScript and TypeScript on both sides are feasible |
| Bun | 1.4.4 | optional runner, not required |
| .NET SDK | 8.0.100 | C# target is feasible as a P1 pair |
| Rust (`rustc`, `cargo`) | not installed | Python to Rust needs a rustup install and is P1 |
| Java | not installed | out of scope |
| ffmpeg | not installed | needed by `demo-video-skill`; `agent-screenplay` ships its own |
| uv | 0.13.6 | needed by `demo-video-skill` |
| agg | 1.9.0 | renders the existing asciinema casts to GIF |
| Coding agent CLIs | `claude`, `codex`, `cursor-agent`, `codebuddy` on `PATH` | benchmark arms can run headless |

On these toolchains the four P0 Language_Pairs are: TypeScript to Go (existing), Python to Go, JavaScript to TypeScript, and Python to TypeScript. Python to Rust and Python to C# are P1.

### Research findings that shape the requirements (read 08/12/2026)

Who rewrites code between languages, and why:

- Platform teams move whole services for speed, hiring or ecosystem reasons. One team moved 86 services and about 500k lines from Go to TypeScript in two weeks, and it worked only after every side effect had to be asserted, because the first suite had coverage but asserted nothing ([Mindstone](https://blog.mindstone.com/p/can-you-trust-code-no-human-wrote)). Microsoft ported the TypeScript compiler to Go for speed ([TypeScript 7 announcement](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)). DARPA's TRACTOR program funds automated C to Rust translation for memory safety ([DARPA TRACTOR](https://www.darpa.mil/research/programs/translating-all-c-to-rust)).
- The person who feels the risk is the team lead or platform engineer who owns the migration. That person needs a pass/fail signal per unit, a named list of what did not port, a stop on ambiguity, the cost per unit and a reviewable patch (`docs/improvement-plan-2026-12-08.md` §3.3, which cites [fnauman](https://fnauman.com/posts/2026-03-09-dont-port-the-syntax-port-the-evidence/index.html) and [Mindstone](https://blog.mindstone.com/p/can-you-trust-code-no-human-wrote)).

Pain points and how each one maps to a requirement:

| Pain point | Evidence | Requirement |
|---|---|---|
| Logic drift that still passes tests ("almost works", hollow ports) | fnauman (above); Mindstone (above) | 3, 5, 10 |
| Numeric precision and rounding | Python's `round()` rounds halves to the even choice, so `round(0.5)` is 0 and `round(1.5)` is 2 ([Python docs](https://docs.python.org/3/library/functions.html#round)). Go integer division truncates toward zero, so `-5 / 3` is `-1` and `-5 % 3` is `-2` ([Go spec](https://go.dev/ref/spec#Arithmetic_operators)), while Python's `//` floors to `-2` | 7, 8 |
| Date, time and time zone | date-fns `parse` was refused in the current demo because of clock, lenient-parse and locale signals (README, Case 3) | 6, 7 |
| Locale | same Case 3 signals | 6 |
| Error semantics | Python exceptions, JavaScript throws and rejected promises, and Go `error` returns and panics have different shapes | 9 |
| Concurrency | no pair in this spec can record interleavings deterministically | 10 (refuse), 37 (deferred) |
| Dynamic to static is the hard direction | RepoTransBench: 1,897 repository samples over 13 language pairs; the best method reaches 32.8% success, and dynamic-to-static translation stays below 10% against 45 to 63% for static-to-dynamic ([arXiv 2412.17744](https://arxiv.org/abs/2412.17744)) | 11, 19 |
| Repository context lowers pass rates | RustRepoTrans: DeepSeek-R1 drops from 73.7% to 51.5% Pass@1 once repository context is required ([arXiv 2411.13990](https://arxiv.org/abs/2411.13990)) | 19 |
| LLMs judge equivalence poorly | CETBench: simple code transformations cause a large drop in LLM code-equivalence checking ([IBM Research](https://research.ibm.com/publications/llms-are-brittle-to-simple-code-transformations-introducing-cetbench-a-benchmark-for-code-equivalence-checking)) | 5 (execution decides, not the model) |

Behavioral-equivalence tooling that exists:

- **go-anything** (MIT): `record` runs the original on generated and real inputs, `diff` replays against the Go port, `gate` passes only when all cases match, `fuzz` sends fresh seeds, `--pin-clock` pins time; it targets Go only (`docs/improvement-plan-2026-12-08.md` §3.2, [github.com/boracomet/go-anything](https://github.com/boracomet/go-anything)).
- **GitHub Scientist** runs old and new code paths side by side in production and reports mismatches; `raise_on_mismatches` turns them into failures in tests ([github/scientist](https://github.com/github/scientist)). **Diffy** proxies each request to old and new services and compares responses ([opendiffy/diffy](https://github.com/opendiffy/diffy)).
- Research: Kaizen combines metamorphic fuzzing with differential testing for LLM-translated HPC code ([arXiv 2607.04058](https://arxiv.org/abs/2607.04058)); CINDER combines differential and symbolic equivalence checking for LLM C to Rust output ([Vanderbilt](https://ir.vanderbilt.edu/items/e24cdd40-6e82-4048-a426-5b97a8c6edbf)).
- The gap this spec targets: none of the tools above is a multi-language parity engine packaged as skills, subagents and an MCP server for the coding agents developers already use.

How agent ecosystems package skills and agents:

- **Claude Code**: a plugin is a directory with `.claude-plugin/plugin.json`. Each skill is `skills/<name>/SKILL.md` with a `description` in front matter and runs as `/<plugin>:<name>`. Each subagent is `agents/<name>.md` and is addressed as `<plugin>:<name>`. `commands/` is the older format that skills supersede. `claude plugin validate .` checks the plugin. A `CLAUDE.md` at the plugin root is not loaded ([Claude Code docs, plugin components](https://code.claude.com/docs/en/plugins/components)).
- **Codex**: a skill is a `SKILL.md` plus optional `scripts/`, `references/` and `assets/`; a plugin is an installable bundle of skills, MCP servers and lifecycle hooks ([Codex skills and plugins](https://developers.openai.com/codex/skills-and-plugins)). The manifest is `.codex-plugin/plugin.json` with `skills` and `mcpServers` keys ([Codex build plugins](https://developers.openai.com/codex/plugins/build), search snippet). Repository policy lives in `AGENTS.md` and repo-local skills in `.agents/skills/` ([OpenAI blog](https://developers.openai.com/blog/skills-agents-sdk), search snippet). Codex invokes skills with `$` mentions.
- **Cursor**: MCP servers go in `.cursor/mcp.json` (project) or `~/.cursor/mcp.json` (global) ([Cursor MCP help](https://cursor.com/help/customization/mcp)). A plugin folder is discovered from `rules/`, `skills/`, `agents/`, `commands/`, `mcp.json` and `hooks/hooks.json`, and `.cursor-plugin/plugin.json` is optional ([Cursor extension API](https://cursor.com/docs/extension-api); the page names the product "Grok Build").
- **MCP**: the TypeScript SDK `@modelcontextprotocol/sdk` is at 1.32.2 on npm (checked 08/12/2026).

What "SOTA" would require: published repository-level translation numbers exist (RepoTransBench 32.8% best success; RustRepoTrans 51.5% best Pass@1), but they come from other task sets and other metrics. This spec's benchmark is a small task set of its own. Requirement 22 therefore allows no SOTA, "best" or "zero bugs" claim unless a committed run on a public benchmark supports it. Requirement 38 criterion 14 attempts such a run on a public subset as P1.

Demo tooling the Owner asked for (read 08/12/2026):

- `agent-screenplay` (npm 0.1.7): `npx agent-screenplay init` downloads Chromium, adds its MCP server to Claude Code, Codex and Cursor, and films scenario JSON into 1920×1080 MP4 with optional GIF; it ships its own ffmpeg ([gmpetrov/agent-screenplay](https://github.com/gmpetrov/agent-screenplay)).
- `demo-video-skill`: a Claude Code skill that records a website into a 60-second-or-shorter demo MP4. It needs Node, ffmpeg, ffprobe and uv, and uses an ElevenLabs key only for an optional voice-over. Its install steps are written for macOS and Linux ([isaaclins/demo-video-skill](https://github.com/isaaclins/demo-video-skill)).
- HyperFrames (Apache 2.0 framework, npm 0.10.23): renders HTML, CSS and JavaScript into deterministic MP4, installed for agents with `npx skills add heygen-com/hyperframes`; the Studio app has a paid Pro tier that this spec does not use ([heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)).
- Visual reference: Charm's Crush docs at https://crush.charm.land/ use a docs layout with anchored headings, callout notes and an llms.txt note. Crush is FSL-1.1-MIT licensed software from Charm; its logos and artwork belong to Charm.

### Priority scale

- **P0**: complete and verified on the Pivot_Branch before the Merge_Gate; required for the 9 Dec 2026 submission.
- **P1**: start only after every P0 requirement is verified; otherwise deferred and listed in the README roadmap.
- **P2**: after the deadline; recorded so that the roadmap stays honest.

### Deadline cut order

If time runs short, P0 requirements are cut from the merge in this order, last first, and each cut item moves to the README roadmap: Requirement 11 drops to three pairs (Python to TypeScript goes first), then Requirement 17 shrinks to the minimum catalog size in its criterion 3, then Requirement 30 ships the GIF without the video. Requirements 1, 2 to 10, 22, 32 and 33 are never cut. If the Merge_Gate cannot pass before the deadline, the Submission_Branch and the live homepage stay as they are.

### Honesty rules (apply to every requirement)

- Every number in the README, the Homepage, the Docs_Site, the Demo_Video and the Demo_GIF traces to a committed evidence file through the Evidence_Index.
- No Restricted_Claim appears unless Requirement 22 allows it.
- Weak results may be left off the Homepage, and they stay in the README and the evidence. The Homepage never implies that a metric it does not show improved.
- No hand-edited port counts as an agent result. Failed and refused units are named, never hidden.
- No secret appears in any file, log, commit, screenshot, GIF or video.
- No Charm logo, wordmark, artwork or font file is copied.

### Delivery process (Owner's rules)

Kiro writes the specs, the UI and the hard logic (parity engine core, Trace_Codec, Numeric_Policy, Error_Map, Guard rules, benchmark scoring). Coders (CodeBuddy CLI and other workers) write tests, wiring and boilerplate, each in its own git worktree, from briefs that name task ids, files and acceptance commands. Only Kiro commits, after review and after running the acceptance commands. Requirement 1 encodes the parts of this process that the repository can check.

## Glossary

- **Toolkit**: the renamed product of this spec: the Parity_Engine, the Toolkit_CLI, the MCP_Server, the Plugin_Packages and the Catalog. Its display name is "Twinport", confirmed by the Owner under Requirement 23.
- **Toolkit_CLI**: the command-line harness of the Toolkit. Its command name is `twinport`, confirmed by the Owner under Requirement 23.
- **Legacy_CLI**: the current `migration-agent` command (`node dist/cli.js`) with its `plan`, `migrate`, `ab`, `demo` and `report` commands.
- **Parity_Engine**: the language-neutral core that records, replays, fuzzes, compares and gates, and calls adapters for everything language-specific.
- **Unit**: one function or method selected for porting, identified by source file and symbol name.
- **Unit_Signature**: the declared input and output types of a Unit, expressed in Canonical_Value types, from which the Fuzzer generates inputs.
- **Source_Adapter**: the component that runs a Unit in the source language under the Pinned_Environment and returns Observations.
- **Target_Adapter**: the component that builds and runs the ported Unit in the target language under the same Pinned_Environment and returns Observations.
- **Adapter_Pair**: one Source_Adapter, one Target_Adapter, their Type_Map and their Error_Map.
- **Language_Pair**: an ordered pair (source language, target language) with one Adapter_Pair.
- **Adapter registry**: the single Toolkit module that lists every registered Language_Pair with its Adapter_Pair, Type_Map, Error_Map, toolchain variables and install hints; the only place where the Parity_Engine may name a language.
- **Type_Map**: the per-Adapter_Pair table that maps each Canonical_Value type to a source type and a target type, including integer width.
- **Canonical_Value**: the language-neutral value representation used in Traces. Its types are: null, undefined (JavaScript and TypeScript only), boolean, integer (arbitrary precision), float (IEEE-754 binary64, with NaN, +Infinity, -Infinity and -0 kept distinct), string (Unicode code points, with lone surrogates escaped), bytes, list, map, set, date-time instant (milliseconds since the Unix epoch plus an optional IANA zone name) and decimal (string of digits).
- **Trace_Codec**: the encoder and decoder between Canonical_Values and the Trace_File text format, with a pretty printer.
- **Case**: one input tuple for a Unit, stored as Canonical_Values, with its origin (Generated_Input or Real_Input) and its seed.
- **Generated_Input**: a Case produced by the Fuzzer from the Unit_Signature and a seed.
- **Real_Input**: a Case taken from the source project's own tests, examples or a fixture file the user supplies.
- **Observation**: the recorded outcome of running one Case: an outcome kind (return or throw), the returned Canonical_Value or the mapped error, the captured stdout text, and the post-call state of mutable arguments when Requirement 36 applies.
- **Trace / Trace_File**: the recorded list of (Case, Observation) entries for one Unit, with the Pinned_Environment, the source commit and a SHA-256 digest of its contents.
- **Recorder**: the Parity_Engine stage that runs the Source_Adapter over Cases and writes a Trace_File.
- **Replayer**: the Parity_Engine stage that runs the Target_Adapter over the Cases of a Trace_File.
- **Differ**: the Parity_Engine stage that compares source and target Observations under the Numeric_Policy and the Error_Map.
- **Fuzzer**: the Parity_Engine stage that generates Cases from the Unit_Signature, including the Edge_Set, and runs differential checks between source and target.
- **Edge_Set**: the fixed list of edge inputs per Canonical_Value type defined in Requirement 7.
- **Divergence**: one Case where the source and target Observations differ under the Differ.
- **Numeric_Policy**: the rules the Differ uses to compare numbers (Requirement 8).
- **Error_Map**: the per-Adapter_Pair table that maps source error kinds to target error kinds (Requirement 9).
- **Pinned_Environment**: the fixed clock instant, time zone, locale, random seed and environment variables under which both adapters run (Requirement 6).
- **Run configuration**: the per-repository Toolkit configuration file written by the Toolkit_CLI `init` command, holding the Pinned_Environment, the case budget, declared float tolerances and message-matching settings.
- **Sandbox output directory**: the per-run directory where the Toolkit writes Trace_Files, Parity_Reports, Audit_Log files and candidate ports; every write outside it goes through the Guard.
- **Nondeterminism_Signal**: a detected use, inside a Unit or its callees, of threads, goroutines, unawaited async work, network, filesystem writes, unseeded randomness, or a clock or locale source the adapter cannot pin.
- **Parity_Gate**: the check that passes a port only when the build passes, the Stub_Gate passes, and the Differ reports zero Divergences over every recorded Case and every Fuzzer Case.
- **Parity_Report**: the per-run report of the Parity_Gate: Case counts by origin, Divergences with their Cases and Observations, and the gate verdict.
- **Held_Out_Trace**: a Trace recorded with a seed and Real_Inputs that neither benchmark arm can read during its run, used only for scoring.
- **Guard**, **Audit_Log**, **Stub_Gate**, **Patch_Artifact**, **Cost_Ledger**, **Evidence_Directory**, **Evidence_Index**, **Secret_Scan**, **Banned_Word_List**, **Refuse_Path**: as defined in `.kiro/specs/inferathon-submission-upgrade/requirements.md`, generalised from Go to every target language. The Refuse_Path refuses a Unit before any LLM call and writes zero files.
- **Evidence check**: `npm run evidence-check`, extended by Requirement 33 to read the README, the built Homepage and Docs_Site HTML, the Benchmark_Table file and the Demo_Video and Demo_GIF text inputs against the Evidence_Index.
- **Audit-chain verification**: the recomputation of every line hash of an Audit_Log that reports the chain as intact or names the 1-based number of the first line whose stored hash does not match (Requirement 33 criterion 7).
- **README check**: `npm run readme-check`, the README structure and style check of the earlier spec, extended by Requirement 37 criterion 4 to check the Roadmap section.
- **Batch report**: the per-module report that `port --module` writes, listing every Unit once with its verdict, Case counts, tokens and cost (Requirement 34 criterion 3).
- **Dashboard**: the read-only local web page that `report --serve` serves on 127.0.0.1 (Requirement 35).
- **SIE_Context**: retrieval, reranking and extraction results from Superlinked SIE that the Toolkit adds to a porting prompt.
- **MCP_Server**: the Toolkit's Model Context Protocol server over stdio.
- **Plugin_Packages**: the Claude_Code_Plugin, the Codex_Plugin and the Cursor_Plugin.
- **Plugin_Package**: any one of the Plugin_Packages.
- **Claude_Code_Plugin**: the Toolkit package with `.claude-plugin/plugin.json`, `skills/`, `agents/` and an MCP server entry.
- **Codex_Plugin**: the Toolkit package with `.codex-plugin/plugin.json`, `skills/`, `.mcp.json` and an `AGENTS.md` template.
- **Cursor_Plugin**: the Toolkit package with `rules/`, `skills/`, `agents/` and `mcp.json`.
- **Skill**: one `SKILL.md` directory with a name, a description that says when to use it, and instructions.
- **Subagent**: one agent definition file with a name, a description and instructions.
- **Skill_Template**: a parameterised source file from which the Catalog_Generator renders Skills or Subagents per Language_Pair and per task kind.
- **Catalog_Generator**: the deterministic generator that renders the Catalog and its docs page from Skill_Templates and the list of Language_Pairs.
- **Catalog**: the full set of generated Skills and Subagents.
- **Catalog check**: the check of Requirement 17 that compares the committed Catalog and the Docs_Site Skills and agents page with a fresh Catalog_Generator run and validates Skill and Subagent names, descriptions and counts.
- **Coding_Agent**: a third-party agent CLI used in the benchmark: Claude Code (`claude`), Codex (`codex`), Cursor (`cursor-agent`) or CodeBuddy (`codebuddy`).
- **Benchmark_Harness**: the Toolkit component that runs the Task_Set in both arms and scores the results.
- **Task_Set**: the committed list of Benchmark_Tasks.
- **Benchmark_Task**: one Unit from a public repository at a pinned commit, with its Language_Pair, its licence, its Real_Inputs and its Held_Out_Trace.
- **Baseline_Arm**: a Coding_Agent run with no Toolkit component installed.
- **Toolkit_Arm**: the same Coding_Agent, model, prompt and budget as the Baseline_Arm, with the Plugin_Package and the MCP_Server installed.
- **Benchmark_Table**: the committed table of Benchmark_Harness results generated from evidence files.
- **Benchmark_Table script**: the script that generates the Benchmark_Table from committed evidence files only (Requirement 21 criteria 2 and 9); Requirement 21 calls it "the generating script".
- **Run id**: the unique identifier of one Toolkit or Benchmark_Harness run, recorded in its run record and cited by Evidence_Index entries, captions and on-screen text.
- **Owner approval record**: a committed file in which the Owner approves the benchmark Coding_Agent, the model id, the reasoning effort setting, the spending cap (a total cost cap in USD, or a subscription plan with a Run-count cap) and the Merge_Gate deadline (Requirement 20 criterion 5).
- **Run-count cap**: the maximum number of Coding_Agent runs the Benchmark_Harness starts, counted over both arms, both splits and every Iteration from the first scored run to the Merge_Gate deadline; Kiro set it at 400 (Requirement 20).
- **Merge_Gate deadline**: the date and time in UTC, recorded in the Owner approval record and earlier than the 9 Dec 2026 project deadline, at which the Improvement_Loop stops so that the Merge_Gate can run.
- **Improvement_Loop**: the overnight process of Requirement 38 that runs Iterations against the benchmark and changes the Toolkit between them.
- **Iteration**: one pass of the Improvement_Loop: a benchmark step, an analysis step and a change step, in that order, identified by an Iteration number starting at 1.
- **Completed Iteration**: an Iteration whose benchmark step finished every planned run on both the Dev_Split and the Test_Split.
- **Iteration_Log**: the append-only, hash-chained log in the Evidence_Directory with one entry per Iteration (Requirement 38 criteria 3 and 4).
- **Dev_Split**: the Benchmark_Tasks used to tune the Toolkit; their run records, Divergences and Held_Out_Traces may be read by the analysis and change steps.
- **Test_Split**: the frozen Benchmark_Tasks used only to report results; their Held_Out_Traces and per-task results are never given to the analysis or change steps.
- **Compile rate**: for one arm, the number of runs whose final port passes the Target_Adapter build, divided by the number of runs N (Requirement 21 criterion 1).
- **Unpaired task**: a Benchmark_Task with fewer completed or failed runs in one arm than in the other after the cost cap or the Run-count cap stops runs; the Benchmark_Table lists it but leaves it out of both arms' Parity_Rate and totals (Requirement 20 criterion 9).
- **Parity_Rate**: for one arm, the number of Benchmark_Tasks whose final port has zero Divergences on the Held_Out_Trace, divided by the number of Benchmark_Tasks run.
- **Divergences_Caught**: for one Toolkit_Arm run, the number of distinct Divergences the Toolkit reported on an intermediate port that are absent from the final port.
- **Escaped_Divergences**: for one run of either arm, the number of Divergences the Held_Out_Trace finds in the final port.
- **Restricted_Claim**: any of these words or phrases, case-insensitive: "SOTA", "state of the art", "state-of-the-art", "best", "#1", "zero bugs", "bug-free", "no bugs", "100%", "guaranteed", "guarantee", "never fails", "always correct", "perfect".
- **Claim check**: the check of Requirement 22 criterion 6 that scans the README, the built Homepage and Docs_Site pages, `llms.txt` and the Demo_Video and Demo_GIF text inputs for Restricted_Claims and Banned_Word_List words, run by `npm run checks`, the site check and the Merge_Gate.
- **Claim allowlist**: the committed file of entries that each name a file, the exact matched sentence and the reason for accepting a Restricted_Claim match in the README or the Docs_Site under Requirement 22 criterion 10; it never applies to the Homepage.
- **Capability statement**: a present-tense, active-voice Homepage sentence that names one check performed by the Parity_Gate, the Stub_Gate, the Guard or the Refuse_Path and links to its Docs_Site section (Requirement 22 criterion 9).
- **Pivot_Branch**: the branch that holds all work of this spec, created from commit `9860492`.
- **Submission_Branch**: `feat/submission-upgrade`, which holds the currently submittable state.
- **Merge_Gate**: the set of checks in Requirement 1 that must pass before the Pivot_Branch merges into the Submission_Branch.
- **Homepage**: the product landing page under `site/`.
- **Docs_Site**: the documentation pages under `site/docs/`, built with the Homepage.
- **Site check**: the check of Requirement 27 criteria 4 and 7 (extended by Requirements 24 criterion 9, 25 criteria 5, 8 and 13, and 26 criterion 9) that scans every HTML page of the built Homepage and Docs_Site and exits with code 0 only when it finds zero failures.
- **Visual_System**: the colours, type, logo, wordmark, spacing and components shared by the Homepage and the Docs_Site.
- **Design_Reference**: the gitignored directory that holds screenshots of https://crush.charm.land/ pages taken for layout study and the Style_Reference.
- **Style_Reference**: 3 to 5 representative text passages from each of https://crush.charm.land/, https://opencode.ai/docs and https://kilocode.ai/docs, each stored with its page URL and capture date, used only to derive the Style_Guide.
- **Style_Guide**: the committed file `docs/style-guide.md` that states the writing rules for README, Homepage and Docs_Site copy derived from the Style_Reference (Requirement 25 criteria 11 to 14).
- **Demo_Tools**: `agent-screenplay`, `demo-video-skill` and HyperFrames.
- **Demo_Tool**: any one of the Demo_Tools. Each has an install record with an outcome of "working" or "blocked" (Requirement 29).
- **Demo_Video**, **Demo_GIF**: the product demo video and the README and Homepage GIF of this spec.
- **README**: the repository root `README.md`.
- **Owner**: the solo entrant, who holds the keys, approves spending and approves the merge.
- **Kiro**: the brain agent that writes specs, UI and hard logic, reviews coder output and commits.
- **Coder**: a worker agent (CodeBuddy CLI or another Herdr worker) that implements tests, wiring and boilerplate from a brief.

## Requirements

### Workstream A: Keep the submission safe

### Requirement 1: Pivot branch, merge gate and delivery process

**Priority:** P0

**User Story:** As the Owner, I want all pivot work on a separate branch that merges only when every check is green, so that the current submission stays submittable until the new one is proven.

#### Acceptance Criteria

1. THE Pivot_Branch SHALL be created from commit `9860492`, so that `git merge-base --is-ancestor 9860492 <Pivot_Branch head>` exits with code 0, and every commit of this spec's work SHALL land on the Pivot_Branch or on a task branch merged into the Pivot_Branch.
2. WHILE the Merge_Gate has not passed and the Owner has not approved the merge, THE Submission_Branch SHALL contain no commit of this spec's work, its head SHALL be commit `9860492` or a later commit made outside this spec, and no production deployment of the Homepage to https://verifiable-migration-agent.pages.dev/ SHALL be made from the Pivot_Branch, so that the live homepage keeps serving the site built from the Submission_Branch.
3. WHEN Kiro runs the Merge_Gate, THE Merge_Gate SHALL run on the Pivot_Branch head with a clean working tree (empty `git status --porcelain`), and SHALL pass only when every one of these exits with code 0 on that head: `npm run checks`, the parity test suite of Requirements 2 to 10, `claude plugin validate` on the Claude_Code_Plugin, the Catalog check of Requirement 17, the site check of Requirement 27, the evidence check extended by Requirement 33, the Legacy_CLI regression check of criterion 7, and Secret_Scan with `--history` over every commit from `git rev-list --all`.
4. WHEN the Merge_Gate passes, Kiro SHALL send the Owner an approval request that names the Pivot_Branch head commit SHA and the exit code of each Merge_Gate check, and Kiro SHALL merge the Pivot_Branch into the Submission_Branch only after the Owner approves that same commit SHA in writing, without a force push to the Submission_Branch.
5. WHILE two or more Coder tasks run at the same time, THE Coder tasks SHALL each run in a separate git worktree on a separate task branch, so that `git worktree list` shows a distinct path and a distinct branch for each running task, and no two running tasks share a worktree or a branch.
6. WHEN a Coder task finishes, THE task branch SHALL have zero commits ahead of the base named in the task's brief, Kiro SHALL read the full diff and run every acceptance command named in the brief, and Kiro SHALL commit the change only after every acceptance command exits with code 0, so that every commit on the Pivot_Branch is created by Kiro.
7. THE Legacy_CLI commands `plan`, `migrate`, `ab`, `demo` and `report` SHALL accept every flag they accept at commit `9860492` and SHALL return the same exit code as at commit `9860492` for the same arguments on runs that make no LLM call (help output, invalid flags, `plan`, `report` and the Refuse_Path), so that every command recorded in the Evidence_Directory can be run again on the Pivot_Branch without changing its arguments.
8. IF any Merge_Gate check exits with a non-zero code, or the Pivot_Branch head changes after the Merge_Gate run, THEN Kiro SHALL not merge the Pivot_Branch, SHALL leave the Submission_Branch unchanged, and SHALL run the full Merge_Gate again on the new head before sending a new approval request.
9. IF the Merge_Gate has not passed, or the Owner has not approved the merge, before the project deadline of 9 Dec 2026, THEN the Submission_Branch head and the live homepage SHALL stay as they were before this spec's work, and the Pivot_Branch SHALL remain unmerged.

### Workstream B: Parity engine

### Requirement 2: Adapter interface behind one engine

**Priority:** P0

**User Story:** As a Toolkit contributor, I want every language-specific step behind one adapter interface, so that a new Language_Pair needs an adapter and not a new engine.

#### Acceptance Criteria

1. THE Parity_Engine SHALL call a Source_Adapter or a Target_Adapter for each of these six language-specific steps, and SHALL perform none of them itself: discovering Units, reading a Unit_Signature, building, running one Case, capturing stdout, and mapping errors.
2. THE Parity_Engine SHALL contain no branch on a language name outside the adapter registry, so that a static check in the parity test suite finds zero comparisons against a registered language name in Parity_Engine source files other than the adapter registry, and the check exits with code 0.
3. WHEN the Toolkit_CLI starts a run for a Language_Pair, THE Parity_Engine SHALL send a version query to the required toolchain of each adapter of that Language_Pair before any LLM call and before the Recorder writes any file, and SHALL record in the Audit_Log, for each toolchain, the adapter, the toolchain name and the version text it returned.
4. IF a required toolchain is not found, its version query exits with a non-zero code, or its version query gives no answer within 10 seconds, THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before any LLM call, SHALL write no Trace_File, no Patch_Artifact and no file outside the sandbox output directory, and SHALL print the missing toolchain name and the install hint stored in the adapter.
5. IF the Toolkit_CLI is asked to run, or to print the tables of, a Language_Pair that has no Adapter_Pair in the adapter registry, THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before any toolchain query and before any LLM call, and SHALL print the names of every registered Language_Pair.
6. THE adapter registry SHALL list, for each Adapter_Pair, a Type_Map with one row for every Canonical_Value type in the Glossary (a target type with integer width where the type is integer, or the mark "unsupported") and an Error_Map that includes the error kind "timeout", and WHEN the Toolkit_CLI is asked to print the tables of a registered Language_Pair, THE Toolkit_CLI SHALL print both tables with every row and exit with code 0.
7. WHEN an adapter runs a Case, THE adapter SHALL run the Unit in a child process with a time limit of 10 seconds of wall-clock time per Case, counted from the start of the child process.
8. IF a Case exceeds the 10-second time limit, THEN THE adapter SHALL end the child process and every process it started within 2 seconds after the limit, SHALL report an Observation of kind "throw" with the mapped error kind "timeout", and THE Parity_Engine SHALL continue with the next Case of the same run.

### Requirement 3: Record the original program's behavior

**Priority:** P0

**User Story:** As a developer rewriting a module, I want the original's return values, thrown errors and printed output recorded on generated and real inputs, so that the port is judged against what the code does today.

#### Acceptance Criteria

1. WHEN the Recorder runs for a Unit, THE Recorder SHALL run the Source_Adapter once per Case on every Real_Input and on every Generated_Input that the Fuzzer produces for that Unit under the case budget N of Requirement 7 criterion 6, and SHALL write exactly one Trace_File entry per Case, ordered as Real_Inputs first in the order they were read and then Generated_Inputs in the order the Fuzzer produced them.
2. THE Recorder SHALL record for each Case the outcome kind (return or throw), the returned Canonical_Value or the error kind mapped through the Error_Map plus the error message text, and the stdout text written during the call, up to 1,048,576 bytes per Case.
3. WHEN a JavaScript or TypeScript Unit returns a promise, THE Recorder SHALL wait for the promise to settle within the 10-second per-Case time limit of Requirement 2 criterion 7, and SHALL record a fulfilled promise as a return of the fulfilled value, a rejected promise as a throw of the rejection reason, and a promise that has not settled after 10 seconds as a throw with mapped error kind "timeout".
4. THE Recorder SHALL extract as a Real_Input each call to the Unit in the source project's test files whose arguments are all literals of a Canonical_Value type. It SHALL skip calls with any non-literal argument and report the skipped count in the Parity_Report. It SHALL also accept a user-supplied fixture file of Cases in the Trace_File Case format. Where two Real_Inputs have equal Canonical_Values, it SHALL keep only the first one read.
5. THE Trace_File SHALL record the source repository commit, the Unit identifier (source file path relative to the repository root plus symbol name), the Pinned_Environment, the Fuzzer seed, the source toolchain name and version, the count of Cases by origin (Real_Input, Generated_Input, unrecordable), and a SHA-256 digest computed over the entries in their written order.
6. WHEN the Recorder runs twice on the same Unit with the same source commit, Pinned_Environment, seed, case budget, Real_Inputs and source toolchain version, THE Recorder SHALL write byte-identical Trace_Files with the same digest.
7. IF the Source_Adapter cannot produce an Observation for a Case (the input cannot be built in the source type, the child process exits without reporting an outcome, or the stdout limit of criterion 2 is exceeded), THEN THE Recorder SHALL record that Case as "unrecordable" with the adapter's reason, SHALL exclude it from the Cases counted as recorded, and SHALL list every unrecordable Case with its reason in the Parity_Report.
8. THE Recorder SHALL write Trace_Files only inside the run's sandbox output directory, and the list of files in the source checkout and the SHA-256 content of each file SHALL be identical before and after the Recorder runs.
9. IF a user-supplied fixture file fails to parse or contains a Case whose values do not match the Unit_Signature, THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before running any Case, SHALL print the 1-based line number and the reason, and SHALL write no Trace_File for that Unit.
10. IF a Recorder run for a Unit ends with zero recorded Cases (no Real_Inputs and no Generated_Inputs, or every Case unrecordable), THEN THE Recorder SHALL exit with a non-zero exit code, SHALL write no Trace_File for that Unit, and SHALL record the Unit as "no recordable cases" in the Parity_Report and the Audit_Log, so that the Parity_Gate cannot pass the Unit with zero Cases.

### Requirement 4: Trace format, parser and pretty printer

**Priority:** P0

**User Story:** As a Toolkit contributor, I want a lossless, readable Trace_File format, so that recorded behavior means the same thing in every language.

#### Acceptance Criteria

1. THE Trace_Codec SHALL encode into the Trace_File text format every Canonical_Value type listed in the Glossary, every Observation field (outcome kind, returned Canonical_Value, mapped error kind and message, stdout text, post-call state of mutable arguments), the "unrecordable" status of a Case with its reason (Requirement 3 criterion 7), and the Trace_File metadata listed in Requirement 3 criterion 5.
2. WHEN a valid Trace_File is given, THE Trace_Codec SHALL parse it into its metadata and its Trace entries in file order, where a valid Trace_File is UTF-8 text with LF line endings, a metadata line as line 1 naming a supported format version, zero or more entry lines after it, Case counts by origin equal to the parsed entries, and a digest equal to the SHA-256 digest of the UTF-8 bytes of the entry lines.
3. IF a Trace_File is malformed, THEN THE Trace_Codec SHALL return an error naming the 1-based line number (line 1 for metadata, count and digest failures) and one reason from this list: invalid UTF-8, carriage return byte, missing or unparseable metadata line, unsupported format version, unknown value type, unparseable entry, duplicate map key or set member, Case count mismatch, digest mismatch, or size limit exceeded; and THE Trace_Codec SHALL return zero entries for that file.
4. THE Trace_Codec pretty printer SHALL write the metadata line first, then exactly one entry per line in the given order, each line ending in a single LF, with every LF, CR and other control character inside a value escaped so that no entry spans two lines, with map entries and set members in a deterministic order, and with the digest computed over the printed entry lines, so that equal metadata and entries always print to byte-identical text.
5. FOR ALL valid Trace entries, printing then parsing SHALL produce entries equal to the originals under these equality rules: the same Canonical_Value type; every NaN equal to every NaN; -0 distinct from +0; +Infinity and -Infinity kept; integers exact beyond 2^53 and below -2^53; strings equal code point by code point with lone surrogates kept; decimals equal as exact digit strings ("1.10" distinct from "1.1"); date-time instants equal in milliseconds and in zone name, with an absent zone distinct from any named zone; lists equal in order; maps and sets equal regardless of order (round-trip property, checked with at least 1,000 generated runs per property and the failing seed printed on failure).
6. FOR ALL valid Trace_File texts, parsing then printing then parsing SHALL produce the same entries as the first parse, and printing the second parse SHALL produce text byte-identical to the first printed text (round-trip property, checked with at least 1,000 generated runs).
7. THE Trace_Codec SHALL keep these pairs distinct after encoding and parsing: null and undefined, the float 1.0 and the integer 1, the empty string and empty bytes, an empty list and an empty set, and a list and a set holding the same members.
8. IF a value nests deeper than 64 levels, an entry line exceeds 1,048,576 bytes, or a Trace_File exceeds 100,000 entries or 67,108,864 bytes, THEN THE Trace_Codec SHALL refuse to encode or parse it and SHALL return an error that names the exceeded limit and, when parsing, the 1-based line number.

### Requirement 5: Replay and diff; any divergence blocks the port

**Priority:** P0

**User Story:** As a team lead, I want every recorded Case replayed against the port, so that one changed answer stops the port instead of hiding behind green tests.

#### Acceptance Criteria

1. WHEN the Replayer runs for a ported Unit whose target build has passed, THE Replayer SHALL run the Target_Adapter on every Case in the Unit's Trace_File except Cases recorded as "unrecordable", once per zone and locale under which the Case was recorded (Requirement 6 criterion 4), with each run under the Trace_File's Pinned_Environment and the 10-second per-Case time limit of Requirement 2 criterion 7, and THE Parity_Report SHALL list each "unrecordable" Case as not replayed.
2. THE Differ SHALL compare each target Observation with the recorded source Observation on these fields: outcome kind; returned Canonical_Value under the Numeric_Policy; mapped error kind under the Error_Map; error message only where Requirement 9 criterion 4 applies; stdout text compared code point by code point after each "\r\n" is converted to "\n", with no trimming and no other normalisation; and post-call argument state where Requirement 36 applies.
3. WHEN the Differ finds one or more Divergences, THE Differ SHALL still compare every remaining Case, THE Parity_Gate SHALL set the verdict "divergence", and THE Toolkit SHALL write no Patch_Artifact and no file outside the sandbox output directory for that Unit.
4. THE Parity_Report SHALL list every Divergence, with no cap on the count, and SHALL give for each one its Case input, its origin (Generated_Input or Real_Input), the zone and locale it ran under, the source Observation, the target Observation, and the name of each compared field from criterion 2 that differs.
5. WHEN the target build passes, the Stub_Gate passes, at least 1 Case is replayed and the Differ finds zero Divergences, THE Parity_Gate SHALL set the verdict "parity", and THE Parity_Report SHALL state the number of Cases replayed for each origin and the number of Cases not replayed.
6. THE Parity_Gate SHALL decide its verdict from adapter exit codes and Differ output only, SHALL use no LLM output in the verdict, and THE Toolkit_CLI SHALL exit with code 0 only when the verdict is "parity" and with a non-zero exit code for every other verdict.
7. IF the Trace_File digest does not match its entries when replay starts, THEN THE Replayer SHALL stop before running any Case, THE Parity_Gate SHALL set the verdict "trace tampered", THE Toolkit SHALL write no Patch_Artifact for that Unit, and THE Toolkit SHALL record the expected and computed digests in the Audit_Log.
8. FOR ALL Trace_Files recorded with zero Nondeterminism_Signals, replaying the source Unit itself through the Source_Adapter as if it were the port, under the same Pinned_Environment, SHALL produce zero Divergences (self-parity property).
9. IF the target build fails, THEN THE Replayer SHALL run zero Cases, THE Parity_Gate SHALL set the verdict "build failed", and THE Parity_Report SHALL include the build command's exit code and its final 50 lines of output.
10. IF the Target_Adapter returns no Observation for a Case because the child process exited without reporting a return, a throw or a timeout, THEN THE Differ SHALL count that Case as a Divergence and SHALL record the adapter's reason as the target Observation in the Parity_Report.
11. IF a Trace_File holds zero Cases that can be replayed, THEN THE Parity_Gate SHALL set the verdict "no cases" and SHALL NOT set the verdict "parity".
12. THE Parity_Gate SHALL report the verdicts "divergence", "build failed" and "no cases" of criteria 3, 9 and 11 as the verdict "failed" of Requirement 10 criterion 1, with the failing check named "divergence", "build" and "no cases" respectively, so that Requirement 5 and Requirement 10 give the same verdict for the same port.

### Requirement 6: Pinned clock, time zone, locale and randomness

**Priority:** P0

**User Story:** As a developer porting date and money code, I want both sides run under the same clock, zone, locale and seed, so that a difference means a real behavior change and not a different environment.

#### Acceptance Criteria

1. THE Pinned_Environment SHALL consist of exactly these values, all taken from the run configuration: one current instant, written in ISO 8601 UTC with millisecond precision, from `1970-01-01T00:00:00.000Z` to `9999-12-31T23:59:59.999Z`; one to 5 IANA time zone names; one to 5 BCP 47 locale tags; one random seed, an integer from 0 to 4,294,967,295; and zero to 50 user-declared environment variables, each with a name and a value of 1 to 1,024 characters.
2. WHERE the user does not set a Pinned_Environment value in the run configuration, THE Toolkit SHALL use these defaults: instant `2026-01-15T12:00:00.000Z`, zone `UTC`, locale `en-US`, seed `1` and no user-declared environment variables, and THE Toolkit SHALL record in the Trace_File every value used and mark each one as either default or user-set.
3. WHEN a Source_Adapter or Target_Adapter starts the child process for a Case, THE adapter SHALL apply every Pinned_Environment value before the Unit runs, so that during that Case every clock read inside the Unit returns the pinned instant, local-time conversion uses the Case's pinned zone, locale-sensitive formatting and parsing use the Case's pinned locale, and the language's standard random source starts from the pinned seed, applied again at the start of each Case so that a Case's Observation does not depend on the Cases that ran before it.
4. WHERE the Pinned_Environment lists more than one zone or more than one locale, THE Recorder SHALL record every Case once for each (zone, locale) combination in the cross product (at most 25 combinations), each Trace_File entry SHALL record its zone and locale, THE Replayer SHALL replay each entry under that entry's zone and locale, and THE Parity_Report SHALL give Case counts for each combination.
5. IF the Source_Adapter's scan of the Unit and its callees defined in the source repository finds a clock, zone, locale or random source that the adapter cannot pin, THEN THE Toolkit SHALL report a Nondeterminism_Signal that names the source kind, the file and the 1-based line, SHALL record the signal in the Audit_Log, and SHALL send the Unit to the Refuse_Path before any LLM call, so that the Unit gets zero LLM calls and zero written files.
6. WHEN the Recorder records a Case, THE Recorder SHALL run that Case twice in separate child processes of the Source_Adapter under the same Pinned_Environment, and IF the two Observations differ in any field, THEN THE Toolkit SHALL report a Nondeterminism_Signal that names the Case and the differing field, SHALL write no Trace_File for that Unit, and SHALL send the Unit to the Refuse_Path.
7. WHEN the Replayer replays a Case, THE Replayer SHALL run that Case twice in separate child processes of the Target_Adapter under the same Pinned_Environment, and IF the two target Observations differ in any field, THEN THE Toolkit SHALL report a Nondeterminism_Signal that names the Case and the differing field, and THE Parity_Gate SHALL mark the port as failed.
8. IF any Pinned_Environment value is invalid (the instant is outside the format or range in criterion 1; a zone name or locale tag is missing from the list that either adapter of the Language_Pair declares it can apply; the seed is outside 0 to 4,294,967,295; more than 5 zones, more than 5 locales or more than 50 environment variables are listed; or a declared environment variable value is flagged by the Secret_Scan rules), THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before any recording and before any LLM call, and SHALL print the field name and the rejected value, except that a value flagged as a secret is not printed.
9. WHEN an adapter starts the child process for a Case, THE adapter SHALL pass to it only the user-declared variables of the Pinned_Environment and the toolchain variables listed in the adapter's registry entry, so that no other variable of the parent process reaches the child, including LLM provider keys and SIE keys.

### Requirement 7: Property and differential fuzzing for numeric and edge cases

**Priority:** P0

**User Story:** As a developer porting calculations, I want edge inputs and random inputs sent through both the original and the port, so that rounding, overflow and division differences are found before release.

#### Acceptance Criteria

1. WHEN the Fuzzer runs for a Unit, THE Fuzzer SHALL generate each Generated_Input from the Unit_Signature and a seed so that every argument has the Canonical_Value type the Unit_Signature declares for its parameter, and SHALL deliver the identical Canonical_Values of each Case to the Source_Adapter and the Target_Adapter.
2. THE Edge_Set SHALL include, for integers, the values 0, 1, -1, -2147483648, 2147483647, -9223372036854775808, 9223372036854775807, 9007199254740991 (2^53 - 1), 9007199254740992 (2^53) and 9007199254740993 (2^53 + 1), and WHERE a Unit_Signature has two or more integer parameters, the Edge_Set SHALL also include the tuples (-5, 3), (5, -3), (-5, -3) and (5, 0), applied to the first two integer parameters.
3. THE Edge_Set SHALL include, for floats, the values 0, -0, NaN, +Infinity, -Infinity, 5e-324 (the smallest subnormal), 1.7976931348623157e308 (the largest finite value), 0.1, 0.5, 1.5, 2.5, -0.5, 2.675 and 1e21.
4. THE Edge_Set SHALL include, for strings: the empty string; a single space (U+0020); the combining mark sequence "Việt" in decomposed form ("e" followed by U+0323 and U+0302); the emoji U+1F600; the right-to-left Hebrew string "שלום"; and a string of 10,000 code points, each "a" (U+0061).
5. THE Edge_Set SHALL include, for date-time instants: 0 ms (the Unix epoch, UTC); 2024-02-29T00:00:00Z; -1 ms (1969-12-31T23:59:59.999Z); 2026-03-08T07:00:00Z and 2026-11-01T06:00:00Z with zone `America/New_York`; 2026-03-29T01:00:00Z and 2026-10-25T01:00:00Z with zone `Europe/Berlin`; and 253402300800000 ms (10000-01-01T00:00:00Z).
6. WHEN the Fuzzer runs with a case budget of N, where N is an integer from 0 to 100,000 and defaults to 200 when the user sets none, THE Fuzzer SHALL run one Case per Edge_Set value for each parameter whose Canonical_Value type has Edge_Set values (with the other parameters generated from the seed), every applicable integer tuple from criterion 2, and N random Cases; THE Parity_Report SHALL state the seed, the Edge_Set Case count and the random Case count; and parameters of types with no Edge_Set values (boolean, null, undefined, bytes, list, map, set, decimal) SHALL receive random values only.
7. WHEN the Fuzzer finds a Divergence, THE Fuzzer SHALL shrink the diverging Case for at most 1,000 shrink steps or 60 seconds, whichever ends first, where each accepted step moves integers and floats closer to 0 or shortens strings, bytes, lists, maps and sets and still diverges on the same compared field; THE Recorder SHALL then record the shrunk Case's source Observation into the Unit's Trace_File as a Generated_Input and recompute the Trace_File digest; and THE Parity_Report SHALL list both the original and the shrunk Case.
8. IF a Generated_Input or an Edge_Set value cannot be represented in the target type given by the Type_Map, THEN THE Fuzzer SHALL record the Case as "unrepresentable" without sending it to the Target_Adapter, SHALL count the Case as a Divergence, and SHALL name the input value and the target type in the Parity_Report.
9. WHEN the Fuzzer runs twice with the same seed, Unit_Signature and case budget, THE Fuzzer SHALL generate the same Cases with the same Canonical_Values in the same order, on the same machine and across machines.
10. IF the case budget is not an integer from 0 to 100,000, or the seed is not an integer from 0 to 4294967295, THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before any adapter runs a Case, SHALL print the rejected value and the allowed range, and SHALL write no Trace_File.

### Requirement 8: Numeric comparison policy

**Priority:** P0

**User Story:** As a developer porting financial or scientific code, I want numbers compared exactly unless I declare otherwise, so that a rounding change cannot pass silently.

#### Acceptance Criteria

1. THE Differ SHALL compare every number in an Observation, including numbers nested at any depth inside lists, maps and sets and numbers in the post-call state of mutable arguments, in the Canonical_Value type the Observation carries: integers by exact value, decimals by the rule in criterion 2, and floats by exact IEEE-754 binary64 value, so that the float 0.30000000000000004 differs from the float 0.3.
2. THE Differ SHALL compare two decimals by exact digit string after removing trailing fractional zeros and any decimal point left with no digits after it, and SHALL keep the sign, so that "1.50" equals "1.5", "2.0" equals "2", "1.5" differs from "1.50001", and "-0" differs from "0".
3. IF the source and target Observations hold numbers of different Canonical_Value types at the same position (for example integer 1 and float 1.0, or decimal "2.5" and float 2.5), THEN THE Differ SHALL report a Divergence of kind "type" that names both Canonical_Value types.
4. WHILE no float tolerance is declared for a Unit, THE Differ SHALL treat NaN as equal to NaN, +Infinity as equal only to +Infinity, -Infinity as equal only to -Infinity, and -0 and +0 as different values.
5. WHERE a Unit has a declared float tolerance in the run configuration, THE Differ SHALL count two finite floats of that Unit as equal when |source − target| ≤ t for an absolute tolerance t, or when |source − target| ≤ t × max(|source|, |target|) for a relative tolerance t, SHALL keep the NaN and infinity rules of criterion 4, SHALL count -0 and +0 as equal, and SHALL keep integer and decimal comparison exact.
6. THE Parity_Report SHALL state for each Unit the numeric policy used, either "exact" or the tolerance kind (absolute or relative), the tolerance value and the user-written reason next to the verdict, and THE Audit_Log entry for that Unit's verdict SHALL record the same policy text.
7. IF a declared float tolerance has a missing reason, a reason that is empty after trimming whitespace or longer than 500 characters, a value that is not a finite number greater than 0, a relative value greater than 1, both an absolute and a relative value for the same Unit, or a Unit identifier that matches no Unit in the run, THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before recording and before any LLM call, SHALL print the Unit identifier and the rule that failed, and SHALL write no Trace_File.
8. IF a source integer in an Observation lies outside the range of the target integer type that the Type_Map gives for that position (for example outside -2^63 to 2^63 - 1 for Go `int64`, or outside -(2^53 - 1) to 2^53 - 1 for a TypeScript `number`), THEN THE Differ SHALL report a Divergence of kind "overflow" that names the source value and the target type, unless the target Observation equals the source value exactly.
9. WHEN the Differ reports a Divergence on a number, THE Parity_Report SHALL print the source number and the target number in Trace_Codec text form, so that two floats that differ only in the last binary digit print as different text and -0 prints as -0.

### Requirement 9: Error semantics mapping

**Priority:** P0

**User Story:** As a developer, I want thrown errors compared by meaning across languages, so that a port that swallows an error or throws a different kind is caught.

#### Acceptance Criteria

1. THE Error_Map of each Adapter_Pair SHALL map each source error kind, identified by its exact type name (for example Python `ValueError`, JavaScript `RangeError` or `TypeError`, a rejected promise), to exactly one target error kind (for example a Go returned `error` with a named sentinel, a Go panic, a TypeScript class), SHALL allow two or more source error kinds to map to the same target error kind, and SHALL contain the entry `timeout` to `timeout` for the timeout Observations of Requirement 2.
2. WHEN the source Observation is a throw and the target Observation is a return, or the source Observation is a return and the target Observation is a throw, THE Differ SHALL report a Divergence of kind "outcome" that names both outcome kinds.
3. WHEN both Observations are throws, THE Differ SHALL compare the target error kind that the Error_Map gives for the source error kind with the error kind observed in the target, and SHALL report a Divergence of kind "error kind" if the two kind names are not identical.
4. WHERE the run configuration sets message matching for a Unit, WHEN both Observations are throws with identical mapped error kinds, THE Differ SHALL compare the source and target error messages as exact sequences of Unicode code points, with no trimming and no case folding, and SHALL report a Divergence of kind "error message" if they differ; WHERE message matching is not set for a Unit, THE Differ SHALL record both messages in the Trace_File and the Parity_Report and SHALL not compare them.
5. IF a source error kind has no entry in the Error_Map, matched by exact type name, THEN THE Differ SHALL report a Divergence of kind "unmapped error" that names the source error kind, and THE Parity_Gate SHALL count it toward the Divergences that fail the port.
6. WHEN the Differ compares one Case, THE Differ SHALL report at most one Divergence for that Case, choosing the first kind that applies in this order: "outcome", "unmapped error", "error kind", "error message".
7. WHEN the Differ reports a Divergence of kind "outcome", "unmapped error", "error kind" or "error message", THE Parity_Report SHALL list for that Case the source error kind, the target error kind expected from the Error_Map (or "none" if unmapped), the observed target outcome kind and error kind, and both error messages.

### Requirement 10: Parity gate inside the existing guard, audit, refuse and evidence chain

**Priority:** P0

**User Story:** As a judge or reviewer, I want the parity gate to sit inside the same guard, audit chain and refuse path the project already proves, so that the new engine keeps the old safety record.

#### Acceptance Criteria

1. THE Parity_Gate SHALL give the verdict "parity" to a port only when all four checks hold: the target build command exits with code 0, the Stub_Gate finds zero placeholder markers in the ported files, at least 1 Case was replayed, and the Differ reports zero Divergences over every Trace_File Case and every Fuzzer Case (unrepresentable Cases count as Divergences, as in Requirement 7); in every other situation THE Parity_Gate SHALL give the verdict "failed" and name the first failing check, which is one of "build", "stub", "no cases" or "divergence".
2. WHEN the Parity_Gate decides a verdict, THE Toolkit SHALL append one entry to the run's Audit_Log hash chain with the Unit identifier, the verdict, the Case counts by origin, the Divergence count and the Trace_File digest, and the existing Audit_Log chain verification SHALL report the chain as intact after the append.
3. WHEN the Recorder, Replayer, Fuzzer, MCP_Server or Toolkit_CLI is about to perform a file write, child-process command, git action or network call, THE Guard SHALL check the action against the Legacy_CLI Guard rules before it runs and SHALL record the action, the rule id and the outcome (allowed, gated or denied) in the Audit_Log; under those rules a write outside the sandbox output directory, any `git push`, a git commit or checkout on the source checkout, a read of a key or credentials file, and a network call to any host other than the SIE and LLM endpoints are denied, and a write without `--approve` outside dry-run is gated.
4. IF a Unit has one or more Nondeterminism_Signals, THEN THE Toolkit SHALL send the Unit to the Refuse_Path before any LLM call for that Unit, record each signal with its kind and the file and line where it was detected in the Audit_Log, record zero LLM tokens for that Unit in the Cost_Ledger, write zero files for that Unit outside the run's sandbox output directory and no Patch_Artifact, and list the Unit as "refused" with its signals in the Parity_Report.
5. WHEN a port receives the Parity_Gate verdict "parity", THE Toolkit SHALL write exactly one Patch_Artifact for that Unit whose pull-request body includes the Parity_Report summary (Case counts by origin, the Fuzzer seed, the Divergence count of 0 and the verdict "parity"), the Trace_File digest, and, where Requirement 8 criterion 5 applies, the declared float tolerance and its reason.
6. THE Stub_Gate SHALL apply its existing placeholder markers to every target language of the P0 Language_Pairs, and SHALL also flag a Python function whose only body statement is `pass`, a Python `raise NotImplementedError`, and a JavaScript or TypeScript `throw new Error("not implemented")`; IF any of these markers is found, THEN THE Parity_Gate SHALL give the verdict "failed" with check "stub", naming the file and the 1-based line number, whatever the Divergence count.
7. WHEN a run ends, THE Cost_Ledger SHALL record, for the run and for each Unit in it, the LLM input tokens and output tokens per model, the count of SIE calls per capability (retrieve, rerank, classify, extract, guard check), the estimated cost in USD of each entry and the run total, and a run with no LLM or SIE calls SHALL record zeros and not leave the entries empty.
8. WHERE an SIE key is configured, THE Toolkit SHALL add SIE_Context to every porting prompt and SHALL record each SIE call with its capability and outcome in the Audit_Log.
9. IF the Guard denies an action, or gates a write and the run lacks the approval that the Legacy_CLI requires through `--approve`, THEN THE Toolkit SHALL not perform the action, leave every file outside the sandbox output directory unchanged, and return an error naming the blocked action and the Guard rule id, which THE Toolkit_CLI SHALL show on its output and THE MCP_Server SHALL return as the tool result.
10. WHERE no SIE key is configured, THE Toolkit SHALL run with local context only, make zero SIE calls, label the run "no SIE" in the Parity_Report, the Cost_Ledger and the Audit_Log, and not fail the run because the SIE key is missing.

### Requirement 11: Four verified Language_Pairs end to end

**Priority:** P0

**User Story:** As a developer evaluating the Toolkit, I want several real language pairs proven end to end, so that I can trust the Toolkit beyond TypeScript to Go.

#### Acceptance Criteria

1. THE Toolkit SHALL ship Adapter_Pairs for TypeScript to Go, Python to Go, JavaScript to TypeScript and Python to TypeScript, each with a Source_Adapter, a Target_Adapter, a Type_Map and an Error_Map, and each selectable by Language_Pair name in the Toolkit_CLI.
2. WHEN the Toolkit_CLI records the date-fns `isValid` Unit and replays the existing Go `isValid` port through the TypeScript to Go Adapter_Pair, with every Real_Input from the date-fns `isValid` tests, every applicable Edge_Set value and a Fuzzer case budget of at least 100, THE Parity_Gate SHALL return verdict "parity", and THE Evidence_Directory SHALL contain the resulting Trace_File and Parity_Report with their Case counts by origin.
3. THE Evidence_Directory SHALL contain, for each P0 Language_Pair, at least three distinct Units that reached a Parity_Gate verdict, each from a public repository identified by its URL, a full 40-character commit SHA and its licence name, each with a Trace_File, a Parity_Report, an Audit_Log, a Cost_Ledger entry and the port, where each port is produced by a live LLM run that the Audit_Log records with its model name and contains zero hand edits.
4. THE Toolkit test suite SHALL include, for each P0 Language_Pair, one offline test that runs inside `npm run checks` with no network access and no LLM or SIE key, records a fixture Unit, replays a correct port and gets verdict "parity", then replays a port that differs from the correct port by one changed arithmetic operator or numeric constant and gets verdict "failed" with a Parity_Report that names at least one diverging Case.
5. IF a Language_Pair has fewer than three Units at verdict "parity" in the Evidence_Directory at the Merge_Gate commit, THEN THE README, the Homepage and the Docs_Site SHALL label that pair "experimental" and SHALL show, from the Evidence_Index, its counts of Units attempted, Units at verdict "parity", Units at verdict "failed" and Units refused through the Refuse_Path.
6. THE Docs_Site Language_Pairs page SHALL list, for each shipped Language_Pair, the exact toolchain version strings used in its evidence runs, its full Type_Map, its full Error_Map, its known gaps (each Canonical_Value type its Type_Map does not support and each failed or refused Unit with the reason, or the word "none"), and evidence links that each resolve to a committed file in the Evidence_Directory.
7. IF a toolchain that an offline Language_Pair test needs cannot be found, THEN that test SHALL fail with a message that names the missing toolchain, and SHALL NOT be skipped or reported as passing.
8. IF a Language_Pair is cut under the Deadline cut order, THEN THE README roadmap SHALL list that pair as deferred, and THE Homepage and the Docs_Site SHALL NOT list that pair as shipped or "experimental".

### Requirement 12: Additional Language_Pairs

**Priority:** P1

**User Story:** As a developer, I want more pairs such as Python to Rust and Python to C#, so that the Toolkit covers performance-driven rewrites.

#### Acceptance Criteria

1. WHERE the Owner has approved a rustup install in writing, WHEN every P0 requirement is verified on the Pivot_Branch, THE Toolkit SHALL add a Python to Rust Adapter_Pair whose Target_Adapter checks `rustc` and `cargo` through the toolchain version query of Requirement 2 criterion 3, stores rustup as its install hint for Requirement 2 criterion 4, and meets Requirement 11 criteria 3, 4 and 6.
2. WHEN every P0 requirement is verified on the Pivot_Branch, THE Toolkit SHALL add a Python to C# Adapter_Pair whose Target_Adapter runs on the installed .NET SDK 8.0.100, records that SDK version in the Audit_Log under Requirement 2 criterion 3, and meets Requirement 11 criteria 3, 4 and 6.
3. WHEN a new Language_Pair is added, THE Catalog_Generator SHALL render that pair's Skills, Subagents and Docs_Site Skills and agents page entries, with zero Skill_Template files changed in the diff that adds the pair, and THE Catalog check of Requirement 17 criterion 5 SHALL exit with code 0 on that diff.
4. THE Stub_Gate SHALL apply placeholder markers to each target language added under this requirement, including Rust `todo!()` and `unimplemented!()` and C# `throw new NotImplementedException()`, and THE Parity_Gate SHALL fail any port in that language that contains one of these markers.
5. IF a Language_Pair of this requirement has no Adapter_Pair that passes Requirement 11 criterion 4 at the Merge_Gate, THEN THE README roadmap SHALL list that pair as deferred with its reason (no rustup approval, P0 requirements not yet verified, or failing offline test), and THE Homepage and the Docs_Site SHALL list that pair neither as supported nor as "experimental".
6. IF the toolchain version query of a Target_Adapter added under this requirement fails when the Toolkit test suite runs, THEN THE test suite SHALL report that pair's offline test as skipped with the missing toolchain name, SHALL keep `npm run checks` at exit code 0, and SHALL run the offline test whenever the version query succeeds.

### Workstream C: Agent integration

### Requirement 13: MCP server

**Priority:** P0

**User Story:** As a developer using any MCP client, I want the parity tools exposed over MCP, so that my coding agent can record, replay and gate while it ports.

#### Acceptance Criteria

1. WHEN an MCP client starts the MCP_Server, THE MCP_Server SHALL communicate over stdio only, SHALL write nothing to stdout except MCP protocol messages (diagnostics go to stderr), and SHALL answer the tools list request with exactly these nine tools: `list_pairs`, `plan`, `record`, `replay`, `fuzz`, `gate`, `parity_report`, `audit_verify` and `evidence_check`.
2. THE MCP_Server SHALL publish, for each of the nine tools, a JSON input schema that names every field, its type and whether the field is required.
3. WHEN an MCP tool call proposes a write, command, git or network action, THE MCP_Server SHALL pass the action to the Guard before running it, SHALL run the action only on a Guard decision of "allowed", and on a decision of "needs-approval" or "denied" SHALL return the result "approval required" or "denied" with the Guard rule id, write no file and run no command for that action.
4. WHEN the MCP_Server finishes handling a tool call, including a call that failed validation, was denied or returned an error, THE MCP_Server SHALL append, before sending the response, one entry to the session Audit_Log (one Audit_Log per MCP_Server process) holding the tool name, the Guard decision and rule id of each proposed action, and the result status, so that `audit_verify` over that Audit_Log reports an unbroken hash chain.
5. IF an MCP tool call asks to read `.env`, `.env.local`, any other path the Guard marks as secret, or a path that resolves to one of these through `..` segments, an absolute path or a different letter case, THEN THE MCP_Server SHALL deny the call under the Guard's secret-file rule id and SHALL return no part of the file content.
6. THE Toolkit test suite SHALL record a transcript of every request and response in an MCP session that includes a denied `.env` read and runs with a planted test key value in the MCP_Server environment, and Secret_Scan over that transcript and the session Audit_Log SHALL report zero findings.
7. THE Toolkit test suite SHALL include an MCP client test that starts the MCP_Server over stdio with Guard approval, receives the nine tool names from the tools list, records a fixture Unit of a P0 Language_Pair, replays a port of that Unit with one planted divergence, and receives verdict "failed" with a Divergence count of 1 or more; the test SHALL run with no network access and no LLM key and SHALL finish within 120 seconds.
8. IF a tool call fails schema validation, or names a Language_Pair, Unit, Trace_File or toolchain that the Toolkit cannot find, THEN THE MCP_Server SHALL return a structured error naming each invalid field or missing item, SHALL run no Parity_Engine stage, SHALL write no file, and SHALL keep answering later calls in the same session.
9. THE MCP_Server SHALL accept write approval only from the Guard approval option (`--approve`) set when the MCP_Server process starts, and SHALL treat any approval field inside tool-call arguments as no approval.
10. WHEN a `replay`, `fuzz` or `gate` call completes, THE MCP_Server SHALL return the Divergence count, the verdict and the Parity_Report path, and these SHALL match the Parity_Report written for that run.

### Requirement 14: Claude Code plugin

**Priority:** P0

**User Story:** As a Claude Code user, I want to install one plugin that brings the skills, subagents and MCP server, so that porting with parity works inside my normal session.

#### Acceptance Criteria

1. THE Claude_Code_Plugin SHALL contain `.claude-plugin/plugin.json` whose plugin name is the name chosen in Requirement 23, a `skills/` directory with one `skills/<name>/SKILL.md` for every Catalog Skill, an `agents/` directory with one `agents/<name>.md` for every Catalog Subagent, and one MCP server entry that starts the MCP_Server over stdio.
2. THE Claude_Code_Plugin `skills/` and `agents/` files SHALL be byte-identical to the Catalog_Generator output for Claude Code, and their counts SHALL equal the Skill and Subagent counts the Catalog_Generator reports under Requirement 17 criterion 3.
3. THE Claude_Code_Plugin MCP server entry SHALL contain no key value and no absolute path specific to this machine, and Secret_Scan over the Claude_Code_Plugin directory SHALL report zero findings.
4. WHEN `claude plugin validate .` runs in the Claude_Code_Plugin directory, THE validation SHALL exit with code 0 and report zero errors, and Kiro SHALL record the command, the Claude Code version, the exit code and the full output, including any warnings, in the Evidence_Directory.
5. THE Claude_Code_Plugin SHALL include a `port` Skill, invoked as `/<plugin>:port`, that runs the steps plan, record, port, replay, fuzz and gate in that order through the MCP_Server tools and takes the gate verdict only from the MCP `gate` tool result, never from the Coding_Agent's own judgment.
6. IF any step of the `port` Skill returns the Refuse_Path, an error, or a Parity_Gate verdict other than "parity" (including "failed" and "trace tampered"), THEN THE `port` Skill SHALL run no later step, SHALL write no Patch_Artifact, and SHALL report the failed step, its verdict and the Parity_Report path to the user.
7. THE Claude_Code_Plugin SHALL place every always-on rule in a Skill or a hook and SHALL contain no `CLAUDE.md` at the plugin root.
8. THE Docs_Site Install page SHALL give the exact install commands for the Claude_Code_Plugin, and Kiro SHALL have run those commands once on this machine before the Merge_Gate and recorded in the Evidence_Directory the date, the Claude Code version, each command with its exit code, and output showing that the `port` Skill and all nine MCP_Server tools from Requirement 13 criterion 1 are listed in a Claude Code session.
9. IF any install command recorded under criterion 8 exits with a non-zero code, THEN THE Docs_Site Install page SHALL be corrected and the commands re-run until all exit with code 0 before the Merge_Gate, and the failed run SHALL stay in the Evidence_Directory.

### Requirement 15: Codex plugin and AGENTS.md

**Priority:** P0

**User Story:** As a Codex user, I want a Codex plugin and an AGENTS.md block, so that Codex follows the parity workflow in my repository.

#### Acceptance Criteria

1. THE Codex_Plugin SHALL contain `.codex-plugin/plugin.json` that parses as JSON, has a `skills` value of `./skills/` and an `mcpServers` value of `./.mcp.json`, and names only paths that resolve to an existing file or directory inside the Codex_Plugin directory.
2. THE Codex_Plugin SHALL include an `AGENTS.md` template block, delimited by one start marker line and one end marker line, that states the parity rule (a port lands only at Parity_Gate verdict "parity"), lists the Toolkit_CLI commands `plan`, `record`, `port`, `replay`, `fuzz` and `gate` in that order with one example invocation each, and states that the Coding_Agent stops and reports the Parity_Report when `gate` exits with any code other than 0.
3. THE Codex_Plugin `skills/` directory SHALL contain exactly the same set of Skill names as the Claude_Code_Plugin `skills/` directory, each rendered by the Catalog_Generator from the same Skill_Template, and each pair of same-named `SKILL.md` files SHALL differ only in the lines that give the agent-specific invocation (`$` mention for Codex, `/<plugin>:<name>` for Claude Code).
4. THE Docs_Site Install page SHALL give the exact Codex install steps for both the plugin install and the repo-local `.agents/skills/` option, and Kiro SHALL have run each set of steps once on this machine before the Merge_Gate and recorded in the Evidence_Directory the date, the `codex` version, each command with its exit code and output, and Codex output that lists at least one Catalog Skill and the MCP_Server tools, with the recorded file passing Secret_Scan.
5. THE Codex_Plugin `.mcp.json` SHALL define one server entry that starts the MCP_Server over stdio, SHALL name any required key by its environment variable name only and contain no key value as checked by Secret_Scan, and THE Toolkit test suite SHALL include an offline test that starts the MCP_Server from that entry and receives the nine tools of Requirement 13 criterion 1 within 10 seconds.
6. IF a Skill name exists in only one of the Codex_Plugin and the Claude_Code_Plugin, or a same-named `SKILL.md` pair differs outside the invocation lines, THEN THE Catalog check of Requirement 17 criterion 5 SHALL fail and SHALL name each mismatched Skill.
7. IF any Codex install step in criterion 4 exits with a non-zero code or Codex does not list the Catalog Skills and the MCP_Server tools, THEN Kiro SHALL record the failing command and its output in the Evidence_Directory, THE Docs_Site Install page SHALL mark that Codex install option "not verified", and THE README, the Homepage and the Docs_Site SHALL not describe that option as working.

### Requirement 16: Cursor plugin

**Priority:** P0

**User Story:** As a Cursor user, I want rules, skills and an MCP config for Cursor, so that Cursor's agent follows the same parity workflow.

#### Acceptance Criteria

1. THE Cursor_Plugin SHALL contain at its root a `rules/` directory with at least one `.mdc` rule that is marked always-apply in its front matter, has a non-empty description, and states the parity rule (a port lands only at Parity_Gate verdict "parity") together with the Toolkit_CLI commands that run record, replay, fuzz and gate; a `skills/` directory with the Catalog Skills; an `agents/` directory with the Catalog Subagents; and an `mcp.json` that parses as JSON and defines exactly one server entry that starts the MCP_Server over stdio.
2. THE Docs_Site Install page SHALL give a `.cursor/mcp.json` project snippet and a `~/.cursor/mcp.json` global snippet that each parse as JSON, each start the MCP_Server over stdio with the same command and arguments as the Cursor_Plugin `mcp.json`, and each name any required key only by its environment variable name, with no key value; WHEN Secret_Scan runs over the Cursor_Plugin and the Docs_Site Install page, THE Secret_Scan SHALL report zero findings.
3. WHEN Kiro runs the `cursor-agent` MCP tool listing on this machine with the project `.cursor/mcp.json` from criterion 2, THE listing SHALL complete within 60 seconds and SHALL name all nine MCP_Server tools of Requirement 13 criterion 1, and Kiro SHALL record in the Evidence_Directory the exact command, the `cursor-agent` version, the date and the listing output after redaction.
4. THE Cursor_Plugin `skills/` and `agents/` directories SHALL hold Skills and Subagents rendered by the Catalog_Generator from the same Skill_Templates as the Claude_Code_Plugin, with the same Skill names, the same Subagent names and the same counts as the Claude_Code_Plugin.
5. THE Toolkit test suite SHALL include an offline Cursor_Plugin check that fails if the Cursor_Plugin `mcp.json` or either Docs_Site Install page snippet does not parse as JSON, if no `.mdc` rule is marked always-apply and states the parity rule, if any `.mdc` rule lacks a description, or if the Cursor_Plugin Skill or Subagent names differ from those of the Claude_Code_Plugin.
6. IF the check in criterion 3 names fewer than nine MCP_Server tools, does not complete within 60 seconds, or the MCP_Server fails to start, THEN THE README and the Docs_Site Install page SHALL mark Cursor support as "unverified", record the failed check in the Evidence_Directory, and make no claim that the Cursor_Plugin works with `cursor-agent`.

### Requirement 17: Generated skill and subagent catalog

**Priority:** P0

**User Story:** As a developer, I want dozens of ready skills and subagents for my pair and task, so that I do not write the parity workflow prompts myself.

#### Acceptance Criteria

1. WHEN the Catalog_Generator runs, THE Catalog_Generator SHALL render from the Skill_Templates exactly one Skill for each combination of a P0 Language_Pair and one of these 9 task kinds: plan a module, record behavior, port one unit, replay and fix divergences, fuzz numeric edges, pin clock and locale, map errors, review a port, and write the Patch_Artifact (36 Skills for 4 P0 Language_Pairs), and each Skill description SHALL name the source language, the target language and the task kind.
2. WHEN the Catalog_Generator runs, THE Catalog_Generator SHALL render exactly one Subagent for each of these 6 roles: planner, recorder, porter, parity reviewer, numeric auditor and safety reviewer, each with a name, a description and instructions.
3. THE Catalog SHALL contain at least 24 Skills and at least 6 Subagents; THE README, the Homepage and the Docs_Site SHALL each print the Skill count and the Subagent count from the latest Catalog_Generator output and no other Skill or Subagent count; and THE Catalog check SHALL fail if any printed count differs from the Catalog_Generator output.
4. WHEN the Catalog_Generator runs twice on the same Skill_Templates and Language_Pairs, THE Catalog_Generator SHALL produce the same file list with byte-identical contents, and every generated file SHALL use LF line endings and SHALL contain no generation timestamp, absolute path, user name or machine name.
5. WHEN the Catalog check runs, THE Catalog check SHALL exit with a non-zero code and print the path of each offending file if a committed Catalog file or the committed Docs_Site Skills and agents page differs from a fresh Catalog_Generator run, if a generated file is missing from the commit, or if a committed file in the Catalog directories is not produced by the Catalog_Generator; otherwise THE Catalog check SHALL exit with code 0.
6. THE Catalog_Generator SHALL render the Docs_Site Skills and agents page from the same source as the Catalog, listing every Skill and every Subagent exactly once with its name, its description, its Language_Pair (or "all pairs" for a Subagent), and its invocation for Claude Code (`/<plugin>:<name>` for a Skill, `<plugin>:<name>` for a Subagent), Codex (`$<name>`) and Cursor, with the number of page entries equal to the Catalog counts.
7. WHERE a Skill instructs the Coding_Agent to create, edit or delete any file other than a Trace_File, a Parity_Report or an Audit_Log entry, THE Skill SHALL instruct the Coding_Agent to run the Parity_Gate (the Toolkit_CLI `gate` command or the MCP_Server `gate` tool) after its last file change and to report the task done only at verdict "parity", otherwise reporting each Divergence; THE Catalog check SHALL fail for any such Skill that lacks this instruction.
8. IF any Skill or Subagent lacks a name or a description, has a name that is not 1 to 64 characters of lowercase letters, digits and hyphens, or has a description outside 1 to 1024 characters, or IF two Skills or two Subagents share a name, THEN THE Catalog check SHALL exit with a non-zero code and print each offending name and the rule it breaks.
9. IF a Skill_Template references a parameter that has no value for a Language_Pair, or a Skill_Template fails to render, THEN THE Catalog_Generator SHALL exit with a non-zero code, print the Skill_Template file and the failing parameter, and leave every committed Catalog file and the Docs_Site Skills and agents page unchanged.
10. WHERE the Deadline cut order shrinks Requirement 17, THE Catalog_Generator SHALL still render at least 24 Skills and 6 Subagents and the same task kinds for every P0 Language_Pair, and THE README roadmap SHALL name each task kind from criterion 1 that is not rendered.

### Requirement 18: CLI harness

**Priority:** P0

**User Story:** As a developer without a plugin-capable agent, I want the same workflow as CLI commands, so that I can run parity checks in CI or by hand.

#### Acceptance Criteria

1. THE Toolkit_CLI SHALL provide, under the command name chosen in Requirement 23, the commands `init`, `pairs`, `plan`, `record`, `replay`, `fuzz`, `gate`, `port`, `bench`, `report` and `audit verify`, and the top-level `--help` output SHALL list all 11 commands.
2. WHEN the Toolkit_CLI `gate` command finishes, THE Toolkit_CLI SHALL print the Parity_Report verdict and the Parity_Report path on stdout, and SHALL exit with code 0 only at verdict "parity" and with code 1 at every other verdict, including "failed", "trace tampered" and a Refuse_Path refusal, so that CI can block a merge on it.
3. WHEN `init` runs in a repository that has no run configuration file, THE Toolkit_CLI SHALL write exactly one file, the run configuration file, holding the Pinned_Environment defaults of Requirement 6 criterion 2 (instant `2026-01-15T12:00:00.000Z`, zone `UTC`, locale `en-US`, seed `1`), and SHALL create, change or delete no other file unless `--approve` is passed.
4. WHEN any Toolkit_CLI command runs with `--help`, THE Toolkit_CLI SHALL exit with code 0 and print every flag that command accepts with a one-line description and at least one example invocation, and THE Toolkit test suite SHALL fail if a flag defined for a command is missing from that command's `--help` text.
5. THE `package.json` `bin` field SHALL map the Toolkit_CLI command name and the Legacy_CLI name `migration-agent` to built entry points; after the project build, running the Toolkit_CLI entry point (`twinport`) with `--help` SHALL exit with code 0, the `migration-agent` entry point SHALL return the same exit codes as at commit `9860492` for the same arguments (Requirement 1 criterion 7; its `--help` exited with code 1 at that commit), and `migration-agent` SHALL still provide its `plan`, `migrate`, `ab`, `demo` and `report` commands.
6. IF the Toolkit_CLI receives an unknown command, an unknown flag, a missing required argument or an input path that does not exist, THEN THE Toolkit_CLI SHALL exit with code 2 before any LLM call, print the reason and the command's usage line on stderr, and write no file.
7. IF `init` runs where a run configuration file already exists and `--approve` is not passed, THEN THE Toolkit_CLI SHALL leave the existing file byte-identical, print its path, and exit with a non-zero code.
8. WHEN `init`, `pairs`, `record`, `replay`, `fuzz`, `gate`, `report` or `audit verify` runs, THE Toolkit_CLI SHALL make zero LLM calls and SHALL complete with no LLM key set in the environment.

### Workstream D: Benchmark

### Requirement 19: Benchmark task set

**Priority:** P0

**User Story:** As a judge, I want a fixed set of real porting tasks, so that before and after numbers come from code someone else wrote.

#### Acceptance Criteria

1. THE Task_Set SHALL contain between 20 and 40 Benchmark_Tasks in total, and at least 5 Benchmark_Tasks for each P0 Language_Pair that Requirement 11 ships at the Merge_Gate (four pairs, or three pairs after the Deadline cut order drops Python to TypeScript), and each Benchmark_Task SHALL name exactly one Language_Pair whose source language is the language of its Unit.
2. THE Task_Set SHALL record for each Benchmark_Task a task id unique within the Task_Set, the HTTPS URL of a public repository that can be cloned without credentials, the full 40-character commit SHA, the source file, the symbol name, and the SPDX identifier of a licence on the OSI-approved list that matches the repository's licence file at that commit, and no two Benchmark_Tasks SHALL share the same repository, commit, file and symbol.
3. THE Task_Set SHALL tag, for each P0 Language_Pair, at least one Benchmark_Task with each of the tags "integer-division-or-remainder", "rounding", "date-time-or-locale" and "error-path", with the source line of the tagged operation recorded for each tag (one Benchmark_Task may carry more than one tag), and the Held_Out_Trace of every "error-path" task SHALL contain at least one Observation of outcome kind throw.
4. THE Benchmark_Harness SHALL store the Held_Out_Trace of every Benchmark_Task, with its seed and Real_Inputs, outside the working-tree snapshot given to either arm and outside every directory the Coding_Agent is granted read access to during a run, and SHALL use a Held_Out_Trace seed that differs from every seed the Toolkit_Arm's run configuration passes to the Fuzzer.
5. THE Task_Set file SHALL be committed with a commit time earlier than the start time of the first scored Benchmark_Harness run recorded under Requirement 20 criterion 4, and every Benchmark_Table SHALL state the SHA-256 digest of the Task_Set file used for its runs.
6. WHEN the Benchmark_Harness records the Held_Out_Trace of a Benchmark_Task, THE Benchmark_Harness SHALL include every Real_Input of that task (at least 1) and at least 50 Generated_Inputs that cover the Edge_Set of each argument type in the Unit_Signature, SHALL record the trace twice under the same Pinned_Environment, and SHALL accept the trace only when both recordings have the same SHA-256 digest and no Nondeterminism_Signal is reported.
7. IF a Benchmark_Task lacks a field required by criterion 2, has a commit that is not a full 40-character SHA, has a licence that is not on the OSI-approved list, has no Real_Input, or has a Held_Out_Trace that fails criterion 6, THEN THE Benchmark_Harness SHALL start no scored run, SHALL exit with a non-zero code, and SHALL print an error naming each failing task id and the check it failed.
8. IF the SHA-256 digest of the Task_Set file at the start of a scored run differs from the Task_Set digest stated in an existing Benchmark_Table, THEN THE Benchmark_Harness SHALL not add that run to that Benchmark_Table, SHALL report the digest mismatch, and SHALL write the run's results only to a Benchmark_Table that states the new digest.

### Requirement 20: Benchmark arms: plain agent against agent plus Toolkit

**Priority:** P0

**User Story:** As a judge, I want the same agent, model and tasks run with and without the Toolkit, so that any difference comes from the Toolkit.

Benchmark setup (Owner, 08/12/2026; details chosen by Kiro):

- Coding_Agent: Codex CLI (`codex`), already installed on this machine, run headless in both arms. Kiro keeps the same Codex CLI version for the whole Improvement_Loop and does not upgrade it while the loop runs.
- Model: the Owner accepts any model and suggests the one the Owner calls "6.2 sol". Kiro uses that model in both arms with reasoning effort "high", or "medium" if the Codex CLI does not offer "high" for it. On the first run, Kiro resolves the exact model id and reasoning effort setting from the local Codex CLI configuration and model list and writes both into the Owner approval record before any scored run starts.
- Cap: the Owner approved "Codex CLI, model per local config, subscription quota as the cap". Kiro sets the Run-count cap at 400 Coding_Agent runs, as a hard stop.
- Tasks: Benchmark_Tasks clone real public GitHub repositories at pinned commits (Requirement 19 criterion 2).

#### Acceptance Criteria

1. THE Benchmark_Harness SHALL run each Benchmark_Task in the Baseline_Arm and the Toolkit_Arm the same number of times N (at least 1), with the same Coding_Agent version string, model id, reasoning effort setting, task prompt text (byte-identical), token budget value, a wall-time limit of 1200 seconds and the same working-tree snapshot (the Benchmark_Task repository at its pinned commit, whose recorded tree digest SHALL be equal for both arms after the Plugin_Package and MCP_Server configuration files are excluded); WHERE the Coding_Agent offers no token-budget control, THE Benchmark_Harness SHALL record the token budget as "not enforced" for both arms.
2. WHEN a run is about to start, THE Benchmark_Harness SHALL record the list of Plugin_Packages, Skills and MCP servers that the Coding_Agent can load, at project level and at user level; for the Baseline_Arm that list SHALL contain no Toolkit component, and for the Toolkit_Arm that list SHALL equal the Baseline_Arm list plus the Toolkit's Plugin_Package and MCP_Server and nothing else.
3. WHEN the Coding_Agent process of either arm exits or is stopped, THE Benchmark_Harness SHALL score the final port by replaying the Held_Out_Trace through the Parity_Engine with the same scorer version for both arms and SHALL record the scorer version in the run record; a task counts as at parity for that run only when the port builds and the Held_Out_Trace shows zero Divergences, and IF the final port is missing or fails to build, THEN THE Benchmark_Harness SHALL score that run as not at parity.
4. THE Benchmark_Harness SHALL record per run the Coding_Agent name and version, the requested model id, the model name returned by the provider, the task id, the arm, the start and end time to the second (UTC), the exit status and a unique run id; IF the provider returns no model name, THEN THE Benchmark_Harness SHALL record "not reported", and IF the returned model name does not contain the requested model id, THEN THE Benchmark_Table SHALL flag that run as "model mismatch".
5. WHEN the first scored run is about to start, THE Benchmark_Harness SHALL require a committed Owner approval record that names the Coding_Agent, the model id, the reasoning effort setting, the Merge_Gate deadline and a spending cap that is either a total cost cap in USD greater than 0 or a subscription plan name with a Run-count cap greater than 0; IF the approval record is missing or does not match the configured Coding_Agent, model id and reasoning effort setting, THEN THE Benchmark_Harness SHALL start zero runs and exit with a non-zero status and an error indicating the missing approval; WHEN the Cost_Ledger total reaches the cost cap, or the number of Coding_Agent runs started reaches the Run-count cap, THE Benchmark_Harness SHALL start no new run, SHALL let any run already in progress finish, and SHALL record that run's tokens and estimated cost in the Cost_Ledger.
6. IF a run fails to start, crashes, exits with a non-zero status before producing a port, or reaches the 1200-second wall-time limit, THEN THE Benchmark_Harness SHALL stop the Coding_Agent process within 10 seconds, THE Benchmark_Table SHALL keep that run as "failed" with its reason and count the task as not at parity for that arm, and THE Benchmark_Harness SHALL keep the failed run record and SHALL NOT replace it with a rerun.
7. THE Benchmark_Harness SHALL alternate the arm order by Task_Set position: the Baseline_Arm runs first for tasks at even positions (0, 2, 4, …) and the Toolkit_Arm runs first for tasks at odd positions, and the two arms' counts of first runs SHALL differ by at most 1.
8. IF the pre-run check in criterion 2 finds a Toolkit component in the Baseline_Arm, or any difference between the arms other than the Toolkit's Plugin_Package and MCP_Server, THEN THE Benchmark_Harness SHALL NOT start that run, and SHALL record it as "failed" with the reason "arm configuration mismatch" and the differing entries.
9. IF the cost cap or the Run-count cap stops runs so that a Benchmark_Task has fewer completed or failed runs in one arm than in the other, THEN THE Benchmark_Table SHALL list that task as "unpaired" with its run counts, and SHALL leave the task out of the Parity_Rate and totals of both arms.
10. WHEN a run ends, THE Cost_Ledger SHALL record for that run the input tokens and output tokens the Coding_Agent reported and an estimated cost in USD computed from a per-token price table committed with the Owner approval record and labelled "estimated"; IF the Coding_Agent reports no token count, THEN THE Cost_Ledger SHALL record "not reported" for that value, as Requirement 21 criterion 3 requires.

### Requirement 21: Benchmark metrics and table

**Priority:** P0

**User Story:** As a team lead, I want parity, compile, test, divergence, token and cost numbers per arm, so that I can judge what the Toolkit buys and what it costs.

#### Acceptance Criteria

1. THE Benchmark_Table SHALL report one row per arm and per Language_Pair with these columns, each computed over all runs of that arm and Language_Pair with each run of a Benchmark_Task counted once: N as the number of runs; Parity_Rate as "count/N (fraction)" with the fraction rounded to 2 decimal places; compile rate as "count/N (fraction)", where count is the number of runs whose final port passes the Target_Adapter build; tests passed over tests total, summed over runs, of the source project's tests ported to the target and run against the final port; Divergences_Caught as a sum over runs, printed as "not applicable" in Baseline_Arm rows; Escaped_Divergences as a sum over runs; input tokens and output tokens as integer sums; cost as a sum from the Cost_Ledger in US dollars with 4 decimal places; and wall time as the sum over runs of end time minus start time in whole seconds.
2. THE Benchmark_Table SHALL be generated by a script from committed evidence files only, every printed number SHALL have an Evidence_Index entry, and WHEN the script runs twice on the same evidence files, it SHALL produce byte-identical output.
3. IF a provider omits a token count or cost for a run, THEN THE Benchmark_Table SHALL print "not reported" for that run's value, SHALL leave the value out of every sum, and SHALL state next to each affected sum how many of the N runs were left out; IF all N runs omit the value, THEN THE Benchmark_Table SHALL print "not reported" as the sum.
4. THE Benchmark_Table SHALL show every column of criterion 1 for both arms in every row, including columns where the Toolkit_Arm result is lower than the Baseline_Arm result, and SHALL drop no row or column because of its values.
5. THE Benchmark_Table SHALL state in its caption the Task_Set SHA-256 digest, the Coding_Agent name and version, the model name returned by the provider, and the run dates as the first run start date and the last run end date in ISO 8601 (YYYY-MM-DD, UTC).
6. IF any Benchmark_Task has fewer than 3 scored runs in either arm, THEN THE README and the Docs_Site Benchmark page SHALL label each per-task difference between arms with the words "single observation", and SHALL present only the per-arm totals rows as measured counts.
7. WHEN a run is kept as "failed" under Requirement 20 criterion 6, THE Benchmark_Table SHALL count that run in N, SHALL count it as not passing the build for compile rate and as 0 tests passed with the task's full tests total, and SHALL include its token counts and cost in the sums where the provider reported them.
8. THE Benchmark_Table SHALL include one totals row per arm whose counts are the sums of that arm's Language_Pair rows, with Parity_Rate and compile rate recomputed from those summed counts and not averaged across rows.
9. IF a number the script would print has no Evidence_Index entry or its evidence file is missing, THEN THE generating script SHALL exit with a non-zero code, SHALL name the metric, the arm, the Language_Pair and the run id, and SHALL leave the previously committed Benchmark_Table unchanged.

### Requirement 22: Claims and SOTA rule

**Priority:** P0

**User Story:** As the Owner, I want strong marketing that cannot be shown false, so that the project keeps its credibility with judges.

#### Acceptance Criteria

1. THE README, the Homepage, the Docs_Site, the Demo_Video and the Demo_GIF SHALL contain no Restricted_Claim, matched case-insensitively as a whole word or whole phrase in visible text, image alt text, page titles, meta descriptions, captions, subtitles and on-screen text, except where criterion 2, criterion 8 or criterion 10 allows it.
2. WHERE a committed Benchmark_Harness run with an Evidence_Index entry on a named public benchmark shows a result above every published result for the same benchmark and metric that the README lists with its source link and retrieval date, THE claim check SHALL accept a Restricted_Claim about that result in the README and the Homepage only if the benchmark name, the metric, the Toolkit's result, the highest compared published result and its source link appear in the same sentence as the claim or in the sentence directly after it.
3. THE Homepage SHALL show only benchmark metrics where the Toolkit_Arm result is equal to or better than the Baseline_Arm result, where better means higher for Parity_Rate, compile rate and tests passed over tests total, and lower for Escaped_Divergences, input tokens, output tokens, cost and wall time; each shown metric SHALL print both arm values, N and the number of Benchmark_Tasks, SHALL link to the full Benchmark_Table on the Docs_Site, and any shown Divergences_Caught value SHALL be labelled as a Toolkit_Arm-only count with its N.
4. IF no committed Benchmark_Harness run exists, or no benchmark metric has a Toolkit_Arm result equal to or better than the Baseline_Arm result, THEN THE Homepage SHALL show no benchmark number and SHALL show the capability statements of criterion 9 and the Catalog counts (number of Skills, number of Subagents and number of Language_Pairs) instead.
5. THE Homepage SHALL state, in its first section, the product promise as what the Parity_Gate enforces, in one sentence that names recorded and fuzzed Cases as its scope and contains no Restricted_Claim, for example "A port that changes one recorded or fuzzed answer does not land."
6. WHEN `npm run checks` or the Merge_Gate runs, THE claim check SHALL scan the README, every built Homepage and Docs_Site page, and the caption, subtitle and on-screen script text from which the Demo_Video and the Demo_GIF are rendered, for Restricted_Claims and Banned_Word_List words; it SHALL exit with a failing status that lists the file, the line, the matched text and the violated criterion for each match not allowed by criterion 2, criterion 8 or criterion 10, and SHALL print the number of files scanned and the number of accepted matches when it passes.
7. THE Homepage SHALL name no product listed in the README competitor section and SHALL name a Coding_Agent only as an integration target or as the Coding_Agent of a Benchmark_Table arm, and THE README SHALL keep the competitor section required by the earlier spec's Requirement 13, updated for the new positioning.
8. WHERE "100%" is a measured fraction printed in the same sentence or table cell as its count in numerator-over-denominator form (for example "20/20") and that count has an Evidence_Index entry, THE claim check SHALL accept it.
9. THE Homepage SHALL contain at least 3 capability statements, each a present-tense, active-voice sentence that names one check performed by the Parity_Gate, the Stub_Gate, the Guard or the Refuse_Path (for example "Every port is replayed against every recorded Case before it lands"), that contains none of the hedge words "may", "might", "aims to", "tries to" or "helps" and no Restricted_Claim, and that links to the Docs_Site section which documents that check and names the committed test that exercises it.
10. IF a Restricted_Claim match in the README or the Docs_Site is a reference to a third-party published result with its source link in the same sentence, or is a negated statement in the README's honesty or claims section, THEN THE claim check SHALL accept the match only when a committed claim allowlist entry names the file, the exact matched sentence and the reason, SHALL never accept an allowlist entry for the Homepage, and SHALL print the count of allowlisted matches.
11. IF the Homepage prints a count, fraction, percentage, cost, token count or duration that has no Evidence_Index entry, THEN THE claim check SHALL fail and list the file, the line and the number, excluding dates, version strings and numbers inside code samples.

### Requirement 38: Iterative improvement loop

**Priority:** P0, except criterion 14, which is P1

**User Story:** As the Owner, I want the Toolkit improved overnight against the benchmark and measured on tasks it was not tuned on, so that the Toolkit climbs the benchmark and the published numbers stay honest.

#### Acceptance Criteria

1. THE Improvement_Loop SHALL run Iterations one after another, and each Iteration SHALL perform these three steps in this order: a benchmark step that runs the Toolkit_Arm on every Benchmark_Task of the Dev_Split and the Test_Split at one Toolkit commit; an analysis step that reads the Dev_Split run records, Parity_Reports, Divergences and Held_Out_Traces and writes a findings file to the Evidence_Directory; and a change step that changes one or more of the Skills, Subagent prompts, adapters, Fuzzer, Edge_Set or Benchmark_Harness.
2. WHEN the change step changes the Toolkit, Kiro SHALL make the change only as one or more normal commits on the Pivot_Branch, each made after `npm run checks` exits with code 0 on the changed tree, with no amend, rebase, reset or force push, so that `git merge-base --is-ancestor <Iteration Toolkit commit> <Pivot_Branch head>` exits with code 0 for every Iteration.
3. WHEN an Iteration completes or stops, THE Improvement_Loop SHALL append one entry to the Iteration_Log with the Iteration number (starting at 1 and increasing by 1), the Toolkit commit SHA of its benchmark step, the Task_Set SHA-256 digest, the per-arm and per-split results in the columns of Requirement 21 criterion 1, the run id of every run started, a summary of the change made with the commit SHAs of the change step, the list of file paths given to the analysis and change steps, and a status of "completed" or "incomplete" with its reason.
4. THE Iteration_Log SHALL store in each entry the SHA-256 of the previous entry, so that Audit-chain verification reports the chain as intact, and every run id that the Benchmark_Harness started during the Improvement_Loop SHALL appear in exactly one Iteration_Log entry and SHALL keep its run record in the Evidence_Directory.
5. IF the evidence check finds a run id in the Cost_Ledger with no Iteration_Log entry, a run id in the Iteration_Log with no run record, a gap in the Iteration numbers, or a broken Iteration_Log chain, THEN THE evidence check SHALL fail and SHALL name each missing run id, Iteration number or 1-based line number.
6. THE Task_Set file SHALL assign each Benchmark_Task to exactly one of the Dev_Split and the Test_Split by a seeded random draw within each Language_Pair, with the seed recorded in the Task_Set file, the Test_Split holding between 40% and 50% of the Benchmark_Tasks and at least 2 Benchmark_Tasks of each P0 Language_Pair in each split, and the commit that adds this assignment SHALL have a commit time earlier than the start time of the first run of Iteration 1.
7. IF the Task_Set SHA-256 digest at the start of a benchmark step differs from the digest recorded for Iteration 1, THEN THE Improvement_Loop SHALL start no run of that Iteration, SHALL record the Iteration as "incomplete" with the reason "Task_Set changed", and SHALL stop.
8. THE Benchmark_Harness SHALL store Test_Split Held_Out_Traces, their seeds, and the per-task Divergences, Parity_Reports and final ports of Test_Split runs under a directory outside every path given to the analysis and change steps, and the list of paths recorded under criterion 3 SHALL contain no path under that directory.
9. IF a change-step commit adds to a Skill, Subagent prompt, adapter, Fuzzer, Edge_Set or Benchmark_Harness file a Benchmark_Task id, a Benchmark_Task repository URL, or the source file path and symbol name of a Benchmark_Task, excluding the Task_Set file, Held_Out_Trace files and test fixtures, THEN `npm run checks` SHALL fail and SHALL name the file, the line and the task id.
10. THE README, the Homepage and the Docs_Site SHALL publish benchmark results only from the Test_Split runs of the last Completed Iteration, and SHALL state that Iteration's number and Toolkit commit SHA next to the Benchmark_Table caption of Requirement 21 criterion 5.
11. THE Benchmark_Table published under criterion 10 SHALL pair the Toolkit_Arm Test_Split runs with Baseline_Arm Test_Split runs that have the same Task_Set digest, scorer version, Coding_Agent version string, model id, reasoning effort setting and N, and THE Benchmark_Harness SHALL run the Baseline_Arm on the Test_Split at least once during the Improvement_Loop and again in the next benchmark step after any of those values changes.
12. WHEN the Merge_Gate deadline is reached, or the number of Coding_Agent runs started reaches the Run-count cap, THE Improvement_Loop SHALL start no new run, no new step and no new Iteration, SHALL let runs in progress finish within the 1200-second limit of Requirement 20 criterion 1, and SHALL record the current Iteration as "incomplete" unless its benchmark step has finished every planned run.
13. IF the Toolkit files that the change step may change differ at the Merge_Gate head from the Toolkit commit of the published Iteration, THEN THE README and the Docs_Site Benchmark page SHALL state, next to the Benchmark_Table, that the results were measured at that commit and that later Toolkit changes are not measured.
14. WHERE every P0 requirement is verified before the Merge_Gate deadline, THE Benchmark_Harness SHALL run the Toolkit_Arm and the Baseline_Arm on a public subset of RepoTransBench or RustRepoTrans, SHALL record the benchmark name, its release or commit, the task ids of the subset, the task count and the benchmark's own metric with Evidence_Index entries, so that the claim check can test a Requirement 22 criterion 2 claim, and SHALL count those runs against the Run-count cap.

### Workstream E: Name

### Requirement 23: Product name and CLI command

**Priority:** P0

**User Story:** As the Owner, I want a short, memorable name that is not obviously taken, so that the product reads as a product and not as a generic agent.

The shortlist below was checked on 08/12/2026. "npm" and "PyPI" mean the package name returned not found. ".dev / .sh" means no DNS record was returned, which is not proof that the domain can be registered. "pages.dev" means the Cloudflare Pages subdomain did not resolve.

| Name | CLI | npm | PyPI | GitHub account | GitHub repos with this exact name | .com | .dev / .sh | pages.dev |
|---|---|---|---|---|---|---|---|---|
| **Twinport** (confirmed 08/12/2026) | `twinport` | free | free | user exists, 0 repos, created 2013 | 2, both 0 stars | registered | no record | free |
| Kinport | `kinport` | free | free | free | 0 | listed for sale | no record | free |
| Sameport | `sameport` | free | free | free | 2, both 0 stars | registered | no record | free |
| Mirrorport | `mirrorport` | free | free | free | 3, all 0 stars | registered | no record | free |
| Portproof | `portproof` | free | free | free | 7, at most 1 star | parked | no record | taken by a live site |

Owner's choice: **Twinport**, CLI `twinport`. The name says what the product does (the port is a twin of the original), it is two syllables, it suits a pixel wordmark, and npm, PyPI and `twinport.pages.dev` were free. Portproof matched the current tagline ("Port the code. Prove the port.") but `portproof.pages.dev` already serves a site.

Confirmation status (08/12/2026): name confirmed, trademark search recorded, no matching mark. The Owner confirmed Twinport in writing on 08/12/2026 under criterion 1. Kiro ran the USPTO search under criterion 6 on 08/12/2026 and found no live or dead mark whose wording is "twinport", so criterion 7 does not hold the rename and criterion 9 does not apply.

- Confirmed display name: Twinport
- Confirmed CLI command name: `twinport`
- Confirmation date: 08/12/2026
- USPTO search date: 08/12/2026 (22:05, UTC+07:00)
- Source: the USPTO Trademark Search system ([tmsearch.uspto.gov](https://tmsearch.uspto.gov/search/search-information)). Its web page renders only with JavaScript, so Kiro sent the queries by POST to the JSON endpoint that page calls, `https://tmsearch.uspto.gov/prod-stage-v1-0-0/tmsearch`, index `tmsearch-index-v2`. This is USPTO's own data, live and dead marks in every class, with no class or status filter in the query. The endpoint is not documented as a public API. A control query for `teleport` on the same fields returned 110 marks (for example serial 88877501, TELEPORT, live, IC 009), which shows the query reached the index. The public mirrors Trademarkia and Justia Trademarks returned HTTP 403 to automated fetches, so they were not used as a cross-check.
- Query text: `twinport` as an Elasticsearch `query_string` over the fields `wordmark` and `wordmarkPseudoText`. The search is case-insensitive. The variants `twin AND port`, `twin-port`, `twinport*` and `twinports` on the same fields were also run, to cover spacing and plural forms. `twinport` was also run over all text fields (wordmark, goods and services, mark description, owner name, translation).
- Results: 0 hits for every query above. The all-fields query also returned 0 hits.
- Live marks in International Class 9: 0. Live marks in International Class 42: 0. Serial numbers: none.
- Outside the USPTO register: web search shows "Twinport" in use as an Opel engine-technology name in Germany and as a company name on Crunchbase. Neither is a USPTO mark, and this search does not cover EU, German or unregistered (common-law) rights.

#### Acceptance Criteria

1. WHEN Kiro proposes a rename to the Owner, Kiro SHALL obtain the Owner's explicit written confirmation of exactly one name, either one shortlist name or one name the Owner supplies, and SHALL record the confirmed display name, the confirmed CLI command name and the confirmation date (DD/MM/YYYY) in this Requirement before any file outside `.kiro/specs/` uses the new name.
2. WHEN the Owner supplies a name outside the shortlist, Kiro SHALL run every check in the shortlist table's columns (npm, PyPI, GitHub account, GitHub repos with the exact name, .com, .dev / .sh, pages.dev), SHALL confirm that the CLI command name has 3 to 20 characters drawn only from lowercase ASCII letters, digits and hyphens, and SHALL add the name to the shortlist table with its check date and results before the Owner confirms it under criterion 1.
3. THE Toolkit SHALL define its display name and its CLI command name in exactly one configuration constant, and WHEN the Catalog_Generator, the Plugin_Packages build, the MCP_Server, the Homepage build or the Docs_Site build runs with that constant set to a test value, each output SHALL contain the test value and zero occurrences of the confirmed name.
4. WHEN the rename lands on the Pivot_Branch, THE README's level-1 title, the Homepage `<title>` and first heading, every Docs_Site page title, the `package.json` `name`, the Plugin_Package manifest name fields, the MCP_Server name reported to clients and the Toolkit_CLI `--help` and `--version` output SHALL use the confirmed name, and none of those surfaces SHALL contain "Verifiable Migration Agent" or "migration-agent" except as allowed by criteria 5 and 8.
5. THE README SHALL contain the phrase "Verifiable Migration Agent" exactly once, in the text above its first level-2 heading, stated as the former name of the Toolkit.
6. WHEN the Owner confirms a name, Kiro SHALL search the USPTO trademark database for that exact name (case-insensitive) and SHALL record in this Requirement the search date, the query text, the number of live marks found in International Classes 9 and 42, and the serial number of each such mark.
7. IF the trademark search finds a live mark in International Class 9 or 42 whose wording matches the confirmed name when case and spaces are ignored, THEN Kiro SHALL report the mark's serial number and owner to the Owner, and the rename SHALL NOT land until the Owner either reconfirms the same name in writing or confirms a different name through criteria 1 to 6.
8. WHEN the rename lands, THE `package.json` `bin` SHALL map the confirmed CLI command name to the Toolkit_CLI and SHALL keep the `migration-agent` entry pointing to the Legacy_CLI, so that the Legacy_CLI commands keep the flags and exit codes required by Requirement 1 criterion 7.
9. IF no name has a recorded Owner confirmation and a recorded trademark result under criteria 1 and 6 when the Merge_Gate runs, THEN THE Merge_Gate SHALL keep the former name "Verifiable Migration Agent" and the `migration-agent` command on every surface listed in criterion 4, and Kiro SHALL list the rename in the README roadmap.

### Workstream F: Homepage and docs

### Requirement 24: Visual system in the style of Crush

**Priority:** P0

**User Story:** As a visitor, I want a page that looks like a polished developer product, so that I take the Toolkit seriously within the first screen.

#### Acceptance Criteria

1. THE Design_Reference SHALL hold screenshots of the Crush docs home page (https://crush.charm.land/) and one inner Crush docs page, each at 1440 px and 390 px viewport widths, with the page URL and capture date recorded for each screenshot, stored in a gitignored directory, and absent from the deployed Homepage and Docs_Site build output.
2. THE Visual_System SHALL provide a dark theme as the default and a light theme as the alternate, where the dark theme page background has a WCAG relative luminance of at most 0.02 and the light theme page background has a relative luminance of at least 0.85; a primary accent colour with an HSL hue from 300° to 345° (pink) and a secondary accent colour with an HSL hue from 250° to 299° (purple), each with HSL saturation of at least 60%; a pixel-style wordmark; an original logo; only fonts released under SIL OFL 1.1, Apache 2.0 or MIT; and, at viewport widths of 1024 px and above, a docs layout with a left navigation, a content column and a right-side table of contents in that left-to-right order.
3. THE Visual_System SHALL contain no Charm logo, wordmark, mascot, artwork, font file, icon file, or run of 8 or more consecutive words copied from any Crush page, and every image, font and icon file in `site/` SHALL be listed with its author and licence in `site/CREDITS.md`.
4. THE logo and wordmark SHALL be original SVG files drawn for the name confirmed under Requirement 23 and not traced from any Charm asset, with a light-background and a dark-background variant, and every glyph of the pixel-style wordmark SHALL be built from equal-sized square cells on one shared grid with only horizontal and vertical edges.
5. THE Visual_System text and background colour pairs SHALL each have a contrast ratio, computed with the WCAG 2.2 relative luminance formula, of at least 4.5:1 for body text (at least 7:1 in the dark theme), and at least 3:1 for large text (24 px and above, or 18.66 px and above in bold) and for UI controls and focus indicators, in both themes.
6. THE Visual_System SHALL define its colours, type scale and spacing as CSS custom properties in one stylesheet shared by the Homepage and the Docs_Site, and no other stylesheet, inline style or HTML attribute in `site/` SHALL contain a literal colour value.
7. WHEN a visitor with no stored theme choice loads any Homepage or Docs_Site page, including with JavaScript disabled, THE Visual_System SHALL render the dark theme whatever the operating system colour-scheme setting is; WHEN the visitor selects the other theme with the theme control, THE Visual_System SHALL apply that theme to the current page without a reload and to every later Homepage and Docs_Site page load in the same browser.
8. WHEN the Pivot_Branch is presented for the Merge_Gate, Kiro SHALL record in the Evidence_Directory screenshots of the Homepage and one Docs_Site page at 1440 px and 390 px next to the matching Design_Reference screenshots, SHALL record that the top bar, left navigation, content column and right-side table of contents appear in the same order as in the Design_Reference and that no page scrolls horizontally at 390 px, and SHALL record the Owner's approval of the look before the merge.
9. IF any image, font or icon file in `site/` has no `site/CREDITS.md` entry naming its author and licence, or any text and background colour pair defined in the Visual_System falls below the contrast ratios of criterion 5, THEN THE site check SHALL fail and SHALL name each offending file or colour pair.

### Requirement 25: Homepage content

**Priority:** P0

**User Story:** As a developer landing on the page, I want to see in one screen what the Toolkit guarantees and how to install it, so that I try it.

#### Acceptance Criteria

1. WHEN the Homepage loads at a 1440 by 900 px viewport and at a 390 by 844 px viewport, THE Homepage SHALL show, inside the visible area and without scrolling: the logo, the wordmark, a one-line promise, the install command as selectable text with a copy button next to it, a link to the Docs_Site Getting started page and, except when criterion 10 applies, a link to the Demo_Video; the promise SHALL be one sentence of at most 90 characters that states what the Parity_Gate enforces, scoped to recorded and fuzzed Cases as in Requirement 22 criterion 5, and SHALL contain no Restricted_Claim.
2. THE Homepage SHALL have one section with an anchored heading for each of these topics, in this order, below the first screen: how parity works (Recorder, Replayer, Fuzzer and Parity_Gate, one step each); the supported Language_Pairs; the agents the Toolkit plugs into (Claude Code, Codex, Cursor, MCP and CLI), each linking to its section of the Docs_Site Install page; the Catalog counts (Skills, Subagents and Language_Pairs), each equal to the Catalog_Generator output at site build time; measured results; safety (Guard, `--approve` approval, Audit_Log hash chain, Refuse_Path and Secret_Scan); and a closing section that repeats the install command and its copy button.
3. THE Homepage measured results section SHALL show only benchmark metrics that Requirement 22 criterion 3 allows, each printing its count, its fraction where one applies, and the number of runs N, and linking to the full Benchmark_Table; IF Requirement 22 criterion 4 applies, THEN THE Homepage SHALL show the Parity_Gate mechanism and the Catalog counts in that section instead of benchmark numbers.
4. THE Homepage copy SHALL meet these rules: every sentence that states what the Toolkit does or has achieved uses the Toolkit or one of its glossary components as the subject of an active verb and names either a mechanism from the glossary or a number that has an Evidence_Index entry; no sentence names a competitor product or compares the Toolkit with one, as Requirement 22 criterion 7 requires; no comparative word ("faster", "cheaper", "more accurate" or similar) refers to a metric the Homepage does not show; and the claim check of Requirement 22 criterion 6 reports zero disallowed matches for the Homepage.
5. WHEN the site check runs, THE site check SHALL treat as a Homepage number every numeral in rendered Homepage text, captions and image alt text, except numerals inside a shown command and inside the Demo_GIF run id; IF a Homepage number has no Evidence_Index entry, or its value differs from the value in the evidence file that its Evidence_Index entry names, THEN THE site check SHALL exit with a non-zero status and SHALL print the file, the line and the number for each failure.
6. THE Homepage SHALL embed the Demo_GIF with alt text that describes what the GIF shows and with a caption that names the exact command, the model and the run id, where the run id matches a run recorded in the Evidence_Directory, and THE Homepage SHALL link the Demo_Video next to the caption, except when criterion 10 applies.
7. THE Homepage footer SHALL credit the Infer-a-thon and Superlinked SIE by name, with a link to each.
8. THE Homepage SHALL show only an install command that Kiro has run once on this machine with the run recorded in the Evidence_Directory, and THE site check SHALL fail for any Homepage command that has no such evidence record.
9. WHEN a visitor activates the copy button, THE Homepage SHALL place the exact install command text, with no leading prompt symbol and no trailing whitespace, on the clipboard, and SHALL show a visible copied confirmation within 1 second that stays for 2 seconds; IF the clipboard is unavailable or JavaScript is disabled, THEN THE install command SHALL stay visible as selectable text.
10. IF the Demo_Video is not published because of the deadline cut order for Requirement 30, THEN THE Homepage SHALL show no link to the Demo_Video and no placeholder for it, and SHALL still show the Demo_GIF with its caption.
11. THE Design_Reference SHALL hold a Style_Reference of 3 to 5 representative passages from each of https://crush.charm.land/, https://opencode.ai/docs and https://kilocode.ai/docs, each passage stored with its page URL and capture date, and no Style_Reference file SHALL appear in any commit or in the deployed Homepage and Docs_Site build output.
12. THE Style_Guide SHALL be derived from the Style_Reference and SHALL state a maximum sentence length in words for prose, the voice (second person and active), and how a feature and a command are introduced (feature name first, one sentence on what it does for the reader, then the command as a code block), and SHALL cite each reference site by URL.
13. THE README, the Homepage and the Docs_Site prose SHALL address the reader in the second person and SHALL follow the Style_Guide, and IF a Homepage or Docs_Site prose sentence, outside code blocks and tables, is longer than the Style_Guide maximum sentence length, THEN THE site check SHALL fail and SHALL print the file, the line and the word count.
14. WHEN Kiro presents the Pivot_Branch for the Merge_Gate, Kiro SHALL run an overlap check of the Style_Guide, the README, the Homepage and the Docs_Site text against every Style_Reference passage, case-insensitive and with whitespace normalised, SHALL record its result in the Evidence_Directory, and the result SHALL report zero runs of 8 or more consecutive words in common; the same copy SHALL pass the Banned_Word_List and claim checks of Requirement 22 criterion 6.

### Requirement 26: Docs pages

**Priority:** P0

**User Story:** As a developer adopting the Toolkit, I want docs for install, catalog, pairs, the engine, the benchmark and safety, so that I can use it without reading the source.

#### Acceptance Criteria

1. THE Docs_Site SHALL contain exactly these seven pages, each reachable at its own URL: Getting started, Install, Skills and agents catalog, Language pairs, Parity engine, Benchmark, and Safety; the Install page SHALL have one section each for the Claude_Code_Plugin, the Codex_Plugin, the Cursor_Plugin, the MCP_Server and the Toolkit_CLI, each showing at least one install command; the Skills and agents catalog page SHALL be the page the Catalog_Generator renders under Requirement 17 criterion 6; and the Language pairs page SHALL list every Language_Pair with its priority (P0 or P1) and with whether Requirement 11 verified it end to end.
2. THE Docs_Site SHALL show on every page a left navigation that links to all seven pages and marks the current page, and a right-side table of contents that lists every second-level and third-level heading of that page in document order, each listed heading having an anchor id unique within its page, so that opening the page URL with that anchor as the fragment scrolls to the heading.
3. WHILE the viewport is narrower than 1024 px, THE Docs_Site SHALL hide the right-side table of contents and SHALL show, above the page's first second-level heading, a collapsed "On this page" control that, when opened by pointer, keyboard or with JavaScript disabled, lists the same entries as the right-side table of contents; WHILE the viewport is 1024 px or wider, THE Docs_Site SHALL show the right-side table of contents and SHALL not show the "On this page" control.
4. THE Parity engine page SHALL state these scope limits: only single-process deterministic Units are checked; a Unit with any Nondeterminism_Signal goes to the Refuse_Path and writes zero files; and concurrency parity is not checked.
5. THE Benchmark page SHALL include the full Benchmark_Table, with the same rows, columns and values as the generated Benchmark_Table file, the caption fields of Requirement 21 criterion 5, and the Toolkit_CLI commands that reproduce the table from the committed Task_Set.
6. THE Docs_Site SHALL publish an `llms.txt` file at the Docs_Site root URL that lists each of the seven pages exactly once, each with its absolute URL and a one-line summary of at most 160 characters.
7. THE Docs_Site SHALL show a command only if Kiro has run it once on this machine and recorded that run in the Evidence_Directory with an Evidence_Index entry; otherwise THE Docs_Site SHALL display the label "not run" next to that command on the same page.
8. IF no scored Benchmark_Harness run exists in the Evidence_Directory when the Docs_Site is built, THEN THE Benchmark page SHALL state that no scored run exists yet, SHALL show the reproduce commands, and SHALL show no Parity_Rate, Divergences_Caught or Escaped_Divergences value.
9. THE site check of Requirement 27 SHALL fail when one of the seven pages in criterion 1 is missing, a left-navigation or table-of-contents link points to a missing page or a missing anchor, `llms.txt` lists a page that does not exist or omits one of the seven pages, or a shown command has neither an Evidence_Index entry nor the "not run" label.
10. THE Docs_Site pages SHALL contain no Restricted_Claim unless Requirement 22 allows it, and THE claim check used by the site check SHALL scan every Docs_Site page and `llms.txt`.

### Requirement 27: Mobile, themes, accessibility and the site check

**Priority:** P0

**User Story:** As a visitor on a phone, I want the site to work at 390 px in light or dark mode, so that I can read it anywhere.

#### Acceptance Criteria

1. WHILE the viewport is 390 by 844 CSS px, THE Homepage and every Docs_Site page SHALL render with a document width of no more than 390 px (no page-level horizontal scroll, while code blocks and tables may scroll horizontally inside their own box), with paragraph and list-item text at a computed font size of 16 px or larger, and with every button, theme toggle, copy button, "On this page" control and navigation link outside running paragraph text having a tap area of at least 44 by 44 CSS px.
2. WHEN a visitor loads the Homepage or a Docs_Site page with no stored theme choice, THE Homepage and the Docs_Site SHALL apply the dark theme whatever the `prefers-color-scheme` value is (`light`, `dark` or not set), as Requirement 24 criterion 7 requires.
3. WHILE JavaScript is disabled, THE Homepage and the Docs_Site SHALL show all text content, SHALL load the target of every navigation link and table-of-contents link, SHALL show the links of the "On this page" control, SHALL apply the dark theme whatever the `prefers-color-scheme` value is, and SHALL hide the theme toggle and the copy button.
4. THE site check SHALL fail on any of these in the built Homepage and Docs_Site: an internal link or image source that points to a page, file or `#` anchor missing from the build output; an image with no `alt` attribute, or with an empty `alt` attribute when the image is the only content of a link; a page with zero or more than one `h1`; a number in Homepage visible text outside code blocks and inline code that has no Evidence_Index entry; or a failure of the claim check of Requirement 22.
5. WHEN Kiro is about to report the site done, Kiro SHALL open the Homepage, the Getting started page and the Benchmark page at 390 by 844 px and at 1440 by 900 px in the light and the dark theme, and SHALL save the 12 resulting screenshots in the Evidence_Directory, each file name stating the page, the width and the theme, with none of them in the deployed site build output.
6. WHEN a visitor activates the theme toggle by click, tap, or the Enter or Space key, THE Homepage and the Docs_Site SHALL switch between the light and the dark theme without a page reload, and SHALL apply the chosen theme on every later load of any Homepage or Docs_Site page in the same browser until the visitor activates the toggle again.
7. WHEN the site check runs, THE site check SHALL scan every HTML page of the built Homepage and Docs_Site, SHALL print each failure with its file path, line number and the rule from criterion 4 that failed, and SHALL exit with code 0 only when it finds zero failures.
8. IF any screenshot from criterion 5 shows page-level horizontal scroll, text clipped or overlapping, or a theme other than the one named in its file name, THEN Kiro SHALL NOT report the site done and SHALL record the failing page, width and theme in the Evidence_Directory.

### Requirement 28: Deploy to Cloudflare Pages

**Priority:** P0

**User Story:** As the Owner, I want the new site live on Cloudflare Pages without breaking the link already given to the judges.

#### Acceptance Criteria

1. WHEN Kiro deploys the Homepage and the Docs_Site, Kiro SHALL run `npm run site-build` and then `npx wrangler pages deploy` on its output, to a Cloudflare Pages project whose name is the name confirmed under Requirement 23 in lowercase letters, digits and hyphens only, and SHALL read the Cloudflare credentials from environment variables or the existing wrangler login, so that no credential appears in a committed file, in the Evidence_Directory or in the Audit_Log.
2. WHILE the Merge_Gate has not passed, Kiro SHALL deploy the new project only to a branch other than the project's production branch, so that the new site is reachable only at that preview branch URL, and https://verifiable-migration-agent.pages.dev/ SHALL keep answering HTTP 200 with the site built from the Submission_Branch.
3. WHEN the Merge_Gate passes and the Owner approves the production deployment in writing, Kiro SHALL deploy the new project to its production branch, after which the production URL root SHALL answer HTTP 200 with the new Homepage, and https://verifiable-migration-agent.pages.dev/ SHALL answer either HTTP 200 with the new Homepage or an HTTP 301 redirect whose Location header is the production URL.
4. WHEN a preview or production deployment finishes, Kiro SHALL, within 10 minutes and without following redirects, fetch the root of the deployed URL, one Docs_Site page on the deployed URL, and the root of https://verifiable-migration-agent.pages.dev/, and SHALL record in the Evidence_Directory each URL's HTTP status code, its Location header if present, the fetch time, the deployment URL printed by wrangler and the commit SHA that was built.
5. THE Homepage and every Docs_Site page fetched under criterion 4 SHALL return the Content-Security-Policy, X-Content-Type-Options, Referrer-Policy and Permissions-Policy headers with values identical to those in `site/_headers` at commit `9860492`.
6. IF `npx wrangler pages deploy` exits with a non-zero code, or a fetch under criterion 4 still returns an unexpected status (anything other than 200 for the deployed URL, or other than 200 or 301 for https://verifiable-migration-agent.pages.dev/) after 3 attempts 30 seconds apart, THEN Kiro SHALL roll the affected Cloudflare Pages project back to its previous production deployment, record the failure in the Evidence_Directory, report it to the Owner, and not report the deployment as done.
7. IF the Cloudflare Pages project name derived under criterion 1 cannot be created because it is already taken, THEN Kiro SHALL stop before any deployment, ask the Owner for another project name, and record the approved project name in this spec before deploying.

### Workstream G: Demo media

### Requirement 29: Demo tooling installed into Kiro

**Priority:** P0

**User Story:** As the Owner, I want the three recording tools I chose installed and working, so that the demo looks produced and not hand-made.

#### Acceptance Criteria

1. Kiro SHALL install `agent-screenplay` with `npx agent-screenplay init`, `demo-video-skill` as a skill directory, and HyperFrames with `npx skills add heygen-com/hyperframes`, and SHALL write one install record per Demo_Tool to the Evidence_Directory with the tool name, installed version, exact install command, exit code, date and time, operating system, and outcome ("working" or "blocked").
2. IF a Demo_Tool needs a system dependency that is missing, such as ffmpeg or ffprobe for `demo-video-skill`, THEN Kiro SHALL install that dependency with a package manager available on this machine and add its name and version to the tool's install record, or, IF the dependency is still missing after 30 minutes of install attempts for that tool, THEN Kiro SHALL set the tool's outcome to "blocked" with the missing dependency and the failing command's error output, redacted by the Secret_Scan rules, as the reason.
3. IF a Demo_Tool's install command or its smoke render under criterion 6 exits non-zero, writes no output file, or runs longer than 10 minutes on Windows, THEN Kiro SHALL set that tool's outcome to "blocked" with the reason, and SHALL produce the Demo_Video with the Demo_Tools whose outcome is "working" plus the existing `scripts/record-cast.ts` and agg path.
4. THE Demo_Tools SHALL install and run without a paid plan, a payment method, a trial sign-up or the HyperFrames Studio Pro tier, and each install record SHALL state "no paid plan used".
5. WHERE the optional `demo-video-skill` voice-over is used, THE Toolkit's demo scripts SHALL read the voice-over key from an environment variable only, and the Secret_Scan SHALL pass on every scenario JSON, script and log file the Demo_Tools read or write; IF the voice-over key is absent from the environment, THEN THE Demo_Tool SHALL render without voice-over and SHALL NOT stop the render.
6. WHEN a Demo_Tool's install finishes with exit code 0, Kiro SHALL run one smoke render of at most 10 seconds with that tool (an `agent-screenplay` scenario, a HyperFrames composition, or a `demo-video-skill` recording of the Homepage), SHALL set the outcome to "working" only if the render exits with code 0 and writes a non-empty MP4 file whose duration is greater than 0 seconds, and SHALL add the render's file name, duration and resolution to the install record.
7. WHEN all three Demo_Tools have the outcome "blocked", Kiro SHALL record that the Deadline cut order applies and SHALL ship the Demo_GIF from the `scripts/record-cast.ts` and agg path without the Demo_Video.
8. WHEN an install step changes a Coding_Agent configuration file (for example, the MCP server entries that `npx agent-screenplay init` adds for Claude Code, Codex and Cursor), Kiro SHALL list each changed file in the tool's install record, and `git status` on the Pivot_Branch SHALL show no downloaded browser, binary or installed skill file as tracked or untracked-but-not-ignored.

### Requirement 30: Demo video and GIF

**Priority:** P0

**User Story:** As a judge, I want a short produced video and a GIF of real runs, so that I see parity blocking a wrong port without installing anything.

#### Acceptance Criteria

1. THE Demo_Video SHALL show these six shots in this order, each taken from a real run that has a run id and evidence in the Evidence_Directory: (a) a Coding_Agent porting a Unit with the Toolkit; (b) the Parity_Gate blocking a port, with the Parity_Report naming at least one Divergence by its Case, source Observation and target Observation; (c) the same Unit's port fixed and passing at verdict "parity"; (d) a Refuse_Path refusal that names the refused Unit and writes zero files; (e) the Guard denying `git push`; (f) the Benchmark_Table headline, meaning the Parity_Rate of the Baseline_Arm and the Toolkit_Arm and the number of Benchmark_Tasks run.
2. IF the port blocked in shot (b) was written by hand to demonstrate the Parity_Gate and did not come from a Coding_Agent, THEN THE Demo_Video SHALL show an on-screen caption saying the port was hand-written, for the whole of shot (b).
3. THE Demo_Video SHALL be a single MP4 file assembled from clips of at most 60 seconds each with the Demo_Tools (HyperFrames, or the `scripts/record-cast.ts` plus agg path of Requirement 29 criterion 3), SHALL have a total container duration of at least 60 and at most 150 seconds, and SHALL have a frame size of at least 1920 by 1080 px.
4. THE Demo_GIF SHALL show one Parity_Gate run from the typed command line to the displayed verdict, SHALL last at most 60 seconds, SHALL be at most 10 MB and SHALL be at least 900 px wide.
5. THE Demo_Video and the Demo_GIF SHALL show the run id of every run they show on screen for at least 2 continuous seconds, every such run SHALL have its evidence in the Evidence_Directory at the commit that adds or links the recording, and every number shown on screen SHALL equal the value in its Evidence_Index entry.
6. WHEN a Demo_Video or Demo_GIF render is about to start, THE Secret_Scan SHALL run on every text input of that render (cast files, scenario JSON, HTML compositions, captions); IF the Secret_Scan reports any finding, THEN the render SHALL not start until the finding is removed and a re-run of the Secret_Scan passes.
7. WHEN a recording is rendered, THE Owner SHALL watch it in full at 1x before it is committed or uploaded, and Kiro SHALL record in the Evidence_Directory the recording's file name, its SHA-256 digest, the review date and the Owner's pass or fail result.
8. IF a key, a token or any `.env` content is visible in any frame of a recording, THEN THE Owner SHALL discard that recording, the recording SHALL be neither committed nor uploaded, and the affected shot SHALL be re-recorded and pass criteria 6 and 7 again.
9. WHERE a shot plays faster than 1x, THE Demo_Video SHALL show the speed multiplier as on-screen text (for example "4x") for the whole time that shot plays faster than 1x; WHERE a shot is trimmed, THE Demo_Video SHALL show an on-screen "trimmed" label for at least 2 seconds at the cut.
10. THE Demo_GIF SHALL be committed to the repository and embedded in the README and the Homepage, and THE Demo_Video SHALL be either committed at most 50 MB in size or uploaded to a public URL that plays in a browser without sign-in, and SHALL be linked from the README and the Homepage, except when criterion 11 applies.
11. IF the Demo_Video is cut under the Deadline cut order, THEN THE Demo_GIF SHALL still meet criteria 4 to 8 and 10, the README roadmap SHALL list the Demo_Video as deferred, and no link on the README or the Homepage SHALL point to a missing Demo_Video.

### Workstream H: README

### Requirement 31: README for the new positioning

**Priority:** P0

**User Story:** As a developer opening the repository, I want a README that explains the Toolkit, shows how to install it in my agent and backs every number, so that I can adopt it with confidence.

#### Acceptance Criteria

1. THE README SHALL keep the elements before the first H2 heading in the order of the earlier spec's Requirement 10 criterion 1, and SHALL contain exactly the 14 H2 headings of the earlier spec's Requirement 10 criterion 2 in that order with no other H2 heading, with the text under each heading rewritten for the Toolkit.
2. THE README "Install" section SHALL contain an H3 heading "Install in your agent" with five subsections titled Claude Code, Codex, Cursor, MCP and CLI, each holding at least one fenced code block with the install or configuration commands for that surface, character-for-character identical to the matching commands on the Docs_Site Install page, naming keys only by environment variable name and containing no key value.
3. THE README Results section SHALL print the Benchmark_Table with the same rows, values and caption fields (Requirement 21 criterion 5) as the committed Benchmark_Table file, and a Language_Pairs table with one row per P0 Language_Pair that gives the pair, its status "verified" or "experimental" under Requirement 11 criterion 5, the number of Units at verdict "parity" over the number of Units run, and at least one link that resolves to that pair's committed evidence in the Evidence_Directory.
4. THE README SHALL print a Skill count and a Subagent count equal to the counts in the Catalog_Generator output on the commit the README ships with, and SHALL print no other Catalog count.
5. THE README Results section SHALL keep, under a heading that names the TypeScript to Go Language_Pair, the A/B table, the Case 1, Case 2 and Case 3 results and the "Where the numbers stop" list from the README at commit `9860492`, and every `<!--@` evidence marker in that README SHALL appear in the new README with the same id and the same value.
6. WHEN `npm run readme-check`, the claim check of Requirement 22 and `npm run evidence-check` run on the commit the README ships with, THE README SHALL pass each check, with each command exiting with code 0 and reporting zero problems.
7. THE README Results section or Security section SHALL state the three scope limits of Requirement 26 criterion 4: only single-process deterministic Units are checked, Units with a Nondeterminism_Signal go to the Refuse_Path, and concurrency parity is not checked.
8. IF a README install command has no run on this machine recorded in the Evidence_Directory under Requirement 14 criterion 8, Requirement 15 criterion 4 or Requirement 16 criterion 3, THEN THE README SHALL mark that command "not run" next to it.
9. THE README "Where the numbers stop" list SHALL name every Benchmark_Table metric where the Toolkit_Arm result is lower than the Baseline_Arm result, every run kept as "failed" under Requirement 20 criterion 6, and every Language_Pair listed as "experimental".

### Workstream I: Cross-cutting

### Requirement 32: Secret hygiene for the new surfaces

**Priority:** P0

**User Story:** As the Owner, I want proof that no key leaks through plugins, MCP logs, agent transcripts, video or GIF, so that my provider accounts stay safe.

#### Acceptance Criteria

1. THE Toolkit, THE Benchmark_Harness and every Demo_Tools configuration SHALL read each key (the SIE, Fireworks and StepFun keys, the keys of the Coding_Agents used by the Benchmark_Harness, and the optional ElevenLabs key) only from environment variables or from the `.env` file, and `git check-ignore .env` SHALL report `.env` as ignored, as in the earlier spec's Requirement 15 criterion 1.
2. WHEN `npm run checks` runs, THE Secret_Scan SHALL scan the Plugin_Packages, the Catalog, the MCP_Server session logs, the Trace_Files, the Benchmark_Harness transcripts of both the Baseline_Arm and the Toolkit_Arm, the Demo_Tools inputs (scenario files, HTML sources and asciinema cast files from which the Demo_Video and the Demo_GIF are rendered) and the `site/` build output, and SHALL exit with code 0 only when it finds zero matches, applying the earlier spec's Requirement 15 criterion 8 when a required key value cannot be read.
3. WHEN a Benchmark_Harness run of either arm finishes, THE Benchmark_Harness SHALL replace every authorization header value, every API-key header value and every key value that Secret_Scan reads from the environment or `.env` in the Coding_Agent transcript with the text "[redacted]" before writing the transcript to the Evidence_Directory.
4. WHEN `git commit` runs in a clone where `git config core.hooksPath` returns `.githooks`, THE `.githooks/pre-commit` hook SHALL run Secret_Scan on the staged files, and THE Merge_Gate SHALL fail if `git config core.hooksPath` does not return `.githooks` on the machine that makes the merge commit.
5. IF Secret_Scan finds a key value or key pattern in a staged file, THEN THE `.githooks/pre-commit` hook SHALL exit non-zero so that no commit is created, SHALL leave the staged changes staged and unmodified, and SHALL show the Owner the file path and line number of each match with no character of the matched value printed.
6. THE Plugin_Package manifests, the `.mcp.json` and `mcp.json` files, and every MCP config snippet in the README and the Docs_Site SHALL reference each key by environment variable name only, and a test run by `npm run checks` SHALL fail when any of these files holds a literal value in place of an environment variable reference for a key.
7. WHEN the MCP_Server writes a session log line, or the Recorder or the Replayer writes a Trace_File (including captured stdout text and the recorded Pinned_Environment variables), THE Toolkit SHALL replace every authorization header value and every key value that Secret_Scan reads from the environment or `.env` with the text "[redacted]" before writing.
8. IF the Benchmark_Harness cannot complete the redaction in criterion 3, or Secret_Scan still finds a match in a redacted transcript, THEN THE Benchmark_Harness SHALL write no transcript file for that run, SHALL record that Benchmark_Task and arm as failed with the reason transcript redaction, and SHALL report the Benchmark_Task id and arm to the Owner with no character of the matched value.
9. THE Toolkit test suite SHALL include, for each of the Plugin_Package manifest, the MCP_Server session log, the Trace_File, the Benchmark_Harness transcript and the Demo_Tools input, one fixture file with a planted fake key value that Secret_Scan reports with the correct file path and line number, and one clean fixture file that Secret_Scan passes with exit code 0.

### Requirement 33: Evidence trail across README, site and media

**Priority:** P0

**User Story:** As a judge, I want every number on every surface traced to a committed file, so that I can check any claim.

#### Acceptance Criteria

1. THE Evidence_Index SHALL hold one entry for each published number in the README, the Homepage, the Docs_Site, the Benchmark_Table, the Demo_Video captions and on-screen text, and the Demo_GIF, where a published number is defined as in the earlier spec's Requirement 1 criterion 2 and also covers Parity_Rate, Divergences_Caught, Escaped_Divergences, compile rate and cost, and where version numbers, dates, URLs, the 9 Dec 2026 deadline and numbers inside shown commands or code samples are not published numbers; each entry SHALL name the run id, the file path relative to the Evidence_Directory and the field name the number comes from.
2. THE README, the Homepage and Docs_Site source files, the Benchmark_Table file and the text inputs of the Demo_Video and the Demo_GIF (cast files, scenario JSON, HTML compositions, captions) SHALL mark each published number with the id of its Evidence_Index entry, and the mark SHALL not appear as visible text on the rendered page, video frame or GIF frame.
3. WHEN the evidence check runs, THE evidence check SHALL read the README, every HTML file of the Homepage and the Docs_Site in the site-build output, the Benchmark_Table file and every Demo_Video and Demo_GIF text input, and SHALL fail if a marked number has no Evidence_Index entry, if an Evidence_Index entry has no mark in any checked file, if an entry is marked unresolved, if the cited file or field is missing, or if the cited field value is not numerically equal to the printed number under the comparison rule of the earlier spec's Requirement 1 criterion 7.
4. IF the evidence check fails or cannot read any file it is required to read in criterion 3, THEN THE evidence check SHALL exit with a non-zero code and SHALL print, for each failing number, the surface file path, the 1-based line number, the entry id, the cited run id, file and field, the value in the evidence file and the value on the surface, or the path of each unreadable file, with no file skipped silently.
5. THE Evidence_Directory SHALL hold, for each run id cited by any Evidence_Index entry, the Trace_Files of every Unit in that run, its Parity_Report, its Audit_Log and its Cost_Ledger entry, and for Benchmark_Harness runs also the Coding_Agent transcripts of both the Baseline_Arm and the Toolkit_Arm, redacted as in Requirement 32 criterion 3, with every file passing Secret_Scan before it is staged.
6. IF a cited run id has no matching run in the Evidence_Directory, or its run is missing any file named in criterion 5, THEN THE evidence check SHALL fail and name the run id and each missing file kind, and every number citing that run id SHALL be removed from every surface named in criterion 1 before the Pivot_Branch commit that publishes it.
7. WHEN the evidence check runs, THE evidence check SHALL run the audit-chain verification on every Audit_Log in the Evidence_Directory, reporting a chain as intact when every line's stored hash matches its recomputed hash and as broken, with the 1-based number of the first line whose stored hash does not match, when any byte of any line has been changed or any line before the last has been inserted or removed, and SHALL exit with a non-zero code when any chain is broken.

### Workstream J: P1 and P2 scope

### Requirement 34: Batch whole-module migration

**Priority:** P1

**User Story:** As a team lead, I want to port a whole module in dependency order with the parity gate per Unit, so that the Toolkit scales past single functions.

#### Acceptance Criteria

1. WHEN `port --module <path>` runs, THE Toolkit_CLI SHALL port every Unit that the plan lists for that module, SHALL start porting a Unit only after every Unit it calls inside the module (as recorded in the plan) has a verdict, and SHALL apply the Parity_Gate to each ported Unit.
2. IF a Unit fails the Parity_Gate or is refused through the Refuse_Path, THEN THE Toolkit_CLI SHALL mark every Unit that depends on it, directly or through other Units of the module, as "blocked", SHALL make zero LLM calls and write zero files for each blocked Unit, and SHALL continue with the Units that do not depend on it.
3. WHEN the batch run ends, THE Toolkit_CLI SHALL write a batch report that lists every Unit of the module exactly once, each entry giving the Unit's verdict as exactly one of "parity", "failed", "refused" or "blocked", its Case counts by origin, its LLM tokens and its estimated cost from the Cost_Ledger, and for a "blocked" Unit the name of the Unit that blocked it, with totals at the end that equal the sum of the per-Unit values.
4. IF the plan contains a dependency cycle among Units of the module, THEN THE Toolkit_CLI SHALL mark each Unit in the cycle, and each Unit that depends on the cycle, as "blocked" with the reason "dependency cycle" and the names of the Units in the cycle, SHALL make zero LLM calls for those Units, and SHALL continue with the remaining Units.
5. WHEN the batch run ends, THE Toolkit_CLI SHALL exit with code 0 if every Unit in the batch report has the verdict "parity", and SHALL exit with a non-zero code if one or more Units have any other verdict.
6. IF `<path>` does not exist or the plan lists zero Units for it, THEN THE Toolkit_CLI SHALL stop with a non-zero exit code before any LLM call, SHALL print the given path and the reason, and SHALL write zero files.

### Requirement 35: Web dashboard

**Priority:** P1

**User Story:** As a team lead, I want a local dashboard of runs, verdicts and divergences, so that I can follow a migration without reading JSON.

#### Acceptance Criteria

1. WHEN `report --serve` runs, THE Toolkit_CLI SHALL start a local HTTP server bound only to 127.0.0.1, SHALL print the page URL (including the port) to stdout within 5 seconds, and SHALL keep serving until the process receives an interrupt signal, after which it SHALL exit with code 0.
2. WHEN the dashboard page is requested, THE Toolkit_CLI SHALL read the run directories at request time and SHALL list every run, newest first, with its run id, start time, Unit count, the Parity_Gate verdict of each Unit ("parity", "failed", "blocked", "trace tampered" or "refused"), the Divergence count and the cost in USD from the Cost_Ledger, so that a run finished after the server started appears on the next page reload; IF no run directory exists, THEN THE page SHALL show a message stating that no runs were found.
3. WHEN a run's Unit is selected on the dashboard, THE Toolkit_CLI SHALL show each Divergence from that Unit's Parity_Report with its Case, its origin, the source Observation, the target Observation and the compared field that differs, using the same values as the Parity_Report.
4. THE dashboard SHALL make no network request to any host other than 127.0.0.1, including requests for scripts, stylesheets, fonts and images, as observed in the browser's network log while each dashboard page loads.
5. THE Toolkit_CLI SHALL keep the dashboard read-only: IF a dashboard request uses an HTTP method other than GET or HEAD, THEN THE Toolkit_CLI SHALL reject it with an error response, and every file under the run directories SHALL have the same SHA-256 digest before `report --serve` starts and after it exits.
6. IF a run directory has a missing or unparseable Parity_Report or Cost_Ledger, THEN THE dashboard SHALL list that run with the status "unreadable" and the name of the file that failed, and SHALL still list every other run.
7. IF the chosen port on 127.0.0.1 is already in use, THEN THE Toolkit_CLI SHALL exit with a non-zero code and an error message naming the port, and SHALL write no file.

### Requirement 36: Argument mutation capture

**Priority:** P1

**User Story:** As a developer porting code that mutates its inputs, I want the post-call state of arguments compared, so that a port that stops mutating, or mutates differently, is caught.

#### Acceptance Criteria

1. WHERE a Unit_Signature marks an argument as mutable, WHEN a Case ends with outcome kind return, or with outcome kind throw and a mapped error kind other than "timeout", THE Recorder and THE Replayer SHALL record in the Observation, for each mutable argument, its 0-based position, its name from the Unit_Signature and its Canonical_Value after the call, and SHALL record no post-call state for any argument the Unit_Signature does not mark as mutable.
2. WHERE a Unit_Signature marks an argument as mutable, WHEN the Differ compares a source Observation with a target Observation, THE Differ SHALL compare the post-call Canonical_Value of each mutable argument under the Numeric_Policy, whether the outcome kinds match or not, and SHALL report one Divergence of kind "mutation" for each mutable argument whose post-call values differ, or whose post-call value appears in only one of the two Observations.
3. WHEN the Differ reports a Divergence of kind "mutation", THE Parity_Report SHALL list the argument's position and name, its pre-call Canonical_Value from the Case, and the source and target post-call Canonical_Values, and THE Parity_Gate SHALL count that Divergence toward a failed verdict under Requirement 5.
4. IF the post-call state of a mutable argument cannot be encoded as a Canonical_Value, THEN THE Recorder SHALL record the Case as "unrecordable" with a reason that names the argument, and THE Replayer SHALL report a Divergence of kind "mutation" that names the argument and states that its post-call state could not be encoded.

### Requirement 37: Deferred scope recorded

**Priority:** P2

**User Story:** As a reader of the roadmap, I want the deferred items listed, so that the README does not imply features that do not exist.

#### Acceptance Criteria

1. THE README SHALL contain exactly one section with the heading "Roadmap", and that section SHALL list, as separate entries, four items marked "planned": concurrency parity (stating that the Toolkit currently refuses Units with a concurrency Nondeterminism_Signal through the Refuse_Path), shadow-mode traffic replay, drift detection after release, and I/O and database side-effect recording; and one item marked "P1 attempted": public-benchmark runs (RepoTransBench or RustRepoTrans) under Requirement 38 criterion 14 that could support a Requirement 22 criterion 2 claim, stating the outcome as either a link to the committed result or the reason the run did not finish.
2. WHEN the Pivot_Branch is presented to the Merge_Gate, THE README Roadmap section SHALL list, as separate entries marked "planned", every P0 item cut under the Deadline cut order and every P1 requirement with at least one acceptance criterion not verified, each entry naming its requirement number and the cut or unfinished part (for example "Requirement 11: Python to TypeScript pair").
3. IF a requirement has all of its acceptance criteria verified on the Pivot_Branch, THEN THE README Roadmap section SHALL contain no "planned" entry for that requirement.
4. IF the README Roadmap section is missing, or any of the five items in criterion 1 is absent from it, THEN THE README check SHALL fail and name each missing section or item.
5. THE README outside the Roadmap section, the Homepage and the Docs_Site SHALL describe no item listed as "planned" in the README Roadmap section as available, shipped or supported.
