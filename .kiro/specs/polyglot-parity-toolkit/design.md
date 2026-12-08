# Design Document

## Overview

This design turns the approved requirements for `polyglot-parity-toolkit` into a concrete build plan. The product is **Twinport** (CLI `twinport`, confirmed under Requirement 23): a behavioral parity engine for people who rewrite code from one language into another. Twinport records what the original returns, throws and prints on generated and real inputs, replays the same cases against the port, and blocks the port on any difference. It reaches developers through three surfaces — a generated Catalog of Skills and Subagents packaged as Claude Code, Codex and Cursor plugins; an MCP server over stdio; and a CLI harness — and proves itself with a before/after benchmark run on Codex CLI over real public repositories.

The design extends the existing TypeScript agent under `src/` rather than replacing it. The current engines become stages of the new engine: the planner, the Superlinked SIE context layer, the LLM clients, the `go build`/`go test` verifier with its Stub_Gate, the Guard, the SHA-256 hash-chained Audit_Log, the Refuse_Path, the A/B harness, the evidence trail, the Patch_Artifact writer and the Cost_Ledger all stay and are reused by name. The Legacy_CLI (`migration-agent`) keeps every flag and exit code it has at commit `9860492` (Requirement 1.7, 18.5, 23.8).

The honesty contract from the earlier spec carries over unchanged and widens to the new surfaces: every published number traces to a committed evidence file through the Evidence_Index; no Restricted_Claim appears unless Requirement 22 allows it; failed and refused units are named, never hidden; no key value appears in any file, log, commit, screenshot, GIF or video; no Charm asset or font is copied.

### Scope and priority

P0 requirements (1–11, 13–33, 38 except its criterion 14) are designed in full here. P1 requirements (12, 34, 35, 36, 38.14) are designed to the level a coder needs to start. The single P2 requirement (37) is README roadmap content and needs no runtime code. The Deadline cut order in the requirements governs what drops first if time runs short; the design marks the cut seams so a cut removes a leaf, not a root.

### Delivery model (owner's rules)

Kiro writes the specs, the UI and the hard logic, and is the only committer. For this spec the hard-logic set that **Kiro writes** is: the Parity_Engine core (Recorder, Trace_Codec, Replayer, Differ, Fuzzer, Parity_Gate), the Numeric_Policy, the Error_Map tables, the adapter registry, the Guard extensions, the MCP server request handling and approval gating, the Catalog_Generator, the benchmark scorer and Improvement_Loop orchestration, the Evidence_Index and claim/site checks, the Visual_System and the Homepage/Docs copy. **Coders** (CodeBuddy CLI and other Herdr workers) write, each in its own git worktree from a brief that names task ids, files, and acceptance commands: the per-language runner harnesses, unit and property tests, fixtures, the plugin-build wiring, the CLI flag plumbing around a Kiro-authored core, and the docs-generator boilerplate. Kiro reviews every diff and runs the acceptance commands before committing.

## Research findings

Each finding below names the source, what was read on 08–09/12/2026, and the pattern this design takes or rejects.

### Behavioral-equivalence tooling

- **go-anything** (MIT, [github.com/boracomet/go-anything](https://github.com/boracomet/go-anything), README and `docs/how-it-works.md`). Its loop is `record` → `diff` → `gate`, with `fuzz` for fresh inputs, `--pin-clock` to fix the clock and random numbers on both sides, `--from-tests` to harvest the original's own test calls as cases, `--float-tolerance` for declared numeric slack, and a `selftest` that plants wrong ports and checks that `diff` and `gate` refuse each. Cases are stored one per line in `cases.jsonl` holding what each call returned, threw, printed, and the post-call argument state. **Taken**: the stage split, the one-case-per-line trace file, test-harvested real inputs, pinned clock/seed, declared float tolerance, and the self-refuse test (our Requirement 11.4 offline tests and the "plant a one-operator change" check mirror `selftest`). **Rejected**: the whole-app `front-door`/`wire`/`lift`/`drift` machinery and the "every state of a class" exploration — out of scope for single-unit parity under this deadline; recorded in the README roadmap instead.
- **GitHub Scientist** ([github/scientist](https://github.com/github/scientist)) and **Diffy** ([opendiffy/diffy](https://github.com/opendiffy/diffy)) run old and new paths side by side and report mismatches. **Taken**: the principle that execution, not a model, decides equivalence (Requirement 5.6). **Rejected**: production shadowing — it needs a live service; listed as planned shadow-mode in the roadmap (Requirement 37).
- Research: **Kaizen** (metamorphic fuzzing + differential testing, [arXiv 2607.04058](https://arxiv.org/abs/2607.04058)) and **CINDER** (differential + symbolic equivalence for C→Rust). **Taken**: metamorphic properties as one fuzzing idea (our Edge_Set plus random cases). **Rejected**: symbolic equivalence checking — too heavy for the deadline.

### Shrinking

- **Hypothesis** reduces by shrinking the internal choice sequence that drove generation, then replaying ([drmaciver.github.io reduction-via-generation](https://drmaciver.github.io/papers/reduction-via-generation-preview.pdf), `guides/internals.rst`). **fast-check** (already a dev dependency at 4.11.0) uses integrated shrinking: each arbitrary carries its own shrinker ([hypothesis.works integrated-shrinking](https://hypothesis.works/articles/integrated-shrinking/)). **Taken**: for the correctness-property tests we rely on fast-check's built-in shrinking, which reports the failing seed and minimal counterexample. For the Fuzzer's own Divergence shrinker (Requirement 7.7), we implement a bounded, greedy, replay-based reducer (move integers/floats toward 0, shorten strings/bytes/collections, re-check the same diverging field, ≤1,000 steps or 60 s) — the Hypothesis "simpler, then replay" shape, not a full choice-sequence engine.

### Recipe/template catalogs

- **OpenRewrite** declarative recipes compose other recipes via a YAML `recipeList` ([docs.openrewrite.org declarative YAML](https://docs.openrewrite.org/reference/yaml-format-reference)). **Codemod** packages a `workflow.yaml` of `nodes` with `steps` ([docs.codemod.com package-structure](https://docs.codemod.com/cli/packages/package-structure)). **Taken**: one declarative source rendered deterministically into many artifacts — our Catalog_Generator renders 36 Skills and 6 Subagents from a small set of Skill_Templates plus the Language_Pair list, the way a recipeList composes parts. **Rejected**: a general recipe execution engine; Twinport's generation is one fixed template expansion, not a user-programmable workflow.

### Agent packaging

- **Claude Code** (v2.1.326 on this machine; [code.claude.com plugin manifest reference](https://code.claude.com/docs/en/plugins/manifest-reference)). A plugin is a directory with `.claude-plugin/plugin.json`; `name` is the only required field and must be kebab-case; components live at the plugin root (`skills/<name>/SKILL.md`, `agents/<name>.md`), MCP servers under `mcpServers` or `.mcp.json` using `${CLAUDE_PLUGIN_ROOT}`; every component is namespaced `plugin:component`; a Skill runs as `/plugin:name`. `claude plugin validate <path>` returns pass / pass-with-warnings / fail and (v2.1.281+) also checks each MCP entry, flagging a header value that looks like a literal credential. **Taken**: this is the Claude_Code_Plugin layout exactly; `claude plugin validate` is a Merge_Gate check (Requirement 14.4). A `CLAUDE.md` at the plugin root is not auto-loaded, so every always-on rule goes in a Skill or hook (Requirement 14.7).
- **Codex** (codex-cli 0.172.0 on this machine; [developers.openai.com plugins/build](https://developers.openai.com/codex/plugins/build), [skills](https://developers.openai.com/codex/skills), [non-interactive mode](https://developers.openai.com/codex/noninteractive)). A skill is `SKILL.md` + optional `scripts/`/`references/`/`assets/`; a plugin is `.codex-plugin/plugin.json` (compat layout, still supported) with `skills: "./skills/"` and `mcpServers`/`.mcp.json`, or the portable root `plugin.json`. Repo policy lives in `AGENTS.md`, repo-local skills in `.agents/skills/`. Codex invokes a skill with `$name`. **Taken**: the Codex_Plugin uses the `.codex-plugin/plugin.json` compat layout with `.mcp.json` and an `AGENTS.md` template block, as Requirement 15 names.
- **Cursor** (cursor-agent 2026.12.02 on this machine; [cursor.com rules](https://cursor.com/docs/context/rules), [plugins](https://cursor.com/docs/plugins)). Rules are `.cursor/rules/*.mdc` with front matter `alwaysApply`/`description`/`globs`; a plugin bundles `rules/`, `skills/`, `agents/`, `commands/`, `mcp.json`, `hooks/`; `mcp.json` uses `${CURSOR_PLUGIN_ROOT}`; project config is `.cursor/mcp.json`, global `~/.cursor/mcp.json`; `cursor-agent mcp list` / `list-tools <id>` list servers and tools. **Taken**: the Cursor_Plugin layout and the `cursor-agent mcp list-tools` evidence step (Requirement 16.3).
- **MCP TypeScript SDK**: `@modelcontextprotocol/sdk` latest is **1.32.2** (checked on npm 09/12/2026), peer `zod ^3.25 || ^4.0`. The v2 split packages (`@modelcontextprotocol/server`, `/core`) need zod 4.2+ and Node 20+. **Decision**: use SDK **1.32.2** with `McpServer`, `registerTool` and `StdioServerTransport`, and bump the project's `zod` from `^3.23.8` to `^3.25` (a safe minor that the current `zod` usage tolerates). Staying on the v1 line avoids the zod-4 migration mid-deadline while keeping stdio in one package.

### Codex CLI as the benchmark driver

Checked on this machine 09/12/2026: `codex --version` → `codex-cli 0.172.0`; `~/.codex/config.toml` sets `model = "gpt-6.2-astra"`, `model_reasoning_effort = "high"`; the local model list includes `gpt-6.2-sol` with reasoning efforts `low, medium, high, xhigh, max, ultra`. The owner's "6.2 sol" resolves to model id **`gpt-6.2-sol`**, reasoning effort **`high`** (offered, so no fallback to medium needed). These exact values go into the Owner approval record before the first scored run (Requirement 20.5).

`codex exec` drives both benchmark arms headless. Key flags (from `codex exec --help` on this machine): `-m <model>`, `-c model_reasoning_effort=high`, `-s <read-only|workspace-write|danger-full-access>`, `-C <dir>` (working root), `--add-dir <dir>`, `--skip-git-repo-check`, `--json` (JSONL event stream on stdout), `-o <file>` (final message), `--output-schema <file>`, `--ignore-user-config`. With `--json`, stdout is JSONL with `thread.started`, `turn.started`, `item.*`, `turn.completed` (whose `usage` object carries `input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`) and `error`. The harness reads token counts from `turn.completed.usage`; when a field is absent it records "not reported" (Requirement 20.10, 21.3). Per-run MCP/skill loading is controlled per arm by pointing Codex at an arm-specific `CODEX_HOME` so the Baseline_Arm sees no Toolkit component and the Toolkit_Arm sees exactly the plugin plus MCP server (Requirement 20.2); `codex mcp add` / `codex plugin` register the Toolkit_Arm components, and `--ignore-user-config` keeps the machine's own global config out of both arms.

### Docs-site visual reference

Crush docs ([crush.charm.land](https://crush.charm.land/), home page and CSS read 09/12/2026) render a custom static build (hashed `/assets/entry-*.css` and `.js`, no public framework marker), with a `nav.sidebar` left navigation, a `main.docs-main` content column, a right `nav.toc` "On this page", a burger drawer for narrow viewports, and page-foot pagination. Dark is the default: background `#2d2c36`, foreground `#d6d3dc`, primary `#6b50ff` (purple), danger `#ff577d`/`#ff388b` (pink), ok `#00ffb2` (teal); the light theme flips to `#f7f6fb`/`#4d4c57`. It carries an llms.txt note ("designed for both humans and agents"). Crush is FSL-1.1-MIT; its logo, the Charmform font (`stuff.charm.land/fonts/charmform`) and artwork belong to Charm. OpenCode ([opencode.ai/docs](https://opencode.ai/docs)) and Kilo Code ([kilocode.ai/docs](https://kilocode.ai/docs)) were read for writing voice (install-first, short second-person sentences, one command per feature). **Taken**: the three-column docs layout, the dark-default pink/purple accent direction, and an llms.txt. **Rejected and forbidden**: copying any Charm logo, wordmark, mascot, artwork, font file or any run of 8+ consecutive words (Requirement 24.3). Our Visual_System tokens, wordmark and logo are original; screenshots live only in the gitignored Design_Reference.

### Demo tools

- **agent-screenplay** (npm `agent-screenplay`, [github.com/gmpetrov/agent-screenplay](https://github.com/gmpetrov/agent-screenplay)). `npx agent-screenplay init` downloads Chromium once, adds its MCP server to Claude Code, Codex and Cursor, and installs a guide. Scenario JSON of `steps` (click/type/callout/say/title/end) renders to 1920×1080 MP4 at 30 fps with an optional GIF; `check` plays without filming, `record` films, `render` re-edits. ffmpeg and the drawing library ship with the package; **Windows needs nothing extra** (the README's platform table lists "Nothing" for Windows). **Taken**: primary Demo_Video tool; its web-recording path needs no system cursor or extra install on Windows.
- **demo-video-skill** (Claude Code skill, [github.com/isaaclins/demo-video-skill](https://github.com/isaaclins/demo-video-skill)). Records a live site into a ≤60 s 1920×1080 MP4; needs Node, ffmpeg, ffprobe and uv; ElevenLabs key optional for voice-over; install steps written for macOS/Linux; viewport 1280×720. **Risk on Windows**: uv is present (0.13.6) but ffmpeg is not installed and the install steps are not Windows-written; if its smoke render fails or exceeds 10 minutes on Windows, its install record is marked "blocked" (Requirement 29.3) and the pipeline proceeds with the working tools plus the existing `record-cast`/agg path.
- **HyperFrames** (Apache 2.0, [github.com/heygen-com/hyperframes](https://github.com/heygen-com/hyperframes)). `npx skills add heygen-com/hyperframes` or `claude plugin marketplace add heygen-com/hyperframes`; renders HTML/CSS/JS to deterministic MP4; needs Node 22.19+ and FFmpeg; Studio Pro ($25/mo) is not used. **Taken**: deterministic HTML→MP4 is ideal for the Benchmark_Table headline shot (shot f) and title cards, which are HTML we control.

### Who rewrites code, and the gaps these findings leave

The requirements' introduction already fixes the user (a team lead or platform engineer owning a migration) and the pain points (logic drift that passes tests, numeric/rounding differences, date/zone/locale, error semantics, the hard dynamic→static direction). RepoTransBench ([arXiv 2412.17744](https://arxiv.org/abs/2412.17744), MIT) and RustRepoTrans ([arXiv 2411.13990](https://arxiv.org/abs/2411.13990)) confirm the difficulty numbers and are the P1 public-subset candidates (see the Benchmark section). The gap Twinport fills: none of the existing tools is a multi-language parity engine packaged as skills, subagents and an MCP server for the coding agents developers already use.

## Architecture

### System context

```mermaid
graph TD
  subgraph Surfaces
    CLI[twinport CLI]
    MCP[MCP_Server stdio]
    PLG[Plugin_Packages: Claude/Codex/Cursor]
  end
  subgraph Core[Parity_Engine core - language-neutral]
    REG[Adapter registry]
    REC[Recorder]
    COD[Trace_Codec]
    REP[Replayer]
    DIF[Differ + Numeric_Policy + Error_Map]
    FUZ[Fuzzer + Edge_Set]
    GATE[Parity_Gate]
  end
  subgraph Reused[Existing engines reused]
    GUARD[Guard]
    AUDIT[Audit_Log]
    STUB[Stub_Gate]
    COST[Cost_Ledger]
    PATCH[Patch_Artifact]
    SIE[SIE context]
    PLAN[Planner]
    REFUSE[Refuse_Path]
  end
  subgraph Harnesses[Per-language runner harnesses - child processes]
    NODE[Node harness TS/JS]
    PY[Python harness]
    GO[Go harness]
  end
  CLI --> Core
  MCP --> Core
  PLG --> MCP
  PLG --> CLI
  Core --> REG
  REC --> COD
  REP --> COD
  DIF --> GATE
  FUZ --> REC
  REG --> NODE
  REG --> PY
  REG --> GO
  Core --> GUARD
  Core --> AUDIT
  GATE --> STUB
  Core --> COST
  GATE --> PATCH
  Core --> SIE
  Core --> PLAN
  Core --> REFUSE
```

Three surfaces call one language-neutral core. The core does nothing language-specific itself; it calls a Source_Adapter or Target_Adapter for the six language-specific steps (discover Units, read a Unit_Signature, build, run one Case, capture stdout, map errors — Requirement 2.1). The core reuses the existing safety and accounting engines. Each adapter drives a per-language runner harness that runs in a child process and speaks one line-delimited JSON protocol over stdin/stdout.

### Module layout

New code lives under `src/engine/`, `src/adapters/`, `src/mcp/`, `src/catalog/`, `src/bench/`, and `src/toolkit-cli.ts`; harness programs live under `harness/node/`, `harness/python/`, `harness/go/`; generated artifacts under `plugins/`, `templates/`, and `site/docs/`. The Legacy_CLI and every existing module keep their paths.

| New module | Role | Writer |
|---|---|---|
| `src/engine/canonical.ts` | Canonical_Value type and equality | Kiro |
| `src/engine/trace-codec.ts` | Trace_File encode/parse/pretty-print, digest | Kiro |
| `src/engine/recorder.ts` | Recorder stage | Kiro |
| `src/engine/replayer.ts` | Replayer stage | Kiro |
| `src/engine/differ.ts` | Differ, Numeric_Policy, Error_Map comparison | Kiro |
| `src/engine/fuzzer.ts` | Fuzzer, Edge_Set, Divergence shrinker | Kiro |
| `src/engine/parity-gate.ts` | Parity_Gate verdict | Kiro |
| `src/adapters/registry.ts` | Adapter registry, the only place a language is named | Kiro |
| `src/adapters/<pair>.ts` | Per-pair Type_Map, Error_Map, toolchain hints | Kiro (maps), Coder (adapter plumbing) |
| `harness/node`, `harness/python`, `harness/go` | Runner harnesses | Coder (Kiro writes the protocol + env injection) |
| `src/mcp/server.ts` | MCP_Server, 9 tools | Kiro |
| `src/catalog/generator.ts` + `templates/` | Catalog_Generator, Skill_Templates | Kiro |
| `src/bench/*` | Benchmark_Harness, scorer, Improvement_Loop | Kiro (scorer/orchestration), Coder (Codex driver plumbing) |
| `scripts/site-build.ts` (extended) + `src/catalog` docs | Docs generator | Kiro (Visual_System, copy), Coder (markdown→HTML plumbing) |

### Adapter registry and the no-language-branch rule

The registry (`src/adapters/registry.ts`) is a map from Language_Pair name to an `AdapterPair` record. The Parity_Engine imports only this registry and the generic `SourceAdapter`/`TargetAdapter` interfaces; a static test (Requirement 2.2) greps every `src/engine/*` file for a comparison against a registered language name and fails on any hit. Each registry entry carries: the Source and Target adapter factories, the Type_Map, the Error_Map, the required toolchain variables, and the install hint printed when a toolchain is missing (Requirement 2.4).

```typescript
export interface AdapterPair {
  pair: string;                       // "typescript->go"
  sourceLang: string;
  targetLang: string;
  source: () => SourceAdapter;
  target: () => TargetAdapter;
  typeMap: TypeMapRow[];              // one row per Canonical_Value type
  errorMap: ErrorMapRow[];           // includes "timeout" -> "timeout"
  toolchains: ToolchainReq[];        // name, versionQuery, installHint, envVars
}

export interface SourceAdapter {
  discoverUnits(repoRoot: string): Promise<UnitRef[]>;
  readSignature(unit: UnitRef): Promise<UnitSignature>;
  runCase(unit: UnitRef, cs: Case, env: PinnedEnv): Promise<Observation>;
  // stdout capture and error mapping happen inside runCase via the harness
}
export interface TargetAdapter {
  build(portDir: string): Promise<BuildResult>;
  runCase(unit: UnitRef, cs: Case, env: PinnedEnv): Promise<Observation>;
}
```

### Runner harness protocol and pinned-environment injection

Each adapter spawns a long-lived child process — Node (`node`) for TS/JS, Python (`py`/`python`) for Python, a compiled Go binary for Go — and speaks **Cases in, Observations out, one JSON object per line** (the go-anything `cases.jsonl` idea, applied live). The harness reads a `Case` line from stdin, applies the Pinned_Environment, runs the Unit once, and writes one `Observation` line to stdout; diagnostics go to stderr only. Each Case runs in a fresh child process (or a fresh V8/interpreter context) so a Case's Observation never depends on earlier Cases, and the pinned seed is reapplied per Case (Requirement 6.3). A 10-second wall-clock limit per Case is enforced by the parent; on timeout the parent kills the child and its process group within 2 s and records a `throw`/`timeout` Observation (Requirement 2.7, 2.8).

Pinned_Environment injection per language (Requirement 6.3), done by Kiro-written harness preamble code:

- **Clock**: Node — override `Date.now`, the `Date` constructor's no-arg form, and `performance.now` to the pinned instant; Python — `freeze` via a monkeypatched `time.time`/`datetime.now`/`datetime.utcnow` installed in the harness before the Unit imports; Go — the target port reads the clock through an injected `now func() time.Time` seam the adapter sets, or, where the Unit calls `time.Now()` directly, the Unit is flagged as an unpinnable clock source and refused (Requirement 6.5).
- **Time zone**: set `process.env.TZ` (Node) / `os.environ["TZ"]` + `time.tzset()` (Python) / `time.Local` via `TZ` (Go) to the Case's zone before the Unit runs.
- **Locale**: Node — pass the BCP 47 tag to `Intl`/`toLocale*` call sites through the harness default locale; Python — `locale.setlocale` with the mapped locale; Go — `golang.org/x/text` language tag passed to the port. A locale the adapter cannot apply makes the Pinned_Environment invalid (Requirement 6.8).
- **Seed**: Node — install a seeded PRNG and replace `Math.random`; Python — `random.seed(seed)`; Go — the port receives a seeded `*rand.Rand`. An unseedable random source is a Nondeterminism_Signal (Requirement 6.5).
- **Env vars**: the child receives only the user-declared Pinned_Environment variables plus the adapter's declared toolchain variables; every other parent variable (LLM and SIE keys included) is stripped (Requirement 6.9), reusing the existing `scrubbedEnv` helper pattern from `scripts/lib/key-source.ts`.

The harness also runs each Case twice in separate child processes during both recording and replay; any field difference between the two runs is a Nondeterminism_Signal (Requirement 6.6, 6.7).

### Control flow of one `port`/`gate` run

```mermaid
sequenceDiagram
  participant U as Caller (CLI/MCP/Skill)
  participant E as Parity_Engine
  participant G as Guard
  participant A as Adapters/Harness
  participant L as Audit_Log
  U->>E: plan + record + (port) + replay + fuzz + gate
  E->>A: toolchain version query (before any LLM call)
  A-->>E: versions (or missing -> stop, print install hint)
  E->>A: Recorder runs Source over Cases (2x per case)
  A-->>E: Observations -> Trace_File (digest)
  E->>E: Nondeterminism scan -> Refuse_Path if signalled
  E->>A: build port; Replayer runs Target over Cases
  A-->>E: target Observations
  E->>E: Differ compares under Numeric_Policy + Error_Map
  E->>G: every write/exec/git/network checked
  E->>L: append verdict to hash chain
  E-->>U: Parity_Report + verdict (exit 0 only on "parity")
```

The Parity_Gate verdict is computed from adapter exit codes and Differ output only; no LLM output enters the verdict (Requirement 5.6). The CLI exits 0 only on "parity" (Requirement 18.2).

## Components and Interfaces

### Parity_Engine stages

**Recorder** (`src/engine/recorder.ts`, Requirement 3). Runs the Source_Adapter once per Case over every Real_Input then every Generated_Input, writing exactly one Trace_File entry per Case in that order. Real_Inputs come from two places: calls to the Unit in the source project's test files whose arguments are all Canonical_Value literals (non-literal calls are skipped and counted), and an optional user fixture file in Trace_File Case format; duplicate Real_Inputs (equal Canonical_Values) keep the first read. For TS/JS a returned promise is awaited within the 10 s limit (fulfilled → return, rejected → throw, unsettled → timeout). A Case the Source cannot produce an Observation for is recorded "unrecordable" with the adapter's reason and excluded from recorded counts; a Unit that ends with zero recorded Cases exits non-zero and writes no Trace_File (Requirement 3.10). The Recorder writes only inside the sandbox output directory and leaves the source checkout byte-identical (Requirement 3.8), enforced through the Guard.

**Trace_Codec** (`src/engine/trace-codec.ts`, Requirement 4). The lossless text format and its parser/pretty-printer. Format: UTF-8, LF only; line 1 is a metadata JSON object (format version, source commit, Unit id, Pinned_Environment, seed, source toolchain name+version, Case counts by origin, SHA-256 digest of the entry lines); each following line is one entry. Values are encoded with an explicit type tag so the distinctions in Requirement 4.7 survive a round trip (null vs undefined, float `1.0` vs integer `1`, empty string vs empty bytes, empty list vs empty set, list vs set with the same members). See Data Models for the encoding. The pretty-printer sorts map entries and set members deterministically and escapes every control character inside a value so no entry spans two lines; equal metadata+entries always print byte-identically. Limits (Requirement 4.8): depth ≤ 64, entry line ≤ 1,048,576 bytes, file ≤ 100,000 entries and ≤ 67,108,864 bytes. Malformed input returns a 1-based line number and one named reason, and zero entries for that file.

**Replayer** (`src/engine/replayer.ts`, Requirement 5). After the target build passes, runs the Target_Adapter over every non-unrecordable Case, once per (zone, locale) the Case was recorded under, under the Trace_File's Pinned_Environment. It verifies the Trace_File digest against its entries before running any Case; a mismatch stops replay with verdict "trace tampered" and records both digests in the Audit_Log (Requirement 5.7).

**Differ** (`src/engine/differ.ts`, Requirements 5, 8, 9, 36). Compares each target Observation with the recorded source Observation on: outcome kind; returned Canonical_Value under the Numeric_Policy; mapped error kind under the Error_Map; error message only where message matching is set; stdout code-point-by-code-point after `\r\n`→`\n`; and post-call mutable-argument state where Requirement 36 applies. It reports every Divergence (no cap), one per Case choosing the first applicable kind in the order outcome → unmapped error → error kind → error message (Requirement 9.6). Numeric_Policy and Error_Map are detailed in Data Models.

**Fuzzer** (`src/engine/fuzzer.ts`, Requirement 7). Generates each Generated_Input from the Unit_Signature and a seed, delivering identical Canonical_Values to both adapters. It emits one Case per Edge_Set value per parameter whose type has an Edge_Set, every applicable integer tuple, and N random Cases (default 200). On a Divergence it shrinks the diverging Case (≤1,000 steps or 60 s, each accepted step moves numbers toward 0 or shortens collections and still diverges on the same field), records the shrunk Case's source Observation into the Trace_File and recomputes the digest. Generation is reproducible for the same seed, signature and budget, on and across machines (Requirement 7.9), by using a counter-based seeded PRNG (splitmix64-seeded) shared by all three harnesses.

**Parity_Gate** (`src/engine/parity-gate.ts`, Requirements 5, 10). Verdict "parity" only when the target build exits 0, the Stub_Gate finds zero markers, at least 1 Case replayed, and the Differ reports zero Divergences (unrepresentable Cases count as Divergences). Otherwise "failed" with the first failing check named ("build", "stub", "no cases", "divergence"), or "trace tampered". It appends one Audit_Log entry (Unit id, verdict, Case counts by origin, Divergence count, Trace_File digest) and writes a Patch_Artifact only on "parity".

### Reuse of existing safety and accounting engines

- **Guard** (`src/guard.ts`): extended so every Recorder/Replayer/Fuzzer/MCP/CLI write, exec, git and network action passes through `Guard.check` before it runs, recording the rule id and outcome in the Audit_Log (Requirement 10.3). The sandbox output directory becomes the per-run directory; the existing rules (write outside sandbox denied, `git push` denied, commit/checkout on source denied, secret-file read denied, non-SIE/LLM host denied, write without `--approve` gated, `G-DENY-8` for PR/upstream push) carry over unchanged and now apply to every target language.
- **Audit_Log** (`src/audit.ts`): reused verbatim for run logs, the MCP session log (one per server process), and the Iteration_Log; `AuditLog.verifyChain` is the audit-chain verification the evidence check and `audit verify` call.
- **Stub_Gate** (`src/verifier/stub-gate.ts`): its markers extend to every P0 target language, adding Python `pass`-only bodies and `raise NotImplementedError`, and JS/TS `throw new Error("not implemented")` (Requirement 10.6); Rust `todo!()`/`unimplemented!()` and C# `throw new NotImplementedException()` for the P1 pairs (Requirement 12.4).
- **Cost_Ledger** (`src/cost.ts`): reused for LLM tokens per model and SIE calls per capability; a run with no LLM/SIE records zeros, and the benchmark per-token price table is committed with the Owner approval record.
- **Refuse_Path**: a Unit with any Nondeterminism_Signal is refused before any LLM call, writing zero files and recording the signal (kind, file, line) in the Audit_Log.

### MCP_Server

`src/mcp/server.ts` uses `@modelcontextprotocol/sdk@1.32.2`: a `McpServer` connected through `StdioServerTransport`, with nine tools registered via `registerTool`, each carrying a zod input schema that names every field, its type, and whether it is required (Requirement 13.2). stdout carries only MCP protocol messages; diagnostics go to stderr (Requirement 13.1).

| Tool | Input (required) | Output | Notes |
|---|---|---|---|
| `list_pairs` | — | registered Language_Pairs with priority and verified flag | read-only |
| `plan` | `repoRoot`, `pair` | Units with signatures and dependency order | read-only |
| `record` | `pair`, `unit`, `configPath` | Trace_File path, digest, Case counts | gated write |
| `replay` | `pair`, `unit`, `tracePath`, `portDir` | Divergence count, verdict, Parity_Report path | gated write |
| `fuzz` | `pair`, `unit`, `seed`, `budget`, `portDir` | Divergence count, verdict, Parity_Report path | gated write |
| `gate` | `pair`, `unit`, `tracePath`, `portDir` | verdict, failing check, Parity_Report path | decides done |
| `parity_report` | `reportPath` | report JSON | read-only |
| `audit_verify` | `auditPath` | chain intact / first broken line | read-only |
| `evidence_check` | `root?` | pass/fail with problems | read-only |

Every tool call, including one that failed validation or was denied, appends one entry to the session Audit_Log before the response is sent, so `audit_verify` over it reports an unbroken chain (Requirement 13.4). Each proposed write/exec/git/network action is passed to the Guard; on "allowed" it runs, on "needs-approval" or "denied" the tool returns "approval required" / "denied" with the Guard rule id and runs nothing (Requirement 13.3). Write approval comes only from the server's start-time `--approve` flag; any `approve` field inside tool arguments is treated as no approval (Requirement 13.9). A request to read `.env`, `.env.local` or any Guard-secret path — including via `..`, an absolute path, or a different letter case — is denied under the secret-file rule and returns no file content (Requirement 13.5). Schema-invalid or missing-item calls return a structured error naming each bad field and keep the session answering later calls (Requirement 13.8).

### Plugin packaging: one source, three outputs

```mermaid
graph LR
  T[templates/ Skill_Templates + registry] --> GEN[Catalog_Generator]
  GEN --> C[plugins/claude]
  GEN --> X[plugins/codex]
  GEN --> R[plugins/cursor]
  GEN --> D[site/docs Skills and agents page]
```

The Catalog_Generator (`src/catalog/generator.ts`) is the single source of truth. It reads the Skill_Templates and the Language_Pair list and renders, deterministically (LF endings, no timestamp/path/user/machine name — Requirement 17.4), the three Plugin_Packages and the Docs_Site catalog page. The three packages hold the same Skill and Subagent names and counts; a same-named `SKILL.md` pair differs only in the invocation lines (`/plugin:name` for Claude, `$name` for Codex, the Cursor form) (Requirement 15.3, 16.4). Each package's shell:

- **plugins/claude**: `.claude-plugin/plugin.json` (name = `twinport`), `skills/<name>/SKILL.md`, `agents/<name>.md`, and one `mcpServers` entry starting the MCP_Server over stdio via `${CLAUDE_PLUGIN_ROOT}`; no `CLAUDE.md` at root (Requirement 14.1, 14.7). Validated by `claude plugin validate plugins/claude` at the Merge_Gate.
- **plugins/codex**: `.codex-plugin/plugin.json` with `skills: "./skills/"` and `mcpServers: "./.mcp.json"`, a `.mcp.json` stdio entry naming keys only by env-var name, and an `AGENTS.md` template block delimited by one start and one end marker stating the parity rule and the command order (Requirement 15.1, 15.2, 15.5).
- **plugins/cursor**: `rules/*.mdc` (at least one `alwaysApply: true` with a non-empty description stating the parity rule and the record/replay/fuzz/gate commands), `skills/`, `agents/`, and an `mcp.json` with exactly one stdio entry using `${CURSOR_PLUGIN_ROOT}` (Requirement 16.1).

No manifest, `.mcp.json`/`mcp.json`, or README/Docs snippet holds a key value; each names keys by env-var name only, checked by Secret_Scan (Requirement 32.6).

### Catalog_Generator: 36 Skills and 6 Subagents

The generator renders one Skill per (P0 Language_Pair × task kind) over 9 task kinds — plan a module, record behavior, port one unit, replay and fix divergences, fuzz numeric edges, pin clock and locale, map errors, review a port, write the Patch_Artifact — giving **36 Skills for 4 pairs** (Requirement 17.1), and one Subagent per role over 6 roles — planner, recorder, porter, parity reviewer, numeric auditor, safety reviewer (Requirement 17.2). Each Skill description names source language, target language and task kind; each name is 1–64 chars of lowercase letters, digits and hyphens, unique within its kind (Requirement 17.8). A Skill that tells the agent to create/edit/delete any file other than a Trace_File/Parity_Report/Audit_Log entry must instruct it to run the Parity_Gate after its last change and report done only at "parity" (Requirement 17.7); the Catalog check fails any such Skill that lacks it. The README/Homepage/Docs print only the live Skill and Subagent counts from the generator output (Requirement 17.3), and the Catalog check re-runs the generator and fails on any committed-vs-fresh difference, missing generated file, or stray file in the Catalog directories (Requirement 17.5). A Skill_Template that references a parameter with no value for a pair, or fails to render, exits the generator non-zero and leaves committed files unchanged (Requirement 17.9). Under the Deadline cut order the generator still renders ≥24 Skills and 6 Subagents and the same task kinds for every shipped pair (Requirement 17.10).

### twinport CLI command map

`src/toolkit-cli.ts` exposes 11 commands under `twinport`; `--help` lists all 11 (Requirement 18.1). The `package.json` `bin` maps both `twinport` → the Toolkit_CLI and `migration-agent` → the Legacy_CLI (Requirement 18.5, 23.8).

| Command | Purpose | LLM? |
|---|---|---|
| `init` | write the run configuration file with Pinned_Environment defaults | no |
| `pairs` | print registered pairs, or a pair's Type_Map + Error_Map | no |
| `plan` | discover Units and dependency order | no |
| `record` | record the source into a Trace_File | no |
| `replay` | replay a Trace_File against a port | no |
| `fuzz` | generate+differential-fuzz a Unit | no |
| `gate` | the definition of done; exit 0 only on "parity" | no |
| `port` | plan→record→port(LLM)→replay→fuzz→gate for one Unit | yes |
| `bench` | run the Benchmark_Harness | yes |
| `report` | print a run report; `report --serve` the dashboard (P1) | no |
| `audit verify` | audit-chain verification of an Audit_Log | no |

`init`, `pairs`, `record`, `replay`, `fuzz`, `gate`, `report` and `audit verify` make zero LLM calls and complete with no LLM key set (Requirement 18.8). Unknown command/flag, missing argument, or a non-existent input path exits code 2 before any LLM call with the usage line on stderr and no file written (Requirement 18.6). Every command's `--help` lists each flag with a one-line description and an example, checked by a test (Requirement 18.4). The Legacy_CLI keeps `plan`, `migrate`, `ab`, `demo`, `report` with their commit-`9860492` flags and exit codes (verified on this machine: no-arg exit 0, unknown command exit 1); a regression test in the Merge_Gate asserts these on no-LLM paths (Requirement 1.7).

### Benchmark_Harness on Codex CLI

`src/bench/` runs the Task_Set in both arms on Codex CLI and scores by replaying the Held_Out_Trace. Driver (`codex exec`): model `gpt-6.2-sol`, reasoning effort `high` (`-c model_reasoning_effort=high`), `--json` for the JSONL event stream, `-s workspace-write`, `-C <task checkout>`, `--skip-git-repo-check`, `--ignore-user-config`, and a per-arm `CODEX_HOME` that holds exactly the arm's plugin/MCP configuration. The harness records per run (Requirement 20.4): Codex name+version, requested model id, provider-returned model name, task id, arm, start/end UTC to the second, exit status, unique run id; token counts come from `turn.completed.usage` (`input_tokens`, `cached_input_tokens`, `output_tokens`, `reasoning_output_tokens`), "not reported" when absent. Both arms get byte-identical prompt text, the same working-tree snapshot (tree digest equal after excluding the plugin/MCP config files), a 1200 s wall limit, and alternating first-run order by Task_Set position (Requirement 20.1, 20.7). A pre-run check records the loadable plugins/skills/MCP servers at project and user level; the Baseline_Arm list must contain no Toolkit component and the Toolkit_Arm list must equal it plus the Toolkit plugin and MCP server and nothing else, or the run is recorded "failed" with "arm configuration mismatch" (Requirement 20.2, 20.8). When the Codex process exits or is stopped, the scorer replays the Held_Out_Trace with the same scorer version for both arms; parity requires the port to build and show zero Divergences (Requirement 20.3). The first scored run requires a committed Owner approval record matching the configured agent/model/effort; runs stop at the cost cap or the Run-count cap of **400** (Requirement 20.5).

**Task-set sourcing plan** (Requirement 19). The Task_Set holds 20–40 Benchmark_Tasks, ≥5 per shipped P0 pair, each one Unit (file + symbol) from a public repo at a full 40-char commit SHA with an OSI-approved SPDX licence, no two sharing repo+commit+file+symbol (Requirement 19.1, 19.2). Per pair, at least one task carries each of the tags integer-division-or-remainder, rounding, date-time-or-locale and error-path, with the tagged source line recorded (Requirement 19.3). Concrete candidate repos and functions, all permissively licensed and clonable without credentials, pinned at a chosen commit:

- **TypeScript→Go**: `date-fns/date-fns` (MIT) — `isValid` (the existing proven Unit, Requirement 11.2), `getDaysInMonth`, `differenceInCalendarDays` (date-time); `sindresorhus/pretty-ms`-style helpers vendored as TS where applicable.
- **Python→Go**: `python/cpython` `Lib/colorsys.py` (PSF, permissive) — `rgb_to_hls`, `hls_to_rgb` (rounding/float); `Lib/fractions.py` helpers and `Lib/calendar.py` `weekday`, `isleap`, `monthrange` (integer division, date); a money example from `python-money`-style MIT libs for rounding/half-even.
- **JavaScript→TypeScript**: `sindresorhus/ms` (MIT) parse/format (string+integer, error-path on bad input); `lodash` (MIT) number helpers `clamp`, `round`, `inRange` (rounding, integer).
- **Python→TypeScript**: `cpython` `colorsys` again as a cross-check, plus a small MIT date library's `parse`/`format` for date-time-or-locale and an `error-path` function that raises `ValueError`.

Each task is cloned with `git clone` and checked out at its pinned 40-char SHA by the harness into a per-task directory outside the agent's writable root; the licence file at that commit is verified against the recorded SPDX id, and the Task_Set file's commit time precedes the first scored run (Requirement 19.5). The Held_Out_Trace of every task is recorded twice under the same Pinned_Environment with ≥1 Real_Input and ≥50 Generated_Inputs covering each argument's Edge_Set, accepted only when both recordings share a digest and no Nondeterminism_Signal fires, and its seed differs from every Fuzzer seed the Toolkit_Arm uses (Requirement 19.4, 19.6).

**Dev/Test split and held-out storage** (Requirement 38.6, 38.8, 19.4). The Task_Set file assigns each task to Dev_Split or Test_Split by a seeded per-pair draw (seed recorded in the file), with the Test_Split holding 40–50% of tasks and ≥2 of each P0 pair per split; the assigning commit precedes Iteration 1's first run. Held_Out_Traces, their seeds, and the per-task Divergences/Parity_Reports/final ports of Test_Split runs live under a directory outside every path handed to the analysis and change steps; the file-path list each Iteration records contains no path under it. A separate, machine-readable rule in `npm run checks` (Requirement 38.9) fails any change-step commit that writes a Benchmark_Task id, repo URL, or source file+symbol into a Skill, Subagent prompt, adapter, Fuzzer, Edge_Set or Benchmark_Harness file (excluding the Task_Set, Held_Out_Trace files and test fixtures).

**Improvement_Loop orchestration** (Requirement 38). `src/bench/loop.ts` runs Iterations overnight, each in three ordered steps: a benchmark step (Toolkit_Arm over Dev_Split and Test_Split at one Toolkit commit), an analysis step (reads Dev_Split run records/Parity_Reports/Divergences/Held_Out_Traces, writes a findings file), and a change step (changes Skills, Subagent prompts, adapters, Fuzzer, Edge_Set or Benchmark_Harness). The loop is **resumable**: an append-only, hash-chained Iteration_Log in the Evidence_Directory holds one entry per Iteration (number from 1, Toolkit commit SHA, Task_Set digest, per-arm per-split results in the Requirement 21.1 columns, every run id started, the change summary with commit SHAs, the file-path list given to analysis/change, status completed/incomplete with reason, and the previous entry's SHA-256). On restart the loop reads the last entry and continues at the next Iteration number; a run already in progress at a cap or the Merge_Gate deadline finishes within its 1200 s limit, then the loop stops and records the current Iteration "incomplete" unless its benchmark step finished every planned run (Requirement 38.12). Every change-step change is a normal commit on the Pivot_Branch made only after `npm run checks` exits 0, with no amend/rebase/reset/force push (Requirement 38.2). A Task_Set digest change after Iteration 1 stops the loop with "Task_Set changed" (Requirement 38.7). The evidence check cross-checks run ids between the Cost_Ledger and the Iteration_Log, the Iteration numbering, and the chain (Requirement 38.5).

### Site and docs generator

The Homepage and Docs_Site are plain static HTML/CSS with a tiny JS layer (theme toggle, copy button, "On this page" drawer), built by an extended `scripts/site-build.ts`. Today `site-build` injects Evidence_Index values into `site/index.html`; it gains a **docs generator** mode that renders `site/docs/*.html` from markdown sources plus the Catalog page the Catalog_Generator emits, applying the Visual_System and the left-nav/right-TOC layout. The build writes seven docs pages (Getting started, Install, Skills and agents catalog, Language pairs, Parity engine, Benchmark, Safety), an `llms.txt` listing each page once with an absolute URL and ≤160-char summary, and the Homepage. Keeping a tiny JS build (no framework) matches the existing `site/copy.js` approach and the `_headers` CSP (`script-src 'self'`, `connect-src 'none'`), and makes the no-JS fallback (Requirement 27.3) straightforward: all text and links render server-side, dark theme applies via CSS `prefers-color-scheme` plus a `data-theme` attribute, and the toggle/copy controls are hidden without JS.

**Visual_System** (`site/styles.css`, Requirement 24). One shared stylesheet defines every colour, the type scale and spacing as CSS custom properties; no other stylesheet, inline style or HTML attribute in `site/` carries a literal colour (Requirement 24.6). Dark is the default (page background relative luminance ≤ 0.02) with a light alternate (≥ 0.85); the primary accent is pink (HSL hue 300–345°, saturation ≥ 60%) and the secondary is purple (250–299°, ≥ 60%) — the Crush-adjacent direction drawn fresh, not copied. Body text meets 4.5:1 (7:1 in dark), large text and controls 3:1, in both themes (Requirement 24.5). Fonts are OFL/Apache/MIT only (for example Inter under OFL), listed with author and licence in `site/CREDITS.md`; the pixel wordmark is original SVG built from equal square cells on one shared grid with only horizontal/vertical edges, with light- and dark-background variants (Requirement 24.4). The theme choice (set via the toggle) persists across pages in the same browser via `localStorage`; with no stored choice the dark theme renders whatever the OS setting is (Requirement 24.7, 27.2). The gitignored Design_Reference holds the Crush screenshots and the Style_Reference passages and never appears in the build output or any commit (Requirement 24.1, 25.11).

**Docs layout** (Requirement 26, 27). At ≥1024 px every page shows left nav → content → right TOC in that order; the right TOC lists every H2/H3 with a unique anchor id; below 1024 px the right TOC is hidden and a collapsed "On this page" control above the first H2 lists the same entries and works by pointer, keyboard and with JS disabled. At 390 px no page scrolls horizontally, body text is ≥16 px, and every control outside running text has a ≥44×44 px tap area.

**Checks** on the built site:
- **Site check** (Requirement 27.4, 27.7): scans every built HTML page and fails on a broken internal link/image/`#` anchor, a missing `alt`, a page with ≠1 `h1`, a Homepage number with no Evidence_Index entry, a prose sentence longer than the Style_Guide maximum, or a claim-check failure; exits 0 only on zero failures.
- **Claim check** (Requirement 22.6): scans README, every built Homepage/Docs page, `llms.txt` and the Demo_Video/Demo_GIF text inputs for Restricted_Claims and Banned_Word_List words, honouring the allowlist (never for the Homepage) and the measured-fraction and third-party-citation exceptions; prints files scanned and accepted matches on pass. Reuses `scripts/lib/banned-words.ts`.
- **Style_Guide** (`docs/style-guide.md`, Requirement 25.12): derived from the Style_Reference, stating a maximum prose sentence length in words, second-person active voice, and the feature→one-sentence→command introduction pattern, citing each reference site by URL. An overlap check at the Merge_Gate reports zero runs of 8+ consecutive words shared with any Style_Reference passage (Requirement 25.14).

Deploy stays on Cloudflare Pages via `npx wrangler pages deploy` to a project named `twinport`, preview-branch only until the Merge_Gate, keeping the existing `_headers` CSP values and the live `verifiable-migration-agent.pages.dev` serving the Submission_Branch build (Requirement 28).

### Demo pipeline

```mermaid
graph TD
  I[Install Demo_Tools: agent-screenplay, demo-video-skill, hyperframes] --> S[Smoke render each -> working/blocked record]
  S --> SEC[Secret_Scan every text input]
  SEC --> V[Render 6-shot Demo_Video + 1-run Demo_GIF from real runs]
  V --> OW[Owner watches 1x -> pass/fail record]
  OW --> EV[Commit GIF, link video, Evidence_Index entries]
```

Kiro installs the three Demo_Tools, writes one install record each (tool, version, command, exit code, date, OS, outcome), and runs a ≤10 s smoke render per tool; a tool whose install or smoke render exits non-zero, writes no output, or exceeds 10 minutes on Windows is marked "blocked" and the pipeline continues with the working tools plus the existing `scripts/record-cast.ts`+agg path (Requirement 29). The Demo_Video shows six shots from real runs with run ids on screen ≥2 s (agent porting with the Toolkit; the Parity_Gate blocking a port with a named Divergence; the fixed port passing; a Refuse_Path refusal writing zero files; the Guard denying `git push`; the Benchmark_Table headline), total 60–150 s, ≥1920×1080; a hand-written blocked port carries an on-screen caption for all of shot (b) (Requirement 30.1, 30.2). The Demo_GIF shows one Parity_Gate run from typed command to verdict, ≤60 s, ≤10 MB, ≥900 px wide. Secret_Scan runs on every render text input before each render; a finding stops the render until removed; the Owner watches each recording at 1x before it is committed; a key visible in any frame discards the recording (Requirement 30.6–30.8). The `agent-screenplay` web path needs nothing extra on Windows (confirmed in research), so it is the default filming tool; HyperFrames renders the HTML title/headline cards; `demo-video-skill` is used only if its Windows smoke render passes.

### Secret hygiene for the new surfaces

Every new surface routes through the existing redaction and scan (Requirement 32). The MCP session log and every Trace_File (captured stdout and recorded env vars included) pass through `redact` before writing (Requirement 32.7), reusing `src/redact.ts`. Benchmark transcripts of both arms have every authorization/API-key/key value replaced with `[redacted]` before the transcript is written; if redaction cannot complete or a scan still finds a match, no transcript is written and the task+arm is recorded failed with "transcript redaction" (Requirement 32.3, 32.8). `npm run checks` runs Secret_Scan over the Plugin_Packages, the Catalog, MCP session logs, Trace_Files, both arms' transcripts, the Demo_Tools inputs and the `site/` build output (Requirement 32.2). The `.githooks/pre-commit` hook keeps scanning staged files and the Merge_Gate fails if `git config core.hooksPath` is not `.githooks` on the merge machine (Requirement 32.4). The test suite adds, for each of the plugin manifest, MCP session log, Trace_File, benchmark transcript and Demo_Tools input, one planted-fake-key fixture Secret_Scan reports (correct path+line) and one clean fixture it passes (Requirement 32.9).

## Data Models

### Canonical_Value

The language-neutral value representation, tagged so no distinction is lost. In TypeScript it is a discriminated union; on the wire (in Trace_File entries and the harness protocol) it is a JSON object with a `t` type tag and a `v` payload.

```typescript
export type Canonical =
  | { t: "null" }
  | { t: "undefined" }                        // JS/TS only
  | { t: "bool"; v: boolean }
  | { t: "int"; v: string }                   // arbitrary precision, decimal digits
  | { t: "float"; v: "nan" | "inf" | "-inf" | "-0" | string } // binary64; string is a round-trippable decimal
  | { t: "str"; v: string }                   // Unicode code points; lone surrogates escaped \uXXXX
  | { t: "bytes"; v: string }                 // base64
  | { t: "list"; v: Canonical[] }
  | { t: "map"; v: [Canonical, Canonical][] } // key order normalised on print
  | { t: "set"; v: Canonical[] }              // member order normalised on print
  | { t: "datetime"; v: { ms: string; zone?: string } } // ms since epoch (int string), optional IANA zone
  | { t: "decimal"; v: string };              // exact digit string, sign kept
```

Encoding rules that preserve the Requirement 4.7 distinctions: `null` and `undefined` are different tags; `{t:"float",v:"1"}` (printed `1.0`) differs from `{t:"int",v:"1"}`; `{t:"str",v:""}` differs from `{t:"bytes",v:""}`; an empty `list` differs from an empty `set`; a `list` and a `set` with the same members differ by tag. Floats keep NaN, ±Infinity and −0 as distinct literals; integers are exact beyond ±2^53; decimals compare as exact digit strings, so `"1.10"` and `"1.1"` stay distinct in a Trace_File (Requirement 4.5); the Differ then compares decimals after removing trailing fractional zeros and a dangling point (`"1.50"` = `"1.5"`, `"2.0"` = `"2"`, `"-0"` ≠ `"0"`, Requirement 8.2, `src/engine/numeric-policy.ts`). The float payload for a finite value is the shortest decimal string that round-trips to the same binary64, so two floats differing in the last bit print as different text and −0 prints as `-0` (Requirement 8.9).

Equality (`src/engine/canonical.ts`) follows Requirement 4.5: same tag; NaN = NaN; −0 ≠ +0 (unless a float tolerance folds them, Requirement 8.5); ±Infinity kept; ints exact; strings code-point by code-point with lone surrogates kept; decimals as exact digit strings (the Differ's Numeric_Policy normalises them, Requirement 8.2); datetimes equal in ms and zone, absent zone ≠ any named zone; lists ordered; maps and sets order-independent.

### Trace_File

Line 1 metadata object, then one entry per line, LF endings.

```
{"v":1,"commit":"<40-char sha>","unit":"pkgs/core/src/isValid/index.ts#isValid",
 "env":{"instant":"2026-01-15T12:00:00.000Z","zones":["UTC"],"locales":["en-US"],"seed":1,
        "vars":{},"defaults":["instant","zones","locales","seed","vars"]},
 "seed":1,"toolchain":{"name":"node","version":"v22.23.5"},
 "counts":{"real":4,"generated":37,"unrecordable":0},"digest":"<sha256 of entry lines>"}
{"origin":"real","seed":1,"zone":"UTC","locale":"en-US","args":[{"t":"null"}],
 "obs":{"kind":"return","value":{"t":"bool","v":false},"stdout":"","mutated":[]}}
{"origin":"generated","seed":1,"zone":"UTC","locale":"en-US","args":[{"t":"float","v":"nan"}],
 "obs":{"kind":"return","value":{"t":"bool","v":false},"stdout":"","mutated":[]}}
{"origin":"generated","zone":"UTC","locale":"en-US","args":[{"t":"str","v":"x"}],
 "obs":{"kind":"throw","error":{"mappedKind":"RangeError->panic","message":"invalid"},"stdout":"","mutated":[]}}
```

An entry holds: `origin` (real/generated), `seed`, `zone`, `locale`, `args` (Canonical tuple), and `obs` (outcome kind; `value` on return or `error.{mappedKind,message}` on throw; `stdout`; `mutated` post-call state for mutable args under Requirement 36). An unrecordable Case is `{"origin":...,"unrecordable":{"reason":"..."}}`. The `digest` is the SHA-256 of the UTF-8 bytes of the entry lines in order; the Fuzzer recomputes it after appending a shrunk Case (Requirement 7.7).

### Parity_Report

```typescript
export interface ParityReport {
  unit: string;
  verdict: "parity" | "failed" | "trace tampered";
  failingCheck?: "build" | "stub" | "no cases" | "divergence";
  counts: { real: number; generated: number; unrecordable: number; replayed: number; notReplayed: number };
  byCombo: { zone: string; locale: string; real: number; generated: number }[];
  numericPolicy: { kind: "exact" | "absolute" | "relative"; tolerance?: string; reason?: string };
  seed: number;
  traceDigest: string;
  skippedRealInputs: number;                 // non-literal test calls skipped
  nondeterminism?: { kind: string; file: string; line: number }[];
  divergences: Divergence[];                 // no cap
  buildExitCode?: number; buildTail?: string; // last 50 lines on build failure
}
export interface Divergence {
  case: Canonical[]; origin: "real" | "generated"; zone: string; locale: string;
  kind: "value" | "type" | "overflow" | "outcome" | "unmapped error" | "error kind" | "error message" | "mutation" | "unrepresentable";
  fields: string[];                          // compared fields that differ
  source: ObservationView; target: ObservationView;
  shrunkFrom?: Canonical[];                   // original case when this is a shrunk case
}
```

Every number the report prints that reaches a surface gets an Evidence_Index entry (Requirement 33).

### Iteration_Log

Append-only, hash-chained (reusing `AuditLog`): one entry per Iteration with `{iteration, toolkitCommit, taskSetDigest, results:{arm,split,columns...}, runIds:[], change:{summary, commitShas:[]}, pathsGivenToAnalysisAndChange:[], status:"completed"|"incomplete", reason?, prevHash}`. The evidence check verifies the chain and the run-id cross-reference with the Cost_Ledger (Requirement 38.4, 38.5).

### Type_Map and Error_Map for the four P0 pairs

Each registry entry carries a Type_Map with one row per Canonical_Value type (target type with integer width, or "unsupported") and an Error_Map including `timeout`→`timeout`. The tables below are the committed starting point; the Docs_Site Language pairs page prints each in full with the exact toolchain versions used in evidence runs (Requirement 11.6).

**Type_Map (target types by pair):**

| Canonical type | TS→Go | Python→Go | JS→TS | Python→TS |
|---|---|---|---|---|
| null | `nil` | `nil` | `null` | `null` |
| undefined | unsupported | unsupported | `undefined` | unsupported |
| bool | `bool` | `bool` | `boolean` | `boolean` |
| int | `int64` (±2^63−1) | `int64` | `number`/`bigint` (±2^53−1 as number) | `number`/`bigint` |
| float | `float64` | `float64` | `number` | `number` |
| string | `string` | `string` | `string` | `string` |
| bytes | `[]byte` | `[]byte` | `Uint8Array` | `Uint8Array` |
| list | `[]T` | `[]T` | `T[]` | `T[]` |
| map | `map[K]V` | `map[K]V` | `Map` | `Map` |
| set | `map[T]struct{}` | `map[T]struct{}` | `Set` | `Set` |
| datetime | `time.Time` | `time.Time` | `Date` (+ zone) | `Date` (+ zone) |
| decimal | `shopspring/decimal` or `string` | `string` | `string` | `string` |

An integer outside the target width is an "overflow" Divergence unless the target value equals the source exactly (Requirement 8.8).

**Error_Map (source error kind → target error kind), per pair:**

- **TS→Go**: `RangeError`→panic `ErrRange`; `TypeError`→panic `ErrType`; `Error`→returned `error`; rejected promise→returned `error`; `timeout`→`timeout`.
- **Python→Go**: `ValueError`→returned `error` sentinel `ErrValue`; `TypeError`→`ErrType`; `KeyError`→`ErrKey`; `ZeroDivisionError`→panic `ErrDivByZero`; `timeout`→`timeout`.
- **JS→TS**: `RangeError`→`RangeError`; `TypeError`→`TypeError`; `Error`→`Error`; rejected promise→rejected promise; `timeout`→`timeout`.
- **Python→TS**: `ValueError`→`RangeError`; `TypeError`→`TypeError`; `KeyError`→`Error` subclass `KeyError`; `ZeroDivisionError`→`RangeError`; `timeout`→`timeout`.

Two source kinds may map to one target kind; a source kind absent from the map is an "unmapped error" Divergence that fails the port (Requirement 9.5).

### Numeric_Policy

The Differ compares every number at any depth in the Canonical type it carries (Requirement 8.1): ints by exact value; decimals by normalised digit string keeping sign (Requirement 8.2); floats by exact binary64 (so `0.30000000000000004` ≠ `0.3`). Mixed types at the same position are a "type" Divergence (Requirement 8.3). With no declared tolerance: NaN=NaN, +Inf only =+Inf, −Inf only =−Inf, −0 ≠ +0 (Requirement 8.4). With a declared per-Unit tolerance (absolute `|s−t|≤t`, or relative `|s−t|≤t·max(|s|,|t|)`), finite floats fold within it, −0 and +0 become equal, NaN/Inf rules stay, and int/decimal stay exact (Requirement 8.5). A tolerance needs a non-empty reason ≤500 chars, a finite value > 0, relative ≤ 1, not both kinds, and a Unit that exists, else the CLI stops before recording with the failing rule named (Requirement 8.7).

### Edge_Set

Fixed per Canonical type (Requirement 7.2–7.5), shared by all three harnesses so both sides see identical values:

- **int**: 0, 1, −1, −2147483648, 2147483647, −9223372036854775808, 9223372036854775807, 2^53−1, 2^53, 2^53+1; plus, for ≥2 int params, the tuples (−5,3), (5,−3), (−5,−3), (5,0) on the first two.
- **float**: 0, −0, NaN, +Inf, −Inf, 5e−324, 1.7976931348623157e308, 0.1, 0.5, 1.5, 2.5, −0.5, 2.675, 1e21.
- **string**: "", " ", decomposed "Việt" (e + U+0323 + U+0302), U+1F600, "שלום", 10,000×"a".
- **datetime**: 0 ms; 2024-02-29T00:00:00Z; −1 ms; 2026-03-08T07:00:00Z and 2026-11-01T06:00:00Z zone America/New_York; 2026-03-29T01:00:00Z and 2026-10-25T01:00:00Z zone Europe/Berlin; 253402300800000 ms.

Types with no Edge_Set (bool, null, undefined, bytes, list, map, set, decimal) get random values only (Requirement 7.6).

### Run configuration

The `init` command writes one run configuration file holding the Pinned_Environment (defaults: instant `2026-01-15T12:00:00.000Z`, zone `UTC`, locale `en-US`, seed `1`, no user vars), the case budget, declared float tolerances (per Unit, with reason) and message-matching settings (per Unit). Invalid values stop the CLI before recording and before any LLM call, printing the field and rejected value (a secret-flagged value is not printed).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

PBT (property-based testing) applies to Twinport's pure-logic core: the Trace_Codec, Canonical equality, the Differ with its Numeric_Policy and Error_Map, the Fuzzer and its shrinker, the Parity_Gate decision, the Catalog_Generator, the Benchmark_Table generator, the claim check, and the reused Audit_Log chain. These are pure functions over large input spaces with clear invariants. The surfaces (plugins, MCP transport, CLI wiring), the end-to-end pairs, the benchmark runs on Codex CLI, and the site build are tested by example, integration and smoke tests instead (see Testing Strategy). Tests use **fast-check** (already a dev dependency at 4.11.0), each run at **≥100 iterations** (the Trace round trips at ≥1,000 per Requirement 4.5/4.6), and each carries a tag comment naming the feature `polyglot-parity-toolkit` and its number and text, in the form `Feature: polyglot-parity-toolkit, N - text` (for example `3 - Self-parity`).

After reflection, overlapping criteria were merged to remove redundancy. The error-kind and outcome comparisons of Requirement 9.1–9.3 fold into the single precedence property (number 11 below). The catalog count, naming and determinism criteria (17.1–17.4) fold into the catalog property (number 13). The Benchmark_Table determinism, evidence-backing and totals criteria (21.1, 21.2, 21.8, 21.9) fold into the benchmark-table property (number 14). The pretty-printer order-normalisation (4.4) folds into the file canonical-form property (number 2).

### Property 1: Trace entry round trip

*For all* valid Trace entries, printing then parsing produces an entry equal to the original under the Canonical equality rules (same type tag; NaN = NaN; −0 ≠ +0; ±Infinity kept; integers exact beyond ±2^53; strings equal code point by code point with lone surrogates kept; decimals equal as normalised digit strings; datetimes equal in ms and zone with absent zone ≠ named zone; lists ordered; maps and sets order-independent).

**Validates: Requirements 4.5**

### Property 2: Trace file canonical form and idempotence

*For all* valid Trace_File texts, parsing then printing then parsing yields entries equal to the first parse, and the second printed text is byte-identical to the first; and *for all* entries, printing is independent of input map-entry and set-member order, so two inputs differing only in that order print to identical bytes.

**Validates: Requirements 4.6, 4.4**

### Property 3: Self-parity (Differ reflexivity)

*For all* Observations with no Nondeterminism_Signal, comparing the Observation with a copy of itself under the Differ, the Numeric_Policy and the Error_Map produces zero Divergences.

**Validates: Requirements 5.8**

### Property 4: Recorder determinism

*For all* Units, seeds, Pinned_Environments, case budgets and Real_Input sets, recording twice through a fixed Source_Adapter (equal source commit and toolchain version) writes byte-identical Trace_Files with the same digest.

**Validates: Requirements 3.6**

### Property 5: Fuzzer determinism

*For all* seeds, Unit_Signatures and case budgets, running the Fuzzer twice generates the same Cases with the same Canonical_Values in the same order, independent of the machine.

**Validates: Requirements 7.9**

### Property 6: Fuzzer Edge_Set coverage

*For all* Unit_Signatures and case budgets N, the Fuzzer emits one Case for every Edge_Set value of each parameter whose Canonical_Value type has an Edge_Set, every applicable integer tuple, and exactly N random Cases, and delivers identical Canonical_Values to the Source and Target adapters.

**Validates: Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6**

### Property 7: Shrinker monotonicity

*For all* diverging Cases and any fixed diverging predicate on one compared field, each accepted shrink step yields a Case that still diverges on that field and is no larger than the previous Case under the size order (integers and floats no farther from 0, strings/bytes/lists/maps/sets no longer), within 1,000 steps or 60 seconds.

**Validates: Requirements 7.7**

### Property 8: Numeric comparison under the policy

*For all* pairs of numbers at any nesting depth inside lists, maps, sets and post-call argument state: in exact mode the Differ reports them equal iff they are the same Canonical type and exactly equal (binary64 for floats, so 0.3 ≠ 0.30000000000000004; NaN = NaN; +Infinity only = +Infinity; −Infinity only = −Infinity; −0 ≠ +0); and under a declared tolerance t two finite floats are equal iff within the absolute or relative bound, with −0 = +0, the NaN/Infinity rules kept, and integers and decimals still exact.

**Validates: Requirements 8.1, 8.3, 8.4, 8.5**

### Property 9: Decimal normalisation

*For all* decimal strings, the Differ treats two decimals as equal iff their digit strings are equal after removing trailing fractional zeros and any dangling decimal point, keeping the sign, so "1.50" equals "1.5", "2.0" equals "2", "1.5" differs from "1.50001", and "-0" differs from "0".

**Validates: Requirements 8.2**

### Property 10: Integer overflow detection

*For all* source integers and target integer widths given by the Type_Map, the Differ reports an "overflow" Divergence naming the source value and target type iff the source value lies outside the target width and the target Observation does not equal the source value exactly.

**Validates: Requirements 8.8**

### Property 11: Divergence precedence

*For all* pairs of source and target Observations, the Differ reports at most one Divergence for the Case, and when several conditions apply it reports the first kind in the order outcome → unmapped error → error kind → error message; both Observations being throws with identical mapped kinds and message matching off yields no error-kind or error-message Divergence.

**Validates: Requirements 9.1, 9.2, 9.3, 9.5, 9.6**

### Property 12: Parity_Gate verdict

*For all* combinations of build result, Stub_Gate result, replayed-Case count and Divergence count, the Parity_Gate returns "parity" iff the build exits 0, the Stub_Gate passes, at least 1 Case was replayed and the Divergence count is 0; otherwise it returns "failed" naming the first failing check in the order build → stub → no cases → divergence.

**Validates: Requirements 10.1, 5.3, 5.5**

### Property 13: Catalog determinism, counts and naming

*For all* Skill_Template sets and P0 Language_Pair lists of size k, the Catalog_Generator renders exactly 9k Skills and 6 Subagents, every Skill and Subagent name is 1–64 characters of lowercase letters, digits and hyphens and unique within its kind, and two runs on the same inputs produce the same file list with byte-identical LF-terminated contents containing no timestamp, absolute path, user name or machine name.

**Validates: Requirements 17.1, 17.2, 17.3, 17.4**

### Property 14: Benchmark_Table generation

*For all* sets of committed evidence files, the Benchmark_Table generator produces byte-identical output on two runs, every printed number carries an Evidence_Index entry (a number without one fails generation), and each per-arm totals row equals the column sums of that arm's Language_Pair rows with Parity_Rate and compile rate recomputed from the summed counts rather than averaged across rows.

**Validates: Requirements 21.1, 21.2, 21.8, 21.9**

### Property 15: Claim check

*For all* input texts, the claim check flags exactly the Restricted_Claim and Banned_Word_List whole-word or whole-phrase matches that are not permitted, where a match is permitted only as a committed allowlist entry in the README or Docs (never the Homepage), a measured fraction printed with its numerator-over-denominator count, or a third-party published result cited with its source link in the same sentence; any text on the Homepage containing a bare Restricted_Claim always fails.

**Validates: Requirements 22.6, 22.8, 22.10**

### Property 16: Audit chain integrity

*For all* sequences of audit events, appending them all and verifying the chain reports it intact; and changing any byte of any line, or removing or inserting any line before the last, makes verification report the chain broken at the 1-based number of the first non-matching line.

**Validates: Requirements 10.2, 33.7**

## Error Handling

Errors are handled so that a failure never writes outside the sandbox, never leaks a key, and never lets a port pass by accident.

- **Missing or slow toolchain** (Requirement 2.4): before any LLM call and before the Recorder writes, each adapter's version query runs with a 10 s limit; a missing toolchain, a non-zero query or a timeout stops the CLI non-zero, writes nothing outside the sandbox, and prints the toolchain name and the stored install hint.
- **Unknown Language_Pair** (Requirement 2.5): stop non-zero before any toolchain query or LLM call and print every registered pair.
- **Per-Case timeout** (Requirement 2.8): kill the child and its process group within 2 s, record a `throw`/`timeout` Observation, continue with the next Case.
- **Unrecordable Case / zero recorded Cases** (Requirement 3.7, 3.10): record the reason, exclude from recorded counts; a Unit with zero recorded Cases exits non-zero and writes no Trace_File so the gate cannot pass with zero Cases.
- **Malformed Trace_File or fixture** (Requirement 3.9, 4.3): return the 1-based line number and one named reason, zero entries; the CLI stops before running any Case and writes no Trace_File.
- **Trace tampered** (Requirement 5.7): a digest mismatch at replay stops before any Case, sets verdict "trace tampered", writes no Patch_Artifact, records both digests in the Audit_Log.
- **Nondeterminism** (Requirement 6.5, 6.6, 6.7, 10.4): a detected unpinnable clock/zone/locale/random source, or a two-run Observation difference, sends the Unit to the Refuse_Path before any LLM call — zero LLM tokens, zero files outside the sandbox, no Patch_Artifact, the Unit listed "refused" with its signals.
- **Invalid Pinned_Environment, tolerance, budget or seed** (Requirement 6.8, 7.10, 8.7): stop non-zero before recording and before any LLM call, printing the field and rejected value, except a secret-flagged value is never printed.
- **Guard denial or gate** (Requirement 10.9, 13.3): the action does not run, files outside the sandbox stay unchanged, and the blocked action plus Guard rule id are returned — on the CLI output and as the MCP tool result.
- **Build failure** (Requirement 5.9): run zero Cases, verdict "build failed", report the build exit code and its final 50 lines.
- **Target returns no Observation** (Requirement 5.10): count the Case as a Divergence recording the adapter's reason.
- **MCP schema-invalid / missing item** (Requirement 13.8): return a structured error naming each bad field, run no stage, write no file, keep answering later calls.
- **Deploy failure** (Requirement 28.6): after 3 attempts 30 s apart, roll the Cloudflare Pages project back to its previous production deployment, record the failure, report to the Owner, do not report done.
- **Blocked Demo_Tool** (Requirement 29.3): mark "blocked" with the reason and render with the working tools plus the `record-cast`/agg path.

## Testing Strategy

Twinport uses a dual approach: property tests for universal correctness over large input spaces, and example/integration/smoke tests for specific behaviour, wiring and external systems. The whole suite runs under `vitest` through `npm run test:json` inside `npm run checks`, and the Merge_Gate adds the parity suite, `claude plugin validate`, the Catalog check, the site check, the extended evidence check, the Legacy_CLI regression check, and `Secret_Scan --history`.

**Property tests (fast-check, ≥100 iterations each, ≥1,000 for Trace round trips).** The 16 properties above, each implemented by a single property test tagged with its feature and property number, each citing the requirements it validates. Generators: an arbitrary `Canonical` covering every type with NaN/±Inf/−0 floats, big integers past ±2^53, strings with lone surrogates and combining marks, decimals with trailing zeros, datetimes with and without zones, and nested lists/maps/sets; an arbitrary `UnitSignature`; an arbitrary `Observation` pair; arbitrary evidence-file and template/pair sets. Fixture adapters (in-memory, deterministic) let the Recorder, Fuzzer and Differ properties run with no child process, no network and no key.

**Example tests.** The distinct-pairs round trip (Requirement 4.7, one per pair of values); Recorder nondeterminism detection with an alternating fixture adapter (6.6); the per-pair offline parity test (Requirement 11.4) — record a fixture Unit, replay a correct port for verdict "parity", then replay a port differing by one arithmetic operator or constant for verdict "failed" with a named diverging Case — run inside `npm run checks` with no network and no key, failing (not skipping) if a needed toolchain is missing (Requirement 11.7); CLI `--help`/exit-code tests (Requirement 18.4, 18.6); the Secret_Scan planted-key and clean fixtures for each new surface (Requirement 32.9).

**Integration tests.** The MCP client test over stdio: start the server with Guard approval, list the nine tools, record a fixture Unit, replay a port with one planted divergence, receive verdict "failed" with Divergence ≥ 1, within 120 s, no network, no key (Requirement 13.7); the Codex `.mcp.json` offline start yielding nine tools within 10 s (Requirement 15.5); the MCP denied-`.env`-read transcript with a planted key scanned clean (Requirement 13.6). The end-to-end per-pair live runs (Requirement 11.2, 11.3) are recorded as committed evidence, not run in CI.

**Smoke/once-on-this-machine.** The no-language-branch static check (Requirement 2.2); `claude plugin validate plugins/claude` (Requirement 14.4); `cursor-agent mcp list-tools` naming nine tools (Requirement 16.3); the install-command runs recorded in the Evidence_Directory for Claude, Codex and Cursor (Requirement 14.8, 15.4, 16.3); the deploy fetch checks (Requirement 28.4); the site screenshots at 390 and 1440 px in both themes (Requirement 27.5).

**P1 tests** (designed, run when the P1 work lands): the batch dependency-order and blocked-Unit logic (Requirement 34) as a property over a generated dependency graph (a blocked Unit makes zero LLM calls; a cycle marks every Unit in and downstream of it blocked); the read-only dashboard (Requirement 35) as example tests (GET/HEAD only, run directories byte-identical before and after); argument-mutation capture (Requirement 36) folded into Properties 8 and 11 by generating mutable-argument Observations.

## Implementation order and ownership

The order fits the 9 Dec 2026 deadline and a parallel worktree team. Each parallel task gets its own worktree (`git worktree add ..\gg-wt\<task> -b <branch> <base>`) and its brief names the files it may touch, the acceptance commands Kiro has run once, and "do not commit, do not push, do not deploy". Only Kiro commits, after review and after the acceptance commands pass. The seams match the Deadline cut order so a cut drops a leaf (Python→TypeScript pair, then the catalog shrink, then the Demo_Video) without unpicking the core.

**Phase 0 — branch and name (Kiro).** Create the Pivot_Branch from `9860492`; add the display-name/CLI-name constant (Requirement 23.3); bump `zod` to `^3.25` and add `@modelcontextprotocol/sdk@1.32.2`; add the `twinport` `bin` entry beside `migration-agent`. Record the USPTO search result in Requirement 23.

**Phase 1 — engine core (Kiro writes; coders write its tests).** In dependency order: `canonical.ts` → `trace-codec.ts` → `differ.ts` (+Numeric_Policy, Error_Map comparison) → `fuzzer.ts` (+Edge_Set, shrinker) → `recorder.ts` → `replayer.ts` → `parity-gate.ts`, plus `adapters/registry.ts` and the generic adapter interfaces. Properties 1–12 and 16 land here. This is the spine; everything else depends on it. **Kiro writes** all of it (hard logic); coders write the fast-check generators and the property/example test bodies from Kiro's interfaces, each in its own worktree.

**Phase 2 — harnesses and the four P0 pairs (coders write harness plumbing + maps' tests; Kiro writes the Type_Map/Error_Map and env-injection preamble).** `harness/node`, `harness/python`, `harness/go` with the stdin/stdout Case/Observation protocol and the Pinned_Environment injection; the four Adapter_Pairs. The TS→Go pair reuses the existing Go `isValid` port as its first proven Unit (Requirement 11.2). Offline per-pair tests (Requirement 11.4) land here. Parallelisable: one worktree per pair once the Node and the protocol exist.

**Phase 3 — surfaces (Kiro writes MCP handling, Catalog_Generator, CLI command core; coders write CLI flag plumbing, plugin-build wiring, generator boilerplate).** `src/mcp/server.ts` (nine tools, Guard gating, session Audit_Log); `src/catalog/generator.ts` + `templates/` → `plugins/claude|codex|cursor` + the Docs catalog page (Property 13); `src/toolkit-cli.ts` (11 commands). The MCP, Catalog and CLI tasks run in parallel worktrees against the Phase-1 interfaces.

**Phase 4 — site and docs (Kiro writes Visual_System, Homepage/Docs copy, claim+site checks; coders write markdown→HTML plumbing).** Extend `scripts/site-build.ts` into the docs generator; the Visual_System tokens, original wordmark/logo, seven docs pages, `llms.txt`, Style_Guide, claim check and site check (Property 15). UI and copy are Kiro per the owner rules.

**Phase 5 — benchmark and improvement loop (Kiro writes scorer, Task_Set, split, loop orchestration; coders write the Codex `codex exec` driver plumbing).** `src/bench/*`: the Task_Set from the sourcing plan, Held_Out_Trace recording, the Dev/Test split, the Benchmark_Harness on `codex exec` (model `gpt-6.2-sol`, effort `high`), the scorer (Property 14), the resumable Improvement_Loop with the hash-chained Iteration_Log, and the Owner approval record with the per-token price table. Runs overnight within the 400-run cap to the Merge_Gate deadline.

**Phase 6 — demo, evidence, README, Merge_Gate (Kiro).** Install the Demo_Tools and record install outcomes; render the six-shot Demo_Video and the Demo_GIF from real runs; wire every surface number through the Evidence_Index; rewrite the README for the new positioning keeping the former-name line and the TS→Go A/B evidence; run the full Merge_Gate on a clean tree and send the Owner the head SHA and each check's exit code.

**What Kiro never delegates** (owner rule 1): the engine core, Trace_Codec, Numeric_Policy, Error_Map tables, adapter registry, Guard rules, MCP request handling and approval gating, Catalog_Generator, benchmark scorer and loop orchestration, the Visual_System and all Homepage/Docs/README copy, and any task that has already failed review twice. Coders may write the tests, fixtures, harness plumbing, CLI flag wiring, plugin-build glue and docs-generator boilerplate around those cores, each in a separate worktree, from a brief with acceptance commands Kiro ran once and saw pass.
