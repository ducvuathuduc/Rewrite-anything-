import { alpha } from "../alpha/index.ts";
import { beta } from "../beta/index.ts";
import _ from "lodash";
export function gamma(n: number): number {
  return beta(alpha(n)) + _.toNumber(0);
}
