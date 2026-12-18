/**
 * Extrude OSM footprints into chunked, merged geometry with per-vertex
 * building attributes for the erect shader:
 *   aBld = (p0, p1, base, partTop)  growth interval in scroll space, growth base, top of this part
 *   aFac = (u, kind, seed)     u = distance along the facade perimeter, kind: 0 roof · 1 masonry · 2 glass
 */
import { BufferAttribute, BufferGeometry, Color, SRGBColorSpace, ShapeUtils, Vector2 } from "three";
import { MAT, materialClass, type Building } from "./massingData";
import { deconflict, type DeconflictStats } from "./coplanar";
import { isR7, isR9 } from "../look";

export const KIND = { roof: 0, masonry: 1, glass: 2 } as const;
/**
 * Wall kind for a building's tagged facade material. Masonry kinds carry a hint in the first
 * decimal (1.1 brick · 1.2 stone · 1.3 concrete · 1.4 metal panel) that the city shader uses to
 * pick the facade photo + colour family; untagged walls stay 1.0 (per-building random family).
 */
/** round 3: chimney brick (sRGB) and its dark flue cap */
const CHIMNEY = ["#7d4a3a", "#8a5644", "#6e5a50", "#94867a"].map((c) => new Color(c));
const CHIMNEY_CAP = new Color("#2a2624");
export function wallKind(mat: number, tallGlass: boolean): number {
  if (mat === MAT.glass) return KIND.glass;
  if (mat === MAT.brick) return 1.1;
  if (mat === MAT.stone) return 1.2;
  if (mat === MAT.concrete) return 1.3;
  if (mat === MAT.metal) return 1.4;
  return tallGlass ? KIND.glass : KIND.masonry;
}
/**
 * Real roof colour for building i (USGS orthoimagery, public domain; scripts/osm/roof-colors.mjs),
 * 4 bytes per building (A = 255 when sampled), or null. Converted sRGB → linear.
 */
export function measuredRoof(rgba: Uint8Array | null | undefined, i: number): Color | null {
  if (!rgba || i * 4 + 3 >= rgba.length || rgba[i * 4 + 3] !== 255) return null;
  return new Color().setRGB(rgba[i * 4] / 255, rgba[i * 4 + 1] / 255, rgba[i * 4 + 2] / 255, SRGBColorSpace);
}
/**
 * Roofs we couldn't sample (tower lean, tiny roofs, or in a neighbour's shadow in the aerial):
 * NYC's real roofs are light (white membrane, gravel, mechanical plant), never the dark tar our
 * procedural roofs gave them (aerial QA, Nov 24).
 */
const TOWER_ROOFS = ["#cfccc6", "#bdb9b2", "#d9d6d0", "#aeaca8", "#c4bfb5"].map((c) => new Color(c));
export function towerRoof(seed: number): Color {
  return TOWER_ROOFS[Math.floor(seed * TOWER_ROOFS.length) % TOWER_ROOFS.length];
}
/** Facade-kind code for a roof with a measured colour (the city shader treats it as albedo). */
export const KIND_MEASURED_ROOF = -1;
/** Round 7h: the Blender heroes' trim (fins, ledges, parapets, rooftop plant): plain vertex colour, no facade / roof texture. */
export const KIND_TRIM = -2;
/** Round 7h: a hero tower's top coping, with a warm floodlight wash at night. */
export const KIND_TRIM_LIT = -3;


const MASONRY = ["#bda78b", "#a96d53", "#cbb999", "#8f7b6a", "#d6c8ae", "#9ea0a2", "#b58a6a", "#c4a487"].map((c) => new Color(c));
const GLASS = ["#7f94a8", "#94a4af", "#6f8698", "#8a9aa0"].map((c) => new Color(c));
const ROOF = ["#7a736c", "#8b827a", "#6e6a66"].map((c) => new Color(c));
/**
 * Round 9: the suburbs' houses. Pitched houses all drew from the
 * masonry palette (mostly tan / brown), so every block read as one beige estate. Suburban
 * houses are painted siding (white, cream, greys, the odd blue-grey or sage), red and brown brick, some stucco; roofs
 * asphalt shingle, mostly charcoal and weathered brown-grey.
 */
const HOUSE_R9 = ["#eceae3", "#e7e1d2", "#d9d6cf", "#c9c6bd", "#a9b0b4", "#b9bba6", "#9a5b47", "#8a6a55", "#e2d5b8", "#f0eee8", "#7e8a8e", "#b58a6a"].map((c) => new Color().setStyle(c, SRGBColorSpace));
const SHINGLE_R9 = ["#3a3b3d", "#45423f", "#55514c", "#2f3031", "#5e5a55", "#4a4038"].map((c) => new Color().setStyle(c, SRGBColorSpace));

function hash(n: number) {
  const s = Math.sin(n * 91.7 + 13.1) * 43758.5453;
  return s - Math.floor(s);
}

export type Chunk = { key: string; geometry: BufferGeometry };

/**
 * Parapet height (units) for a flat-roofed building: walls run up past the roof and an inward-facing
 * band closes them, so roofs read as real roofs with a rim, not slabs flush with the facade
 * (the client, Nov 25: "rooftops must NOT be monocolor ... parapets"). Heroes and pitched roofs: none.
 */
export function parapetOf(b: Building, i: number): number {
  if (b.gable || b.kind !== undefined || b.topRing || b.topH || b.h - b.minH < 0.6 || b.ring.length < 6) return 0;
  return 0.025 + 0.06 * hash(i * 7 + 3);
}

/**
 * Prewar-style setbacks for tall masonry towers ("wedding cake"), so the
 * skyline isn't uniform extrusions. Parts share the building's growth base.
 */
function withTiers(b: Building, i: number): Building[] {
  const seed = hash(i + 11);
  if (b.noTiers || b.kind !== undefined || materialClass(b.flags) === MAT.glass || b.heightM < 85 || (b.heightM >= 110 && seed > 0.25) || seed > 0.8) return [b];
  const scaleRing = (k: number) => {
    const r = new Float32Array(b.ring.length);
    for (let q = 0; q < r.length; q += 2) {
      r[q] = b.cx + (b.ring[q] - b.cx) * k;
      r[q + 1] = b.cz + (b.ring[q + 1] - b.cz) * k;
    }
    return r;
  };
  const span = b.h - b.minH;
  const h1 = b.minH + span * (0.55 + seed * 0.12);
  const h2 = b.minH + span * (0.8 + seed * 0.06);
  const base = b.base ?? b.minH;
  return [
    { ...b, h: h1, base, noTiers: true },
    { ...b, ring: scaleRing(0.84), minH: h1, h: h2, base, noTiers: true },
    { ...b, ring: scaleRing(0.66), minH: h2, h: b.h, base, noTiers: true },
  ];
}

/** Round 7d (A1): projecting cornice: how far it stands out from the wall and how deep it is (units). */
export const CORNICE_OUT = 0.08;
export const CORNICE_H = 0.06;
/**
 * Round 7d (A1, "cornice geometry; the shader cornice band stays"): a real projecting cornice on flat-roofed
 * masonry buildings (the ones with a parapet), so the roof edge throws a shadow line down the facade the way a
 * miniature's cornice does. Glass / curtain-wall towers, heroes, pitched roofs and the far LOD: none; about one
 * masonry building in four (modern / plain) has none either.
 */
export function corniceOf(b: Building, pidI: number, seed: number, par: number): boolean {
  if (par <= 0 || !isR7()) return false;
  const mat = materialClass(b.flags);
  if (mat === MAT.glass || (mat === MAT.unknown && b.heightM >= 110 && seed > 0.25)) return false;
  return hash(pidI * 13 + 1) >= 0.25;
}

/** Parapet wall thickness (units): the inner face sits this far inside the outer wall (bugs.md #67). */
export const PARAPET_T = 0.02;

export type MassingOpts = {
  /** Resolve coplanar roofs / walls between overlapping OSM footprints (coplanar.ts, bugs.md #67).
   *  Default on; off for hand-built hero part sets, which stack parts on purpose. */
  deconflict?: boolean;
  stats?: DeconflictStats;
  /** Far LOD (the NYC surround, thousands of buildings km away): no parapet faces (they'd triple the
   *  vertex count for a rim that's sub-pixel at that range). */
  lite?: boolean;
  /** Round 7l: parts of the source buildings it picks go into their own chunks (keys prefixed `split:`), built in the
   *  same pass, so every part keeps its index-based hashes and deconfliction (a stand-in the caller can hide). */
  split?: (b: Building) => boolean;
};

/** The parts buildMassing extrudes: setback tiers expanded, coplanar overlaps resolved; src = source index. */
export function massingParts(buildings: Building[], include: (b: Building) => boolean, opts: MassingOpts = {}): { parts: Building[]; src: number[]; pid: number[] } {
  let src: number[] = [];
  let pid: number[] = [];
  let parts: Building[] = [];
  buildings.forEach((b, i) => {
    if (!include(b)) return;
    for (const p of withTiers(b, i)) {
      parts.push(p);
      src.push(i);
    }
  });
  pid = parts.map((_, k) => k);
  if (opts.deconflict !== false) {
    const keep = deconflict(parts, src, opts.stats);
    if (keep.length !== parts.length) {
      parts = keep.map((k) => parts[k]);
      src = keep.map((k) => src[k]);
      pid = keep;
    }
  }
  return { parts, src, pid };
}

function inRing(x: number, z: number, r: Float32Array): boolean {
  let inside = false;
  for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) {
    const xi = r[i * 2], zi = r[i * 2 + 1], xj = r[j * 2], zj = r[j * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Which edges of a footprint (walls' order) face open air: probes just outside each edge must not land in any
 * other input footprint (its own source excluded: setback tiers), excluded heroes included. A cornice only runs
 * along exposed walls; along a party wall it would push into the neighbour (or a hero like a hero landmark).
 */
const GRID = 2; // neighbour-grid cell (units)
const cellKey = (gx: number, gz: number) => (gx + 32768) * 65536 + (gz + 32768);

function exposedEdges(X: Float32Array, Z: Float32Array, NX: Float32Array, NZ: Float32Array, self: number, grid: Map<number, number[]>, all: Building[]): boolean[] {
  const n = X.length;
  const out: boolean[] = [];
  for (let e = 0; e < n; e++) {
    const e2 = (e + 1) % n;
    let open = true;
    for (const t of [0.2, 0.5, 0.8]) {
      const px = X[e] + (X[e2] - X[e]) * t + NX[e] * 0.12, pz = Z[e] + (Z[e2] - Z[e]) * t + NZ[e] * 0.12;
      for (const j of grid.get(cellKey(Math.floor(px / GRID), Math.floor(pz / GRID))) ?? []) {
        if (j !== self && inRing(px, pz, all[j].ring)) {
          open = false;
          break;
        }
      }
      if (!open) break;
    }
    out.push(open);
  }
  return out;
}

export function buildMassing(buildings: Building[], growth: Float32Array, include: (b: Building) => boolean, tile = 80, roofRgb?: Uint8Array | null, opts: MassingOpts = {}): Chunk[] {
  const input = buildings;
  let grid: Map<number, number[]> | null = null;
  const gridOf = () => {
    if (grid) return grid;
    grid = new Map();
    input.forEach((b, j) => {
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let q = 0; q < b.ring.length; q += 2) {
        x0 = Math.min(x0, b.ring[q]); x1 = Math.max(x1, b.ring[q]);
        z0 = Math.min(z0, b.ring[q + 1]); z1 = Math.max(z1, b.ring[q + 1]);
      }
      for (let gx = Math.floor(x0 / GRID); gx <= Math.floor(x1 / GRID); gx++)
        for (let gz = Math.floor(z0 / GRID); gz <= Math.floor(z1 / GRID); gz++) {
          const k = cellKey(gx, gz);
          const arr = grid!.get(k);
          if (arr) arr.push(j);
          else grid!.set(k, [j]);
        }
    });
    return grid;
  };
  // expand setback tiers (parts keep their source index for growth / seed)
  const { parts, src, pid } = massingParts(buildings, include, opts); // pid: part index before any drop (stable per-part hashes)
  const srcGrowth = growth;
  growth = new Float32Array(parts.length * 2);
  src.forEach((i, j) => {
    growth[j * 2] = srcGrowth[i * 2];
    growth[j * 2 + 1] = srcGrowth[i * 2 + 1];
  });
  buildings = parts;
  // round 7d (A1): each corniced part's outline in walls' order, its outward offset (mitred where both edges are
  // exposed, flush with the party wall where only one is) and which edges carry the cornice
  type Cornice = { X: Float32Array; Z: Float32Array; NX: Float32Array; NZ: Float32Array; OX: Float32Array; OZ: Float32Array; open: boolean[]; count: number };
  const cornices = new Map<number, Cornice>();
  const corniceRing = (i: number): Cornice | null => {
    if (cornices.has(i)) return cornices.get(i)!;
    const b = buildings[i];
    const par = opts.lite ? 0 : parapetOf(b, pid[i]);
    if (!corniceOf(b, pid[i], b.seed ?? hash(src[i] ?? pid[i]), par)) return null;
    const r = b.ring;
    const n = r.length / 2;
    let A = 0;
    for (let k = 0; k < n; k++) {
      const k2 = (k + 1) % n;
      A += r[k * 2] * r[k2 * 2 + 1] - r[k2 * 2] * r[k * 2 + 1];
    }
    const flip = A < 0;
    const X = new Float32Array(n), Z = new Float32Array(n), NX = new Float32Array(n), NZ = new Float32Array(n);
    for (let e = 0; e < n; e++) {
      const a = flip ? (n - e) % n : e;
      X[e] = r[a * 2];
      Z[e] = r[a * 2 + 1];
    }
    for (let e = 0; e < n; e++) {
      const e2 = (e + 1) % n;
      const dx = X[e2] - X[e], dz = Z[e2] - Z[e];
      const len = Math.hypot(dx, dz) || 1e-6;
      NX[e] = dz / len;
      NZ[e] = -dx / len;
    }
    const open = exposedEdges(X, Z, NX, NZ, src[i] ?? -1, gridOf(), input);
    const OX = new Float32Array(n), OZ = new Float32Array(n);
    for (let e = 0; e < n; e++) {
      const p = (e - 1 + n) % n;
      let mx = 0, mz = 0;
      if (open[p] && open[e]) {
        const d = Math.max(1 + NX[p] * NX[e] + NZ[p] * NZ[e], 1e-3);
        mx = (NX[p] + NX[e]) / d;
        mz = (NZ[p] + NZ[e]) / d;
        const ml = Math.hypot(mx, mz);
        if (ml > 2.5) (mx *= 2.5 / ml), (mz *= 2.5 / ml);
      } else if (open[e]) (mx = NX[e]), (mz = NZ[e]);
      else if (open[p]) (mx = NX[p]), (mz = NZ[p]);
      OX[e] = X[e] + mx * CORNICE_OUT;
      OZ[e] = Z[e] + mz * CORNICE_OUT;
    }
    const c = { X, Z, NX, NZ, OX, OZ, open, count: open.filter(Boolean).length };
    cornices.set(i, c);
    return c;
  };
  const r9 = isR9();
  // bucket by tile
  const buckets = new Map<string, number[]>();
  buildings.forEach((b, i) => {
    const key = `${opts.split?.(input[src[i]]) ? "split:" : ""}${Math.floor(b.cx / tile)},${Math.floor(b.cz / tile)}`;
    let arr = buckets.get(key);
    if (!arr) buckets.set(key, (arr = []));
    arr.push(i);
  });

  const chunks: Chunk[] = [];
  for (const [key, ids] of buckets) {
    // count
    let nv = 0;
    let ni = 0;
    const tris: number[][] = [];
    for (const i of ids) {
      const n = buildings[i].ring.length / 2;
      const contour = [];
      for (let k = 0; k < n; k++) contour.push(new Vector2(buildings[i].ring[k * 2], buildings[i].ring[k * 2 + 1]));
      let t: number[][] = [];
      try {
        t = ShapeUtils.triangulateShape(contour, []);
      } catch {
        t = [];
      }
      tris.push(t.flat());
      const par = !opts.lite && parapetOf(buildings[i], pid[i]) > 0 ? 1 : 0;
      const cor = corniceRing(i)?.count ?? 0; // exposed edges carrying a cornice: 3 quads each
      // gable: 4 pitched quads (both windings) + 2 end triangles; hip: 4 quads + 4 hip-end triangles; chimney: a box
      nv += n * 4 * (1 + 2 * par) + cor * 12 + n + (buildings[i].gable ? 22 : 0) + (buildings[i].gable && buildings[i].chimney ? 20 : 0);
      ni += n * 6 * (1 + 2 * par) + cor * 18 + t.length * 3 + (buildings[i].gable ? 36 : 0) + (buildings[i].gable && buildings[i].chimney ? 60 : 0);
    }
    const pos = new Float32Array(nv * 3);
    const nor = new Float32Array(nv * 3);
    const col = new Float32Array(nv * 3);
    const bld = new Float32Array(nv * 4);
    const fac = new Float32Array(nv * 3);
    const tan = new Float32Array(nv * 2);
    const idx = nv > 65535 ? new Uint32Array(ni) : new Uint16Array(ni);
    let v = 0;
    let w = 0;

    ids.forEach((i, j) => {
      const b = buildings[i];
      const r = b.ring;
      const n = r.length / 2;
      // signed area → winding so that outward normal = (dz, -dx)
      let A = 0;
      for (let k = 0; k < n; k++) {
        const k2 = (k + 1) % n;
        A += r[k * 2] * r[k2 * 2 + 1] - r[k2 * 2] * r[k * 2 + 1];
      }
      const flip = A < 0;
      const seed = b.seed ?? hash(src[i] ?? pid[i]);
      const mat = b.kind === undefined ? materialClass(b.flags) : MAT.unknown;
      // tagged material wins (no glass over real brick/stone); else tall towers are mostly curtain wall
      const glass = mat === MAT.glass || (mat === MAT.unknown && b.heightM >= 110 && seed > 0.25);
      let wall = b.color
        ? new Color(b.color)
        : (glass ? GLASS : MASONRY)[Math.floor(hash(pid[i] + 3) * (glass ? GLASS.length : MASONRY.length))];
      // unmeasured (too tall, too small or in shadow in the aerial): neutral light roof, as NYC's are
      const measured = b.kind === undefined && roofRgb ? (measuredRoof(roofRgb, src[i] ?? -1) ?? towerRoof(hash(pid[i] + 9))) : null;
      let roof = measured ?? ROOF[Math.floor(hash(pid[i] + 5) * ROOF.length)];
      const house9 = r9 && b.gable && !b.color && b.kind === undefined && b.h < 1.4;
      if (house9) {
        wall = HOUSE_R9[Math.floor(hash(pid[i] + 13) * HOUSE_R9.length)];
        // the aerial's roof colour is often tree crown or shadow on a house this small: keep a third of it
        roof = SHINGLE_R9[Math.floor(hash(pid[i] + 17) * SHINGLE_R9.length)].clone().lerp(measured ?? roof, 0.33);
      }
      const roofKind = measured ? KIND_MEASURED_ROOF : KIND.roof;
      const p0 = growth[i * 2];
      const p1 = growth[i * 2 + 1];
      const kind = b.kind ?? b.skin ?? wallKind(mat, glass); // skin: opt-in district facade (Boston)
      const base = b.base ?? b.minH;
      const par = opts.lite ? 0 : parapetOf(b, pid[i]);
      const wallTop = b.h + par;

      let tx = 1, tz = 0; // current wall tangent (along the facade), for normal mapping
      const put = (x: number, y: number, z: number, nx: number, ny: number, nz: number, c: Color, u: number, k: number) => {
        tan.set([tx, tz], v * 2);
        pos.set([x, y, z], v * 3);
        nor.set([nx, ny, nz], v * 3);
        col.set([c.r, c.g, c.b], v * 3);
        bld.set([p0, p1, base, wallTop], v * 4);
        fac.set([u, k, seed], v * 3);
        return v++;
      };

      // walls
      let u = 0;
      for (let e = 0; e < n; e++) {
        const a = flip ? (n - e) % n : e;
        const c = flip ? (n - e - 1 + n) % n : (e + 1) % n;
        const ax = r[a * 2], az = r[a * 2 + 1], cx = r[c * 2], cz = r[c * 2 + 1];
        const dx = cx - ax, dz = cz - az;
        const len = Math.hypot(dx, dz) || 1e-6;
        const nx = dz / len, nz = -dx / len;
        tx = dx / len;
        tz = dz / len;
        const ek = b.edgeKind ? b.edgeKind(nx, nz) : kind;
        if (b.topRing || b.topH) {
          // hero part with a tapered / sloped top (landmarkTowers.ts): the wall leans to the top outline
          const TR = b.topRing ?? r;
          const tax = TR[a * 2], taz = TR[a * 2 + 1], tcx = TR[c * 2], tcz = TR[c * 2 + 1];
          const tya = b.topH ? b.topH[a] : wallTop, tyc = b.topH ? b.topH[c] : wallTop;
          // face normal = edge × (average rise), outward
          const ux = (tax - ax + tcx - cx) / 2, uy = (tya + tyc) / 2 - b.minH, uz = (taz - az + tcz - cz) / 2;
          let fx = dz * uy, fy = dx * uz - dz * ux, fz = -dx * uy;
          const fl = Math.hypot(fx, fy, fz) || 1;
          fx /= fl; fy /= fl; fz /= fl;
          if (fx * nx + fz * nz < 0) (fx = -fx), (fy = -fy), (fz = -fz);
          const b0 = put(ax, b.minH, az, fx, fy, fz, wall, u, ek);
          const b1 = put(cx, b.minH, cz, fx, fy, fz, wall, u + len, ek);
          const t1 = put(tcx, tyc, tcz, fx, fy, fz, wall, u + len, ek);
          const t0 = put(tax, tya, taz, fx, fy, fz, wall, u, ek);
          idx.set([b0, t1, b1, b0, t0, t1], w);
          w += 6;
          u += len;
          continue;
        }
        const b0 = put(ax, b.minH, az, nx, 0, nz, wall, u, ek);
        const b1 = put(cx, b.minH, cz, nx, 0, nz, wall, u + len, ek);
        const t1 = put(cx, wallTop, cz, nx, 0, nz, wall, u + len, ek);
        const t0 = put(ax, wallTop, az, nx, 0, nz, wall, u, ek);
        idx.set([b0, t1, b1, b0, t0, t1], w);
        w += 6;
        if (par > 0) {
          // parapet inner face (faces the roof; opposite winding), set back by the wall's thickness:
          // flush with the outer corners it lay in the plane of a neighbour's party wall wherever two
          // footprints share an edge, and z-fought it in a band along every such wall (bugs.md #67)
          const ox = -nx * PARAPET_T, oz = -nz * PARAPET_T;
          const i0 = put(ax + ox, b.h, az + oz, -nx, 0, -nz, wall, u, ek);
          const i1 = put(cx + ox, b.h, cz + oz, -nx, 0, -nz, wall, u + len, ek);
          const i2 = put(cx + ox, wallTop, cz + oz, -nx, 0, -nz, wall, u + len, ek);
          const i3 = put(ax + ox, wallTop, az + oz, -nx, 0, -nz, wall, u, ek);
          idx.set([i0, i1, i2, i0, i2, i3], w);
          w += 6;
          // coping: the top of the parapet wall (closes the gap between the two faces)
          const c0 = put(ax, wallTop, az, 0, 1, 0, wall, u, ek);
          const c1 = put(cx, wallTop, cz, 0, 1, 0, wall, u + len, ek);
          const c2 = put(cx + ox, wallTop, cz + oz, 0, 1, 0, wall, u + len, ek);
          const c3 = put(ax + ox, wallTop, az + oz, 0, 1, 0, wall, u, ek);
          idx.set([c0, c2, c1, c0, c3, c2], w);
          w += 6;
        }
        u += len;
      }
      const cr = corniceRing(i);
      if (cr) {
        const { X, Z, NX, NZ, OX, OZ, open } = cr;
        const y0 = wallTop - CORNICE_H, y1 = wallTop;
        let cu = 0;
        for (let e = 0; e < n; e++) {
          const e2 = (e + 1) % n;
          const nx = NX[e], nz = NZ[e];
          const len = Math.hypot(X[e2] - X[e], Z[e2] - Z[e]);
          if (!open[e]) {
            cu += len;
            continue;
          }
          tx = -nz;
          tz = nx;
          const ek = b.edgeKind ? b.edgeKind(nx, nz) : kind;
          // fascia (outward, the walls' winding)
          const f0 = put(OX[e], y0, OZ[e], nx, 0, nz, wall, cu, ek);
          const f1 = put(OX[e2], y0, OZ[e2], nx, 0, nz, wall, cu + len, ek);
          const f2 = put(OX[e2], y1, OZ[e2], nx, 0, nz, wall, cu + len, ek);
          const f3 = put(OX[e], y1, OZ[e], nx, 0, nz, wall, cu, ek);
          idx.set([f0, f2, f1, f0, f3, f2], w);
          // top (up) and soffit (down): wall line → offset line
          const t0 = put(X[e], y1, Z[e], 0, 1, 0, wall, cu, ek);
          const t1 = put(X[e2], y1, Z[e2], 0, 1, 0, wall, cu + len, ek);
          const t2 = put(OX[e2], y1, OZ[e2], 0, 1, 0, wall, cu + len, ek);
          const t3 = put(OX[e], y1, OZ[e], 0, 1, 0, wall, cu, ek);
          idx.set([t0, t1, t2, t0, t2, t3], w + 6);
          const s0 = put(X[e], y0, Z[e], 0, -1, 0, wall, cu, ek);
          const s1 = put(X[e2], y0, Z[e2], 0, -1, 0, wall, cu + len, ek);
          const s2 = put(OX[e2], y0, OZ[e2], 0, -1, 0, wall, cu + len, ek);
          const s3 = put(OX[e], y0, OZ[e], 0, -1, 0, wall, cu, ek);
          idx.set([s0, s2, s1, s0, s3, s2], w + 12);
          w += 18;
          cu += len;
        }
      }
      if (b.gable) {
        // Gable roof over the footprint's oriented bounding box (long axis = ridge).
        let best = 0, ux = 1, uz = 0;
        for (let e = 0; e < n; e++) {
          const e2 = (e + 1) % n;
          const dx = r[e2 * 2] - r[e * 2], dz = r[e2 * 2 + 1] - r[e * 2 + 1];
          const L = Math.hypot(dx, dz);
          if (L > best) (best = L), (ux = dx / L), (uz = dz / L);
        }
        const vx = -uz, vz = ux;
        let a0 = Infinity, a1 = -Infinity, c0 = Infinity, c1 = -Infinity;
        for (let k = 0; k < n; k++) {
          const px = r[k * 2] - b.cx, pz = r[k * 2 + 1] - b.cz;
          const pa = px * ux + pz * uz, pc = px * vx + pz * vz;
          a0 = Math.min(a0, pa); a1 = Math.max(a1, pa); c0 = Math.min(c0, pc); c1 = Math.max(c1, pc);
        }
        const o = 0.04; // eave overhang
        a0 -= o; a1 += o; c0 -= o; c1 += o;
        // skinned suburban houses: asphalt-shingle pitch (~6/12, 27°) instead of the steeper default
        const ridge = b.h + (b.skin !== undefined ? Math.min(0.3, (c1 - c0) * 0.26) : Math.min(0.42, (c1 - c0) * 0.38));
        const cm = (c0 + c1) / 2;
        const P = (pa: number, pc: number, y: number) => [b.cx + ux * pa + vx * pc, y, b.cz + uz * pa + vz * pc] as const;
        const quad = (p0: readonly number[], p1: readonly number[], p2: readonly number[], p3: readonly number[], nx: number, ny: number, nz: number, k: number) => {
          tx = ux; tz = uz;
          const i0 = put(p0[0], p0[1], p0[2], nx, ny, nz, roof, 0, k);
          const i1 = put(p1[0], p1[1], p1[2], nx, ny, nz, roof, 0, k);
          const i2 = put(p2[0], p2[1], p2[2], nx, ny, nz, roof, 0, k);
          const i3 = put(p3[0], p3[1], p3[2], nx, ny, nz, roof, 0, k);
          idx.set([i0, i1, i2, i0, i2, i3], w);
          w += 6;
        };
        const slope = Math.atan2(ridge - b.h, (c1 - c0) / 2);
        const sn = Math.sin(slope), cs = Math.cos(slope);
        // round 3: a hipped roof slopes on all four sides (the ridge shortened by half the span at each end)
        const hip = b.hip === true ? Math.min((c1 - c0) / 2, (a1 - a0) / 2 - 0.001) : 0;
        // two pitched planes (both windings so either orientation faces out)
        const A = P(a0, c0, b.h), B = P(a1, c0, b.h), C = P(a1 - hip, cm, ridge), D = P(a0 + hip, cm, ridge);
        const E = P(a0, c1, b.h), F = P(a1, c1, b.h);
        // skinned houses (the hometown's siding skin) show their measured shingle colour; elsewhere the
        // procedural roof tones as before
        const pk = measured && b.skin !== undefined ? KIND_MEASURED_ROOF : KIND.roof;
        quad(A, D, C, B, -vx * sn, cs, -vz * sn, pk);
        quad(A, B, C, D, -vx * sn, cs, -vz * sn, pk);
        quad(E, F, C, D, vx * sn, cs, vz * sn, pk);
        quad(E, D, C, F, vx * sn, cs, vz * sn, pk);
        if (hip) {
          // the hip ends: sloped roof triangles over the end walls (both windings)
          const hs = Math.atan2(ridge - b.h, hip), hsn = Math.sin(hs), hcs = Math.cos(hs);
          for (const [e0, e1, apex, sgn] of [[A, E, D, -1], [B, F, C, 1]] as const) {
            tx = vx; tz = vz;
            const nx = ux * sgn * hsn, nz = uz * sgn * hsn;
            const t0 = put(e0[0], e0[1], e0[2], nx, hcs, nz, roof, 0, pk);
            const t1 = put(e1[0], e1[1], e1[2], nx, hcs, nz, roof, 0, pk);
            const t2 = put(apex[0], apex[1], apex[2], nx, hcs, nz, roof, 0, pk);
            idx.set([t0, t1, t2, t0, t2, t1], w);
            w += 6;
          }
        } else
          // gable-end triangles (wall material), flush with the end walls under the rake overhang: out at
          // the overhang they could land in a neighbour's wall plane 4 cm away and z-fight it (bugs.md #67)
          for (const [pa, sgn] of [[a0 + o, -1], [a1 - o, 1]] as const) {
            tx = vx; tz = vz;
            const t0 = put(...P(pa, c0, b.h), ux * sgn, 0, uz * sgn, wall, 0, kind);
            const t1 = put(...P(pa, c1, b.h), ux * sgn, 0, uz * sgn, wall, 0, kind);
            const t2 = put(...P(pa, cm, ridge), ux * sgn, 0, uz * sgn, wall, 0, kind);
            idx.set([t0, t1, t2, t0, t2, t1], w);
            w += 6;
          }
        if (b.chimney) {
          // round 3: a brick chimney through the roof near one end, 0.9 m square, ~1 m above the ridge
          const ca = a0 + o + (a1 - a0) * (seed > 0.5 ? 0.22 : 0.74), cc = cm + (c1 - c0) * 0.18 * (seed > 0.25 ? 1 : -1);
          const hw = 0.045, top = ridge + 0.09, bot = b.h;
          const brick = CHIMNEY[Math.floor(seed * 7) % CHIMNEY.length];
          const sides: [number, number, number, number, number, number][] = [
            [-hw, -hw, hw, -hw, 0, -1], [hw, -hw, hw, hw, 1, 0], [hw, hw, -hw, hw, 0, 1], [-hw, hw, -hw, -hw, -1, 0],
          ];
          for (const [da0, dc0, da1, dc1, na, nc] of sides) {
            const nx = ux * na + vx * nc, nz = uz * na + vz * nc;
            tx = ux; tz = uz;
            const p0 = P(ca + da0, cc + dc0, bot), p1 = P(ca + da1, cc + dc1, bot), p2 = P(ca + da1, cc + dc1, top), p3 = P(ca + da0, cc + dc0, top);
            const i0 = put(p0[0], p0[1], p0[2], nx, 0, nz, brick, 0, KIND.roof);
            const i1 = put(p1[0], p1[1], p1[2], nx, 0, nz, brick, 0, KIND.roof);
            const i2 = put(p2[0], p2[1], p2[2], nx, 0, nz, brick, 0, KIND.roof);
            const i3 = put(p3[0], p3[1], p3[2], nx, 0, nz, brick, 0, KIND.roof);
            idx.set([i0, i2, i1, i0, i3, i2, i0, i1, i2, i0, i2, i3], w); // both windings (seen from any side)
            w += 12;
          }
          const q = [P(ca - hw, cc - hw, top), P(ca + hw, cc - hw, top), P(ca + hw, cc + hw, top), P(ca - hw, cc + hw, top)];
          const cap = q.map((p) => put(p[0], p[1], p[2], 0, 1, 0, CHIMNEY_CAP, 0, KIND.roof));
          idx.set([cap[0], cap[2], cap[1], cap[0], cap[3], cap[2], cap[0], cap[1], cap[2], cap[0], cap[2], cap[3]], w);
          w += 12;
        }
        return;
      }
      // roof
      const roofBase = v;
      tx = 1;
      tz = 0;
      if (b.topRing || b.topH) {
        // sloped / tapered hero top: one plane-ish cap, normal by Newell's method
        const TR = b.topRing ?? r;
        const ty = (k: number) => (b.topH ? b.topH[k] : b.h);
        let qx = 0, qy = 0, qz = 0;
        for (let k = 0; k < n; k++) {
          const k2 = (k + 1) % n;
          const [x0, y0, z0, x1, y1, z1] = [TR[k * 2], ty(k), TR[k * 2 + 1], TR[k2 * 2], ty(k2), TR[k2 * 2 + 1]];
          qx += (y0 - y1) * (z0 + z1); qy += (z0 - z1) * (x0 + x1); qz += (x0 - x1) * (y0 + y1);
        }
        const ql = Math.hypot(qx, qy, qz) || 1;
        const sg = qy < 0 ? -1 : 1;
        // a sloped top (topH) is the facade carried over the crown (glass caps), a flat tapered top a roof
        const capC = b.topH ? wall : roof, capK = b.topH ? kind : roofKind;
        for (let k = 0; k < n; k++) put(TR[k * 2], ty(k), TR[k * 2 + 1], (sg * qx) / ql, (sg * qy) / ql, (sg * qz) / ql, capC, (TR[k * 2] + TR[k * 2 + 1]) * 0.7, capK);
      } else for (let k = 0; k < n; k++) put(r[k * 2], b.h, r[k * 2 + 1], 0, 1, 0, roof, 0, roofKind);
      const t = tris[j];
      for (let q = 0; q < t.length; q += 3) {
        const [ia, ib, ic] = [t[q], t[q + 1], t[q + 2]];
        // ensure the triangle faces up
        const ax = r[ia * 2], az = r[ia * 2 + 1];
        const bx = r[ib * 2], bz = r[ib * 2 + 1];
        const cx = r[ic * 2], cz = r[ic * 2 + 1];
        const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
        if (ny >= 0) idx.set([roofBase + ia, roofBase + ib, roofBase + ic], w);
        else idx.set([roofBase + ia, roofBase + ic, roofBase + ib], w);
        w += 3;
      }
    });

    const g = new BufferGeometry();
    g.setAttribute("position", new BufferAttribute(pos, 3));
    g.setAttribute("normal", new BufferAttribute(nor, 3));
    g.setAttribute("color", new BufferAttribute(col, 3));
    g.setAttribute("aBld", new BufferAttribute(bld, 4));
    g.setAttribute("aFac", new BufferAttribute(fac, 3));
    g.setAttribute("aTan", new BufferAttribute(tan, 2));
    g.setIndex(new BufferAttribute(idx.subarray(0, w), 1));
    g.computeBoundingSphere();
    chunks.push({ key, geometry: g });
  }
  return chunks;
}
