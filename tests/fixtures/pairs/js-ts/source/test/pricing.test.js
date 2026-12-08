// The source project's own tests: their literal calls become the Real_Inputs.
// Not collected by vitest (it only runs tests/**/*.test.ts).
import assert from "node:assert/strict";
import { lineTotal } from "../src/pricing.js";

assert.equal(lineTotal(4, 3), 12);
assert.equal(lineTotal(2.5, 12), 27);
assert.equal(lineTotal(0, 10), 0);
