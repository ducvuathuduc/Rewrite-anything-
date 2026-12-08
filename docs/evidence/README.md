# Evidence directory

This directory holds copies of the agent runs behind every number in the project README. A reader can open the run files here and check each number against the field it came from. The `runs/` directory where the agent writes is gitignored, so the copies live here instead.

## Layout

```text
docs/evidence/
  README.md                 this file
  evidence-index.json       maps each published number to a run, file and field
  <run-id>/                 one copy per cited run, for example run-mf3k2a1b-4c9e0d
    report.md               the run report (required)
    results.json            the verifier results (required)
    audit.jsonl             the hash-chained audit log (required)
    cost.jsonl              the cost ledger, when the run wrote one
    pr-body.md              the pull request text, when the run wrote one
    *.patch                 patch files, when the run wrote any
```

Each file in a run directory is a byte-for-byte copy of the file in `runs/<run-id>/`. Nothing in a copy is edited by hand.

## Adding a run

Run `npm run build:scripts`, then `npm run evidence-add -- <run-id> [<run-id>...]`. The command does the following:

1. It checks that every run id has a directory under `runs/` holding `report.md`, `results.json` and `audit.jsonl`. If a run or one of these files is missing, it prints the run id and the missing names and copies nothing.
2. It copies the files listed above into `docs/evidence/<run-id>/`.
3. It runs the secret scan (`secret-scan --paths`) on the copies.
4. If the scan is clean, it prints the exact `git add` lines to run. It never stages a file itself.
5. If the scan finds a match, it prints the path and line of each match, never the matched text. It also marks every index entry that cites a flagged file with `"unresolved": true` and prints no `git add` line.
6. If the scan cannot finish, for example because a key value cannot be read, it prints "scan did not complete" and no `git add` line. Stage nothing from this directory until a later scan is clean.

## The index

`evidence-index.json` has one entry per published number:

```json
{
  "entries": [
    {
      "id": "isValid.with-sie.tests-passed",
      "number": "5",
      "runId": "run-mf3k2a1b-4c9e0d",
      "file": "run-mf3k2a1b-4c9e0d/results.json",
      "field": "verdict.testsPassed",
      "llmLabel": "live LLM"
    }
  ]
}
```

- `id` is a stable key. The README tags the printed number with it.
- `number` is the value as the README prints it, for example `5`, `3,248` or `120 ms`.
- `runId` is the run the number comes from.
- `file` is the cited file, relative to this directory.
- `field` says where the value sits inside that file (see below).
- `llmLabel` is `"live LLM"` or `"mock LLM"`. A mock number must have the text "mock LLM" on the same README line.
- `unresolved` is set to `true` by `evidence-add` when the secret scan flagged the cited file. An unresolved entry always fails the check.

## Anchor syntax

The README tags each published number by writing an HTML comment straight after the value, with no space between them. The comment holds `@` and the index id:

```markdown
Tests passed: 5<!--@isValid.with-sie.tests-passed-->
Total tokens: **3,248**<!--@isValid.with-sie.total-tokens-->
Verify time: 120 ms<!--@isValid.with-sie.verify-time-->
```

The general form is `<value>` followed by `<!--@id-->`. GitHub does not render the comment, so readers see only the number. The value may carry comma thousands separators and one of the unit suffixes `ms`, `s` or `tokens`. Bold, italic or code marks directly around the value are allowed. The comparison ignores separators and those suffixes, and nothing else.

Anchors inside fenced code blocks (lines between a pair of three or more backticks or tildes) are ignored. GitHub shows those as visible text, so they count as documentation, not as tagged numbers. This is why the examples on this page do not fail the check.

## Field syntax

The `field` value is read by `resolveField` in `scripts/lib/numbers.ts`.

For a JSON file such as `results.json`, `field` is a dotted path. Use `[n]` to pick an array item, where n starts at 0:

```text
verdict.testsPassed
functions[3].tokens
```

For the audit log, `field` picks one event by name and position, then walks a dotted path inside it:

```text
<event>[n].<path>
verdict[0].detail.testsPassed
llm_call[2].detail.outputTokens
```

Here `<event>` is the `type` of the audit line and n is 0-based, so `llm_call[2]` is the third `llm_call` event in the file. The same selector can go on the file name instead, as `audit.jsonl#<event>[n].<path>`. For example, `"file": "run-mf3k2a1b-4c9e0d/audit.jsonl#verdict[0]"` with `"field": "detail.testsPassed"` reads the same value as the first audit example above.

A `file` must be a relative path that stays inside this directory.

## Checking

`npm run evidence-check` reads the index and the project README and fails on any of these:

- an anchor with no index entry;
- an index entry with no anchor;
- a printed value that differs from the cited field;
- a missing file or field;
- an unresolved entry;
- a mock number whose line lacks "mock LLM".

It also verifies the hash chain of every `audit.jsonl` here and reports the first broken line. Add `--file <md>` to check another markdown file as well.
