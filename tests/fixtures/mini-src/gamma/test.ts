import { describe, expect, it } from "vitest";
import { gamma } from "./index.ts";
describe("gamma", () => {
  it("composes", () => {
    expect(gamma(2)).toBe(6);
  });
});
