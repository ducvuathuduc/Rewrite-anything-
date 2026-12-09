// Builds the terminal markup of the Demo_Video film (demo/cards) from the
// recorded casts demo/video-<shot>.cast.
//
// Each cast line becomes one or more rows of HTML (hard-wrapped at COLS), with
// its colours kept and the film time it appears at in data-t. A cast segment
// keeps its recorded order; only its playback speed or hold length changes,
// and every sped-up segment gets a speed chip ("8× speed") for its whole span.
// Nothing recorded is dropped: every output line of every cast is written.
//
// The markup is written between marker comments in the scene files:
//   <!-- @gen:term-<shot> --> ... <!-- @gen:end -->    terminal pages
//   <!-- @gen:speed-<shot> --> ... <!-- @gen:end -->   speed chips
//   <!-- @gen:style --> / <!-- @gen:lib -->            demo/tools/film-term.css and film-term.js
// and demo/film-speed.json lists every segment in film time with its speed.
//
// Usage: node demo/tools/build-film.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const DEMO = join(ROOT, "demo");
const SCENES = join(DEMO, "cards", "compositions");
const COLS = 102;
const segmentsByShot = JSON.parse(readFileSync(join(DEMO, "video-segments.json"), "utf8"));

// Per shot: the scene file, the film time of cast t=0 (lead), and for each
// segment of demo/video-segments.json either a new hold length (dur, for
// typed and hold segments) or a speed factor on top of the recorded speed.
const SHOTS = {
  b: {
    scene: "agent.html",
    lead: 0.4,
    map: [{ dur: 4.6 }, { factor: 2 }, { dur: 2.6 }, { dur: 1.0 }, { factor: 1 }, { dur: 6.0 }],
    keys: [
      { key: "prompt", re: /^\$ codex exec/ },
      { key: "port", re: /^exec\s+twinport port --pair/ },
      { key: "verdict", re: /^\s*verdict: parity/ },
      { key: "summary", re: /Verdict parity - 124/ },
      { key: "audit-cmd", re: /^\$ node demo\/tools\/audit-calls/ },
      { key: "a-rerank", re: /sie_call\s+rerank/ },
      { key: "a-extract", re: /sie_call\s+extract/ },
      { key: "a-llm", re: /llm_call\s+port/ },
    ],
    hl: [
      { key: "ask", text: "Port the date-fns Unit pkgs/core/src/isValid/index.ts#isValid to Go with Twinport." },
      { key: "nocode", text: "Do not write the Go code yourself." },
      { key: "portcmd", text: "twinport port --pair 'typescript->go'" },
      { key: "parity", text: "verdict: parity", tone: "ok" },
      { key: "cases", text: "124 Case runs replayed with zero Divergences", tone: "ok" },
      { key: "m-rerank", text: "Qwen/Qwen3-Reranker-4B" },
      { key: "m-extract", text: "fastino/gliner2-large-v1" },
      { key: "m-llm", text: "step-5 (2468 in, 309 out)" },
      { key: "ok", text: "success", tone: "ok" },
    ],
  },
  c: {
    scene: "record.html",
    lead: 0.4,
    map: [{ dur: 1.2 }, { factor: 2 }, { dur: 4.0 }, { dur: 1.2 }, { factor: 2 }, { dur: 4.3 }],
    keys: [
      { key: "record-cmd", re: /^\$ twinport record/ },
      { key: "cases", re: /^cases: real 4/ },
      { key: "fuzz-cmd", re: /^\$ twinport fuzz/ },
      { key: "verdict", re: /^verdict: parity/ },
      { key: "reason", re: /^reason: 124/ },
    ],
    hl: [
      { key: "real", text: "real 4" },
      { key: "generated", text: "generated 122" },
      { key: "parity", text: "verdict: parity", tone: "ok" },
      { key: "replayed", text: "124 Case runs replayed with zero Divergences", tone: "ok" },
    ],
  },
  d: {
    scene: "catch.html",
    lead: 4.5,
    map: [{ dur: 1.2 }, { factor: 1 }, { dur: 4.2 }, { dur: 1.0 }, { factor: 1 }, { dur: 5.6 }],
    keys: [
      { key: "gate-cmd", re: /^\$ twinport gate/ },
      { key: "verdict", re: /^verdict: failed/ },
      { key: "divs", re: /^divergences: 10/ },
      { key: "grep-cmd", re: /^\$ Get-Content/ },
      { key: "input", re: /Input: `/ },
      { key: "source", re: /Source: `return/ },
      { key: "target", re: /Target: `return/ },
    ],
    hl: [
      { key: "failed", text: "verdict: failed (divergence)", tone: "bad" },
      { key: "ten", text: "divergences: 10", tone: "bad" },
      { key: "e21", text: '"1e21"', tone: "bad" },
      { key: "src-false", text: '"v":false', tone: "ok" },
      { key: "dst-true", text: '"v":true', tone: "bad" },
    ],
  },
  e: {
    scene: "fix.html",
    lead: 0.4,
    map: [{ dur: 1.2 }, { factor: 1 }, { dur: 6.8 }],
    keys: [
      { key: "gate-cmd", re: /^\$ twinport gate/ },
      { key: "verdict", re: /^verdict: parity/ },
      { key: "report", re: /^report: runs/ },
    ],
    hl: [
      { key: "parity", text: "verdict: parity", tone: "ok" },
      { key: "zero", text: "divergences: 0", tone: "ok" },
      { key: "runid", text: "cli-20261209-103535-1c5aee" },
    ],
  },
};

const COLOURS = {
  "255;128;217": "c-pink",
  "187;156;255": "c-purple",
  "91;224;164": "c-ok",
  "255;122;150": "c-bad",
  "162;160;173": "c-muted",
};

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\*/g, "&#42;");
const round = (n) => Math.round(n * 1000) / 1000;

function readCast(file) {
  const [, ...events] = readFileSync(join(DEMO, file), "utf8").split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l));
  return events.filter((e) => e[1] === "o").map(([t, , d]) => [t, d]);
}

/** Cast events to pages of logical lines: { t, chars: [{ ch, cls }] }. */
function parseLines(events) {
  const pages = [[]];
  let cls = "";
  let cur = null;
  for (const [t, data] of events) {
    const re = /\x1b\[([0-9;]*)([A-Za-z])|(\r\n|\n)|\r|([^\x1b\r\n]+)/g;
    let m;
    while ((m = re.exec(data))) {
      if (m[2] === "m") {
        const p = m[1];
        if (p === "" || p === "0") cls = "";
        else {
          const rgb = p.match(/38;2;(\d+;\d+;\d+)/);
          const c = rgb ? COLOURS[rgb[1]] ?? "" : "";
          cls = [c, p.startsWith("1;") ? "b" : ""].filter(Boolean).join(" ");
        }
      } else if (m[2] === "J") {
        if (cur) pages[pages.length - 1].push(cur);
        cur = null;
        pages.push([]);
      } else if (m[2]) {
        // cursor home and other moves: no visible text
      } else if (m[3]) {
        pages[pages.length - 1].push(cur ?? { t, chars: [] });
        cur = null;
      } else if (m[4]) {
        if (!cur) cur = { t, chars: [] };
        for (const ch of m[4]) cur.chars.push({ ch, cls });
      }
    }
  }
  if (cur && cur.chars.length) pages[pages.length - 1].push(cur);
  return pages.filter((p, i) => p.length || i === 0);
}

function timeMap(shot, cfg) {
  const segs = segmentsByShot[shot].segments;
  if (segs.length !== cfg.map.length) throw new Error(`shot ${shot}: ${segs.length} segments, ${cfg.map.length} in map`);
  let f = cfg.lead;
  const film = segs.map((s, i) => {
    const m = cfg.map[i];
    const len = s.end - s.start;
    const dur = m.factor ? len / m.factor : m.dur;
    const speed = m.factor ? s.speed * m.factor : 1;
    const out = { kind: s.kind, castStart: s.start, castEnd: s.end, start: round(f), end: round(f + dur), speed };
    if (s.recordedSeconds !== undefined) out.recordedSeconds = s.recordedSeconds;
    f += dur;
    return out;
  });
  const map = (t) => {
    for (let i = film.length - 1; i >= 0; i--) {
      const s = film[i];
      if (t >= s.castStart || i === 0) {
        const len = s.castEnd - s.castStart;
        const k = len > 0 ? Math.min(1, (t - s.castStart) / len) : 0;
        return round(s.start + k * (s.end - s.start));
      }
    }
    return 0;
  };
  return { film, map, end: round(f) };
}

function buildShot(shot, cfg) {
  const { film, map, end } = timeMap(shot, cfg);
  const pages = parseLines(readCast(`video-${shot}.cast`));
  const keyRows = {};
  const html = [];
  pages.forEach((lines, pi) => {
    let row = 0;
    const t0 = lines.length ? map(lines[0].t) : 0;
    html.push(`<div class="page" id="${shot}-p${pi}" data-page="${pi}" data-t0="${t0}">`);
    for (const line of lines) {
      const plain = line.chars.map((c) => c.ch).join("");
      const hlAt = new Array(line.chars.length).fill("");
      for (const h of cfg.hl) {
        let from = 0;
        let idx;
        while ((idx = plain.indexOf(h.text, from)) >= 0) {
          for (let i = idx; i < idx + h.text.length; i++) hlAt[i] = h.key;
          from = idx + h.text.length;
        }
      }
      const key = cfg.keys.find((k) => k.re.test(plain) && keyRows[k.key] === undefined)?.key;
      const t = map(line.t);
      const cmd = plain.startsWith("$ ");
      const rowCount = Math.max(1, Math.ceil(line.chars.length / COLS));
      if (key) keyRows[key] = { page: pi, row, rows: rowCount, t };
      for (let r = 0; r < rowCount; r++) {
        const slice = line.chars.slice(r * COLS, (r + 1) * COLS);
        const hls = hlAt.slice(r * COLS, (r + 1) * COLS);
        let inner = "";
        let i = 0;
        while (i < slice.length) {
          const c = slice[i].cls;
          const h = hls[i];
          let j = i;
          let txt = "";
          while (j < slice.length && slice[j].cls === c && hls[j] === h) txt += slice[j++].ch;
          const tone = h ? cfg.hl.find((x) => x.key === h).tone : "";
          const classes = [c, h ? "hl" : "", tone ? `hl-${tone}` : ""].filter(Boolean).join(" ");
          inner += classes ? `<span class="${classes}"${h ? ` data-hl="${h}"` : ""}>${esc(txt)}</span>` : esc(txt);
          i = j;
        }
        const attrs = [`class="row"`, `data-t="${t}"`, `data-row="${row}"`];
        if (cmd) attrs.push(`data-cmd="${r}"`);
        if (key && r === 0) attrs.push(`data-key="${key}" data-rows="${rowCount}"`);
        html.push(`  <div ${attrs.join(" ")}><span class="ri">${inner || " "}</span></div>`);
        row++;
      }
    }
    html.push(`</div>`);
  });
  const chips = film
    .filter((s) => s.speed > 1)
    .map(
      (s, i) =>
        `<div id="${shot}-speed-${i + 1}" data-layout-allow-overlap class="speed clip" data-start="${s.start}" data-duration="${round(s.end - s.start)}" data-track-index="3">${s.speed}× speed</div>`,
    );
  for (const k of cfg.keys) if (!keyRows[k.key]) throw new Error(`shot ${shot}: no line for key ${k.key}`);
  return { html: html.join("\n"), chips: chips.join("\n"), film, end, keyRows, pages: pages.map((p) => p.length) };
}

function inject(file, marker, body) {
  const path = join(SCENES, file);
  const src = readFileSync(path, "utf8");
  const re = new RegExp(`(<!-- @gen:${marker} -->)[\\s\\S]*?(<!-- @gen:end -->)`);
  if (!re.test(src)) throw new Error(`${file}: marker @gen:${marker} not found`);
  writeFileSync(path, src.replace(re, (_, a, b) => `${a}\n${body}\n${b}`));
}

const CSS = readFileSync(join(DEMO, "tools", "film-term.css"), "utf8").trim();
const LIB = readFileSync(join(DEMO, "tools", "film-term.js"), "utf8").trim();
const speedOut = {};
for (const [shot, cfg] of Object.entries(SHOTS)) {
  const r = buildShot(shot, cfg);
  inject(cfg.scene, `term-${shot}`, r.html);
  inject(cfg.scene, `speed-${shot}`, r.chips);
  inject(cfg.scene, "style", `<style>\n${CSS}\n</style>`);
  inject(cfg.scene, "lib", `<script>\n${LIB}\n</script>`);
  speedOut[shot] = { scene: `demo/cards/compositions/${cfg.scene}`, terminalEnd: r.end, segments: r.film };
  console.log(`${shot}: ends ${r.end}s, rows per page ${r.pages.join("/")}, keys ${JSON.stringify(r.keyRows)}`);
}
writeFileSync(join(DEMO, "film-speed.json"), JSON.stringify(speedOut, null, 2) + "\n");
