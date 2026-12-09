// Builds the Demo_Video terminal casts (demo/video-<shot>.cast) from the
// stamped recordings in docs/evidence/demo-video/recordings/*.jsonl.
//
// A stamped recording is one JSON array per line: [seconds since start,
// "stdout" | "stderr" | "exit", text]. The builder:
//   - shows the command line first (`$ ...`), as typed in the shell;
//   - replays the output at its recorded times divided by the shot's speed
//     multiplier (the multiplier is printed per segment so the video can label it);
//   - holds the last frame at 1x;
//   - prints paths relative to the repository root (no home paths);
//   - colours prompts, verdicts and run ids (presentation only, the text is unchanged);
//   - refuses to write a cast that contains any value of a key named in
//     KEY_ENV_NAMES that is set in the process environment.
// Usage: node demo/tools/build-casts.mjs   (writes demo/video-*.cast and demo/video-segments.json)
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const REC = join(ROOT, "docs/evidence/demo-video/recordings");
const COLS = 100;
const ROWS = 22;
const KEYS = ["SIE_API_KEY", "FIREWORKS_API_KEY", "LEBREL_API_KEY", "STEPFUN_API_KEY"]
  .map((n) => (process.env[n] ?? "").trim())
  .filter((v) => v.length >= 8);

const C = {
  pink: "\x1b[1;38;2;255;128;217m",
  purple: "\x1b[1;38;2;187;156;255m",
  ok: "\x1b[1;38;2;91;224;164m",
  bad: "\x1b[1;38;2;255;122;150m",
  muted: "\x1b[38;2;162;160;173m",
  off: "\x1b[0m",
};

/** Repository-relative paths; the recordings already hold <repo>/<home> placeholders. */
function relPaths(s) {
  return s
    .replace(/<repo>[\\/]/g, "")
    .replace(/<codex-home>/g, "$CODEX_HOME")
    .replace(/\\\\/g, "\\");
}

function colour(line) {
  return line
    .replace(/\b(cli-\d{8}-\d{6}-[0-9a-f]{6})\b/g, `${C.purple}$1${C.off}`)
    .replace(/^(\s*)(verdict: parity)/, `$1${C.ok}$2${C.off}`)
    .replace(/^(\s*)(verdict: failed.*)$/, `$1${C.bad}$2${C.off}`)
    .replace(/^(\s*)(divergences: [1-9]\d*)$/, `$1${C.bad}$2${C.off}`)
    .replace(/^(\s*)(divergences: 0)$/, `$1${C.ok}$2${C.off}`);
}

function load(name) {
  return readFileSync(join(REC, name), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
}

class Cast {
  constructor(id) {
    this.id = id;
    this.t = 0;
    this.events = [];
    this.segments = [];
  }
  out(text) {
    this.events.push([Math.round(this.t * 1000) / 1000, "o", text]);
  }
  line(text) {
    this.out(colour(text) + "\r\n");
  }
  cmd(text, pause = 1.2) {
    const s0 = this.t;
    this.out(`${C.pink}$${C.off} ${text}\r\n`);
    this.t += pause;
    this.segments.push({ kind: "typed", start: s0, end: this.t, speed: 1 });
  }
  clear() {
    this.out("\x1b[2J\x1b[H");
  }
  /** Replays recorded lines; `emit(rec, cast)` prints one recorded line. */
  play(recs, speed, emit) {
    const s0 = this.t;
    let last = 0;
    for (const r of recs) {
      if (r[1] === "exit") {
        last = r[0];
        continue;
      }
      this.t = s0 + r[0] / speed;
      emit(r, this);
      last = r[0];
    }
    this.t = s0 + last / speed;
    this.segments.push({ kind: "recorded", start: s0, end: this.t, speed, recordedSeconds: last });
  }
  hold(secs) {
    const s0 = this.t;
    this.t += secs;
    this.out("\x1b[0m"); // a no-op SGR reset: keeps the frame on screen until here (agg skips empty events)
    this.segments.push({ kind: "hold", start: s0, end: this.t, speed: 1 });
  }
  text() {
    const header = { version: 2, width: COLS, height: ROWS, timestamp: 1796812800, title: `Twinport Demo_Video shot ${this.id}` };
    const body = this.events.map((e) => JSON.stringify(e)).join("\n");
    const all = JSON.stringify(header) + "\n" + body + "\n";
    for (const k of KEYS) if (all.includes(k)) throw new Error(`shot ${this.id}: a key value is in the cast; not written`);
    if (/[A-Za-z]:\\Users\\|[A-Za-z]:\/Users\//.test(all)) throw new Error(`shot ${this.id}: a home path is in the cast; not written`);
    return all;
  }
}

const stdoutLines = (r, c) => {
  if (r[1] === "stdout" && r[2] !== undefined) c.line(relPaths(r[2]));
};

// Wraps prose for the agent transcript at the terminal width minus the prefix.
function wrap(text, width) {
  const out = [];
  for (const para of text.split(/\n/)) {
    let cur = "";
    for (const w of para.split(/\s+/)) {
      if (!w) continue;
      if ((cur + " " + w).trim().length > width) {
        out.push(cur);
        cur = w;
      } else cur = (cur + " " + w).trim();
    }
    out.push(cur);
  }
  return out;
}

function innerCommand(cmd) {
  // codex runs each command as "<pwsh.exe>" -Command "<command>" (or '<command>').
  const m = /-Command\s+(["'])([\s\S]*)\1\s*$/.exec(cmd);
  return relPaths((m ? m[2] : cmd).replace(/\\"/g, '"'));
}

const agentEvent = (r, c) => {
  if (r[1] !== "stdout") return;
  let e;
  try {
    e = JSON.parse(r[2]);
  } catch {
    return;
  }
  const it = e.item;
  if (!it) return;
  if (e.type === "item.completed" && it.type === "agent_message") {
    const text = relPaths(it.text).replace(/\[([^\]]+)\]\([^)]+\)/g, "$1").replace(/\*\*/g, "").replace(/`/g, "").replace(/\u2019/g, "'").replace(/\u2014/g, "-");
    const lines = wrap(text, COLS - 8);
    lines.forEach((l, i) => c.out(`${i === 0 ? `${C.purple}codex${C.off}   ` : "        "}${colour(l)}\r\n`));
  } else if (e.type === "item.started" && it.type === "command_execution") {
    c.out(`${C.muted}exec${C.off}    ${innerCommand(it.command)}\r\n`);
  } else if (e.type === "item.completed" && it.type === "command_execution") {
    const cmd = innerCommand(it.command);
    if (/^twinport port .*--pair/.test(cmd)) {
      c.out(`${C.muted}done${C.off}    twinport port, exit ${it.exit_code}\r\n`);
      for (const l of relPaths(it.aggregated_output).split(/\r?\n/).filter(Boolean)) c.out(`        ${colour(l)}\r\n`);
    } else {
      c.out(`${C.muted}done    exit ${it.exit_code}${C.off}\r\n`);
    }
  }
};

const shots = [];

// (b) Codex with the Twinport plugin ports isValid, then the audit log's SIE and LLM calls.
{
  const c = new Cast("b");
  const prompt = readFileSync(join(REC, "b-prompt.txt"), "utf8").trim();
  c.cmd(`codex exec --json --skip-git-repo-check -s danger-full-access -c shell_environment_policy.ignore_default_excludes=true "${prompt}"`, 2.5);
  c.play(load("b-agent.jsonl"), 4, agentEvent);
  c.hold(5);
  c.clear();
  c.cmd("node demo/tools/audit-calls.mjs runs/cli-20261209-103206-0723bd/audit.jsonl", 1.0);
  c.play(load("b-audit-calls.jsonl"), 1, stdoutLines);
  c.hold(7);
  shots.push(c);
}

// (c) record, then fuzz the agent's port.
{
  const c = new Cast("c");
  c.cmd('twinport record --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --fixture docs/evidence/pairs/ts-go/isValid/real-inputs.fixture.jsonl --seed 1 --budget 100 --runs-dir runs --approve', 1.5);
  c.play(load("c-record.jsonl"), 8, stdoutLines);
  c.hold(5);
  c.out("\r\n");
  c.cmd('twinport fuzz --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --port-dir runs/cli-20261209-103206-0723bd/output/port --seed 1 --budget 100 --runs-dir runs --approve', 1.5);
  c.play(load("c-fuzz.jsonl"), 8, stdoutLines);
  c.hold(5);
  shots.push(c);
}

// (d) the gate on the legacy Go port, then the 1e21 Divergence from its Parity_Report.
{
  const c = new Cast("d");
  c.cmd('twinport gate --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --trace docs/evidence/pairs/ts-go/isValid/legacy-port-caught/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace --port-dir docs/evidence/pairs/ts-go/isValid/legacy-port-caught/port --budget 100 --runs-dir runs --approve', 1.5);
  c.play(load("d-gate.jsonl"), 4, stdoutLines);
  c.hold(5);
  c.clear();
  c.cmd("Get-Content runs/cli-20261209-103525-9968ae/output/reports/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.parity.md | Select-String -SimpleMatch 1e21 -Context 0,5", 1.0);
  c.play(load("d-1e21.jsonl"), 1, stdoutLines);
  c.hold(7);
  shots.push(c);
}

// (e) the gate on the step-5 port from shot (b), same Trace_File as (d).
{
  const c = new Cast("e");
  c.cmd('twinport gate --pair "typescript->go" --unit "pkgs/core/src/isValid/index.ts#isValid" --repo vendor/date-fns --trace docs/evidence/pairs/ts-go/isValid/legacy-port-caught/pkgs_core_src_isValid_index.ts_isValid-1f7d665306b2.trace --port-dir runs/cli-20261209-103206-0723bd/output/port --budget 100 --runs-dir runs --approve', 1.5);
  c.play(load("e-gate.jsonl"), 4, stdoutLines);
  c.hold(7);
  shots.push(c);
}

const segments = {};
for (const c of shots) {
  writeFileSync(join(ROOT, `demo/video-${c.id}.cast`), c.text());
  segments[c.id] = { duration: Math.round(c.t * 1000) / 1000, segments: c.segments.map((s) => ({ ...s, start: +s.start.toFixed(3), end: +s.end.toFixed(3) })) };
  console.log(`shot ${c.id}: ${c.t.toFixed(2)} s, ${c.events.length} events`);
  for (const s of c.segments) console.log(`  ${s.kind.padEnd(8)} ${s.start.toFixed(2).padStart(6)} -> ${s.end.toFixed(2).padStart(6)}  ${s.speed}x`);
}
writeFileSync(join(ROOT, "demo/video-segments.json"), JSON.stringify(segments, null, 2) + "\n");
