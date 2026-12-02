/**
 * Coplanar-surface resolution for extruded OSM massing (bugs.md #67: the college town flicker while moving).
 *
 * OSM maps many buildings twice over: an outline plus `building:part`s, a campus hall split into
 * wings that overlap, re-traced duplicates. Extruded as-is, two overlapping footprints with the
 * same top draw two roofs in the SAME plane (different seeds → different membrane tone / seams),
 * and wherever their outlines share a wall line two facades lie in the same plane (different
 * window grids). The depth test can't order exactly coplanar triangles, so which one wins flips
 * with every sub-pixel camera move: big roof patches and window bands that shimmer while
 * scrolling, invisible in a still frame. the college town: 54 overlapping pairs, 31 with identical tops
 * (the the lakefront park athletics hall's roof is two 17 m footprints overlapping by ~6,400 m²).
 *
 * Resolved generically, never per building, on the parts about to be extruded:
 *  - a part (almost) entirely inside another that doesn't rise above it (and doesn't start below
 *    it) is invisible or coplanar → dropped;
 *  - otherwise the smaller of an overlapping pair is inset (its walls sit a hair behind the
 *    larger's wherever they'd coincide) and, if the two tops are within MIN_STEP, its roof steps
 *    down by MIN_STEP (a real roof step; far beyond the depth buffer's resolution at view range).
 * Hand-built hero parts (`kind` set) are never touched. Pure (geometry worker).
 */
import type { Building } from "./massingData";

/** Minimum vertical separation between overlapping roofs (units; 1 u = 10 m). */
export const MIN_STEP = 0.06;
/** Horizontal inset of the smaller overlapping footprint (units). */
export const INSET = 0.03;
const CONTAINED = 0.97;

type Box = [number, number, number, number];
function bbox(r: Float32Array): Box {
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity;
  for (let k = 0; k < r.length; k += 2) {
    x0 = Math.min(x0, r[k]); x1 = Math.max(x1, r[k]);
    z0 = Math.min(z0, r[k + 1]); z1 = Math.max(z1, r[k + 1]);
  }
  return [x0, z0, x1, z1];
}
function inRing(x: number, z: number, r: Float32Array): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const xi = r[i], zi = r[i + 1], xj = r[j], zj = r[j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}
export function ringArea(r: Float32Array): number {
  let a = 0;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) a += r[j] * r[i + 1] - r[i] * r[j + 1];
  return a / 2;
}

/**
 * Fraction of footprint `a` that lies inside footprint `b`, by a deterministic grid sample of a's
 * bounding box (~24 × 24). 0 when they don't overlap.
 */
export function overlapFraction(a: Float32Array, ab: Box, b: Float32Array, bb: Box): number {
  if (ab[2] <= bb[0] || bb[2] <= ab[0] || ab[3] <= bb[1] || bb[3] <= ab[1]) return 0;
  const N = 24, sx = (ab[2] - ab[0]) / N, sz = (ab[3] - ab[1]) / N;
  let ina = 0, inb = 0;
  for (let i = 0; i < N; i++)
    for (let j = 0; j < N; j++) {
      const x = ab[0] + (i + 0.5) * sx, z = ab[1] + (j + 0.5) * sz;
      if (!inRing(x, z, a)) continue;
      ina++;
      if (x > bb[0] && x < bb[2] && z > bb[1] && z < bb[3] && inRing(x, z, b)) inb++;
    }
  return ina ? inb / ina : 0;
}

function segDist(px: number, pz: number, ax: number, az: number, bx: number, bz: number) {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
  const t = L > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L)) : 0;
  return Math.hypot(px - ax - t * dx, pz - az - t * dz);
}
/** Point strictly inside ring r, at least eps from its boundary. */
function deepIn(x: number, z: number, r: Float32Array, eps: number) {
  if (!inRing(x, z, r)) return false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (segDist(x, z, r[j], r[j + 1], r[i], r[i + 1]) < eps) return false;
  return true;
}
/**
 * Do the two footprints' interiors overlap (beyond eps)? Exact, unlike the sampled fraction, so a
 * sliver overlap (two outlines traced a few cm apart along a shared wall) is caught too: a vertex /
 * edge midpoint of one deep inside the other, or two edges properly crossing.
 */
export function ringsOverlap(a: Float32Array, b: Float32Array, eps = 0.003): boolean {
  for (const [p, q] of [[a, b], [b, a]] as const)
    for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
      if (deepIn(p[i], p[i + 1], q, eps) || deepIn((p[i] + p[j]) / 2, (p[i + 1] + p[j + 1]) / 2, q, eps)) return true;
    }
  const o = (ax: number, az: number, bx: number, bz: number, cx: number, cz: number) => (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
  for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2)
    for (let k = 0, l = b.length - 2; k < b.length; l = k, k += 2) {
      const [ax, az, bx, bz, cx, cz, dx, dz] = [a[j], a[j + 1], a[i], a[i + 1], b[l], b[l + 1], b[k], b[k + 1]];
      const la = Math.hypot(bx - ax, bz - az) || 1, lc = Math.hypot(dx - cx, dz - cz) || 1;
      const d1 = o(ax, az, bx, bz, cx, cz) / la, d2 = o(ax, az, bx, bz, dx, dz) / la;
      const d3 = o(cx, cz, dx, dz, ax, az) / lc, d4 = o(cx, cz, dx, dz, bx, bz) / lc;
      if (((d1 > eps && d2 < -eps) || (d1 < -eps && d2 > eps)) && ((d3 > eps && d4 < -eps) || (d3 < -eps && d4 > eps))) return true;
    }
  return false;
}

/** Unit outward normals of a ring's edges (edge k runs from vertex k to k+1). */
function outward(r: Float32Array): number[] {
  const s = ringArea(r) > 0 ? -1 : 1;
  const n = r.length / 2, out: number[] = [];
  for (let k = 0; k < n; k++) {
    const q = (k + 1) % n, dx = r[q * 2] - r[k * 2], dz = r[q * 2 + 1] - r[k * 2 + 1], L = Math.hypot(dx, dz) || 1;
    out.push((-dz / L) * s, (dx / L) * s);
  }
  return out;
}
/**
 * Does any wall of footprint a lie in the plane of a same-facing wall of footprint b (within tol),
 * overlapping it along the wall by more than 2 cm? (Two such walls z-fight.)
 */
export function sharesWallPlane(a: Float32Array, b: Float32Array, tol = 0.008): boolean {
  const na = outward(a), nb = outward(b);
  const n = a.length / 2, m = b.length / 2;
  for (let k = 0; k < n; k++) {
    const k2 = (k + 1) % n, ax = a[k * 2], az = a[k * 2 + 1], bx = a[k2 * 2], bz = a[k2 * 2 + 1];
    const nx = na[k * 2], nz = na[k * 2 + 1], ux = -nz, uz = nx;
    const d = ax * nx + az * nz, ta = ax * ux + az * uz, tb = bx * ux + bz * uz;
    for (let l = 0; l < m; l++) {
      if (nx * nb[l * 2] + nz * nb[l * 2 + 1] < 0.9995) continue;
      const l2 = (l + 1) % m, cx = b[l * 2], cz = b[l * 2 + 1], ex = b[l2 * 2], ez = b[l2 * 2 + 1];
      if (Math.abs(cx * nx + cz * nz - d) > tol || Math.abs(ex * nx + ez * nz - d) > tol) continue;
      const tc = cx * ux + cz * uz, te = ex * ux + ez * uz;
      if (Math.min(Math.max(ta, tb), Math.max(tc, te)) - Math.max(Math.min(ta, tb), Math.min(tc, te)) > 0.02) return true;
    }
  }
  return false;
}

/**
 * Footprint offset inward by d (miter join, clamped at sharp corners). Returns the ring unchanged
 * when it's too small for the offset to be safe.
 */
export function insetRing(r: Float32Array, d: number): Float32Array {
  const n = r.length / 2;
  const [x0, z0, x1, z1] = bbox(r);
  if (n < 3 || Math.min(x1 - x0, z1 - z0) < d * 8) return r;
  const s = ringArea(r) > 0 ? 1 : -1; // inward normal of edge (dx, dz): s · (−dz, dx)
  const out = new Float32Array(r.length);
  for (let k = 0; k < n; k++) {
    const p = (k - 1 + n) % n, q = (k + 1) % n;
    let ex = r[k * 2] - r[p * 2], ez = r[k * 2 + 1] - r[p * 2 + 1];
    let fx = r[q * 2] - r[k * 2], fz = r[q * 2 + 1] - r[k * 2 + 1];
    const le = Math.hypot(ex, ez) || 1, lf = Math.hypot(fx, fz) || 1;
    (ex /= le), (ez /= le), (fx /= lf), (fz /= lf);
    const n1x = -ez * s, n1z = ex * s, n2x = -fz * s, n2z = fx * s;
    let mx = n1x + n2x, mz = n1z + n2z;
    const ml = Math.hypot(mx, mz);
    if (ml < 1e-6) (mx = n1x), (mz = n1z);
    else {
      // miter: length d / cos(half angle), clamped to 3d at spikes
      const c = Math.max(1 / 3, (mx * n1x + mz * n1z) / ml);
      (mx = (mx / ml) * (1 / c)), (mz = (mz / ml) * (1 / c));
    }
    out[k * 2] = r[k * 2] + mx * d;
    out[k * 2 + 1] = r[k * 2 + 1] + mz * d;
  }
  // a flipped / collapsed result (degenerate input): keep the original
  return Math.sign(ringArea(out)) === Math.sign(ringArea(r)) && Math.abs(ringArea(out)) > Math.abs(ringArea(r)) * 0.5 ? out : r;
}

export type DeconflictStats = { pairs: number; dropped: number; inset: number; stepped: number };

/**
 * Resolve coplanar roofs / walls between overlapping parts. `group[i]` identifies the source
 * building of part i (setback tiers of one building are stacked by design and never compared).
 * Returns the indices of the parts to keep; modified parts are replaced in `parts` (copies).
 */
export function deconflict(parts: Building[], group: number[], stats?: DeconflictStats): number[] {
  const n = parts.length;
  const boxes = parts.map((b) => bbox(b.ring));
  const area = parts.map((b) => Math.abs(ringArea(b.ring)));
  const CELL = 4;
  const grid = new Map<string, number[]>();
  boxes.forEach((bx, i) => {
    if (parts[i].kind !== undefined) return;
    for (let a = Math.floor(bx[0] / CELL); a <= Math.floor(bx[2] / CELL); a++)
      for (let c = Math.floor(bx[1] / CELL); c <= Math.floor(bx[3] / CELL); c++) {
        const k = `${a},${c}`;
        const l = grid.get(k);
        if (l) l.push(i);
        else grid.set(k, [i]);
      }
  });
  const drop = new Uint8Array(n);
  const inset = new Uint8Array(n);
  const against = new Map<number, number[]>(); // i → the larger parts it overlaps
  const top = parts.map((b) => b.h);
  const seen = new Set<number>();
  // larger first: each smaller part is judged against every larger one it overlaps
  const order = [...Array(n).keys()].sort((a, b) => area[b] - area[a] || a - b);
  const rank = new Int32Array(n);
  order.forEach((i, r) => (rank[i] = r));
  for (const i of order) {
    const b = parts[i];
    if (b.kind !== undefined) continue;
    const bx = boxes[i];
    seen.clear();
    scan: for (let a = Math.floor(bx[0] / CELL); a <= Math.floor(bx[2] / CELL); a++)
      for (let c = Math.floor(bx[1] / CELL); c <= Math.floor(bx[3] / CELL); c++)
        for (const j of grid.get(`${a},${c}`) ?? []) {
          // j: a LARGER part than i (judged earlier), still kept, from another building
          if (rank[j] >= rank[i] || seen.has(j) || drop[j] || group[j] === group[i]) continue;
          seen.add(j);
          const big = parts[j];
          if (Math.min(top[i], top[j]) <= Math.max(b.minH, big.minH)) continue; // vertically apart
          const bb = boxes[j];
          if (bx[2] <= bb[0] || bb[2] <= bx[0] || bx[3] <= bb[1] || bb[3] <= bx[1]) continue;
          const f = overlapFraction(b.ring, bx, big.ring, bb);
          // sampled overlap (catches identical outlines, whose vertices / edges all lie ON each other)
          // or the exact test (catches slivers the sample grid steps over)
          if (f <= 0.002 && !ringsOverlap(b.ring, big.ring)) continue;
          if (stats) stats.pairs++;
          if (f >= CONTAINED && top[i] <= top[j] + MIN_STEP && b.minH >= big.minH - 1e-3) {
            drop[i] = 1; // hidden inside the larger one, or a coplanar duplicate of its roof
            break scan;
          }
          inset[i] = 1;
          (against.get(i) ?? against.set(i, []).get(i)!).push(j);
          if (Math.abs(top[i] - top[j]) < MIN_STEP) {
            const down = top[j] - MIN_STEP;
            top[i] = down - b.minH > 0.1 ? down : top[j] + MIN_STEP; // step down; up if it would vanish
            if (stats) stats.stepped++;
          }
        }
  }
  const keep: number[] = [];
  for (let i = 0; i < n; i++) {
    if (drop[i]) {
      if (stats) stats.dropped++;
      continue;
    }
    if (inset[i] || top[i] !== parts[i].h) {
      let ring = parts[i].ring;
      if (inset[i]) {
        // the inset must not land a wall IN a neighbour's wall plane (an outline traced a few cm behind
        // the larger's would become coplanar): try a few distances
        const others = (against.get(i) ?? []).map((j) => parts[j].ring);
        for (const d of [INSET, INSET * 1.7, INSET * 0.5, INSET * 2.4]) {
          const r = insetRing(parts[i].ring, d);
          ring = r;
          if (!others.some((o) => sharesWallPlane(r, o))) break;
        }
      }
      parts[i] = { ...parts[i], h: top[i], ring };
      if (inset[i] && stats) stats.inset++;
    }
    keep.push(i);
  }
  return keep;
}
