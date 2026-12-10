# REWE design study: what Twinport should copy from the top agent-integration projects

Date: 2026-12-10. Scope: how REWE (the Twinport redesign) should plug into many coding-agent CLIs, make its parity gate impossible to skip, structure its skills, design its CLI output, and lay out its README.

**How this was done.** I shallow-cloned and read `morluto/rea`, `obra/superpowers`, `anthropics/skills`, `sst/opencode`, `google-gemini/gemini-cli`, `cline/cline`, `All-Hands-AI/OpenHands`, `Aider-AI/aider` and `agentsmd/agents.md`. I also read the live hook docs for Claude Code (docs.claude.com/en/docs/claude-code/hooks), Codex (learn.chatgpt.com/docs/hooks.md) and Cursor (cursor.com/docs/hooks), plus the Agent Skills spec (agentskills.io/specification). Every claim below comes from those sources unless it is marked *unverified*. Star counts come from the shields.io JSON endpoint (`img.shields.io/github/stars/<repo>.json`) on 2026-12-10, because the GitHub API was rate-limited. Treat them as a rough indicator only.

---

## 0. TL;DR: the 8 decisions

1. **One source tree, generated per-agent outputs.** Write skills, subagents, commands, hooks and the MCP entry once under `integrations/src/`. A generator (`rewe build-integrations`) emits `.claude-plugin/`, `.codex-plugin/`, `.cursor-plugin/`, `gemini-extension.json`, `.opencode/plugins/rewe.js`, `.agents/skills/`, a marked block for `AGENTS.md`, and the MCP `server.json`. Twinport already half-does this (`templates/` and `catalog-gen`). The problem is that it emits three divergent copies of 37 skills.
2. **`npx rewe setup` installs everything in one command.** It works like `rea setup`: it detects installed agents, preselects them in a multi-select, shows a dry-run plan (every file, every backup), waits for approval, writes atomically with a `.rewe.backup`, then runs `rewe doctor`. A client table of `{name, configPath(platform), format}` rows is how REA reaches 42 clients.
3. **Three tiers of support, described honestly.** Tier 1 covers native plugins with skills and enforcing hooks (about 10 agents). Tier 2 covers MCP registration plus an `.agents/skills` copy plus `AGENTS.md` (about 40 agents, REA's list). Tier 3 is any agent that can run a shell, via CLI, `AGENTS.md` and git/CI hooks, which covers effectively all of them. Only tier 3 justifies "hundreds", so say it that way.
4. **Enforce the gate in layers, because agent hooks can be skipped.** Layers, in order: SessionStart rule injection; PreToolUse denies trace tampering and `git commit/push` with a non-parity unit; a Stop hook blocks "done" while any touched unit is stale or failing; a git pre-commit/pre-push hook; and a CI check, which is the only truly un-skippable layer. Codex runs no plugin hook until the user trusts it in `/hooks`, and Cursor hooks fail open unless `failClosed: true`.
5. **One hook binary for every harness:** `rewe hook <event>`. It reads stdin JSON, detects the harness from env (`CLAUDE_PLUGIN_ROOT`, `CURSOR_PLUGIN_ROOT`, `PLUGIN_ROOT`, `GEMINI_*`, …) and prints that harness's own output shape. Superpowers' `hooks/session-start` uses exactly this trick.
6. **Collapse 37 skills into about 4 well-triggered ones** (`rewe`, `rewe-port`, `rewe-fix-divergence`, `rewe-record`), with per-pair detail in `references/pairs/<pair>.md`. Follow the Agent Skills spec: name must match the directory, description ≤1024 chars, SKILL.md under 500 lines. Add a superpowers-style "Red flags" table: "my own tests pass" means nothing, and only the gate decides.
7. **The CLI writes results to stdout and progress to stderr, and is TTY-aware.** It supports `--json` (one document with `schema`), `--jsonl` (event stream), `--quiet`, `-v/-vv` and `NO_COLOR`. Exit codes are stable and documented. Every error has the form `Error (CODE): … / Next step: … / Docs: …`, taken from REA's `renderHumanAnalysisError`. A gate failure prints the smallest divergent case with both answers and a fix hint.
8. **Keep the REA-style README** (Twinport already mirrors it). Add one-command setup, a "paste this prompt into your agent" option, a "Why the gate can't be skipped" section, a per-agent install list with tiers, and a "When something goes wrong" section like superpowers' diagnosing skill.

Naming caveat: **REWE is the name of a large German supermarket chain (REWE Group)**. That brings an npm and search collision and possible trademark friction. Check `npm view rewe` and the EUIPO register before committing. (*I have not checked npm or the register.*)

---

## 1. Comparison table

| Project (stars on shields.io, last commit in clone) | What it is | How it integrates with agents | Install UX | Agents supported, and how | CLI/log design | Why it's popular |
|---|---|---|---|---|---|---|
| **morluto/rea**, 495k★, 2026-12-10 | Reverse-engineering toolkit: CLI and MCP server (`rea-agents` on npm) | MCP server (main surface). One big skill `reverse-engineer-anything` (533 lines plus 8 `references/*.md`). Claude/Codex/Cursor plugin manifests point at the **npm package at a pinned version** (`"source":{"source":"npm","package":"rea-agents","version":"7.0.0"}`). Codex `interface.defaultPrompt` examples. `agents/openai.yaml` per skill. MCP registry `server.json`. | `npx rea-agents setup`: interactive multi-select of detected agents, then a reviewed plan, then approval. Writes are backed up (`.rea.backup`), staged, verified, and preserve unrelated entries and comments. `--dry-run --json`, `rea doctor`, `rea update`, uninstall. | **42 clients** (`docs/getting-started/installation.md` "Supported agents": Claude Code/Desktop, Codex, Cursor, Gemini CLI, Copilot CLI, OpenCode, Cline (CLI and 5 IDE variants), Windsurf, Devin, Kiro, Zed, Amp, Goose, Kilo, Junie, Qwen, Kimi, Droid, Trae, Pi, Hermes, Mistral Vibe…). One row per client in `src/application/SupportedClients.ts` (1,862 lines): `configPath` per platform plus a `format` enum (`json`, `toml`, `vscode`, `opencode`, `zed`, `goose`, …). Manual stdio registration for anything else. | Default terminal format TOON, plus `--format json/jsonl/yaml`. `--filter-output`. `--timings` writes JSON to stderr. Progress is one JSON line per update on **stderr** (`{"rea_progress":…}`), so stdout stays parseable. Human TTY errors read `Error (code): msg` / `Next step: <remediation.action>` / issue link for unexpected refusals. "Did you mean --max-rows?" on a camelCase flag. Documented exit codes (1, 3 for `--fail_on`, 130/143 for signals, 141 for EPIPE). | Wow-factor showcases (games, Notion, CTF) each backed by a case study. One-command setup. Works in almost every agent. README in 27 languages. Discord. Careful docs on safety and licensing. |
| **obra/superpowers**, 335k★, 2026-11-03 | A development methodology delivered as 15 composable skills | **SessionStart hook bootstrap**: injects the whole `using-superpowers` SKILL.md into context in every session, and again after compaction. Skills trigger automatically from their descriptions. Skills "name actions, not tools", and a per-harness tool-mapping reference translates them. | One line per harness: `/plugin install superpowers@claude-plugins-official`, `gemini extensions install <url>`, `copilot plugin install`, `droid plugin install`, `pi install git:…`, `hermes plugins install`, Codex/Cursor marketplaces. OpenCode: "Tell OpenCode: fetch and follow …/INSTALL.md". | **17 harnesses**, each through *its own* install mechanism. Rule from `docs/porting-to-a-new-harness.md`: **"Never edit the user's files."** Ships `.claude-plugin`, `.codex-plugin`, `.cursor-plugin`, `.devin-plugin`, `.kimi-plugin`, `.hermes-plugin`, `.muse-plugin`, `.antigravity-plugin`, `gemini-extension.json` (`contextFileName: GEMINI.md`, which `@`-includes the skill), `.opencode/plugins/superpowers.js` (V1 and V2 plugin API), `.pi/extensions`. | No CLI. One portable bash hook script detects the harness by env var and prints the matching JSON (`additional_context` for Cursor, `hookSpecificOutput.additionalContext` for Claude, top-level `additionalContext` for Copilot). Written to survive a broken PATH, Windows Git Bash and EPIPE. | Opinionated process (brainstorm, plan, TDD, subagents, review) that triggers *automatically*. Persuasive skill writing ("Iron Law", "Red Flags" rationalization tables). Tests per harness. `diagnosing-superpowers` skill for "what went wrong". |
| **anthropics/skills**, 206k★, 2026-12-04 | Reference skills and the origin of the Agent Skills format | Plain `skills/<name>/SKILL.md` folders. `.claude-plugin/marketplace.json` groups them into 2 plugins (`document-skills`, `example-skills`) with `"strict": false` and explicit skill paths. | `/plugin marketplace add anthropics/skills`, then `/plugin install document-skills@anthropic-agent-skills` | Claude Code, Claude.ai and API natively. The format is now the **agentskills.io** open spec, which OpenCode, Cline, OpenHands, Codex, Gemini and others read. | n/a. `mcp-builder/reference/mcp_best_practices.md` covers tool naming (`service_action_resource`), errors with "suggested next steps" returned inside the result rather than as protocol errors, `readOnlyHint` and `destructiveHint` annotations, and json+markdown response formats. `skill-creator` covers evals and description tuning. | Canonical reference; production document skills; skill-creator with an eval loop. |
| **Agent Skills spec** (agentskills.io) | Open skill format | `name` (1–64 chars, lowercase/digits/hyphens, **must equal the dir name**), `description` (≤1024 chars, says what and *when*), optional `license`, `compatibility` (≤500), `metadata`, `allowed-tools` (experimental). `scripts/`, `references/`, `assets/` loaded progressively: about 100 tokens of metadata always, under 5k tokens of body on activation, files on demand. SKILL.md under 500 lines. `skills-ref validate`. | n/a | Discovery dirs in OpenCode: `.opencode/skills`, `.claude/skills`, **`.agents/skills`**, and the `~/` equivalents. Cline, OpenHands (`.agents/skills`, with an extra `triggers:` keyword list) and Codex read them too. | n/a | Write once, many readers. |
| **agentsmd/agents.md**, 26k★, 2026-09-10 | "README for agents" convention | A plain `AGENTS.md` at the repo root (nested files for subtrees). Read by Codex, OpenCode (falls back to `CLAUDE.md`), Cline (`AGENTS.md`, `~/.agents/AGENTS.md`), Gemini (as a configurable context file), Aider (`--read`) and others. | Commit one file | Widest reach of any mechanism, but advisory only: nothing enforces it. | n/a | Zero cost and vendor-neutral. |
| **sst/opencode**, 232k★, 2026-12-09 | Open-source agent CLI and TUI | JS/TS plugins in `.opencode/plugins/*.js` or from npm. Hooks include `tool.execute.before` (throw to block, or mutate `output.args`), `tool.execute.after`, events such as `session.idle`, compaction hooks, custom tools. Skills via `.agents/skills`. Rules via `AGENTS.md`. MCP. | `opencode.json` `"plugin": ["npm-pkg"]` | Also reads Claude-compatible `.claude/skills` and `CLAUDE.md` (`OPENCODE_DISABLE_CLAUDE_CODE=1` turns that off) | TUI | Provider-agnostic; ecosystem-friendly. |
| **google-gemini/gemini-cli**, 110k★, 2026-12-08 | Google's agent CLI | **Extensions** (`gemini-extension.json`) bundle `mcpServers`, `contextFileName`, `commands/*.toml` (become `/cmd`, with `/ns:cmd` from subfolders), `skills/`, `hooks/hooks.json` and policy `.toml`. Hooks: `BeforeTool` (deny), **`AfterAgent` (deny forces a retry, and `reason` becomes the new prompt)**, SessionStart and others. Exit code 2 is a hard block. Stdout must be pure JSON. | `gemini extensions install <github-url>` | One extension format | Hooks docs set the bar: "Silence is mandatory, debug via stderr" | Free tier; Google. |
| **cline/cline**, 72k★, 2026-12-08 | VS Code agent, CLI and SDK | Rules in `.clinerules/` or `.cline/rules/` plus `AGENTS.md`. Skills. File hooks in `.cline/hooks/<Event>` (`PreToolUse`, `PostToolUse`, `TaskComplete`, `TaskStart`, …). SDK runtime hooks (`beforeTool` → `{skip, reason}`). MCP marketplace. | Copy a script into `.cline/hooks/` | n/a | n/a | Early, popular VS Code agent. |
| **All-Hands-AI/OpenHands**, 95k★, 2026-12-09 | Agent platform | `.agents/skills/<n>/SKILL.md` (Agent Skills plus `triggers:` keywords; the successor to "microagents"). `.openhands/hooks.json` with `pre_tool_use`, `stop`, … MCP. | Commit files to the repo | n/a | n/a | Strong open-source SWE-bench agent. |
| **Aider-AI/aider**, 50k★, 2026-05-22 (slower now) | Pair-programming CLI | `CONVENTIONS.md` loaded read-only via `--read` or `.aider.conf.yml`. No hooks or plugins. | Config line | Convention files only | Classic coloured diff output | Git-native workflow; leaderboards. |
| **Claude Code / Codex / Cursor hooks** (platform docs) | Enforcement surfaces | **Claude**: `PreToolUse` → `hookSpecificOutput.permissionDecision: "deny"`; **`Stop` → `{"decision":"block","reason":…}`** keeps Claude working. `stop_hook_active` input. Cap of 8 consecutive continuations (`CLAUDE_CODE_STOP_HOOK_BLOCK_CAP`). Plugin `hooks/hooks.json` with `${CLAUDE_PLUGIN_ROOT}`. **Codex** (14 events): same `Stop` `decision:"block"`, which becomes a continuation prompt, or exit 2 with the reason on stderr. Plugin-bundled `hooks/hooks.json`. Sets `PLUGIN_ROOT` **and** `CLAUDE_PLUGIN_ROOT`. **Every non-managed hook must be trusted in `/hooks`, and a changed script needs re-review.** **Cursor**: `stop` → `{"followup_message": …}` (default `loop_limit` 5); `preToolUse` / `beforeShellExecution` `permission: deny`; **`failClosed` defaults to false**. | – | – | – | – |

Twinport today, for comparison: CLI `twinport` (11 commands), `twinport-mcp` (9 tools), and plugins for 3 agents (Claude, Codex, Cursor). It ships **37 skills duplicated per plugin dir, and the copies have already drifted** (`diff -rq plugins/claude/skills plugins/codex/skills` reports differences in every file). It has 6 subagents, **no hooks**, no `setup`/`doctor`, and the install instructions require a repo clone (`claude plugin marketplace add "<repo>"`). Output is flat `key: value` lines on stdout (`printEngineResult` in `src/toolkit-cli/shared.ts`), with errors as `twinport gate: <msg> [ruleId]`. `--json` exists only on `plan` and `report`.

---

## 2. Patterns REWE should copy

### 2.1 Integration architecture: one source, many adapters

Superpowers' invariant (from `docs/porting-to-a-new-harness.md`) is right: **content is harness-agnostic, and each harness gets only a thin delivery layer plus a tool mapping.** REA adds the piece superpowers lacks, a data-driven **client table** that covers the long tail through MCP.

```
rewe/
  integrations/
    src/                         # the ONLY hand-edited agent content
      skills/rewe/SKILL.md       # Agent Skills spec compliant
      skills/rewe/references/pairs/typescript-go.md ...
      skills/rewe-port/ … rewe-fix-divergence/ … rewe-record/
      agents/porter.md, parity-reviewer.md        # subagents (Claude/Cursor/Codex/Droid formats)
      commands/port.md, gate.md, status.md        # → /rewe:port etc. (TOML for Gemini)
      hooks/events.yaml          # abstract: on session_start / pre_tool / post_edit / stop → `rewe hook <event>`
      bootstrap.md               # the short always-on rule (superpowers-style)
      tool-maps/<harness>.md     # "run the gate" → MCP tool name / shell command per harness
    clients.ts                   # REA-style table: name, detect(), configPath(platform), format, tier, hookSupport
    build.ts                     # emits everything below; CI fails if outputs are stale (like Twinport's catalog-check)
  dist-integrations/ (committed, generated)
    .claude-plugin/{plugin.json,marketplace.json}   hooks/hooks.json
    .codex-plugin/{plugin.json,mcp.json}           (hooks via manifest "hooks": "./hooks/hooks.json")
    .cursor-plugin/plugin.json  hooks/hooks-cursor.json  rules/rewe.mdc
    gemini-extension.json  GEMINI.md  commands/rewe/*.toml
    .opencode/plugins/rewe.js   (tool.execute.before + session.idle)
    .agents/skills/…            (OpenCode, Cline, OpenHands, Codex, Kiro… read this)
    .cline/hooks/{PreToolUse,TaskComplete}   .openhands/hooks.json  (written by `rewe init`, not by setup)
    AGENTS.md.block             (<!-- rewe:start --> … <!-- rewe:end -->, idempotent)
    server.json                 (MCP registry, as REA does)
```

Rules to adopt:

- **Skills name actions, not tools** ("run the REWE gate for this unit"). `tool-maps/` translates actions into the MCP tool (`rewe_gate`) or the shell command (`rewe gate …`). This fixes Twinport's three drifting copies.
- **Marketplace manifests point at the npm package, pinned to a version** (REA's `"source":{"source":"npm","package":"rea-agents","version":"7.0.0"}`), not at a repo clone. Plugin version, npm version and MCP server version then always match, and `rewe doctor` can check that they do.
- **MCP launcher pins its version too**: `npx -y rewe@X.Y.Z mcp`, or a launcher script inside the plugin, so a plugin never talks to a newer or older server than it was written for.
- **Two install philosophies, used together.** Native plugin installs (superpowers: the harness owns the files, so we never touch user config) are preferred wherever a marketplace exists. `rewe setup` (REA: edit MCP config files with plan, backup, verify and uninstall) is for the ~30 clients without plugins. Setup must never hand-edit things a plugin already provides; REA's skill explicitly separates "plugin-owned" from "setup-owned" registrations.
- **MCP tool hygiene** (anthropics `mcp_best_practices.md`):
  - prefix tool names with `rewe_`;
  - set `readOnlyHint` on `plan`, `report` and `list_pairs`, and `destructiveHint:false` on gate;
  - return errors *inside* the tool result, with a next step;
  - give every tool a `response_format` choice of json or markdown.

Setup flow to copy from REA:

```
$ npx rewe setup
◆ Agents found on this computer (space to toggle, enter to continue)
  ◼ Claude Code   ~/.claude.json                      plugin available → will install plugin
  ◼ Codex         ~/.codex/config.toml                plugin available → will install plugin
  ◼ Cursor        ~/.cursor/mcp.json
  ◼ Gemini CLI    ~/.gemini/settings.json             extension available
  ◻ OpenCode      (not detected)
  … 38 more (type to filter)
◆ Plan (nothing written yet)
  1. claude plugin install rewe@rewe            (marketplace: npm rewe@1.0.0)
  2. edit ~/.cursor/mcp.json  add "rewe"        backup → ~/.cursor/mcp.json.rewe.backup
  3. gemini extensions install https://github.com/…/rewe --ref v1.0.0
  4. copy skill rewe → ~/.agents/skills/rewe    (for agents that run REWE from a shell)
  Hooks: Claude ✓ bundled · Codex ✓ bundled (you must trust them in /hooks) · Cursor ✓ · Gemini ✓
◆ Apply this plan? (y/N) y
✔ 4 changes applied · restart Claude Code, Codex, Cursor, Gemini CLI
Next: open your agent and say "port isValid to Go with REWE"
       run `rewe doctor` any time to check the setup
```

`--client <name>` (repeatable), `--dry-run --json`, `--yes` for CI, and `rewe uninstall` restoring from the backup.

### 2.2 Making the parity gate un-skippable

Be precise about what each layer guarantees.

| Layer | Mechanism | Skippable? |
|---|---|---|
| L0, truth | `rewe gate` exit code; the MCP `rewe_gate` result; a signed verdict stamp `.rewe/verdicts/<unit>.json` holding `{verdict, traceDigest, portHash, runId, auditHead}` | The verdict itself can't be faked without breaking the audit hash chain Twinport already has |
| L1, context | SessionStart injection of `bootstrap.md` (superpowers technique): "A port is done only when `rewe gate` returns parity for every touched unit. Your own tests don't count." | Advisory |
| L2, PreToolUse | Deny: writes to `.rewe/traces/**` or `.rewe/verdicts/**` (tamper); edits to the *source* unit during a port; `git commit`/`git push` while any touched unit is not at parity. Claude: `permissionDecision:"deny"`. Codex: `permissionDecision`/`decision:"block"`. Cursor: `beforeShellExecution`/`preToolUse` `permission:"deny"` with **`failClosed:true`**. Gemini: `BeforeTool` `decision:"deny"`. OpenCode: `throw` in `tool.execute.before`. Cline: `PreToolUse` file hook. OpenHands: `pre_tool_use`. | Blocks the agent; a human can still do it by hand |
| L3, PostToolUse/afterFileEdit | Map each edited path to its unit through the port-dir map; mark the unit **stale** (its `portHash` changed after the last verdict). Cheap, no gate run. | n/a |
| L4, Stop | `rewe hook stop`: if any unit is stale or not at parity, **block the stop** with a reason naming the unit, the smallest divergent case and the next command. Claude/Codex: `{"decision":"block","reason":…}`. Cursor: `{"followup_message":…}`. Gemini: `AfterAgent` `decision:"deny"`. Cline: `TaskComplete`. OpenHands: `stop`. OpenCode: `session.idle` → inject a prompt. Respect `stop_hook_active`/`loop_count`: after N continuations (Claude caps at 8, Cursor at 5), allow the stop but print a red "UNVERIFIED: unit X not at parity" banner, so a turn never hangs. | Agent can't claim done inside the session, *if hooks are trusted and enabled* |
| L5, git | `rewe init --git-hooks` installs `pre-commit`/`pre-push`, which run `rewe gate --changed --quiet` | `--no-verify` bypasses it |
| L6, CI (the real guarantee) | `rewe gate --ci --changed` GitHub Action or a generic script; a required status check | Not skippable without admin rights |

Design details:

- **One binary, every harness's output shape.** `rewe hook <event>` reads stdin JSON, detects the harness from env vars (`CURSOR_PLUGIN_ROOT` → Cursor; `CLAUDE_PLUGIN_ROOT` without `COPILOT_CLI` → Claude; `PLUGIN_ROOT` → Codex; …, exactly as superpowers' `hooks/session-start` does) or from `--agent`, and prints exactly that harness's JSON on stdout. Logs go to stderr only; Gemini's docs say any stray stdout text breaks parsing.
- **Fast path.** The Stop hook must not re-run fuzzing every turn. It compares the stamped `portHash` with the current files (milliseconds), runs `rewe gate` only for stale units, and keeps the run within the hook timeout. Claude's default is long and Codex lets you set `timeout`; set 300 s or so for a stale gate run (*the exact default timeouts per harness are not verified here*).
- **Be honest in the docs about trust.** Codex skips every new or changed plugin hook until the user trusts it in `/hooks`, and re-review is needed after each plugin update that changes a script. Cursor fails open by default. Agents can run with hooks disabled. `rewe doctor` should therefore *check that the hooks are active* ("Codex: hooks installed but not trusted → open /hooks and trust 'rewe'"), and the README should say that **CI is the guarantee and the hooks are the seatbelt.**
- **Copy superpowers' persuasion style in the skill too.** An "Iron Law" plus a rationalization table ("All 5 of my Go tests pass" → "Twinport's own case study: a port passed 5/5 and failed 10/118 replayed cases"). It costs nothing and cuts the times a hook has to fire.

Example Claude/Codex `hooks/hooks.json` (generated):

```json
{"hooks":{
  "SessionStart":[{"matcher":"startup|clear|compact","hooks":[{"type":"command","command":"\"${CLAUDE_PLUGIN_ROOT}/bin/rewe-hook\" session-start"}]}],
  "PreToolUse":[{"matcher":"Bash|Edit|Write|apply_patch","hooks":[{"type":"command","command":"\"${CLAUDE_PLUGIN_ROOT}/bin/rewe-hook\" pre-tool","timeout":10}]}],
  "PostToolUse":[{"matcher":"Edit|Write|apply_patch","hooks":[{"type":"command","command":"\"${CLAUDE_PLUGIN_ROOT}/bin/rewe-hook\" post-edit","timeout":10}]}],
  "Stop":[{"hooks":[{"type":"command","command":"\"${CLAUDE_PLUGIN_ROOT}/bin/rewe-hook\" stop","timeout":300}]}]
}}
```

Stop-hook reason text (what the agent receives):

```
REWE gate: unit isValid (typescript->go) is not at parity: 10 of 118 cases differ.
Smallest case: isValid(1e21) → original false, port true.
Hint: the original rejects timestamps outside ±8.64e15 ms (JS Date range); the port has no range check.
Fix the port, then run: rewe gate --unit isValid   (or the rewe_gate tool). Do not edit traces.
```

### 2.3 Skills structure

Today there are 37 skills (9 verbs × 4 pairs + `port`), copied 3 times. That bloats every agent's skill index (about 100 tokens of metadata each, always loaded, per the spec) and makes triggering ambiguous. Proposed set:

| Skill | Triggers on (description keywords) | Body |
|---|---|---|
| `rewe` (entry, ~150 lines) | "port / rewrite / migrate / translate code to Go/TS/Rust…, convert this module, rewrite everything" | The loop: plan → record → port → gate. The Iron Law. Red flags. When *not* to use it (non-deterministic units). Links into references. |
| `rewe-port` | "port this unit/function" | Step list, stop rules, definition of done (taken from today's `port` skill, which is good) |
| `rewe-fix-divergence` | "gate failed / divergence / parity report" | Read the report, take the smallest case first, consult the pair reference's error map, fix, re-gate |
| `rewe-record` | "record behaviour, pin clock/locale, nondeterministic" | Pinning, refusal reasons |
| `references/pairs/<src>-<dst>.md` | loaded on demand | Type map, error map, numeric policy, known traps (e.g. JS Date range) |
| `references/troubleshooting.md` | | doctor, hook trust, toolchains |
| `agents/openai.yaml` | | Codex `interface.display_name` and `default_prompt` (as REA does) |

Conventions: names equal their directory names, spec-valid (`skills-ref validate` in CI). Description says *what and when*. Under 500 lines each. Relative references one level deep. A `metadata.version` bumped by the generator. Subagents drop from 6 to 2 (`rewe-porter`, `rewe-parity-reviewer`). Keep slash commands `/rewe:port`, `/rewe:gate`, `/rewe:status`, which become `commands/rewe/*.toml` for Gemini.

Add a **`rewe-diagnose` skill**, the counterpart of superpowers' `diagnosing-superpowers`. It reads the session and the audit log and explains why a gate blocked or why a hook didn't fire.

---

## 3. CLI and log UX spec for REWE

### 3.1 Principles

1. **stdout carries the result; stderr carries progress, warnings and logs.** Piping `rewe gate … > out.json` never mixes the two (REA's `cliProgress.ts`).
2. **Output adapts to the TTY.** Colour, spinners and box glyphs appear only when stderr is a TTY. `NO_COLOR` and `--no-color` turn colour off; `FORCE_COLOR` turns it on. No ANSI escapes when piped. Plain ASCII fallback (`OK`/`FAIL`) where the font lacks the glyphs.
3. **Output modes:**
   - *default*: a human summary;
   - `--json`: exactly one JSON document on stdout, `{"schema":"rewe.<cmd>/v1",…}`, no other stdout;
   - `--jsonl`: one event per line (`{"event":"case.diverged",…}`), finishing with `{"event":"result",…}`;
   - `--quiet`/`-q`: nothing but errors, plus one final verdict line for `gate`;
   - `-v`: per-step timings and the commands run;
   - `-vv`: debug, including toolchain stdout/stderr paths.
4. **Stable, documented exit codes:**

   | Code | Meaning |
   |---|---|
   | 0 | Success (gate: parity) |
   | 1 | Verdict not parity (divergence, build failed) |
   | 2 | Usage error |
   | 3 | Refused unit (nondeterministic, clock/locale/random) |
   | 4 | Environment problem (toolchain missing, Node too old) |
   | 5 | Guard denied (approval needed, path outside sandbox) |
   | 6 | Trace tampered or audit chain broken |
   | 130/143 | Signal |

5. **Every error has three parts:**
   - `Error (CODE): what happened`
   - `Next step: <exact command or edit>`
   - `Docs: <url#anchor>` (plus the issue link only for "unexpected" codes, as REA does).
   Codes are stable snake_case (`toolchain_missing`, `approval_required`). Typos get a suggestion: `Unknown flag --portdir. Did you mean --port-dir?`
6. **Every run ends with its handles**: the run id, then the report, audit and trace paths, in that order every time. That lets agents parse them out of human output too.
7. **Numbers in summaries come from the report object**, never re-derived. Order is deterministic (cases sorted by shrunk input size, then origin).
8. **Lead with the smallest case.** A failing gate shows the *shrunk* smallest divergence first, with both answers side by side, then a count of the rest and how to see them (`rewe report --all`).
9. **Hints are labelled as heuristics** (`Hint:`). They come from a rule table keyed on divergence kind × pair, so the tool never guesses freely:
   - value mismatch on a float edge → numeric range or precision;
   - return vs throw → error map;
   - stdout differs → print formatting;
   - type differs → type map.
   Each hint links to the pair reference section.

### 3.2 Before and after examples

**Gate fail, before** (current `printEngineResult` output, reconstructed from `src/toolkit-cli/shared.ts` and the `legacy-port-caught` evidence; illustrative path names):
```
unit: pkgs/core/src/isValid/index.ts#isValid
verdict: failed (divergence)
reason: 10 Divergences
divergences: 10
report: ~/.twinport/runs/cli-20261209-013720-5ba510/out/…isValid-1f7d665306b2.parity.json
report (markdown): …parity.md
cost ledger: …/cost-ledger.json
audit log: …/audit.jsonl
```
The user still has to open a JSON file to learn *what* differs.

**Gate fail, after** (TTY; colours shown as [red]/[green]):
```
$ rewe gate --unit isValid --port-dir port
rewe gate  typescript → go  ·  isValid  ·  run cli-20261209-013720-5ba510

  ✔ build port            go 1.23.4                         0.8s
  ✔ replay recorded cases 118 (4 from tests, 114 generated)  1.9s
  ✔ fuzz                  seed 1 · 100 random + 14 edge     2.3s
  ✘ compare               10 of 118 differ

[red]FAILED[/]  10 divergences · port not accepted

  Smallest case  #1 of 10   (generated, UTC, en-US)
    input      isValid(1e21)
    original   false
    port       true          ← differs
  Also differs: 1.7976931348623157e308, 8.64e15+1, -8.64e15-1, … (7 more)

  Hint: every differing input is a number outside ±8.64e15 ms, the JavaScript
        Date range. The original returns false there; add the same range check.
        → docs/pairs/typescript-go#date-range

  Next: fix port/isvalid.go, then rerun   rewe gate --unit isValid --port-dir port
        all 10 cases                      rewe report --last --all

  report  ~/.rewe/runs/cli-20261209-013720-5ba510/isValid.parity.md
  audit   ~/.rewe/runs/cli-20261209-013720-5ba510/audit.jsonl   (chain ok)
exit 1
```

**Gate pass, after:**
```
$ rewe gate --unit isValid --port-dir port
rewe gate  typescript → go  ·  isValid  ·  run cli-20261210-091502-a41c0e
  ✔ build · ✔ replay 126 · ✔ fuzz 114 (seed 1) · ✔ compare 0 differ        5.1s
[green]PARITY[/]  126 of 126 cases match · port accepted
  patch   ~/.rewe/runs/…/isValid.patch      (apply: rewe apply --last)
  report  ~/.rewe/runs/…/isValid.parity.md
```

**Record, before** (today it prints flat `key: value` lines like gate). **After:**
```
$ rewe record --unit isValid
rewe record  typescript  ·  isValid  ·  pinned TZ=UTC LANG=en-US seed=1
  ✔ found 4 inputs in the unit's tests            pkgs/core/src/isValid/test.ts
  ✔ generated 114 edge and random inputs
  ✔ ran original on 118 inputs                     0 threw · 0 printed
  ⚠ 2 inputs could not be recorded (functions as arguments), skipped
[green]RECORDED[/]  118 cases → .rewe/traces/isValid.trace  (sha256 cbaa5c…a7ae5)
Next: write the port in port/, then   rewe gate --unit isValid --port-dir port
```

**Port** (LLM step, so it shows the model, tokens and cost up front, and the gate inline):
```
$ rewe port --unit isValid --port-dir port --approve
rewe port  typescript → go  ·  isValid
  ✔ context   3 related files ranked (SIE)                      0.6s
  ✔ model     stepfun/step-5 · 1 call · 4,812 tokens · $0.004    7.2s
  ✔ wrote     port/isvalid.go (+41 lines)
  ↳ gate      126 cases · 0 differ
[green]PARITY[/]  port accepted on the first attempt
```

**Refusal (exit 3):**
```
Error (unit_nondeterministic): isValid reads the clock (Date.now at index.ts:12).
Next step: pin the clock with  rewe record --unit isValid --pin-clock 2026-01-01T00:00:00Z
Docs: https://rewe.dev/docs/record#pin-clock
```

**Missing toolchain (exit 4):**
```
Error (toolchain_missing): Go is needed for the target and was not found on PATH.
Next step: install Go 1.23+ (https://go.dev/dl) or set REWE_GO=/path/to/go, then run  rewe doctor
```

**`--quiet`:**
```
$ rewe gate --unit isValid --port-dir port -q
FAILED isValid 10/118 differ  ~/.rewe/runs/cli-20261209-013720-5ba510/isValid.parity.md
```
(`-q` prints one verdict line, `PARITY isValid 126/126` or the FAILED line above; `-qq` prints nothing, so only the exit code remains.)

**`--json`** (one document; the same object the MCP `rewe_gate` tool returns):
```json
{
  "schema": "rewe.gate/v1",
  "runId": "cli-20261209-013720-5ba510",
  "pair": "typescript->go",
  "unit": "pkgs/core/src/isValid/index.ts#isValid",
  "verdict": "failed",
  "failingCheck": "divergence",
  "counts": {"replayed": 118, "real": 4, "generated": 114, "diverged": 10},
  "fuzz": {"seed": 1, "edgeCases": 14, "randomCases": 100},
  "divergences": [
    {"rank": 1, "origin": "generated", "input": [{"t":"float","v":"1e21"}],
     "source": {"kind":"return","value":{"t":"bool","v":false}},
     "target": {"kind":"return","value":{"t":"bool","v":true}},
     "hint": {"id": "ts-go.date-range", "text": "…", "docs": "https://…#date-range"}}
  ],
  "nextSteps": [
    {"action": "edit", "path": "port/isvalid.go"},
    {"action": "run", "command": "rewe gate --unit isValid --port-dir port"}
  ],
  "artifacts": {"report": "…parity.json", "reportMd": "…parity.md", "audit": "…audit.jsonl", "trace": "…trace"},
  "exitCode": 1
}
```

**`--jsonl`** events: `run.start`, `step.start`/`step.end {name, ms}`, `case.diverged {rank, input, source, target}` (streamed as found), `warning`, `result {…same as --json…}`.

### 3.3 Implementation notes

- Twinport already has `CommandSpec` flags and `CliStop(exitCode, message)`. Extend `CliStop` to carry `{code, nextStep, docs}` and add one `render(result, mode)` that every command uses. Delete the per-command `io.out(lines.join())`.
- Steps report through a `Reporter` interface with `tty`, `plain`, `jsonl` and `silent` implementations. The MCP server reuses the `jsonl` events as MCP progress notifications (REA: "CLI counterpart of MCP progress notifications").
- Add `rewe doctor [--client x] [--json]`. It checks Node, toolchains per pair, API keys present (never printed), MCP registration per client, plugin and server version match, and **hooks installed and trusted** per agent.

---

## 4. README and landing patterns

Twinport's README already follows REA's skeleton:
- logo, one-line promise, bold subhead;
- badges, three CTA buttons, hero image with an evidence caption;
- What it does → Get started → Showcases with case studies → How it works (4 steps) → What you can port (table) → Also in the box → Questions → Docs → Community.

Keep that skeleton. Changes:

1. **Get started becomes one command plus one sentence:**
   - `npx rewe setup`: "Choose your agents, approve the plan, restart your agent."
   - The paste-a-prompt path: "Or paste this into your agent: *Install REWE from https://rewe.dev/install.md and set it up for this project*" (superpowers' OpenCode pattern; REA's get-started page also gives "a prompt you can paste so your agent sets REA up").
   - Remove "Replace `<repo>` with a clone" entirely.
2. **A "Works with" section** showing a logo grid and an honest tier line: "Plugins with enforced gate: Claude Code, Codex, Cursor, Gemini CLI, OpenCode, Copilot CLI, Cline… · MCP + skills: 40+ agents ([full list]) · Anything with a shell: CLI + AGENTS.md + git hooks." Then the per-harness one-liners in a collapsible list, as superpowers' README does.
3. **A "Why your agent can't skip the gate" section**, a short diagram: SessionStart rule → PreToolUse guard → Stop hook → git hook → CI check. It states what each layer guarantees, including the Codex trust step. This is REWE's differentiator; neither REA nor superpowers has a hard gate.
4. **Hero shows a failure, not a pass.** Twinport already does this ("passed 5/5 own tests, failed 10/118"); keep it. Add an asciinema/GIF of the *after* gate-fail output from §3.2.
5. **"When something goes wrong"**: `rewe doctor` and "ask your agent: *figure out why REWE blocked this*" (`rewe-diagnose` skill).
6. **Trust block** (REA's "Questions" style): what runs locally, what leaves the machine (only the unit source to the LLM provider you set), the audit log and `rewe audit verify`.
7. **Social proof once it's real**: npm downloads badge, skills.sh badge (both REA and anthropics/skills use `skills.sh/b/<owner>/<repo>`), star-history chart, contributors image, Discord/X buttons. Translated READMEs come later; REA has 27, which helps reach and discovery.
8. **An AGENTS.md for contributors**, like superpowers' "If you are an AI agent, stop and read this" section. It keeps agent-written slop PRs manageable as stars grow.
9. **Generated numbers stay generated.** Twinport's `<!--@benchmark…-->` markers checked by `readme-check` are better than both references; keep them.

---

## 5. Open questions and gaps

- I could not verify hook schemas for Copilot CLI, Factory Droid, Kiro, Amp or Qwen. Superpowers ships plugins for Copilot, Droid, Kimi, Pi, Hermes and Muse, so those harnesses take plugins, but I did not read each one's hook contract. Next step: read superpowers' per-harness folders and tests (`tests/<harness>/`) before generating adapters for them.
- The star counts from shields.io look high for some repos (for example rea at 495k). I couldn't cross-check them because the GitHub API was rate-limited. Don't quote them publicly without checking.
- The "REWE" name collision (German retailer) needs a trademark and npm check.
- Codex hook trust makes a zero-touch "un-skippable" claim impossible locally. Market the CI check as the guarantee.

Sources: repos cloned to `/tmp/rs/*` (not kept in the workspace). Key files read:
- `morluto/rea`: `README.md`, `docs/getting-started/{installation,cli}.md`, `src/application/SupportedClients.ts`, `src/cli/cliResultOutput.ts`, `src/cli/cliProgress.ts`, `.claude-plugin/*`, `.codex-plugin/*`, `.agents/skills/reverse-engineer-anything/SKILL.md`
- `obra/superpowers`: `README.md`, `AGENTS.md`, `hooks/{hooks.json,hooks-cursor.json,session-start}`, `.opencode/plugins/superpowers.js`, `docs/porting-to-a-new-harness.md`, `skills/{using-superpowers,verification-before-completion}/SKILL.md`
- `anthropics/skills`: `README.md`, `.claude-plugin/marketplace.json`, `skills/mcp-builder/reference/mcp_best_practices.md`, `skills/skill-creator/SKILL.md`
- `gemini-cli`: `docs/hooks/{index,reference}.md`, `docs/extensions/reference.md`
- `opencode`: `services/site/src/docs/v1/content/{plugins,skills,rules}.mdx`
- `cline`: `sdk/examples/hooks/README.md`, `docs/customization/cline-rules.mdx`
- `OpenHands`: `.agents/skills/verify-openhands/references/feature-map/{F07,F18}*.md`
- `aider`: `aider/website/docs/usage/conventions.md`

Web sources:
- https://agentskills.io/specification
- https://docs.claude.com/en/docs/claude-code/hooks
- https://learn.chatgpt.com/docs/hooks.md
- https://cursor.com/docs/hooks
- https://img.shields.io/github/stars/<repo>.json
