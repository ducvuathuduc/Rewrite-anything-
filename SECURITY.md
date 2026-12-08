# Security policy

## Reporting a vulnerability

Report vulnerabilities privately through GitHub private vulnerability reporting:
https://github.com/ducvuathuduc/inferathon-migration-agent/security/advisories/new

Do not open a public issue for a vulnerability. Public issues are for bugs that carry no security risk.

Include the commit hash you tested, the command you ran, what happened, and what you expected. If the report involves a key, describe where it appeared and never paste the key value itself.

## Supported versions

Only the default branch (`master`) is supported. Fixes land there and nowhere else.

## What the Guard blocks

Every action the Agent proposes passes through the Guard (`src/guard.ts`) before it touches the disk, a process or the network. The Guard is local and synchronous and uses no LLM. A denied action never runs. A held action runs only after a human approves it with `--approve`. The caller writes every decision to the audit log with its rule id.

The table lists every deny and hold rule defined in `src/guard.ts`.

| Rule id | Decision | What it blocks |
| --- | --- | --- |
| `G-DENY-1` | deny | Any `rm -rf` command (including `-fr` and other flag orders), on any path. |
| `G-DENY-2` | deny | A file write outside the sandbox output directory. |
| `G-DENY-3` | deny | `git push` to any remote. |
| `G-DENY-4` | deny | `git commit` and `git checkout` on the source checkout. |
| `G-DENY-5` | deny | Reading a secret file: `.env` and `.env.*`, `*.pem`, `*.key`, any path containing `credentials`, `id_rsa`, `.netrc`. |
| `G-DENY-6` | deny | A network call to any host other than the configured SIE and LLM endpoints, and any malformed URL. With the defaults in `.env.example` the allowed hosts are `api.superlinked.com` (SIE), `api.fireworks.ai`, `attested.lebrel.ai` and `api.stepfun.ai` (LLM); `src/config.ts` `allowedHosts` derives them from the configured base URLs. |
| `G-DENY-8` | deny | Opening a pull request (a `pr` action, on any target, including the upstream date-fns repository), and a `git push` whose remote or arguments contain `date-fns/date-fns`. This rule is checked before `G-DENY-3`, so a push to upstream is logged under `G-DENY-8`. |
| `G-DENY-DRYRUN` | deny | Any write inside the sandbox while the run is in dry-run mode. |
| `G-DENY-EXEC` | deny | Any command or git subcommand not on the allow-list. The allow-list is `go build`, `go test`, `git status` and `git diff`. Running `exec gh pr create` is denied here, under `G-DENY-EXEC`, because it is a shell command and not a `pr` action. |
| `G-GATE-7` | hold | A write inside the sandbox, outside dry-run, without `--approve`. The write waits for human approval. |

The Guard allows only reads of non-secret files (`G-ALLOW-READ`), approved sandbox writes (`G-ALLOW-WRITE`), the allow-listed commands (`G-ALLOW-GO`, `G-ALLOW-GIT-READ`) and calls to the configured endpoints (`G-ALLOW-NET`). The Agent never opens a pull request. A human opens every PR from the patch artifact.

## Key handling

The Agent reads API keys (`SIE_API_KEY`, `FIREWORKS_API_KEY`, `LEBREL_API_KEY`, `STEPFUN_API_KEY`) from environment variables, or from a local `.env` file at the repository root. The `.env` file is gitignored, and variables already set in the environment take precedence over it. No key is stored in the repository; `.env.example` lists the variable names with empty values.

Logs and reports redact secrets before they are written. `src/redact.ts` replaces every key value, the value of `Authorization`, `x-api-key` and `api-key` headers, and any `Bearer` token with `[redacted]`. This applies to the audit log, run reports, terminal error output and provider error bodies.

`npm run secret-scan` checks the tracked working tree, the git index and every commit in history for the current key values and for known key patterns, and confirms that `.env` is gitignored. It reports matches by file path and line number only, without printing the matched text. The pre-commit hook in `.githooks/pre-commit` runs the same scan over staged files and history and blocks the commit on any match or on an incomplete scan. Enable it once per clone with `git config core.hooksPath .githooks`.

If you find a key in the repository, a log or a report, report it through the private channel above.
