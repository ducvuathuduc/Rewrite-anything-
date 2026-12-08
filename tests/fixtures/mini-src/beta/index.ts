import { alpha } from "../alpha/index.ts";
export function beta(n: number): number {
  return alpha(n) + 1;
}
