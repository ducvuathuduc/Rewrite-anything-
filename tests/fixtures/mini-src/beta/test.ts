import { describe, expect, it } from "vitest";
import { beta } from "./index.ts";
describe("beta", () => {
  it("adds one", () => {
    expect(beta(2)).toBe(5);
  });
});
