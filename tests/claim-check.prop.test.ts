// Feature: polyglot-parity-toolkit, 15 - Claim check
/**
 * Property 15: Claim check (task 28.2).
 * **Validates: Requirements 22.6, 22.8, 22.10**
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CRITERION, HOMEPAGE, RESTRICTED_CLAIMS, scanFile, type ScanContext } from "../scripts/lib/claims.js";
import { ALLOWLIST_FILE, BANNED_WORDS_FILE, runClaimCheck } from "../scripts/claim-check.js";

const RUNS = { numRuns: 100 };

const BANNED = ["robust", "seamless", "cutting-edge", "leverage", "state-of-the-art"];
const EVIDENCE = ["t-pass", "t-total", "run-42"];

const ctx = (over: Partial<ScanContext> = {}): ScanContext => ({
  bannedWords: BANNED,
  evidenceIds: new Set(EVIDENCE),
  allowlist: [],
  ...over,
});

/** Words that hold no list entry and form none with their neighbours. */
const FILLER = ["port", "runs", "tool", "code", "test", "fast", "with", "and", "each", "function", "output", "go", "module", "step", "agent"];
/** Longer words that contain a list entry; whole-word matching must skip them. */
const DECOYS = ["bestow", "rebest", "best_effort", "perfectly", "unperfect", "guaranteeing", "sotas", "#12", "1100%", "robustness", "seamlessly", "leveraged", "bug-freedom", "nobugs", "cutting-edged"];
/** Non-homepage paths with no special handling of the planted text. */
const PATHS = ["README.md", "site/llms.txt", "docs/notes.txt"];

const word = fc.constantFrom(...FILLER);
const filler = (min: number, max: number) => fc.array(word, { minLength: min, maxLength: max }).map((ws) => ws.join(" "));

/** Random per-character casing. */
const casing = (s: string) =>
  fc.array(fc.boolean(), { minLength: s.length, maxLength: s.length }).map((up) => [...s].map((c, i) => (up[i] ? c.toUpperCase() : c.toLowerCase())).join(""));

/** A list entry as planted: random casing, a phrase's spaces as a space or a line break. */
const planted = (entries: readonly string[]) =>
  fc
    .constantFrom(...entries)
    .chain((e) => casing(e))
    .chain((e) => {
      const parts = e.split(" ");
      if (parts.length === 1) return fc.constant(e);
      return fc.array(fc.constantFrom(" ", "\n"), { minLength: parts.length - 1, maxLength: parts.length - 1 }).map((seps) => parts.map((p, i) => p + (seps[i] ?? "")).join(""));
    });

type Token = { kind: "filler" | "decoy" | "plant"; text: string };

const token: fc.Arbitrary<Token> = fc.oneof(
  { weight: 5, arbitrary: word.map((text): Token => ({ kind: "filler", text })) },
  { weight: 2, arbitrary: fc.constantFrom(...DECOYS).chain(casing).map((text): Token => ({ kind: "decoy", text })) },
  { weight: 2, arbitrary: planted([...RESTRICTED_CLAIMS, ...BANNED]).map((text): Token => ({ kind: "plant", text })) },
);

const lineOf = (s: string, offset: number) => s.slice(0, offset).split("\n").length;

describe("Property 15: claim check", () => {
  it("reports exactly the planted Restricted_Claims and banned words, whole-word only (Req 22.6)", () => {
    fc.assert(
      fc.property(
        fc.array(token, { minLength: 1, maxLength: 40 }),
        fc.array(fc.constantFrom(" ", " ", "\n", ". ", ".\n\n"), { minLength: 40, maxLength: 40 }),
        fc.constantFrom(...PATHS),
        (tokens, seps, path) => {
          let src = "";
          const expected: Array<{ match: string; line: number }> = [];
          tokens.forEach((t, i) => {
            if (t.kind === "plant") expected.push({ match: t.text, line: lineOf(src, src.length) });
            src += t.text + seps[i]!;
          });
          const r = scanFile(path, src, ctx());
          expect(r.accepted).toEqual([]);
          expect(r.problems.map((p) => ({ match: p.match, line: p.line }))).toEqual(expected);
          for (const p of r.problems) {
            const restricted = RESTRICTED_CLAIMS.some((c) => c.toLowerCase() === p.match.toLowerCase().replace(/\s+/g, " "));
            const want = !restricted ? CRITERION.banned : p.match === "100%" ? CRITERION.fraction : CRITERION.claim;
            expect(p.criterion).toBe(want);
          }
        },
      ),
      RUNS,
    );
  });

  it('accepts "n/n (100%)" with an Evidence_Index anchor and rejects a bare or unbacked 100% (Req 22.8)', () => {
    const variant = fc.constantFrom("anchored-num", "anchored-den", "bare", "unequal", "unknown-id", "other-sentence");
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 100_000 }), fc.constantFrom(...EVIDENCE), variant, filler(0, 6), filler(0, 6), fc.constantFrom(...PATHS), (n, id, v, pre, post, path) => {
        const a = `<!--@${id}-->`;
        const body: Record<typeof v, string> = {
          "anchored-num": `${n}${a}/${n} (100%)`,
          "anchored-den": `${n}/${n}${a} (100%)`,
          bare: "100%",
          unequal: `${n}${a}/${n + 1} (100%)`,
          "unknown-id": `${n}<!--@not-indexed-->/${n} (100%)`,
          "other-sentence": `${n}${a}/${n} passed. Then 100%`,
        };
        const src = `${pre} ${body[v]} ${post}.\n`;
        const r = scanFile(path, src, ctx());
        if (v === "anchored-num" || v === "anchored-den") {
          expect(r.problems).toEqual([]);
          expect(r.accepted).toEqual([{ path, line: 1, match: "100%", how: "measured-fraction" }]);
        } else {
          expect(r.accepted).toEqual([]);
          expect(r.problems.map((p) => [p.match, p.criterion])).toEqual([["100%", CRITERION.fraction]]);
        }
      }),
      RUNS,
    );
  });

  it("accepts an allowlisted exact sentence outside the Homepage and rejects it on site/index.html (Req 22.10)", () => {
    const claims = RESTRICTED_CLAIMS.filter((c) => c !== "100%" && c !== "#1");
    fc.assert(
      fc.property(
        filler(1, 5),
        planted(claims),
        filler(0, 5),
        filler(1, 4),
        fc.constantFrom("README.md", "site/llms.txt", "site/docs/guide/index.html"),
        (pre, claim, post, other, file) => {
          const sentence = `${pre} ${claim}${post === "" ? "" : ` ${post}`}.`;
          const entry = { file, sentence: sentence.replace(/\s+/g, " "), reason: "quoted third-party wording" };
          const htmlFile = (s: string) => `<html><body><p>${other}.</p>\n<p>${s}</p>\n<p>${other}.</p></body></html>\n`;
          const src = file.endsWith(".html") ? htmlFile(sentence) : `${other}.\n${sentence}\n${other}.\n`;

          const ok = scanFile(file, src, ctx({ allowlist: [entry] }));
          expect(ok.problems).toEqual([]);
          expect(ok.accepted.map((a) => [a.match, a.how])).toEqual([[claim, "allowlist"]]);
          expect(ok.usedEntries).toEqual([0]);

          // Changing one word of the sentence voids the entry.
          const changed = scanFile(file, src.replace(sentence, `${sentence.slice(0, -1)} again.`), ctx({ allowlist: [entry] }));
          expect(changed.accepted).toEqual([]);
          expect(changed.problems.map((p) => p.match)).toEqual([claim]);

          // The same sentence and entry on the Homepage still fail.
          const home = { ...entry, file: HOMEPAGE };
          const onHome = scanFile(HOMEPAGE, htmlFile(sentence), ctx({ allowlist: [home] }));
          expect(onHome.accepted).toEqual([]);
          expect(onHome.usedEntries).toEqual([]);
          expect(onHome.problems.filter((p) => p.criterion === CRITERION.claim).map((p) => p.match)).toEqual([claim]);
        },
      ),
      RUNS,
    );
  });

  it("fails the run on a Homepage allowlist entry and its claim (Req 22.10, end to end)", () => {
    const root = mkdtempSync(join(tmpdir(), "claim-prop-"));
    const write = (rel: string, body: string) => {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), body);
    };
    try {
      write(BANNED_WORDS_FILE, `${BANNED.join("\n")}\n`);
      fc.assert(
        fc.property(filler(1, 5), planted(RESTRICTED_CLAIMS.filter((c) => c !== "100%" && c !== "#1")), filler(0, 5), (pre, claim, post) => {
          const sentence = `${pre} ${claim}${post === "" ? "" : ` ${post}`}.`;
          write(HOMEPAGE, `<html><body><h1>${pre}</h1><p>${sentence}</p></body></html>\n`);
          write(ALLOWLIST_FILE, `${JSON.stringify({ entries: [{ file: HOMEPAGE, sentence: sentence.replace(/\s+/g, " "), reason: "r" }] }, null, 2)}\n`);
          const r = runClaimCheck({ root, files: [HOMEPAGE] });
          expect(r.accepted).toEqual([]);
          expect(r.problems.filter((p) => p.criterion === CRITERION.homepageAllowlist)).toHaveLength(1);
          expect(r.problems.filter((p) => p.criterion === CRITERION.claim).map((p) => p.match)).toEqual([claim]);
        }),
        RUNS,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
