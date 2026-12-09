/**
 * User fixture file parsing (task 6.1). Requirements 3.4, 3.9.
 */
import { describe, expect, it } from "vitest";
import { int, list, nul, str } from "../../src/engine/canonical.js";
import { fixtureEvidence, parseFixtureFile } from "../../src/engine/fixture-file.js";
import type { UnitSignature } from "../../src/engine/types.js";

const SIG: UnitSignature = {
  unit: { file: "src/math.fx", symbol: "f" },
  params: [
    { name: "a", type: { t: "int" } },
    { name: "xs", type: { t: "list", of: { t: "union", of: [{ t: "str" }, { t: "null" }] } } },
  ],
  returns: { t: "int" },
};

const ok1 = '{"origin":"real","args":[{"t":"int","v":"1"},{"t":"list","v":[{"t":"str","v":"a"},{"t":"null"}]}]}';
const ok2 = '{"seed":7,"args":[{"t":"int","v":"-2"},{"t":"list","v":[]}]}';

describe("parseFixtureFile", () => {
  it("reads Cases in file order, skipping blank lines and accepting CRLF", () => {
    const r = parseFixtureFile(`${ok1}\r\n\n${ok2}\n`, SIG);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.cases).toEqual([
      { origin: "real", args: [int(1), list([str("a"), nul])] },
      { origin: "real", seed: 7, args: [int(-2), list([])] },
    ]);
  });

  it.each([
    ["not JSON", `${ok1}\n{oops\n`, 2, "unparseable Case"],
    ["unknown key", `{"args":[],"zone":"UTC"}\n`, 1, "unparseable Case"],
    ["generated origin", `{"origin":"generated","args":[]}\n`, 1, "unparseable Case"],
    ["unknown value type", `\n\n{"args":[{"t":"complex","v":"1"},{"t":"list","v":[]}]}\n`, 3, "unknown value type"],
    ["too few arguments", `${ok1}\n${ok2}\n{"args":[{"t":"int","v":"1"}]}\n`, 3, "argument count mismatch"],
    ["wrong scalar type", `{"args":[{"t":"str","v":"1"},{"t":"list","v":[]}]}\n`, 1, "type mismatch"],
    ["wrong member type", `{"args":[{"t":"int","v":"1"},{"t":"list","v":[{"t":"int","v":"3"}]}]}\n`, 1, "type mismatch"],
  ])("%s: names the 1-based line and the reason, returns no Cases", (_name, text, line, reason) => {
    const r = parseFixtureFile(text, SIG);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.cases).toEqual([]);
    expect(r.error.line).toBe(line);
    expect(r.error.reason).toBe(reason);
    expect(r.error.message.startsWith(`line ${line}: ${reason}`)).toBe(true);
  });

  it("names the member position of a type mismatch", () => {
    const r = parseFixtureFile(`{"args":[{"t":"int","v":"1"},{"t":"list","v":[{"t":"null"},{"t":"int","v":"3"}]}]}`, SIG);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toContain("argument 1 (xs)[1]: expected str | null, got int");
  });

  it("reports invalid UTF-8 on the line that holds it", () => {
    const bytes = Buffer.concat([Buffer.from(`${ok1}\n`), Buffer.from([0x7b, 0xff, 0x7d, 0x0a])]);
    const r = parseFixtureFile(bytes, SIG);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error).toMatchObject({ line: 2, reason: "invalid UTF-8" });
  });
});

describe("fixtureEvidence", () => {
  it("reads every decodable Case leniently, with no signature check, skipping bad lines", () => {
    const text = `${ok1}\r\n{oops\n{"args":[{"t":"str","v":"x"}]}\n{"args":[{"t":"complex","v":"1"}]}\n{"origin":"real"}\n\n`;
    expect(fixtureEvidence(text)).toEqual([
      { origin: "real", args: [int(1), list([str("a"), nul])] },
      { origin: "real", args: [str("x")] },
    ]);
  });

  it("returns no Cases for invalid UTF-8", () => {
    expect(fixtureEvidence(Buffer.from([0x7b, 0xff, 0x7d]))).toEqual([]);
  });
});
