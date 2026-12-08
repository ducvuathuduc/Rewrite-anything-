// Self-test for preamble.mjs: applies a Pinned_Environment, reads every pinned
// source, re-applies it and reads again, and prints one JSON line to stdout.
// Usage: node harness/node/selftest.mjs '{"instant":"…","zone":"…","locale":"…","seed":1}'
import { applyPinned } from "./preamble.mjs";

const env = process.argv[2] ? JSON.parse(process.argv[2]) : {};

function observe() {
  const d = new Date();
  return {
    dateNow: Date.now(),
    newDateIso: d.toISOString(),
    dateCall: Date(),
    ctorDateIso: new d.constructor().toISOString(),
    localHour: d.getHours(),
    offsetMinutes: d.getTimezoneOffset(),
    perfNow: performance.now(),
    intlLocale: new Intl.NumberFormat().resolvedOptions().locale,
    intlZone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    localeNumber: (1234567.891).toLocaleString(),
    localeDate: d.toLocaleString(),
    random: [Math.random(), Math.random(), Math.random()],
  };
}

const applied = applyPinned(env);
const first = observe();
Math.random(); // advance the sequence so the next applyPinned has something to reset
applyPinned(env);
const again = observe();

let rejected = null;
try {
  applyPinned({ ...env, seed: -1 });
} catch (err) {
  rejected = err instanceof Error ? err.message : String(err);
}
const afterReject = Date.now();

process.stdout.write(`${JSON.stringify({ applied, first, again, rejected, afterReject })}\n`);
