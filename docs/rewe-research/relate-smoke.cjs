/*
 * Run from a Twinport checkout with Node.js 22 and Git.
 * Install @relate/relate@1.6.0 locally or in a scratch npm prefix, then point
 * NODE_PATH at that prefix's node_modules. Keep node_modules out of the repo.
 * If the pinned date-fns checkout is absent:
 *   git clone https://github.com/date-fns/date-fns.git vendor/date-fns
 *   git -C vendor/date-fns checkout --detach a9739fb3e5384a810e90d7376446f6d84ecc5029
 * Inspect the bundled database without needing the date-fns checkout:
 *   node docs/rewe-research/relate-smoke.cjs read docs/rewe-research/impact.rl
 * To reproduce it, build to a new .rl path in an existing directory, then
 * run read on that path in a fresh process:
 *   node docs/rewe-research/relate-smoke.cjs build /path/to/new-impact.rl
 */

const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { Database } = require("@relate/relate");

const repo = path.resolve(__dirname, "../..");
const commit = "a9739fb3e5384a810e90d7376446f6d84ecc5029";
const unit = "pkgs/core/src/isValid/index.ts#isValid";
const caller = "pkgs/core/src/format/index.ts";
const digest = "cbaa5cabe60e9b19b63d119541d9da5e1c46c87b84c1c4d697c13514f59a7ae5";
const stem = "pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2";
const tracePath = `docs/evidence/pairs/ts-go/isValid/legacy-port-caught/${stem}.trace`;
const reports = [
  { variant: "legacy", run: "cli-20261209-103525-9968ae", verdict: "failed", divergences: 10,
    sha256: "193533e7aec146b4e463b15d8fd1e9049d19e094b734e05ab1faf3166ccf1475" },
  { variant: "corrected", run: "cli-20261209-103535-1c5aee", verdict: "parity", divergences: 0,
    sha256: "d803f722e5ab1dc0fd6a4b1f9ef9da1ae0e97ffb7499ca52b3bea6d704261809" },
];

function hash(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

function readFrozen(file, sha256) {
  // docs/evidence/** is -text in .gitattributes, preserving these exact bytes.
  const bytes = fs.readFileSync(path.join(repo, file));
  assert.equal(hash(bytes), sha256, `Unexpected SHA-256 for ${file}`);
  return bytes;
}

function sourceCallsite() {
  const vendor = path.join(repo, "vendor/date-fns");
  const setup = `git clone https://github.com/date-fns/date-fns.git vendor/date-fns; git -C vendor/date-fns checkout --detach ${commit}`;
  assert.ok(fs.existsSync(path.join(vendor, ".git")), `Missing pinned date-fns checkout. From the repo root run: ${setup}`);
  const git = args => execFileSync("git", ["-C", vendor, ...args], { encoding: "utf8" }).trimEnd();
  assert.equal(git(["rev-parse", "HEAD"]), commit, `Pin date-fns with: git -C vendor/date-fns checkout --detach ${commit}`);
  const source = git(["show", `${commit}:${caller}`]);
  const match = /const originalDate = toDate\(date, options\?\.in\);\s*if \(!isValid\(originalDate\)\) \{\s*throw new RangeError\("Invalid time value"\);/.exec(source);
  assert.ok(match, "Expected normalization, guard call, and RangeError at the pinned revision");
  const line = source.slice(0, match.index).split("\n").length;
  const callLine = line + match[0].slice(0, match[0].indexOf("isValid(")).split("\n").length - 1;
  return {
    callsite: `vendor/date-fns/${caller}:${callLine}`,
    permalink: `https://github.com/date-fns/date-fns/blob/${commit}/${caller}#L${line}-L${callLine + 1}`,
  };
}

function build(store) {
  assert.ok(!fs.lstatSync(store, { throwIfNoEntry: false }), `Store already exists: ${store}`);
  const trace = readFrozen(tracePath, "bd01e4f2080b2089916cfb68cfda4ee0956663401ec50fabb1238a28414f55ee");
  const endOfHeader = trace.indexOf(10);
  assert.ok(endOfHeader > 0, "Trace header must end with LF");
  const metadata = JSON.parse(trace.subarray(0, endOfHeader));
  assert.equal(metadata.commit, commit);
  assert.equal(metadata.unit, unit);
  assert.equal(metadata.digest, digest);
  assert.equal(hash(trace.subarray(endOfHeader + 1)), digest);
  const evidence = reports.map(expected => {
    const file = `docs/evidence/demo-video/${expected.run}/output/reports/${stem}.parity.json`;
    const report = JSON.parse(readFrozen(file, expected.sha256));
    assert.equal(report.unit, unit);
    assert.equal(report.pair, "typescript->go");
    assert.equal(report.traceDigest, digest);
    assert.equal(report.counts.replayed, 118);
    assert.equal(report.verdict, expected.verdict);
    assert.equal(report.divergences.length, expected.divergences);
    return { report, file, variant: expected.variant };
  });
  const source = sourceCallsite();
  const db = Database.open(store);
  const conn = db.connect();
  try {
    conn.query(
      "CREATE (:SourceUnit {id: 'format'})-[:CALLS {kind: 'static', callsite: $callsite, permalink: $permalink}]->(:SourceUnit {id: 'isValid', unit: $unit}), (:Trace {digest: $digest, file: $file})",
      { ...source, unit, digest, file: tracePath },
    );
    for (const { report, file, variant } of evidence) {
      conn.query(
        "MATCH (s:SourceUnit {unit: $unit}), (t:Trace {digest: $digest}) CREATE (s)-[:PORTED_AS]->(:Port {variant: $variant, pair: $pair})-[:CHECKED_BY]->(:ParityGate {verdict: $verdict, replayed: $replayed, divergences: $divergences, file: $file})-[:REPLAYED]->(t)",
        { unit, digest, variant, pair: report.pair, verdict: report.verdict, replayed: report.counts.replayed, divergences: report.divergences.length, file },
      );
      conn.query(
        "MATCH (:Port {variant: $variant})-[:CHECKED_BY]->(g:ParityGate) UNWIND $cases AS c CREATE (g)-[:FOUND]->(:Counterexample {input: c.input, source: c.source, target: c.target})",
        { variant, cases: report.divergences.map(d => ({ input: d.case[0].v, source: d.source.value.v, target: d.target.value.v })) },
      );
    }
    db.checkpoint();
  } finally {
    conn.close();
    db.close();
  }
  console.log(JSON.stringify({ store, trace: tracePath, digest, reports: evidence.map(row => row.file), ...source }, null, 2));
}

function read(store) {
  const query = [
    "MATCH (caller:SourceUnit {id: $caller})-[call:CALLS]->(callee:SourceUnit)-[:PORTED_AS]->(port:Port)-[:CHECKED_BY]->(gate:ParityGate)-[:REPLAYED]->(trace:Trace)",
    "OPTIONAL MATCH (gate)-[:FOUND]->(c:Counterexample {input: $input})",
    "RETURN caller.id AS caller, callee.id AS callee, call.kind AS callKind, call.callsite AS callsite, call.permalink AS permalink,",
    "port.variant AS variant, gate.verdict AS verdict, gate.replayed AS replayed, gate.divergences AS divergences,",
    "gate.file AS report, trace.file AS trace, trace.digest AS traceDigest, c.input AS counterexample, c.source AS source, c.target AS target",
    "ORDER BY variant",
  ].join("\n");
  const params = { caller: "format", input: "1e21" };
  const db = Database.open(store, { readOnly: true });
  const conn = db.connect();
  try {
    const { rows } = conn.query(query, params);
    assert.deepEqual(rows.map(row => [row.caller, row.callee, row.traceDigest, row.variant, row.verdict, row.replayed, row.divergences, row.counterexample, row.source, row.target]), [
      ["format", "isValid", digest, "corrected", "parity", 118, 0, null, null, null],
      ["format", "isValid", digest, "legacy", "failed", 118, 10, "1e21", false, true],
    ]);
    console.log(JSON.stringify({ store, query, params, rows }, null, 2));
  } finally {
    conn.close();
    db.close();
  }
}

const [command, file] = process.argv.slice(2);
assert.ok((command === "build" || command === "read") && file && path.extname(file) === ".rl",
  "Usage: node docs/rewe-research/relate-smoke.cjs <build|read> <path>/impact.rl");
const parent = fs.realpathSync(path.dirname(file));
const store = path.join(parent, path.basename(file));
if (command === "build") build(store);
else read(store);
