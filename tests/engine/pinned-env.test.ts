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
});
