# Cost ledger — 2026-12-08

All numbers measured from run artifacts (results.json tokens) and Fireworks API `usage.cost` responses. Nothing estimated except where labelled.

## Fireworks (Nexus auto → deepseek-v4p1-flash-1017-ultrafast)

Prices (measured, consistent across two API responses): input $1.20/1M tokens, output $4.80/1M tokens (uncached).

### Migrate runs (live LLM)

| run | function | arm | status | input tok | output tok | cost $ | SIE calls |
|---|---|---|---|---|---|---|---|
| run-mxe122xs-22286d | isExists | with-sie | pass | 3748 | 400 | 0.0064 | 1 |
| run-mxe12ane-d2529e | isDate | with-sie | pass | 4223 | 3774 | 0.0232 | 1 |
| run-mxe12i15-bf452f | hoursToMilliseconds | with-sie | pass | 4327 | 988 | 0.0099 | 1 |
| run-mxe12nlz-78ddcb | hoursToMinutes | with-sie | pass | 5252 | 564 | 0.0090 | 1 |
| run-mxe12u29-94b298 | hoursToSeconds | with-sie | pass | 4690 | 946 | 0.0102 | 1 |
| run-mxe12zww-c8e6a3 | minutesToMilliseconds | with-sie | pass | 3752 | 440 | 0.0066 | 1 |
| run-mxe136b1-75e32f | minutesToSeconds | with-sie | pass | 4372 | 376 | 0.0071 | 1 |
| run-mxe13flt-b6f816 | quartersToMonths | with-sie | pass | 4074 | 1159 | 0.0105 | 1 |
| run-mxe13ld4-f32b7e | secondsToMilliseconds | with-sie | pass | 3835 | 335 | 0.0062 | 1 |
| run-mxe13ron-d72824 | weeksToDays | with-sie | pass | 5095 | 666 | 0.0093 | 1 |
| run-mxe17m3z-85a7f2 | isValid | with-sie | pass | 3708 | 5625 | 0.0314 | 1 |
| run-mxe1adwl-452851 | isValid | with-sie | pass | 3708 | 2713 | 0.0175 | 1 |

Subtotal migrate runs: 50784 input / 17986 output tokens, **$0.1473**.

### Format probes (failed — the model ruminates, see below)

| probe | cost $ | kind |
|---|---|---|
| isValid live generation (8192-cap era, single call) | 0.0400 | measured |
| format single-call 32768 (reasoning_effort low) | 0.1800 | measured |
| format compact-prompt 32768 | 0.1671 | measured |
| format streaming 65536 (ab attempt, threw before usage) | 0.3100 | estimate (65,536-token cap) |
| format split code-call 65536 (threw before usage) | 0.3100 | estimate (65,536-token cap) |
| format in demo run run-mxe1epyu-53e149 (threw before usage) | 0.3100 | estimate (65,536-token cap) |
| format in demo run run-mxe1gpjo-f3c4d6 (threw before usage) | 0.3100 | estimate (65,536-token cap) |
| format code-call 131072 (streaming probe) | 0.6375 | measured |
| format non-streaming 65536 (connection killed, no response) | 0.0000 | measured ($0 — no response) |

Subtotal probes: measured **$1.0246**, estimated $1.24.

**Fireworks total measured: $1.1719** (runs $0.1473 + probes $1.0246). Estimated extra: $1.24 (two failed streaming calls that returned no usage).

The format failures are the expensive part: $1.02 measured on calls that emitted zero content. The model burns its whole reasoning budget on `format` at every cap tried (8k / 32k / 64k / 128k). No further format probes on this model — the next attempt needs a different (non-reasoning) model.

## SIE (Superlinked, api.superlinked.com)

Budget: **$20 free credits** (console.superlinked.com, no card). Per-call price unverified — the console is the source of truth for SIE spend; this ledger records call counts only.

SIE capability calls from run audit logs (one audit entry per researcher pass; the capability list is the HTTP calls it made): {"retrieve":21,"rerank":21,"extract":21}.

Plus the classification work (not in run audits):

| job | calls | model |
|---|---|---|
| full classify job (248 functions) | 248 | knowledgator/gliclass-instruct-large-v1.0 |
| classify subset probes (12 fns × 5 variants) | 60 | gliclass-instruct-large-v1.0 |
| classify subset probes (DeBERTa zero-shot) | 12 | MoritzLaurer/deberta-v3-large-zeroshot-v2.0 |
| smoke tests (retrieve/rerank/classify/extract/guard) | 5 | one per capability |

Note: retrieve embeds the 248-function corpus once and caches it in `sie-cache/` (7.2 MB, gitignored); the exact embedding HTTP count is not logged — add a call counter to HttpSIEClient if exact SIE accounting is needed.

## What this ledger does not cover

- SIE dollar spend (price unverified; check the console).
- The user's Nexus Fireworks plan balance (the key is his; this ledger only sums what this agent spent through it).

Generated 2026-12-08T01:49:02.553Z by scripts/cost-ledger.mjs from runs/*/results.json + runs/*/audit.jsonl.
