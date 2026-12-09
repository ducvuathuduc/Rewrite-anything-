export function isNumberLike(v: unknown): boolean {
  if (v instanceof Date) return !Number.isNaN(v.getTime());
  return typeof v === "number" && !Number.isNaN(v);
}

export function untouched(v: unknown): boolean {
  return v === null;
}
