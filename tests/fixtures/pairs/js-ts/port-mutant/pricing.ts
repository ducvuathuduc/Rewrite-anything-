// Mutant TypeScript port: the discount constant 0.9 is changed to 0.8.
export function lineTotal(unit: number, qty: number): number {
  const gross = unit * qty;
  return qty >= 10 ? gross * 0.8 : gross;
}
