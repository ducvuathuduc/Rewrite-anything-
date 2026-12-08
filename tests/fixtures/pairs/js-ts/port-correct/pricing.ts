// Correct TypeScript port of source/src/pricing.js.
export function lineTotal(unit: number, qty: number): number {
  const gross = unit * qty;
  return qty >= 10 ? gross * 0.9 : gross;
}
