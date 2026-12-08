// Focused tests for the Pinned_Environment (task 4.1; Requirements 6.1, 6.2, 6.4, 6.8).
// Task 4.5 extends this file.

import { describe, expect, it } from "vitest";
import { PATTERN_CHECKS } from "../../scripts/secret-scan.js";
import {
  ConfigError,
  SECRET_PATTERNS,
  combinations,
  createSecretTest,
  formatIssue,
  resolvePinnedEnv,
} from "../../src/engine/pinned-env.js";

const ZONES = ["UTC", "Europe/Berlin", "America/New_York", "Asia/Tokyo", "Asia/Ho_Chi_Minh", "Australia/Sydney"];
const LOCALES = ["en-US", "de-DE", "vi-VN", "ja-JP", "fr-FR", "he-IL"];
const FAKE_KEY = "FAKEKEY_value_0123456789abcdefghij";
const opts = {
  support: [
    { adapter: "source adapter", zones: ZONES, locales: LOCALES },
    { adapter: "target adapter", zones: ZONES.filter((z) => z !== "Asia/Tokyo"), locales: LOCALES },
  ],
  secret: createSecretTest([FAKE_KEY]),
};

function messages(raw: unknown): string[] {
  const r = resolvePinnedEnv(raw, opts);
  return r.ok ? [] : r.issues.map(formatIssue);
}

describe("Pinned_Environment", () => {
  it("fills the defaults and marks them", () => {
    const r = resolvePinnedEnv(undefined, opts);
    expect(r).toEqual({
      ok: true,
      env: {
        instant: "2026-01-15T12:00:00.000Z",
        zones: ["UTC"],
        locales: ["en-US"],
        seed: 1,
        vars: {},
        defaults: ["instant", "zones", "locales", "seed", "vars"],
      },
    });
  });

  it("keeps user-set values and marks only the rest as default", () => {
    const r = resolvePinnedEnv({ seed: 42, zones: ["Europe/Berlin"] }, opts);
    expect(r.ok && r.env.defaults).toEqual(["instant", "locales", "vars"]);
  });

  it("names the field, the rule and the rejected value", () => {
    expect(messages({ instant: "2026-01-15T12:00:00Z" })[0]).toBe(
      "pinned.instant: must be ISO 8601 UTC with millisecond precision, from 1970-01-01T00:00:00.000Z to 9999-12-31T23:59:59.999Z; rejected value: \"2026-01-15T12:00:00Z\"",
    );
    expect(messages({ instant: "1969-12-31T23:59:59.999Z" })).toHaveLength(1);
    expect(messages({ seed: 4_294_967_296 })).toEqual(["pinned.seed: must be an integer from 0 to 4294967295; rejected value: 4294967296"]);
    expect(messages({ seed: -1 })).toHaveLength(1);
    expect(messages({ zones: ["Asia/Tokyo"] })).toEqual([
      'pinned.zones[0]: IANA time zone is not in the list the target adapter can apply; rejected value: "Asia/Tokyo"',
    ]);
    expect(messages({ locales: LOCALES })[0]).toBe("pinned.locales: must list 1 to 5 BCP 47 locale tags, got 6");
    const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`V${i}`, "x"]));
    expect(messages({ vars: many })).toContain("pinned.vars: must declare at most 50 variables, got 51");
    expect(messages({ vars: { A: "x".repeat(1025) } })[0]).toMatch(/^pinned\.vars\.A: value must be 1 to 1024 characters, got 1025/);
  });

  it("never prints a secret-flagged variable value", () => {
    for (const value of [FAKE_KEY, `sk-${"a".repeat(24)}`]) {
      const out = messages({ vars: { CONFIG: value } });
      expect(out).toEqual(["pinned.vars.CONFIG: value is flagged by the Secret_Scan rules (value not printed: flagged as a secret)"]);
      const r = resolvePinnedEnv({ vars: { CONFIG: value } }, opts);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(new ConfigError(r.issues).message).not.toContain(value);
    }
    expect(messages({ zones: [FAKE_KEY] }).join("\n")).not.toContain(FAKE_KEY);
  });

  it("rejects provider key variable names", () => {
    expect(messages({ vars: { SIE_API_KEY: "x" } })[0]).toMatch(/provider key variable/);
  });

  it("builds the zone x locale cross product, zone-major, up to 25", () => {
    const zones = ZONES.filter((z) => z !== "Asia/Tokyo");
    const r = resolvePinnedEnv({ zones, locales: LOCALES.slice(0, 5), vars: { A: "1" } }, opts);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const combos = combinations(r.env);
    expect(combos).toHaveLength(25);
    expect(combos[0]).toEqual({ instant: "2026-01-15T12:00:00.000Z", zone: "UTC", locale: "en-US", seed: 1, vars: { A: "1" } });
    expect(combos[1].zone).toBe("UTC");
    expect(combos[5].zone).toBe("Europe/Berlin");
  });

  it("uses the same key patterns as Secret_Scan", () => {
    expect(SECRET_PATTERNS.map((p) => p.source)).toEqual(PATTERN_CHECKS.map((p) => p.js.source));
    expect(SECRET_PATTERNS.map((p) => p.flags)).toEqual(PATTERN_CHECKS.map((p) => p.js.flags));
  });

  // Task 4.5 additions (Requirements 6.1, 6.2, 6.4, 6.8).

  it("accepts the bounds of every range in Requirement 6.1", () => {
    for (const instant of ["1970-01-01T00:00:00.000Z", "9999-12-31T23:59:59.999Z", "2024-02-29T00:00:00.000Z"]) {
      expect(resolvePinnedEnv({ instant }, opts).ok).toBe(true);
    }
    for (const seed of [0, 4_294_967_295]) expect(resolvePinnedEnv({ seed }, opts).ok).toBe(true);
    expect(resolvePinnedEnv({ zones: ZONES.filter((z) => z !== "Asia/Tokyo") }, opts).ok).toBe(true);
    expect(resolvePinnedEnv({ locales: LOCALES.slice(0, 5) }, opts).ok).toBe(true);
    const fifty = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`V${i}`, "x"]));
    expect(resolvePinnedEnv({ vars: fifty }, opts).ok).toBe(true);
    expect(resolvePinnedEnv({ vars: { ONE: "x", MAX: "y".repeat(1024) } }, opts).ok).toBe(true);
    // Characters, not UTF-16 units: 1,024 emoji are 1,024 characters.
    expect(resolvePinnedEnv({ vars: { EMOJI: "😀".repeat(1024) } }, opts).ok).toBe(true);
  });

  it("rejects each out-of-range value with its field name (Requirement 6.8)", () => {
    const one = (raw: unknown): string => {
      const m = messages(raw);
      expect(m).toHaveLength(1);
      return m[0]!;
    };
    for (const instant of ["2026-02-30T00:00:00.000Z", "2026-01-15T12:00:00.000+01:00", "2026-01-15 12:00:00.000Z", 1_700_000_000_000]) {
      expect(one({ instant })).toMatch(/^pinned\.instant: /);
    }
    for (const seed of [1.5, "1", Number.NaN]) expect(one({ seed })).toMatch(/^pinned\.seed: must be an integer from 0 to 4294967295/);
    expect(one({ zones: [] })).toBe("pinned.zones: must list 1 to 5 IANA time zones, got 0");
    // A name neither adapter declares is reported once per adapter.
    expect(messages({ zones: ["Mars/Olympus"] })).toEqual([
      'pinned.zones[0]: IANA time zone is not in the list the source adapter can apply; rejected value: "Mars/Olympus"',
      'pinned.zones[0]: IANA time zone is not in the list the target adapter can apply; rejected value: "Mars/Olympus"',
    ]);
    expect(one({ locales: ["en-US", "en-US"] })).toBe('pinned.locales[1]: duplicate BCP 47 locale tag; rejected value: "en-US"');
    expect(one({ vars: { EMPTY: "" } })).toMatch(/^pinned\.vars\.EMPTY: value must be 1 to 1024 characters, got 0/);
    expect(one({ vars: { "1BAD": "x" } })).toMatch(/^pinned\.vars\.1BAD: variable name must match/);
    expect(one({ clock: "fast" })).toMatch(/^pinned\.clock: unknown field/);
  });

  it("checks a zone or locale against every adapter of the pair", () => {
    // Asia/Tokyo is declared by the source adapter only.
    const out = messages({ zones: ["UTC", "Asia/Tokyo"], locales: ["xx-XX"] });
    expect(out).toEqual([
      'pinned.zones[1]: IANA time zone is not in the list the target adapter can apply; rejected value: "Asia/Tokyo"',
      'pinned.locales[0]: BCP 47 locale tag is not in the list the source adapter can apply; rejected value: "xx-XX"',
      'pinned.locales[0]: BCP 47 locale tag is not in the list the target adapter can apply; rejected value: "xx-XX"',
    ]);
  });

  it("collects every invalid field at once", () => {
    const fields = (resolvePinnedEnv({ instant: "x", seed: -1, zones: [], locales: LOCALES, vars: { A: "" } }, opts) as { issues: { field: string }[] }).issues.map(
      (i) => i.field,
    );
    expect(fields).toEqual(["pinned.instant", "pinned.zones", "pinned.locales", "pinned.seed", "pinned.vars.A"]);
  });

  it("hides a secret-flagged value in every field, including a flagged name", () => {
    const bearer = `Bearer ${"b".repeat(24)}`;
    const raw = { instant: FAKE_KEY, seed: FAKE_KEY, locales: [bearer], vars: { [`token=${"t".repeat(24)}`]: "x" } };
    const r = resolvePinnedEnv(raw, opts);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const text = new ConfigError(r.issues).message;
    for (const secret of [FAKE_KEY, bearer, "t".repeat(24)]) expect(text).not.toContain(secret);
    expect(r.issues.map((i) => i.field)).toContain("pinned.vars.(name hidden)");
    expect(r.issues.every((i) => i.value === undefined || !i.value.includes(FAKE_KEY))).toBe(true);
  });

  it("gives zones x locales combinations for every size up to 5 x 5, each with its own zone and locale", () => {
    const zones = ZONES.filter((z) => z !== "Asia/Tokyo");
    for (let z = 1; z <= 5; z++) {
      for (let l = 1; l <= 5; l++) {
        const r = resolvePinnedEnv({ zones: zones.slice(0, z), locales: LOCALES.slice(0, l), seed: 7 }, opts);
        if (!r.ok) throw new Error(JSON.stringify(r.issues));
        const combos = combinations(r.env);
        expect(combos).toHaveLength(z * l);
        expect(new Set(combos.map((c) => `${c.zone}|${c.locale}`)).size).toBe(z * l);
        expect(combos.every((c) => c.seed === 7 && c.instant === "2026-01-15T12:00:00.000Z")).toBe(true);
      }
    }
  });

  it("refuses a cross product outside 1 to 25 combinations", () => {
    const base = { instant: "2026-01-15T12:00:00.000Z", seed: 1, vars: {}, defaults: [] };
    expect(() => combinations({ ...base, zones: [], locales: ["en-US"] })).toThrow(RangeError);
    expect(() => combinations({ ...base, zones: ZONES, locales: LOCALES })).toThrow(/36 zone x locale combinations; allowed 1 to 25/);
  });
});
