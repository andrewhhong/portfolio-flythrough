/** EXAMPLE pack, build-time side (vite.config.ts via src/pack/vite.ts): no per-place data files, no bin packing. */
export const LOCALE_FILES: Record<string, RegExp> = {};
export function transformBin(_file: string, buf: Uint8Array): Uint8Array {
  return buf;
}
