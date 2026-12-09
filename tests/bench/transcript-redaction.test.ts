import { describe, expect, it } from "vitest";
import { redactTranscript, scanTranscript } from "../../src/bench/transcript-redact.js";

describe("benchmark transcript secret scan", () => {
  const key = ["local", "test", "credential"].join("-");
  const file = "fake-transcript.jsonl";
  const fixture = ["ordinary first line", `tool output echoed ${key}`, "ordinary final line"].join("\n");

  it("reports the file and line of a planted credential", () => {
    expect(scanTranscript(file, fixture, [key])).toEqual([{ file, line: 2, check: "key value" }]);
  });

  it("passes the clean transcript after redaction", () => {
    expect(scanTranscript(file, redactTranscript(fixture, [key]), [key])).toEqual([]);
  });
});
