import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { goBin } from "../src/config.js";

// Task 6.5 step 6 — goBin() finds the Go toolchain on Windows (Req 2, 3).
// Never reads or prints the .env file or any key value.

let saved: string | undefined;

beforeEach(() => {
  saved = process.env.GO_BIN;
});

afterEach(() => {
  if (saved === undefined) delete process.env.GO_BIN;
  else process.env.GO_BIN = saved;
});

describe("goBin()", () => {
  it("returns the GO_BIN path when it is set", () => {
    process.env.GO_BIN = "C:\\fake\\go\\bin\\go.exe";
    expect(goBin()).toBe("C:\\fake\\go\\bin\\go.exe");
  });

  it("ignores a whitespace-only GO_BIN and returns a usable value", () => {
    process.env.GO_BIN = "   ";
    const bin = goBin();
    expect(bin.trim()).not.toBe("");
    expect(bin).not.toBe("   ");
  });
});
