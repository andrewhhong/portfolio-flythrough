/** EXAMPLE pack, build-time side (vite.config.ts via src/pack/vite.ts): per-place data patterns (the same places as
 *  JourneyConfig.loading.files: the loader's byte totals and the prefetch queue), no bin packing. */
export const LOCALE_FILES: Record<string, RegExp> = {
  quay: /^data\/example\/quay-area\.json$/,
  oldtown: /^data\/example\/oldtown-area\.json$/,
};
export function transformBin(_file: string, buf: Uint8Array): Uint8Array {
  return buf;
}
