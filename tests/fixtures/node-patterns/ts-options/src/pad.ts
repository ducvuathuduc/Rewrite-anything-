export interface PadOptions {
  width?: number;
}

export function pad(s: string, options?: PadOptions): string {
  const width = options?.width ?? 4;
  return s.padStart(width, ".");
}
