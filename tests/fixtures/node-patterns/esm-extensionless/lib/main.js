import { add } from './math';
import { k } from './consts';

export function sum(a, b) {
  return Number(add(a, b)) + k;
}
