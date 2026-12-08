# SIE classification job — all 248 functions (see functions.json)

One classification call per function. Labels: trivial, medium, hard, ambiguous (see src/sie/classify-job.ts for definitions).
Result schema: { label, reason, confidence } (confidence 0..1).

Example prompt (isValid):

Classify the difficulty of porting this TypeScript function to Go.

Labels:
- trivial: Pure logic, no internal dependencies, small surface. A direct port with no judgement calls.
- medium: Some internal dependencies or moderate size. Port is mechanical once the dependencies are ported or stubbed.
- hard: Many internal dependencies, large surface, or tricky semantics (locale data, format tokens, calendar math). Port is doable but needs care and may partially pass.
- ambiguous: Behaviour cannot be pinned down from the source and tests alone (lenient parsing, locale-dependent rules, underspecified edge cases). A port would be a guess. The agent should refuse, not guess.

Function: isValid
Source lines: 37, test lines: 24
Internal dependencies: isDate, toDate

Source:
import { isDate } from "../isDate/index.ts";
import { toDate } from "../toDate/index.ts";

/**
 * @name isValid
 * @category Common Helpers
 * @summary Is the given date valid?
 *
 * @description
 * Returns false if argument is Invalid Date and true otherwise.
 * Argument is converted to Date using `toDate`. See [toDate](https://date-fns.org/docs/toDate)
 * Invalid Date is a Date, whose time value is NaN.
 *
 * Time value of Date: http://es5.github.io/#x15.9.1.1
 *
 * @param date - The date to check
 *
 * @returns The date is valid
 *
 * @example
 * // For the valid date:
 * const result = isValid(new Date(2014, 1, 31))
 * //=> true
 *
 * @example
 * // For the value, convertible into a date:
 * const result = isValid(1393804800000)
 * //=> true
 *
 * @example
 * // For the invalid date:
 * const result = isValid(new Date(''))
 * //=> false
 */
export function isValid(date: unknown): boolean {
  return !((!isDate(date) && typeof date !== "number") || isNaN(+toDate(date)));
}


Test summary:
describe("isValid", () => {
  it("returns true if the given date is valid", () => {
  it("returns false if the given date is invalid", () => {
  it("accepts a timestamp", () => {
  it("treats null as an invalid date", () => {

Run with: `migration-agent classify` once SIE_API_KEY is set.
No SIE calls have been made to prepare this job.