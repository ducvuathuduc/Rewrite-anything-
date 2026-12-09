export interface Opts {
  k?: number;
}

export function mid(options: Opts = {}, n: number): number {
  return n + (options.k ?? 0);
}
