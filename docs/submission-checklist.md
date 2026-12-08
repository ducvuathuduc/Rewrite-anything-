# Submission checklist

**Binding deadline:** 9 Dec 2026 (the earlier of the two deadlines recorded below)

**Overall status:** not ready

The status changes to "ready" only when every field the Entry_Form marks required has an asset whose checks all passed. The status is "not ready" now because the required field "Github Repo for Project" has an asset whose checks have not run, and the required field "Track Selected" still needs the Owner to confirm the chosen track.

This file must never contain a key value, a token or any `.env` content. Key names (SIE, Fireworks) are allowed; values are not.

Checklist created 08/12/2026 09:55 UTC+7 at commit `d955bfc` on branch `feat/submission-upgrade`.

## Deadline sources

Each deadline is recorded exactly as the source states it. Where the source omits a time or a time zone, the cell says so instead of guessing.

| Source | Date as stated | Time as stated | Time zone as stated |
| --- | --- | --- | --- |
| Geek Room mail, 08/12/2026 04:05 | 9 Dec 2026 | time not stated | time zone not stated |
| Geek Space page (`https://spaces.geekroom.co.in/hackathons/infer-a-thon-superlinked`) | 20 Dec 2026 | 11:30 PM | time zone not stated |

## Entry_Form fields

Form read state: the Owner read the Entry_Form while logged in on 08/12/2026 10:59 UTC+7 (task 16.2). The table lists every field the form shows, with the label as the form prints it. A field the form marks with `*` is recorded as "required"; a field without `*` is recorded as "optional". The form states: "You can edit your answers while submissions are open."

| Field label (as the form prints it) | Required or optional | Read date and time (UTC offset) | Asset (URL or committed path) or "missing" | Producing requirement | Field state |
| --- | --- | --- | --- | --- | --- |
| Full Name of Team Leader | required | 08/12/2026 10:59 UTC+7 | team details | no requirement in this spec | Owner fills at submission |
| Phone Number of Team Leader (with country code) | required | 08/12/2026 10:59 UTC+7 | team details | no requirement in this spec | Owner fills at submission |
| Team Name | required | 08/12/2026 10:59 UTC+7 | team details | no requirement in this spec | Owner fills at submission |
| Team Member Names separated by Comma | required | 08/12/2026 10:59 UTC+7 | team details | no requirement in this spec | Owner fills at submission |
| Team Member Emails separated by comma | required | 08/12/2026 10:59 UTC+7 | team details | no requirement in this spec | Owner fills at submission |
| Track Selected | required | 08/12/2026 10:59 UTC+7 | option "Agentic Engineering" (the other option is "Agentic Businesses in India") | no requirement in this spec | to confirm by Owner: chosen because the entry is a coding and migration agent |
| Github Repo for Project | required | 08/12/2026 10:59 UTC+7 | `https://github.com/ducvuathuduc/inferathon-migration-agent` | Req 1, Req 10, Req 14 | not verified: asset checks not run (the form asks for "A public github repository", https://) |
| Demo Link (If any) | optional | 08/12/2026 10:59 UTC+7 | missing | Req 19 (Product homepage) | missing: product homepage with setup and CLI download, to be deployed on Cloudflare Pages; the Demo_Video URL (Req 5) is linked from the homepage and the README |
| PPT (If any) | optional | 08/12/2026 10:59 UTC+7 | missing | Req 17 | missing: Pitch_Deck, planned at `docs/pitch-deck.pdf` (https:// link) |

Rules for this table:

- Each field maps to exactly one entry: one asset with its URL or committed file path, the team details the Owner types in, or "missing".
- A "missing" field names the requirement in this spec that produces the asset, or "no requirement in this spec" when none does.
- Team details (leader name, phone number, team name, member names, member emails) are not stored in this file. The Owner types them into the form at submission time.
- The form has no separate field for the Demo_Video. The video reaches the Judge through the "Demo Link (If any)" homepage and the README.

Pitch deck note: the form marks "PPT (If any)" as optional, so the pitch deck is not required and task 22 stays P1. The Owner wants the deck if time allows after the P0 checkpoint (task 17).

## Asset checks

Record each check as `pass` or `fail` with its date and time and UTC offset, for example `pass, 08/12/2026 21:40 UTC+7`. Write `n/a` where a check does not apply to the asset. Check (d) is the commit hash at which checks (a) to (c) ran.

- (a) The URL, opened in a logged-out browser session, shows the asset content with no login prompt.
- (b) The video plays from start to end and lasts between 120 and 180 seconds.
- (c) Every number the asset shows equals its entry in the Evidence_Index (`docs/evidence/evidence-index.json`).
- (d) The repository commit hash at which checks (a) to (c) ran.

| Asset | (a) Logged-out URL shows content | (b) Video plays, 120 to 180 s | (c) Numbers match Evidence_Index | (d) Commit hash at check | Asset state |
| --- | --- | --- | --- | --- | --- |
| Public repository (`https://github.com/ducvuathuduc/inferathon-migration-agent`) | not run | n/a | not run | not run | not verified: checks not run |
| Pitch deck (`docs/pitch-deck.pdf`) | not run | n/a | not run | not run | missing |
| Demo video (URL not yet known) | not run | not run | not run | not run | missing |
| Product homepage (Cloudflare Pages URL not yet known) | not run | n/a | not run | not run | missing |

Rules for this table:

- If any check fails, mark the asset "not verified", name the failed check in the Asset state cell, and keep the earlier results in place. Add a new dated result next to the old one when a check is run again; do not overwrite it.
- If the commit hash at submission differs from the commit hash in column (d) for an asset, mark that asset "verified on an earlier commit" and list both commit hashes.

## README review (Req 12.6)

The Owner reads every README body paragraph in the staged README and rewrites each sentence fragment, and each passive sentence whose actor is the Agent or the Owner, as a complete active sentence.

| Review date and time (UTC offset) | Reviewer | Commit hash of the reviewed README | Result |
| --- | --- | --- | --- |
| not done | Owner | not done | not done |

## Demo GIF review (Req 5.7, 5.8)

Before the GIF is committed, the Owner watches `docs/assets/demo.gif` (and its copy `site/assets/demo.gif`) start to end at 1x and checks every frame for keys, tokens, `Authorization` or `Bearer` headers and `.env` content. On any hit, delete both copies and the cast, do not commit them, and record a new run.

GIF facts: run `run-mxendsfx-d594f5`, command `node dist/cli.js migrate isValid --approve --stepfun-llm --model step-5`, provider model `step-5`, 1009 by 428 px, 5 frames, 12.65 s at 1x, pauses longer than 3 s cut to 3 s (idle time limit 3 s), 33,937 bytes. Cast: `docs/demo-recording/isvalid.cast`. Kiro checked the first, middle and last decoded frames and the cast text on 08/12/2026 and found no key, token or `.env` content. That check does not replace the Owner's 1x watch.

| Watch date and time (UTC offset) | Reviewer | Result (clean, or discarded and why) |
| --- | --- | --- |
| not done | Owner | not done |

## Final secret scan (Req 15.4)

Run `npm run secret-scan` once more over the final commit and the full git history, after the commit named in the submission record below is final and before the Owner submits the Entry_Form.

| Scan date | Scan time (UTC offset) | Result (exit code, match count) | Commit hash scanned |
| --- | --- | --- | --- |
| not run | not run | not run | not run |

## Key rotation record (Req 15.6)

Fill one row for each key value Secret_Scan finds in the git history. The Owner rotates that key at the provider before submitting. Record the location and the key name only. Never write any part of the matched value. The history stays unchanged unless the Owner approves a rewrite.

| Commit hash | File path | Key name (SIE or Fireworks) | Rotation date |
| --- | --- | --- | --- |
| none recorded | none recorded | none recorded | none recorded |

## Submission record (Req 16.9)

| Submission date and time (UTC offset) | Repository commit hash at submission | Confirmation (screen, email, or none) |
| --- | --- | --- |
| not submitted | not submitted | not submitted |
