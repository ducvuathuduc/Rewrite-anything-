// Fixture Unit for tests/harness/protocol.test.ts (task 4.5): reports what it
// sees of the clock, zone, locale and random source, as one JSON string.

export function observe() {
  const d = new Date();
  return JSON.stringify({
    nowMs: Date.now(),
    localHour: d.getHours(),
    zone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
    locale: new Intl.NumberFormat().resolvedOptions().locale,
    decimal: (1.5).toLocaleString().replace(/\d/g, ""),
    random: Math.random(),
  });
}
