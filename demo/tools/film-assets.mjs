// Prepares demo/cards/assets/ (gitignored) for the film render:
//   fonts/   Inter and JetBrains Mono subsets, copied from site/fonts (OFL 1.1)
//   brand/   Twinport logo and wordmark, copied from site/assets (MIT)
//   sfx/     sound effects copied from the HyperFrames media-use bundled library
//            (Pixabay Content License, see its CREDITS.md)
//   music/bed.wav  a soft electronic bed synthesised here (no samples, no model),
//            96 BPM in A minor; its sections follow the film's scene times below.
//
// Usage: node demo/tools/film-assets.mjs --sfx-dir <media-use>/audio/assets/sfx
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = new URL("../..", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const OUT = join(ROOT, "demo", "cards", "assets");
const argIdx = process.argv.indexOf("--sfx-dir");
const SFX_DIR = argIdx > 0 ? process.argv[argIdx + 1] : null;
const SFX = ["whoosh.mp3", "whoosh-short.mp3", "pop.mp3", "click-soft.mp3", "key-press.mp3", "typing.mp3", "error.mp3", "riser.mp3", "impact-bass-1.mp3", "impact-bass-2.mp3"];

for (const d of ["fonts", "brand", "sfx", "music"]) mkdirSync(join(OUT, d), { recursive: true });
for (const f of ["inter-latin-var.woff2", "jetbrains-mono-latin-var.woff2", "LICENSE-Inter.txt", "LICENSE-JetBrainsMono.txt"]) copyFileSync(join(ROOT, "site", "fonts", f), join(OUT, "fonts", f));
for (const f of ["logo-dark.svg", "wordmark-dark.svg"]) copyFileSync(join(ROOT, "site", "assets", f), join(OUT, "brand", f));
if (!SFX_DIR || !existsSync(SFX_DIR)) throw new Error("pass --sfx-dir <path to media-use/audio/assets/sfx>");
for (const f of [...SFX, "CREDITS.md"]) if (existsSync(join(SFX_DIR, f))) copyFileSync(join(SFX_DIR, f), join(OUT, "sfx", f));

// ---- music bed ------------------------------------------------------------
// Scene starts in the film (demo/cards/index.html): agent 6.5, record 31.5,
// catch 47, fix 66.5, results 77.5, end 93.5; the film ends at 100.5.
const SR = 44100;
const DUR = 100.5;
const BEAT = 60 / 96;
const N = Math.round(SR * DUR);
const L = new Float32Array(N);
const R = new Float32Array(N);
const hz = (m) => 440 * Math.pow(2, (m - 69) / 12);
const CHORDS = [
  [45, 57, 60, 64, 67, 71], // Am9
  [41, 53, 57, 60, 64, 69], // Fmaj7
  [48, 55, 60, 64, 67, 74], // Cadd9
  [43, 55, 59, 62, 64, 71], // G6
];
const CHORD_LEN = 8 * BEAT; // two bars
const on = (t, a, b) => t >= a && t < b;
const inCatch = (t) => on(t, 47, 66.5);

// pad: detuned sine pairs with a soft 2nd partial, crossfaded between chords
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const ci = Math.floor(t / CHORD_LEN);
  const local = t - ci * CHORD_LEN;
  const xf = Math.min(1, local / 1.2);
  const w = 0.5 - 0.5 * Math.cos(Math.PI * xf);
  let s = 0;
  for (const [k, g] of [[ci, w], [ci - 1, 1 - w]]) {
    if (k < 0 || g <= 0) continue;
    for (const m of CHORDS[k % 4]) {
      const f = hz(m);
      const v = Math.sin(2 * Math.PI * f * 0.997 * t) + Math.sin(2 * Math.PI * f * 1.003 * t) + 0.3 * Math.sin(2 * Math.PI * 2 * f * t);
      s += g * v * (m < 50 ? 0.9 : 0.45);
    }
  }
  const swell = 0.85 + 0.15 * Math.sin((2 * Math.PI * t) / (4 * CHORD_LEN));
  const gain = 0.05 * swell * (inCatch(t) ? 0.7 : 1);
  L[i] += s * gain;
  R[i] += s * gain;
  if (inCatch(t)) {
    const d = 0.08 * Math.sin(2 * Math.PI * hz(33) * t) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 0.25 * t));
    L[i] += d;
    R[i] += d;
  }
}

// arpeggio: 8th notes over the upper chord tones, plucked sine, ping-pong delay
const arp = new Float32Array(N);
const arpOn = (t) => on(t, 6.5, 47) || on(t, 66.5, 96);
for (let n = 0; n * BEAT / 2 < DUR; n++) {
  const t0 = (n * BEAT) / 2;
  if (!arpOn(t0)) continue;
  const chord = CHORDS[Math.floor(t0 / CHORD_LEN) % 4];
  const order = [2, 3, 4, 5, 4, 3, 2, 4];
  const f = hz(chord[order[n % 8]] + 12);
  const i0 = Math.round(t0 * SR);
  for (let j = 0; j < SR * 0.9 && i0 + j < N; j++) {
    const tt = j / SR;
    const env = Math.min(1, tt / 0.005) * Math.exp(-tt / 0.2);
    arp[i0 + j] += env * (Math.sin(2 * Math.PI * f * tt) + 0.2 * Math.sin(2 * Math.PI * 2 * f * tt)) * 0.06;
  }
}
const dl = Math.round(SR * BEAT * 0.75);
for (let i = 0; i < N; i++) {
  const pan = Math.floor(i / (SR * BEAT * 0.5)) % 2 ? 0.35 : -0.35;
  const echo = i >= dl ? arp[i - dl] * 0.35 : 0;
  L[i] += arp[i] * (1 - pan) * 0.5 + echo * 0.7;
  R[i] += arp[i] * (1 + pan) * 0.5 + (i >= 2 * dl ? arp[i - 2 * dl] * 0.2 : 0);
}

// soft kick on beats 1 and 3, off-beat hats in the busier sections
let seed = 12345;
const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
for (let b = 0; b * BEAT < DUR; b++) {
  const t0 = b * BEAT;
  const i0 = Math.round(t0 * SR);
  if ((on(t0, 12, 47) || on(t0, 66.5, 93.5)) && b % 2 === 0) {
    let ph = 0;
    for (let j = 0; j < SR * 0.5 && i0 + j < N; j++) {
      const tt = j / SR;
      const f = 48 + 72 * Math.exp(-tt / 0.03);
      ph += (2 * Math.PI * f) / SR;
      const v = Math.sin(ph) * Math.exp(-tt / 0.14) * 0.22;
      L[i0 + j] += v;
      R[i0 + j] += v;
    }
  }
  const th = t0 + BEAT / 2;
  if (on(th, 31.5, 47) || on(th, 77.5, 93.5)) {
    const ih = Math.round(th * SR);
    let prev = 0;
    for (let j = 0; j < SR * 0.08 && ih + j < N; j++) {
      const x = rnd();
      const v = (x - prev) * Math.exp(-(j / SR) / 0.015) * 0.025;
      prev = x;
      L[ih + j] += v * 0.8;
      R[ih + j] += v;
    }
  }
}

// fades and peak normalisation to -3 dBFS
let peak = 0;
for (let i = 0; i < N; i++) {
  const t = i / SR;
  const g = Math.min(1, t / 1.5) * (t > 94 ? Math.max(0, (DUR - t) / (DUR - 94)) : 1);
  L[i] *= g;
  R[i] *= g;
  peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
}
const norm = peak > 0 ? 0.708 / peak : 1;
const buf = Buffer.alloc(44 + N * 4);
buf.write("RIFF", 0);
buf.writeUInt32LE(36 + N * 4, 4);
buf.write("WAVEfmt ", 8);
buf.writeUInt32LE(16, 16);
buf.writeUInt16LE(1, 20);
buf.writeUInt16LE(2, 22);
buf.writeUInt32LE(SR, 24);
buf.writeUInt32LE(SR * 4, 28);
buf.writeUInt16LE(4, 32);
buf.writeUInt16LE(16, 34);
buf.write("data", 36);
buf.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, L[i] * norm)) * 32767), 44 + i * 4);
  buf.writeInt16LE(Math.round(Math.max(-1, Math.min(1, R[i] * norm)) * 32767), 46 + i * 4);
}
writeFileSync(join(OUT, "music", "bed.wav"), buf);
console.log(`film-assets: wrote ${OUT} (music ${DUR}s, peak scale ${norm.toFixed(3)})`);
