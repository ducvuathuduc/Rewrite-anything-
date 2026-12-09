export function looksValid(v: unknown): boolean {
  if (v instanceof Date) return !Number.isNaN(v.getTime());
  return typeof v === "number" && Number.isFinite(v);
}
