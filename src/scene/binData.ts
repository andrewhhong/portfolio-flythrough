/**
 * Binary locale data (public/data/*.bin: massing, measured roofs, the corridor bands). The edge compresses
 * text types only, never application/octet-stream, so a .bin travelled raw: ~1.5 MB of the hometown's hop
 * alone (nov29 #94). Production builds therefore ship each one gzip-precompressed as <name>.bin.z (the
 * `precompressBins` plugin in vite.config.ts; the plain .bin is not deployed) and the browser inflates it
 * with DecompressionStream, like nyc3d-corridor.bin.z / nyc-far.bin.z. The dev server serves public/ as is.
 */
const DEV = import.meta.env.DEV;

/** The URL to request for a public/data .bin path. */
export const binUrl = (path: string) => (DEV ? path : `${path}.z`);

/** The body, inflated when it is gzip (no gzip magic: already decoded upstream, or the dev .bin). */
export async function inflate(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const u = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (u[0] !== 0x1f || u[1] !== 0x8b) return buf;
  return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
}

/** Fetch a public/data .bin (pass the plain `.bin` path); rejects on an HTTP error. */
export async function fetchBin(path: string): Promise<ArrayBuffer> {
  const r = await fetch(binUrl(path));
  if (!r.ok) throw new Error(`${path}: ${r.status}`);
  return inflate(await r.arrayBuffer());
}
