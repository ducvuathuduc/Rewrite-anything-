# Twinport × Relate: Behaviour Graph design, working prototype, integration plan

Written 2026-12-10 ~01:45 ICT. Deadline: **Sat 12 Dec 2026 09:00 ICT** (Fri 11 Dec 18:00 PST), about 31 h from now.
Prototype: `work/twinport-research/relate-proto/` (run `./run.sh`; captured output in `run-output.txt`). Nothing was pushed or submitted.

## 0. Verdict

**Feasible, and the data gives us a real story we did not have to invent.**

Twinport's own committed evidence already contains a cross-function bug that only a graph explains:
- 09 Dec 08:36–08:37 ICT: Twinport blocked a Go port of date-fns **`isValid`** (run `cli-20261209-013720-5ba510`) over 10 divergences. Each one is a float of 1e18 or more (`1e21`, `1.79e308`, …). TS returns `false`, the Go port returns `true`.
- 09 Dec 09:46 ICT, **70 minutes later**: the first Go port of **`isLeapYear`** (run `cli-20261209-024655-36a3ca`) failed on **8 divergences of the same input class with the same wrong answer**. Attempt 2 reached parity by adding `math.Abs(d) > 8.64e15` to the date conversion. The evidence README says retries ran "with no feedback", so the first LLM call was wasted (about USD 0.0055 and 4.3k tokens).
- The Behaviour Graph finds the reason by itself. In the call graph (Q3a), the only dependencies that both diverging functions share are **`toDate` → `constructFrom`**. Q2 then shows that **200 date-fns functions** depend on `toDate`, 109 of them directly. So Twinport can warn about this hazard, with the recorded counter-examples and the fix lines, before it ports *any* of those 200 functions. Q3b does this for `getDaysInYear`, which was never ported.

Pitch: **"A divergence found once is a lesson for every function that shares the dependency."** Twinport records behaviour, and Relate links that behaviour to the code structure. The graph answers "why did it diverge, what else is at risk, what should go first, and what should the agent be told", and a flat list of parity reports cannot answer any of those.

Recommended mode: **one `.rl` file** (`behaviour.rl`) built in-process with the **Node binding `@relate/relate`**. Agents get the same file through **`relate serve --mcp stdio --read-only`**.

## 1. How to call Relate from Node: tested options

| Option | Tested? | Result | Verdict |
|---|---|---|---|
| **`@relate/relate` 1.6.0 (npm, C ABI via koffi)** | yes, Node v22.23.5, linux-arm64 | `Database.open(path,{readOnly})`, synchronous `conn.query(cypher, params)`, plus `queryAsync`. Prebuilt natives for darwin-arm64/x64, linux-x64/arm64 and win32-x64 come as optionalDependencies: no install scripts, no Rust. `engines: node>=18` | **Pick this.** In-process with no subprocess or JSON shuttling. Typed (`index.d.ts`). |
| `relate` CLI 1.6.0 binary | yes (downloaded the release asset and checked it against SHA256SUMS) | `relate query -d behaviour.rl --read-only "…"` prints JSONL, typed exit codes (5 = locked) | Use for the README "explore" step, CI gate, and the MCP server. **`install.sh` failed in the sandbox** because it needs `ssh-keygen` (openssh-client) to verify signatures. Document the manual download fallback. |
| MCP `relate serve --mcp stdio --database ./behaviour.rl --read-only` | yes (`mcp_smoke.mjs`, raw JSON-RPC) | Ready in 29–46 ms. Tools: **`read_cypher`, `get_schema`** only. `write_cypher` is absent in read-only mode, and calling it returns "unknown tool". **The argument is named `statement`, not `query`.** A `read_cypher` round trip takes 2–3 ms. | Use it for the agent surface (Claude Code/Cursor/Codex `mcp add`). It complements Twinport's own MCP server. |
| Python `relate-db` 1.6.0 (subprocess) | yes | Opens the same `.rl` in 21 ms with identical results | Not needed. It would add a Python requirement for judges who only want the graph. |
| WASM `@relate/relate-wasm` 1.6.0 | exists on npm, not tested | Known issue #1382 (from earlier research): **WASM cannot open a native `.rl`** | Skip. A browser view would need a JSON export. Optional stretch only. |

Measured lock behaviour: while a writer holds `behaviour.rl`, a read-only open fails (`exit 5, storage locked`). A `--read-only` open leaves the file **byte-for-byte unchanged** (sha256 before and after = `409f6ee743e4…`). Re-running ingest is **not** byte-deterministic (a new sha each run), so the committed store should only be regenerated on purpose.

## 2. Prototype: what was built and measured

Inputs (all real, no invented rows):
- **Call graph**: date-fns at commit `a9739fb3e5384a810e90d7376446f6d84ecc5029`, the exact commit Twinport recorded against (sparse checkout of `pkgs/core/src/*/index.ts` and `_lib/*/index.ts`). Parsed with the TypeScript compiler API, syntactically: imports and identifier calls. The result: **258 modules, 284 functions, 455 CALLS edges**.
- **Twinport evidence**: `twinport-audit/docs/evidence/pairs/ts-go/*`, covering 4 units (hoursToMinutes, isLeapYear ×2 attempts, isValid ×3 runs incl. legacy-port-caught, minutesToHours). Parsed: **7 Runs, 497 Cases, 744 replays, 18 Divergences, 5 Go Ports, 1 Fix**. The Fix is derived automatically: a failed port followed by a parity port of the same unit, with the added lines diffed.

Graph model:
```
(:Module)<-[:DEFINED_IN]-(:Function {id,name,loc,exported})-[:CALLS]->(:Function)
(:Case {args,observed,origin,inputClass})-[:RECORDED_FOR]->(:Function)
(:Case)-[:IN_CLASS]->(:InputClass {name})          e.g. float:pos:>=1e18, float:nan, null, datetime
(:Run {verdict,replayed,divergenceCount,seed,traceDigest})-[:CHECKS]->(:Function)
(:Run)-[:REPLAYED]->(:Case)   (:Run)-[:GATED]->(:Port {lang,file,code})-[:PORTS]->(:Function)
(:Run)-[:FOUND]->(:Divergence {source,target,text,embedding})-[:DIVERGES_ON]->(:Case)
(:Port)-[:FIXED_BY]->(:Fix {addedLines})-[:PRODUCED]->(:Port)   (:Fix)-[:RESOLVES]->(:Divergence)
indexes: unique Function.id / Case.id / Run.id, VECTOR divergence_emb (64-d cosine), FULLTEXT divergence_text
```
InputClass is generic (type + sign + magnitude band) and carries no date knowledge. The embedding is a **deterministic hashed char-trigram vector computed locally, with no model and no API key**. It is honest but lexical, so the scores are close together (0.89–0.90). Swapping in a real embedding model is an optional extra that needs a key.

Timings (sandbox, linux-arm64, Node 22):
| Step | Time |
|---|---|
| Parse 258 TS modules → call graph | 0.63–0.69 s |
| Parse evidence | ~0.07 s |
| Write all nodes/edges/indexes + checkpoint to `.rl` | 0.28–0.55 s (whole ingest 0.8–1.3 s) |
| Store size | **700 KB** (limit 500 MB) — 1,082 nodes, 2,540 relationships, 5 indexes |
| Open read-only: Node / Python / MCP server ready | 27–44 ms / 21 ms / 29–46 ms |
| Q1 port order | median 1.7–2.9 ms |
| Q2 impact | median 4.5–4.9 ms |
| Q3a root cause | median 1.1–4.5 ms |
| Q3b repair context | median 4.5–9.8 ms |
| Q3c vector+graph | median 0.7–0.8 ms |
| MCP `read_cypher` round trip | 2–3 ms |

### The queries (verbatim from `queries.mjs`) and real output

**Q1: port order, leaves first** (target `getDaysInYear`):
```cypher
MATCH (t:Function {name: $target})-[:CALLS]->*(d:Function)
WITH DISTINCT d
OPTIONAL MATCH p = (d)-[:CALLS]->+(:Function)
WITH d, coalesce(max(length(p)), 0) AS level
OPTIONAL MATCH (ok:Run {verdict: 'parity'})-[:CHECKS]->(d)
OPTIONAL MATCH (c:Case)-[:RECORDED_FOR]->(d)
RETURN level, d.name AS function, d.loc AS loc, count(DISTINCT ok) > 0 AS alreadyAtParity, count(DISTINCT c) AS recordedCases
ORDER BY level, function
```
→ `0 constructFrom`, `1 toDate`, `2 isLeapYear (already at parity, 126 cases)`, `3 getDaysInYear`.

**Q2: impact of changing `toDate`** (or its Go port):
```cypher
MATCH (t:Function {name: 'toDate'})<-[:CALLS]-*(f:Function)
WITH DISTINCT f
OPTIONAL MATCH (c:Case)-[:RECORDED_FOR]->(f)
OPTIONAL MATCH (p:Port)-[:PORTS]->(f)
WITH f, count(DISTINCT c) AS cases, count(DISTINCT p) AS ports
RETURN count(f) AS dependentFunctions, sum(CASE WHEN cases > 0 THEN 1 ELSE 0 END) AS withRecordings,
       sum(cases) AS casesToReplay, sum(ports) AS portsToRegate, …
```
→ `dependentFunctions 200, withRecordings 2, casesToReplay 257, portsToRegate 3`. This also exposes a coverage gap: 198 dependents have no recordings yet.

**Q3a: root cause through a shared dependency**:
```cypher
MATCH (k:InputClass)<-[:IN_CLASS]-(:Case)<-[:DIVERGES_ON]-(:Divergence)<-[:FOUND]-(:Run)-[:CHECKS]->(f:Function)
WITH k, collect(DISTINCT f) AS fs WHERE size(fs) > 1
UNWIND fs AS f
MATCH (f)-[:CALLS]->+(dep:Function)
WITH k, size(fs) AS diverging, [x IN fs | x.name] AS fnames, dep, count(DISTINCT f) AS n
WHERE n = diverging
RETURN k.name AS inputClass, fnames AS divergingFunctions, collect(DISTINCT dep.name) AS sharedDependencies
```
→ `float:pos:>=1e18 · [isValid, isLeapYear] · shared [toDate, constructFrom]`.

**Q3b: repair/porting context for `getDaysInYear`**: earlier divergences reached through a shared dependency, plus the fix that resolved them:
```cypher
MATCH (x:Function {name: $target})-[:CALLS]->+(dep:Function)<-[:CALLS]-+(other:Function)
WHERE other <> x
WITH DISTINCT dep, other
MATCH (other)<-[:CHECKS]-(:Run)-[:FOUND]->(d:Divergence)-[:DIVERGES_ON]->(c:Case)
OPTIONAL MATCH (fx:Fix)-[:RESOLVES]->(d)
RETURN dep.name AS via, other.name AS seenIn, c.inputClass AS inputClass, count(DISTINCT d) AS divergences,
       collect(DISTINCT c.args)[0..2] AS exampleArgs, …, head(collect(fx.addedLines)) AS fixLines
ORDER BY divergences DESC LIMIT 5
```
→ via `toDate`: isValid 8 + isLeapYear 8 (`float:pos:>=1e18`, "returns false / port returns true"), isValid 2 (`float:neg:>=1e18`). Fix lines include `if math.IsNaN(d) || math.IsInf(d, 0) || math.Abs(d) > 8.64e15 {`. That is three rows of compact context in place of whole parity reports.

**Q3c: hybrid vector + graph**, built on Cypher 25 `SEARCH … IN (VECTOR INDEX divergence_emb …) SCORE AS s`, then hops to Run → Function → deps → Fix. Top 3 for a new divergence text on `getDaysInYear` = isLeapYear/attempt-1 (hasFix true), isValid/legacy, isLeapYear.

**MCP** (`mcp_smoke.mjs`): `relate serve --mcp stdio --database ./behaviour.rl --read-only` → serverInfo `relate-mcp 1.6.0`, tools `read_cypher, get_schema`. The query returned `isValid float:pos:>=1e18 8 · isLeapYear float:pos:>=1e18 8 · isValid float:neg:>=1e18 2`, and the write was refused.

## 3. Sharpened concept (what to pitch, what to drop)

Keep, in priority order:
1. **Divergence propagation / hazard pre-loading** (Q3a + Q3b). This is the creative core. Nobody else in the gallery does behaviour parity (I saw no porting/parity entries among ~290). It also sidesteps the crowded "blast radius" and "agent memory" buckets, because the memory here is *recorded program behaviour linked to code structure*, not chat history.
2. **Port order** (Q1): leaves first, skipping what is already at parity. This turns the planner into "port the whole module".
3. **Impact / re-gate set** (Q2): after a change to a shared port, replay exactly these 257 cases and re-gate 3 ports. This also reports a coverage gap.
4. **Agent access via Relate MCP**, read-only and safe on the committed file.

Drop or defer: `Type`/`ErrorMapping` as separate node types (fold them into `Fix`/`InputClass` until there are throw-divergences in the data, since the current ts-go evidence has only value divergences); `Test` nodes (no time); WASM viewer.

Honest claims only: "would have avoided the failed first attempt" is an **inference**. To show it we must run a real A/B (isLeapYear or getDaysInYear ported with and without the graph hint). That needs `STEPFUN_API_KEY` and Go. Show it in the video; the core stays keyless.

## 4. What fits by the deadline: scope, files, hours

Recommendation: **a new folder `graph/` in the Twinport repo** (or a small new public repo `twinport-behaviour-graph` that vendors the evidence, MIT). Either way, add a **DISCLOSURE.md**. The judge path must not need Go, an LLM key, or Twinport's 1,532-test suite: `npm ci && npm run graph:build && npm run graph:query`.

| # | Work | Files | Est. h |
|---|---|---|---|
| 1 | Port `ingest.mjs` into TS: call-graph extractor + evidence loader + writer (`@relate/relate` as a dependency, pinned 1.6.0) | `src/graph/callgraph.ts`, `src/graph/evidence.ts`, `src/graph/store.ts`, `src/graph/schema.cypher` | 3 |
| 2 | Vendor inputs so cloning needs no network: date-fns slice (index.ts files only, ~258 files, 233 KB gzipped, MIT notice) or a committed `callgraph.json`, plus the ts-go evidence already in repo | `graph/data/datefns-a9739fb/…` or `graph/data/callgraph.json`, `graph/data/NOTICE` | 1 |
| 3 | CLI: `twinport graph build | order <fn> | impact <fn> | context <fn> | why` (wrapping Q1–Q3) | `src/toolkit-cli/commands/graph.ts`, `src/graph/queries.ts` (+ `.cypher` files so judges can read them) | 3 |
| 4 | Wire into the port prompt: add a "Known behaviour hazards (from Behaviour Graph)" block from Q3b to `buildGeneratePrompt`/`buildRepairPrompt`, behind `--memory graph.rl` | `src/engine/port.ts` (~line 313 input), `src/analyst/prompts.ts` | 2 |
| 5 | Write-back: after each gate run, MERGE Run/Case/Divergence/Fix into the store (cross-run memory) | `src/graph/record-run.ts`, hook in `commands/gate.ts`/`port.ts` | 2 |
| 6 | MCP: document `relate serve --mcp stdio --read-only` + add `.mcp.json` example. Optionally one Twinport MCP tool `behaviour_context` | `graph/README.md`, `.mcp.json.example`, `src/mcp/tools.ts` | 1 |
| 7 | Tests: ingest counts, Q1–Q3 golden outputs on committed `graph/behaviour.rl` | `tests/graph.unit.test.ts` | 1.5 |
| 8 | Optional live A/B (needs key + Go): port `getDaysInYear` (and re-port isLeapYear) with and without hazards; record evidence | `docs/evidence/pairs/ts-go/getDaysInYear/…` | 2–3 |
| 9 | README with template headings, judge 60-second script (`scripts/judge-check.sh`), `.env.example`, DISCLOSURE.md, repo topics `relate` + `relate-neo4j-hackathon` | `README.md` section or `graph/README.md` | 2 |
| 10 | 1–2 min video (reuse the HyperFrames pipeline: graph CLI + MCP in Claude Code + A/B) | `demo/…` | 2–3 |
| | **Total** | | **~20–22 h core (items 1–7, 9–10: ~17.5 h) + 2–3 h A/B** |

That fits the ~31 h window with about 8 h of buffer. If time runs short, cut in this order: item 5 (write-back), then the item 6 MCP tool (keep the plain `relate serve` doc), then item 8.

## 5. Risks

- **Eligibility / prior code.** Twinport's first commit is Tue 8 Dec 2026, inside the contest window (on or after 11 Nov), but it was built for **Infer-a-thon**. Rules allow reused own code *if disclosed*, and only contest-period work is judged. Needed: DISCLOSURE.md with a before/during table, and the Relate work in clearly separate commits. Check that Infer-a-thon's rules do not forbid double submission (not checked).
- **Repo name/branding.** The current remote is `ducvuathuduc/inferathon-migration-agent`. A judge seeing "inferathon" may wonder whether this is a re-submission. Consider a separate repo, or at least a clear top-of-README note.
- **Judge friction.** Twinport's README says Node 20+, but `package.json` says `engines: node>=22`; fix one of them. `@relate/relate` needs Node ≥18 and ships prebuilt natives for 5 platforms. I tested only linux-arm64 on Node 22 and **did not test Node 20, x64, macOS or Windows**. Test on at least one other platform (GitHub Actions matrix, ~0.5 h).
- **CLI install.** `install.sh` requires `ssh-keygen`. Document `brew install relatedb/tap/relate` / the manual release download, or make the CLI optional: all queries run through the npm binding, and the CLI is needed only for MCP and the "explore" step.
- **`.rl` single-writer lock.** The MCP server or `relate query` fails with exit 5 while Twinport holds the store open for writing. Close the store after each write (as the prototype does), and tell judges to use `--read-only`. Re-ingest changes the bytes, so do not regenerate the committed store in tests (use a temp copy).
- **Call-graph fidelity.** It is syntactic: identifier calls and named imports only. It misses method calls, re-exports, dynamic dispatch and aliasing through objects. It is fine for date-fns but must be stated. A TypeChecker-based resolver is +1–2 h.
- **Small evidence base.** Only 18 divergences, all one class, and only 1 derived Fix. The story is strong but thin. The live A/B (item 8) is the best way to add credible numbers. Do not claim savings that were not measured.
- **Lexical embedding.** Vector scores are weakly separated. Present vector search as "hybrid entry point" and rely on the graph hops, or add optional real embeddings behind a key.
- **Relate churn.** Releases come every 2–4 days. Pin `@relate/relate@1.6.0` and the CLI 1.6.0, and state the pin in the README.
- **Quantified path patterns.** Keep QPP anchored on a bound start (issue #1370). All of Q1–Q3 are anchored, and the worst case measured was 32 ms.

## 6. README draft: "How it uses Relate"

```markdown
## How it uses Relate

**Mode: single-file store** — `graph/behaviour.rl` (700 KB, committed), written in-process by the
Node binding `@relate/relate@1.6.0`, read by the CLI and by `relate serve --mcp stdio --read-only`.

**Why this mode.** Twinport is a local CLI that runs next to a coding agent; there is no server to
deploy. One file travels with the repo, diffs as one artifact in a PR, opens read-only in ~30 ms for
any number of readers (the agent's MCP server, CI, a teammate), and is left byte-for-byte unchanged
when read. Writes happen only at the end of a gate run, as one transaction.

**What the graph models.** Recorded behaviour, linked to code structure:
- `(:Function)-[:CALLS]->(:Function)`: the source call graph (date-fns @ a9739fb: 284 functions, 455 calls)
- `(:Case)-[:RECORDED_FOR]->(:Function)`, `(:Case)-[:IN_CLASS]->(:InputClass)`: every recorded input and what the original returned or threw
- `(:Run)-[:CHECKS]->(:Function)`, `(:Run)-[:GATED]->(:Port)-[:PORTS]->(:Function)`: each gate run and the port it judged
- `(:Run)-[:FOUND]->(:Divergence)-[:DIVERGES_ON]->(:Case)`: where a port answered differently (vector + full-text indexed)
- `(:Port)-[:FIXED_BY]->(:Fix)-[:PRODUCED]->(:Port)`, `(:Fix)-[:RESOLVES]->(:Divergence)`: the change that turned a failed port into a parity port

The connections answer what a flat list of parity reports cannot:
1. **Why did two ports fail the same way?** Functions that diverged on the same input class → the
   dependencies they all share. Real result: `isValid` and `isLeapYear` both failed on floats ≥ 1e18;
   the only shared dependencies are `toDate → constructFrom`.
2. **What else is at risk, and what must be re-checked?** Everything that reaches `toDate`:
   200 functions, 257 recorded cases to replay, 3 Go ports to re-gate.
3. **What should go first?** Port order for a target's dependency closure, leaves first, skipping
   what is already at parity.
4. **What should the agent be told before it writes the port?** For a function never ported
   (`getDaysInYear`), the divergences seen through its dependencies, with example inputs and the fix
   lines that resolved them. This goes into the porting prompt as a few lines, not whole reports.

Relate features used: single-file store, Node embedded binding, Cypher 25 quantified path patterns
(`-[:CALLS]->+`), vector index + `SEARCH … SCORE AS` hybrid retrieval, full-text index, uniqueness
constraints, read-only open, CLI `relate query --read-only`, MCP server (`read_cypher`, `get_schema`).
```

Suggested "Where the data lives": `graph/behaviour.rl` (single-file store, regenerate with `npm run graph:build`). Inputs are `docs/evidence/pairs/ts-go/**` (Twinport traces + parity reports) and `graph/data/datefns-a9739fb/` (MIT source slice). No API key is needed for build or query.

## 7. Files from this session

- `work/twinport-research/relate.md`: this report
- `work/twinport-research/relate-proto/ingest.mjs`: call graph + evidence → `behaviour.rl`
- `work/twinport-research/relate-proto/queries.mjs`: Q1, Q2, Q3a, Q3b, Q3c with timings (`node queries.mjs behaviour.rl <fn>`)
- `work/twinport-research/relate-proto/mcp_smoke.mjs`: MCP stdio read-only smoke test
- `work/twinport-research/relate-proto/run.sh`, `run-output.txt`: one-command reproduction and its output
- `work/twinport-research/relate-proto/behaviour.rl`: the 700 KB store
- `work/twinport-research/relate-proto/datefns-src/`: sparse checkout of date-fns @ a9739fb (15 MB incl. .tp files; vendor only `index.ts` files)
- Relate CLI 1.6.0 installed at `~/.local/bin/relate` (sandbox, telemetry turned off). `relate-db==1.6.0` pip-installed.
