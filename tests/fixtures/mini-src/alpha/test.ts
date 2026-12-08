import { describe, expect, it } from "vitest";
import { alpha } from "./index.ts";
describe("alpha", () => {
  it("doubles", () => {
    expect(alpha(2)).toBe(4);
  });
});
