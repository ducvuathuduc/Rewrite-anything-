# SIE API notes — endpoint shapes (TODO, Dec 4 2026)

Status: NOT CONFIRMED. No SIE API key exists on this machine and this
build has no browser access to the SIE console, so the HTTP request
shapes are deliberately NOT guessed anywhere in the code.

What is known (verified Dec 4, 2026, from the parent agent's console check):

- Console: https://console.superlinked.com, account dieuthanhvn1006@gmail.com,
  org PERSONAL. $20 free credits present ($0 used before the test).
- Launch credits $500: PENDING, grant request submitted 2026-12-04 09:51:21.
- Default key exists (created ~09:51 on signup, ACTIVE, scopes INFERENCE +
  BATCH JOBS, region US, endpoint https://api.superlinked.com).
  The key is held by the user only — it is shown once in the console and
  was never stored in this repo. Do not ask for it in chat; the user
  pastes it into .env (SIE_API_KEY) when ready.
- One Playground call succeeded (SEARCH, snowflake-arctic-embed-l-v2.0,
  251ms, <$0.01, 101 units). That call used the console's own key, so the
  Default key still shows "Last used: never" — the first direct call with
  the Default key is still to be made.
- Python quickstart from the docs: `pip install sie-sdk`, SIEClient with
  base_url https://api.superlinked.com, model BAAI/bge-m3. First call may
  take >1 minute (model warm-up); 503/429 with Retry-After means wait
  and retry.

What to confirm from the console before wiring `HttpSIEClient.call()`
(src/sie/client.ts — the single function to fill in):

1. REST paths for the five capabilities (retrieval, reranking,
   classification, extraction, guard) — or whether the TS path should use
   the sie-sdk / sie-mcp server instead of raw REST.
2. Auth header shape (Bearer API key?) and whether the key goes in a
   header or in the request body.
3. Request/response JSON shapes per capability, and the model names to
   pass (candidates from the SIE repo docs: retrieval bge-m3 / splade-v3 /
   colbertv2; reranking qwen3-reranker / BAAI/bge-reranker-base;
   classification gliclass-large-v3 / gliclass-instruct-large; extraction
   gliner2 / gliner-relex / nuner-zero; guard qwen3guard-gen-4b /
   granite-guardian-2b).
4. Rate limits and credit cost per call, to set the per-run budget.

Until then: `HttpSIEClient` throws a typed SIEError on any call, the
classification job files under sie-jobs/classify-253/ are prepared but
not run, and the researcher refuses SIE-dependent steps instead of
faking them. The labelled local scaffold (--local-context) is the only
offline path, and every output from it says so.
