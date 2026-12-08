# Twinport style guide

This guide sets the writing rules for Twinport copy: the README, the Homepage and every Docs_Site page.
Follow it whenever you add or change text that a reader sees.

## Where these rules come from

The rules are derived from passages of three coding-tool docs sites, read on 08/12/2026:

- Crush: https://crush.charm.land/
- OpenCode: https://opencode.ai/docs
- Kilo Code: https://kilo.ai/docs (the older address https://kilocode.ai/docs redirects there)

The three sites share a few habits, which this guide turns into rules:

- A page says what the tool is in one line, and the install command comes right after.
- Each feature gets a short label and a single clause.
- Instructions speak to the reader and begin with a verb.
- Limits are stated plainly and in few words.

Crush adds playful asides. Twinport copy keeps the plainer tone of OpenCode and Kilo Code.
Keep the patterns and write your own words.
Do not reuse any stretch of 8 or more words in a row from these sites (Requirement 25.14).

## Sentence length

Keep every prose sentence at **25 words or fewer**.
Most sentences in the reference passages fall between 8 and 25 words, so 25 is a ceiling, not a target.
Aim for 10 to 20.

- The limit covers paragraphs, list items and blockquotes.
- Code blocks, tables, headings and command output are exempt.
- A word is any run of characters between spaces, inline code included.
- The site check fails on any Homepage or Docs_Site sentence over the limit (Requirement 25.13).

To shorten a long sentence, split it where it says "and", "which" or "so that".

Bad, 31 words:

> When you run the gate command, Twinport will take all of the Cases that were recorded earlier and replay them against your port so that you can see whether anything changed.

Good, two sentences of 8 and 6 words:

> Run `twinport gate` to replay your recorded Cases. It reports every answer that changed.

## Voice

Write to the reader as "you", in the active voice, with a named actor.

- Start instructions with a verb: run, open, add, set, copy.
- When you describe what the product does, make Twinport or one of its parts the subject.
  The parts are the recorder, the replayer, the fuzzer, the parity gate and the guard.
- Write component names as plain words in copy ("the parity gate"), not as glossary identifiers.
- Use "we" only for the project team, for example in the roadmap.

Bad: "The port can be checked by running the gate command."

Good: "Run `twinport gate` to check your port."

Bad: "Once configured, the plugin will be loaded by Cursor."

Good: "Cursor loads the plugin when you open the project."

## Introduce a feature in three parts

Every feature follows the same order:

1. The feature name, as a heading or a bold label.
2. One sentence on what the feature does for you.
3. The command, in its own code block.

Put nothing between the name and that sentence.
Background, options and caveats come after the command block.

Example of the shape:

````markdown
### Parity gate

The parity gate replays every recorded and fuzzed Case and fails your port if any answer differs.

```bash
twinport gate
```
````

In a feature list, give each item one line in the form "Label: one clause".

- Recorder: captures what the source code answers for each input.
- Fuzzer: adds generated inputs to the recorded ones.

The commands in this guide show the shape of the copy.
Before a command goes on the Homepage or a docs page, run it here and record the run (Requirements 25.8 and 26.7).

## Commands, flags and errors

Commands:

- Put each command in a fenced code block tagged with its language, such as `bash`, `powershell` or `json`.
- Leave out the `$` prompt, so the copy button copies a line that runs as is.
- Prefer one command per block. When a block holds several steps, put a short comment above each one.
- Mark a placeholder with angle brackets, such as `<unit>`, and explain it in the next sentence.
- A command with no recorded run carries the label "not run" on the same page (Requirement 26.7).

Inline code:

- Wrap command names, flags, file paths, environment variable names, exit codes and verdicts in backticks.
  Examples: `twinport gate`, `--approve`, `.cursor/mcp.json`, `FIREWORKS_API_KEY`, `parity`.
- Name a secret only by its variable name. Never show a key value, not even a fake one.

Flags:

- Write the long form, such as `--approve`, and skip short aliases.
- Give the flag, then one clause on what it changes: "`--approve` lets the command change files in your repository."

Errors and exit codes:

- Quote the error text exactly, in a `text` code block or inline code. Do not paraphrase it.
- Then say what the error means in one sentence, and what to do in the next.
- Name an exit code with its meaning: "`twinport gate` exits with code 1 at every verdict other than `parity`."
- State a limit flatly: "Twinport does not check concurrency parity."

## Headings

Write headings in sentence case.
Capitalise the opening word and proper names only.

- Good: "Install the Cursor plugin". Bad: "Install The Cursor Plugin".
- Product and tool names keep their own spelling: Twinport, Claude Code, Codex, Cursor, MCP, Go, TypeScript.
- A heading names a thing or a task. Skip questions, colons and a closing period.
- Keep each heading unique within its page, so that its anchor is unique (Requirement 26.2).

## Tone

Sound confident, stay concrete, and cut filler.

- Confident: say what happens. Drop "may", "might", "aims to", "tries to" and "helps" when you describe Twinport.
- Concrete: name the mechanism, the command or the number. A number needs an Evidence_Index entry.
- No filler: cut "simply", "just", "note that", "in order to" and "it is worth mentioning".
- Keep jokes and asides out of instructions.
- Use no emoji and no em dashes. A period or a comma does the job.

| Bad | Good |
| --- | --- |
| Twinport aims to make your ports a lot safer. | Twinport replays every recorded Case against your port before it lands. |
| Simply run the command below and you're good to go! | Run this command from your repository root. |
| It should be noted that, unfortunately, concurrent code is not currently supported at this time. | Twinport does not check concurrency parity. |
| Twinport is much faster than porting by hand. | The benchmark table lists wall time for both arms, with N. |
| A wide range of languages is supported out of the box. | Twinport ships four language pairs. Each one lists its toolchain versions. |

## Claims and banned words

This section restates Requirement 22 in short form. Where the two differ, Requirement 22 wins.

- Banned words: `docs/banned-words.txt` lists marketing words that copy never uses, matched case-insensitively as whole words.
  This guide does not repeat them, so it passes the same scan.
- Restricted claims: words that rank Twinport above others or promise flawless results, and a bare hundred-percent figure.
  The full list is the Restricted_Claim entry in the spec glossary. Copy uses none of them, except as below.
- A hundred-percent figure is allowed only beside its count in numerator over denominator form, such as 20/20, with an Evidence_Index entry.
- A claim of beating published results needs a named public benchmark run with an Evidence_Index entry.
  The benchmark, the metric, both results and the source link go in the same or the next sentence.
- In the README and the docs, a quoted third-party result with its source link needs a claim allowlist entry.
  So does a negated claim in the README honesty section. The Homepage never gets allowlist entries.
- Every count, fraction, percentage, cost, token count or duration on the Homepage needs an Evidence_Index entry.
  Dates, version strings and numbers inside code are exempt.
- The Homepage names no competitor product. A coding agent appears only as an integration target or a benchmark arm.
- The Homepage shows a benchmark metric only when the Twinport arm matches or beats the baseline arm.
  It prints both arm values and N, and uses no comparative word about a metric it does not show.
- The Homepage promise is one sentence of at most 90 characters.
  It says what the parity gate enforces and limits that to recorded and fuzzed Cases.

Run `npm run checks` before you commit any copy.
