// Fixture source Unit for the JavaScript -> TypeScript offline parity test
// (task 13.5; Requirement 11.4). Types come from the JSDoc tags.

/**
 * Price of `qty` items at `unit` each, with 10% off from 10 items.
 * @param {number} unit
 * @param {number} qty
 * @returns {number}
 */
export function lineTotal(unit, qty) {
  const gross = unit * qty;
  return qty >= 10 ? gross * 0.9 : gross;
}
