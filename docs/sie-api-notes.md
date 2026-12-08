# SIE API notes — endpoint shapes CONFIRMED LIVE (08/12/2026)

Status: CONFIRMED. Wired into `src/sie/client.ts` (`HttpSIEClient.call()`,
one dispatcher, five capabilities) and verified with live calls on
08/12/2026 against `https://api.superlinked.com` with the "infer-a-thon"
key (INFERENCE scope, US region, never expires; held by the user only,
never in this repo). First encode call took ~23s (model warm-up);
subsequent calls 0.2–2s. 429/503 honour `Retry-After` (client retries
up to 3 times).

Request/response shapes follow the official TS SDK
(`@superlinked/sie-sdk` 0.11.6) and were confirmed by live probes
before wiring — the extract envelope is `{items: [{text}], params:
{labels}}`, NOT top-level `text`/`labels`.

## The five capabilities (live)

| Capability | Model | Endpoint | Notes |
|---|---|---|---|
| retrieve | `BAAI/bge-m3` | `POST /v1/encode/BAAI%2Fbge-m3` | `{items:[{text}], params:{output_types:["dense"], options:{is_query}}}` → dense vectors, 1024 dims. Client embeds the query + a corpus (one doc per date-fns function, first 2000 chars) and cosine-ranks locally. Corpus embeddings cached in `sie-cache/` keyed by a manifest hash. |
| rerank | `Qwen/Qwen3-Reranker-4B` | `POST /v1/score/Qwen%2FQwen3-Reranker-4B` | `{query:{text}, items:[{id, text}]}` → `{scores:[{item_id, score, rank}]}`. Smoke: isValid 0.979 top, parse 0.005, format 0.001. |
| classify | `knowledgator/gliclass-instruct-large-v1.0` | `POST /v1/extract/knowledgator%2Fgliclass-instruct-large-v1.0` | `{items:[{text}], params:{labels:[trivial, medium, hard, ambiguous]}}` → `{items:[{classifications:[{label, score}]}]}`. |
| extract | `fastino/gliner2-large-v1` | `POST /v1/extract/fastino%2Fgliner2-large-v1` | `{items:[{text}], params:{labels:[function, parameter, edge case]}}` → `{items:[{entities:[{text, label, score, start, end}]}]}`. |
| guardCheck | `Qwen/Qwen3Guard-Gen-4B` | `POST /v1/chat/completions` | OpenAI-compatible. Parses `Safety: Safe\|Unsafe\|Controversial`. Policy: hold Unsafe or malformed; pass Safe or Controversial. The local Guard (`guard.ts`) remains the enforcement point for destructive actions. |

## Corrections to the Dec 5 endpoints note

Two model IDs in that note do NOT exist on the API (both return HTTP 404
`MODEL_NOT_FOUND`, verified live 08/12):

- `knowledgator/gliclass-large-v3.0` → use
  `knowledgator/gliclass-instruct-large-v1.0` (in the live `/v1/models` list).
- `gliner-community/gliner_medium-v2.5` → use `fastino/gliner2-large-v1`
  (also in the live list; `numind/NuNER_Zero-span` is the corrected
  spelling of the other alternative).

README and `SIE_MODELS` in `src/sie/client.ts` were corrected to match.
The live model list (`GET /v1/models`) returns 55 models.

## Classification finding — the classifier does not separate difficulties

Verified live 08/12 on a 12-function subset (parse, parseISO, parseJSON,
isMatch, toDate, format, formatDistance, formatRelative, formatDuration,
getISOWeek, startOfWeek, differenceInCalendarDays;
`sie-jobs/classify-253/results-subset-2026-12-08.jsonl`):

- Bare labels: ALL 12 score "medium" (0.88–0.98). isValid (12 lines, no
  deps) also scores medium 0.95 — the model does not apply the project's
  label semantics.
- Label definitions in the text: ALL 12 flip to "ambiguous" 1.00.
- Descriptive label strings: everything scores "ambiguous" 0.55–0.74.
- Natural-language descriptions: everything scores "medium" 0.91–0.99.
- DeBERTa zero-shot (`MoritzLaurer/deberta-v3-large-zeroshot-v2.0`):
  everything scores "medium" 0.68–0.74.

Conclusion: the small zero-shot classifier has a prior toward "medium"
(or "ambiguous" when the word appears in the input) and does not
differentiate trivial/medium/hard/ambiguous on this corpus. The client
returns the model's real scores and never pretends they separate. The
full 253-function job is therefore NOT run and `plan.json` difficulties
are NOT overwritten from classifier output. The Case 3 refuse pick
(`parse`) stays the spec-plan §3.3 operator override; what the live run
proves is the refusal mechanics (zero files written, reason logged in
the SHA-256 audit chain).

## Console (from the Dec 4 check)

- Console: https://console.superlinked.com, account
  dieuthanhvn1006@gmail.com, org PERSONAL. $20 free credits.
- Launch credits $500: PENDING (grant request 04/12 09:51).
- The "infer-a-thon" key was created 07:44 08/12 (ACTIVE, INFERENCE, US,
  never expires). An older unused Default key from 04/12 also exists.
- One Playground call succeeded Dec 4 (SEARCH,
  snowflake-arctic-embed-l-v2.0, 251ms, <$0.01, 101 units).

## LLM side (08/12)

Lebrel credits are EXHAUSTED, so the demo LLM is Nexus Fireworks
(`--fireworks-llm`, `api.fireworks.ai/inference/v1`, model `auto` —
answered as `deepseek-v4p1-flash-1017-ultrafast`). The routed model is a
reasoning model: with the old 8192-token cap it spent the whole budget
on reasoning and emitted zero content (finish "length"). The Fireworks
branch therefore uses `maxTokens: 32768` (verified: isValid prompt →
stop, 2408 chars of Go, ~7.8k reasoning tokens, $0.04).
