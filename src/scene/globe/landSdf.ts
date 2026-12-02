/**
 * Signed distance field of the land (round nov26e #85), equirectangular like the globe's UVs
 * (x = (lng+180)/360·W, y = (90−lat)/180·H). Distances are EXACT to the Natural Earth 1:50m coast
 * segments (not a distance transform of a raster mask), in texels, positive on land, so the globe
 * shader can draw a coast that stays sharp magnified many times on the dive (bilinear SDF + fwidth),
 * and test any point for land. Pure (worker + main-thread fallback + tests).
 *
 * Encoding: R8, value = 128 + d·(127 / spread), d clamped to ±spread texels.
 */
import type { LandRings } from "./landData";

export function buildLandSdf(rings: LandRings, W: number, H: number, spread: number): Uint8Array {
  const N = W * H;
  // --- inside / outside: even-odd parity at texel centres (each crossing toggles every texel to its right) ---
  const flip = new Uint8Array(N);
  const X = (lng: number) => ((lng + 180) / 360) * W;
  const Y = (lat: number) => ((90 - lat) / 180) * H;
  for (const r of rings) {
    const k = r.length / 2;
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      const x0 = X(r[i * 2]), y0 = Y(r[i * 2 + 1]), x1 = X(r[j * 2]), y1 = Y(r[j * 2 + 1]);
      if (y0 === y1) continue;
      const ya = Math.min(y0, y1), yb = Math.max(y0, y1);
      // rows whose centre yc = row + 0.5 lies in [ya, yb)
      const r0 = Math.max(0, Math.ceil(ya - 0.5)), r1 = Math.min(H - 1, Math.ceil(yb - 0.5) - 1);
      const dxdy = (x1 - x0) / (y1 - y0);
      for (let row = r0; row <= r1; row++) {
        const x = x0 + (row + 0.5 - y0) * dxdy;
        const col = Math.ceil(x - 0.5); // first texel whose centre is at or right of the crossing
        if (col < W) flip[row * W + Math.max(0, col)] ^= 1;
      }
    }
  }
  // --- exact distance to the coast within `spread` texels (wrapping across the antimeridian) ---
  const dist = new Float32Array(N).fill(spread);
  for (const r of rings) {
    const k = r.length / 2;
    for (let i = 0; i < k; i++) {
      const j = (i + 1) % k;
      const lng0 = r[i * 2], lat0 = r[i * 2 + 1], lng1 = r[j * 2], lat1 = r[j * 2 + 1];
      // Natural Earth closes polygons cut at ±180° (Chukotka, Fiji, Antarctica) along the antimeridian and
      // Antarctica along the −90° parallel: those edges are seams, not coast
      if (Math.abs(lng0) > 179.999 && Math.abs(lng1) > 179.999 && lng0 === lng1) continue;
      if (lat0 < -89.999 && lat1 < -89.999) continue;
      const ax = X(lng0), ay = Y(lat0), bx = X(lng1), by = Y(lat1);
      const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1e-12;
      const xa = Math.floor(Math.min(ax, bx) - spread), xb = Math.floor(Math.max(ax, bx) + spread);
      const ya = Math.max(0, Math.floor(Math.min(ay, by) - spread)), yb = Math.min(H - 1, Math.floor(Math.max(ay, by) + spread));
      for (let yi = ya; yi <= yb; yi++) {
        const py = yi + 0.5;
        const row = yi * W;
        for (let xi = xa; xi <= xb; xi++) {
          const px = xi + 0.5;
          let t = ((px - ax) * dx + (py - ay) * dy) / L2;
          t = t < 0 ? 0 : t > 1 ? 1 : t;
          const ex = px - ax - t * dx, ey = py - ay - t * dy;
          const d2 = ex * ex + ey * ey;
          const idx = row + (((xi % W) + W) % W);
          if (d2 < dist[idx] * dist[idx]) dist[idx] = Math.sqrt(d2);
        }
      }
    }
  }
  // --- encode (prefix-XOR the parity along each row) ---
  const out = new Uint8Array(N);
  const k = 127 / spread;
  for (let y = 0; y < H; y++) {
    let inside = 0;
    for (let x = 0; x < W; x++) {
      const i = y * W + x;
      inside ^= flip[i];
      const d = inside ? dist[i] : -dist[i];
      out[i] = Math.max(0, Math.min(255, Math.round(128 + d * k)));
    }
  }
  return out;
}

/** Signed distance (texels, + = land) at a lat/lng, nearest texel (tests / QA). */
export function sdfAt(sdf: Uint8Array, W: number, H: number, spread: number, lat: number, lng: number): number {
  const x = Math.min(W - 1, Math.floor(((lng + 180) / 360) * W));
  const y = Math.min(H - 1, Math.floor(((90 - lat) / 180) * H));
  return ((sdf[y * W + x] - 128) * spread) / 127;
}
