# Command evidence records

Every command shown on the Homepage or a Docs_Site page needs a recorded run here, or the label "not run" next to it (Requirements 25.8 and 26.7).
The site check (`node dist-scripts/scripts/site-check.js`) reads these records.

## Format

Each run of a shown command is one JSON file, `docs/evidence/commands/<name>.json`:

```json
{
  "id": "cmd-npm-install-twinport",
  "command": "npm install -g twinport",
  "ranAt": "2026-12-08T10:15:00Z",
  "exitCode": 0,
  "platform": "win32",
  "cwd": ".",
  "output": "docs/evidence/commands/npm-install-twinport.out.txt",
  "note": "Clean machine, Node 20.12."
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Record id, used as the Evidence_Index `runId` |
| `command` | yes | The exact command string as the page shows it, with no `$` prompt and no trailing whitespace |
| `ranAt` | yes | ISO 8601 time of the run |
| `exitCode` | yes | Integer exit code of the run |
| `platform` | yes | `process.platform` of the machine that ran it, such as `win32` |
| `cwd` | no | Repository-relative directory the command ran in |
| `output` | no | Repository-relative file with the redacted output |
| `note` | no | Anything a reader needs to repeat the run |

A record counts only when `docs/evidence/evidence-index.json` has an entry that cites it:

```json
{ "id": "cmd-npm-install-twinport.exit", "number": "0", "runId": "cmd-npm-install-twinport", "file": "commands/npm-install-twinport.json", "field": "exitCode" }
```

## How the site check matches commands

- It reads each line of a `<pre>` code block tagged `bash`, `sh`, `shell`, `zsh`, `console`, `powershell`, `pwsh`, `ps1`, `cmd`, `bat` or `fish`, skipping blank and comment lines.
- In any other `<pre>`, it reads only lines that start with a `$ ` prompt.
- It also reads the text of any element with a `data-command` attribute, such as the Homepage install command.
- It removes a leading `$ ` or `PS> ` prompt and joins a line ending in ` \` or `` ` `` with the next one.
- A command passes when a record's `command` equals it exactly, or when the words "not run" appear in its code block or in the element right before or after it.

Run the secret scan on a record and its output file before you commit them.
