/**
 * Natural Earth 1:50m land + lakes (public domain), packed by scripts/globe/fetch-land.mjs into
 * public/data/ne-50m-land.bin: rings of (lng, lat) to fill with the EVEN-ODD rule (lakes cut out of
 * the land, islands in lakes back in). Pure: used by the canvas looks (main thread) and the land
 * SDF (landSdf.worker.ts).
 */
import { binUrl } from "../binData";

/** (production: the gzip-precompressed .bin.z; inflate the body with binData.inflate) */
export const LAND_URL_PATH = binUrl("data/ne-50m-land.bin");

/** Interleaved [lng0, lat0, lng1, lat1, …] per ring (implicitly closed). */
export type LandRings = Float32Array[];

const Q = 50; // grid units per degree (0.02°), as written by fetch-land.mjs

export function decodeLand(buf: ArrayBuffer): LandRings {
  const b = new Uint8Array(buf);
  if (b[0] !== 78 || b[1] !== 69 || b[2] !== 76 || b[3] !== 49) throw new Error("ne-50m-land.bin: bad magic");
  let o = 4;
  const u32 = () => {
    const v = b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
    o += 4;
    return v >>> 0;
  };
  const varint = () => {
    let z = 0, m = 1, c: number;
    do {
      c = b[o++];
      z += (c & 127) * m;
      m *= 128;
    } while (c & 128);
    return z & 1 ? -(z + 1) / 2 : z / 2;
  };
  const n = u32();
  const rings: LandRings = [];
  for (let r = 0; r < n; r++) {
    const k = u32();
    const a = new Float32Array(k * 2);
    let x = 0, y = 0;
    for (let i = 0; i < k; i++) {
      x += varint();
      y += varint();
      a[i * 2] = x / Q;
      a[i * 2 + 1] = y / Q;
    }
    rings.push(a);
  }
  return rings;
}
