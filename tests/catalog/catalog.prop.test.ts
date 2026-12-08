import { hostname, userInfo } from "node:os";
import fc from "fast-check";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AGENT_TARGETS, DEFAULT_TEMPLATES_DIR, NAME_PATTERN, generateCatalog, type Catalog } from "../../src/catalog/generator.js";
import { CATALOG_PAIRS, ROLES, TASK_KINDS, type CatalogPair } from "../../src/catalog/task-kinds.js";

// Feature: polyglot-parity-toolkit, 13 - Catalog determinism, counts and naming
// For all Skill_Template sets and P0 Language_Pair lists of size k, the Catalog_Generator renders exactly
// 9k Skills (plus the pair-agnostic `port` Skill of Requirement 14.5) and 6 Subagents, every name is 1-64
// characters of a-z, 0-9 and - and unique within its kind, and two runs on the same inputs produce the same
// file list with byte-identical LF-terminated contents holding no timestamp, absolute path, user or machine name.
// **Validates: Requirements 17.1, 17.2, 17.3, 17.4**

afterEach(() => {
  vi.useRealTimers();
});

/** Language names a pair list draws from. The shipped pairs reuse their real params; others borrow a template. */
const LANGUAGES = ["TypeScript", "Go", "Python", "JavaScript", "Rust", "Java", "Kotlin", "Ruby", "Swift", "Elixir"];

function pairOf(source: string, target: string): CatalogPair {
  const id = `${source.toLowerCase()}->${target.toLowerCase()}`;
  const shipped = CATALOG_PAIRS.find((p) => p.id === id);
  if (shipped) return shipped;
  const base = CATALOG_PAIRS[(source.length + target.length) % CATALOG_PAIRS.length];
  return {
    id,
    slug: `${source.toLowerCase()}-to-${target.toLowerCase()}`,
    params: { ...base.params, source, target },
  };
}

const pairListArb: fc.Arbitrary<CatalogPair[]> = fc.oneof(
  fc.subarray([...CATALOG_PAIRS], { minLength: 1 }),
  fc
    .uniqueArray(
      fc
        .tuple(fc.constantFrom(...LANGUAGES), fc.constantFrom(...LANGUAGES))
        .filter(([s, t]) => s !== t),
      { minLength: 1, maxLength: 6, selector: ([s, t]) => `${s}->${t}` },
    )
    .map((list) => list.map(([s, t]) => pairOf(s, t))),
);

/** A Skill_Template set: all 9 kinds (the shipped set) or a non-empty subset, in any order. */
const kindSetArb = fc.oneof(
  fc.constant([...TASK_KINDS]),
  fc.shuffledSubarray([...TASK_KINDS], { minLength: 1 }),
);

const ISO_TIMESTAMP = /\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
/** The one fixed instant the pin-clock-locale template states; any other timestamp is a leak. */
const PINNED_INSTANT = "2026-01-15T12:00:00.000Z";

function forbiddenValues(): string[] {
  const values = [DEFAULT_TEMPLATES_DIR, process.cwd(), hostname()];
  try {
    values.push(userInfo().username);
  } catch {
    // no user name available
  }
  return values.filter((v) => v.length >= 3).map((v) => v.toLowerCase());
}

function files(catalog: Catalog): Array<[string, Buffer]> {
  return [...catalog.skills, ...catalog.agents].map((e) => [e.path, Buffer.from(e.content, "utf8")]);
}

describe("Property 13: Catalog determinism, counts and naming", () => {
  it("renders |kinds| x k + 1 Skills and 6 Subagents with valid, unique names, byte-identical across runs", () => {
    const forbidden = forbiddenValues();
    vi.useFakeTimers({ toFake: ["Date"] });
    fc.assert(
      fc.property(
        pairListArb,
        kindSetArb,
        fc.constantFrom(...AGENT_TARGETS),
        fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T00:00:00Z"), noInvalidDate: true }),
        fc.date({ min: new Date("2000-01-01T00:00:00Z"), max: new Date("2099-12-31T00:00:00Z"), noInvalidDate: true }),
        (pairs, kinds, agent, t1, t2) => {
          const k = pairs.length;
          vi.setSystemTime(t1);
          const one = generateCatalog({ pairs, kinds, agent });
          vi.setSystemTime(t2);
          const two = generateCatalog({ pairs, kinds, agent });

          // Counts (Req 17.1, 17.2, 17.3): 9 per pair for the full template set, plus `port`.
          expect(one.skills).toHaveLength(kinds.length * k + 1);
          if (kinds.length === TASK_KINDS.length) expect(one.skills).toHaveLength(9 * k + 1);
          expect(one.agents).toHaveLength(6);
          expect(one.agents.map((a) => a.name)).toEqual(ROLES.map((r) => r.slug));
          for (const pair of pairs) {
            for (const kind of kinds) {
              expect(one.skills.some((s) => s.name === `${pair.slug}-${kind.slug}` && s.pair === pair.id)).toBe(true);
            }
          }

          // Naming (Req 17.1, 17.2): 1-64 of [a-z0-9-], unique within its kind.
          for (const list of [one.skills, one.agents]) {
            const names = list.map((e) => e.name);
            expect(new Set(names).size).toBe(names.length);
            for (const n of names) {
              expect(n).toMatch(NAME_PATTERN);
              expect(n.length).toBeGreaterThanOrEqual(1);
              expect(n.length).toBeLessThanOrEqual(64);
            }
          }

          // Determinism (Req 17.4): same file list, byte-identical, at two different clock readings.
          const a = files(one);
          const b = files(two);
          expect(b.map(([p]) => p)).toEqual(a.map(([p]) => p));
          expect(new Set(a.map(([p]) => p)).size).toBe(a.length);
          for (let i = 0; i < a.length; i++) {
            const [path, bytes] = a[i];
            expect(bytes.equals(b[i][1]), path).toBe(true);
            const text = bytes.toString("utf8");
            expect(text.includes("\r"), path).toBe(false);
            expect(text.endsWith("\n") && !text.endsWith("\n\n"), path).toBe(true);
            for (const ts of text.match(ISO_TIMESTAMP) ?? []) expect(ts, path).toBe(PINNED_INSTANT);
            expect(text.includes(t1.toISOString()) || text.includes(t2.toISOString()), path).toBe(false);
            expect(/[A-Za-z]:[\\/]|\/(?:Users|home)\/[^\s/]+/.test(text), `${path} holds an absolute path`).toBe(false);
            const lower = text.toLowerCase();
            for (const v of forbidden) expect(lower.includes(v), `${path} holds ${v}`).toBe(false);
          }
        },
      ),
      { numRuns: 100 },
    );
  });
});
