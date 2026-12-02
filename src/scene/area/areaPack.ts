/**
 * Pure helpers that turn OpenStreetMap elements into a locale's "area" data (the pack format AreaScene draws).
 * Import-free on purpose: scripts/osm/build-area.mjs imports this file directly under Node (type stripping),
 * and the unit tests import it too (area.test.ts).
 *
 * Coordinates: locale units (1 = 10 m) around the locale anchor, +x east, -z north (story/project.ts).
 */

export type XZ = [number, number];
export type Ring = XZ[];

/** The area file format (public/data/<name>-area.json). Rings are flat [x0, z0, x1, z1, ...], not closed. */
export type AreaData = {
  v: 1;
  name: string;
  /** The locale anchor (lat, lng) the coordinates are relative to; must equal the pack's locale anchor. */
  anchor: [number, number];
  /** Fetched bbox [south, west, north, east] and its half-extent in units. */
  bbox: [number, number, number, number];
  half: [number, number];
  attribution: string;
  /** Height sources: tagged height, levels, or a per-type default (the accuracy audit's B vs C). */
  stats: { buildings: number; heightTagged: number; heightFromLevels: number; heightDefault: number; roads: number; parks: number; water: number; trees: number };
  /**
   * h = top height, mh = base height (building parts / overhangs; usually 0), both in units. Optional: k = OSM
   * building type, m = facade material class (MAT in scene/city/massingData.ts: 1 glass, 2 brick, 3 stone,
   * 4 concrete, 5 metal), rc = tagged roof colour (#rrggbb), g = pitched (gabled) roof.
   */
  buildings: { r: number[]; h: number; mh?: number; k?: string; m?: number; rc?: string; g?: 1 }[];
  /** p = polyline, w = width (units), k = kind (road | foot | rail). */
  roads: { p: number[]; w: number; k: "road" | "foot" | "rail" }[];
  parks: { r: number[]; k: string }[];
  water: { r: number[] }[];
  /** Flat [x0, z0, x1, z1, ...]. */
  trees: number[];
  /** Low-detail water around the tile (a box `outerHalf` units across each way): the sea / rivers past the edge. */
  surroundWater?: { r: number[] }[];
  outerHalf?: [number, number];
  /** Elevation (build-area --terrain): n x n heights in units over box [x0, z0, x1, z1], row-major (z rows), >= 0. */
  terrain?: { n: number; box: [number, number, number, number]; h: number[] };
};

/** OSM facade material class (MAT in scene/city/massingData.ts) from `building:material` or the building type. */
export function facadeClass(tags: Record<string, string>, heightM: number): number {
  const m = String(tags["building:material"] || tags["building:facade:material"] || "").toLowerCase();
  if (/glass/.test(m)) return 1;
  if (/brick/.test(m)) return 2;
  if (/stone|sandstone|limestone|granite|marble/.test(m)) return 3;
  if (/concrete|plaster|render|stucco|cement/.test(m)) return 4;
  if (/metal|steel|aluminium|aluminum/.test(m)) return 5;
  const t = tags.building;
  if ((t === "office" || t === "commercial" || t === "hotel") && heightM >= 40) return 1;
  if (/^(church|cathedral|chapel|civic|public|government|university|museum|castle|palace)$/.test(t)) return 3;
  if (/^(industrial|warehouse|hangar)$/.test(t)) return 5;
  return 0; // untagged: the city shader picks a per-building family
}

/** A tagged colour ("red", "#a0522d", "terracotta") -> #rrggbb, or undefined. */
const NAMED: Record<string, string> = { red: "#a4483a", brown: "#7b5a45", grey: "#7a7774", gray: "#7a7774", black: "#3a3a3a", white: "#d9d6cf", green: "#5f7556", blue: "#56677a", orange: "#b5643f", terracotta: "#b0603f", darkgrey: "#5a5856", lightgrey: "#a9a6a0", beige: "#c9b79a", silver: "#a7a9ab" };
export function colourHex(v: string | undefined): string | undefined {
  if (!v) return undefined;
  const s = v.trim().toLowerCase();
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return `#${s[1]}${s[1]}${s[2]}${s[2]}${s[3]}${s[3]}`;
  return NAMED[s.replace(/[\s_-]/g, "")];
}

export const ODBL = "© OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright)";

/** Signed area (shoelace; > 0 = counter-clockwise in x / -z, i.e. as seen from above with north up). */
export function signedArea(r: Ring): number {
  let a = 0;
  for (let i = 0; i < r.length; i++) {
    const [x0, z0] = r[i], [x1, z1] = r[(i + 1) % r.length];
    a += x0 * z1 - x1 * z0;
  }
  return -a / 2;
}

/** Drop the closing duplicate point and consecutive duplicates. */
export function openRing(r: Ring): Ring {
  const out: Ring = [];
  for (const p of r) if (!out.length || out[out.length - 1][0] !== p[0] || out[out.length - 1][1] !== p[1]) out.push(p);
  if (out.length > 1 && out[0][0] === out[out.length - 1][0] && out[0][1] === out[out.length - 1][1]) out.pop();
  return out;
}

/**
 * Join open way segments (a multipolygon relation's members) into closed rings by matching end points.
 * Segments that never close are returned in `open` (usually members cut off by the query, or broken data).
 */
export function stitchRings(segments: Ring[]): { rings: Ring[]; open: Ring[] } {
  const key = (p: XZ) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;
  const pool = segments.filter((s) => s.length >= 2).map((s) => s.slice());
  const rings: Ring[] = [], open: Ring[] = [];
  while (pool.length) {
    let cur = pool.shift()!;
    for (let guard = 0; guard < 10000 && key(cur[0]) !== key(cur[cur.length - 1]); guard++) {
      const end = key(cur[cur.length - 1]);
      const i = pool.findIndex((s) => key(s[0]) === end || key(s[s.length - 1]) === end);
      if (i < 0) break;
      const s = pool.splice(i, 1)[0];
      cur = cur.concat((key(s[0]) === end ? s : s.slice().reverse()).slice(1));
    }
    if (key(cur[0]) === key(cur[cur.length - 1]) && cur.length >= 4) rings.push(openRing(cur));
    else open.push(cur);
  }
  return { rings, open };
}

/** Sutherland–Hodgman: clip a polygon to the axis-aligned box [x0, x1] x [z0, z1]. */
export function clipPolygon(r: Ring, x0: number, z0: number, x1: number, z1: number): Ring {
  const edges: [(p: XZ) => boolean, (a: XZ, b: XZ) => XZ][] = [
    [(p) => p[0] >= x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => p[0] <= x1, (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] >= z0, (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]],
    [(p) => p[1] <= z1, (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]],
  ];
  let out = r;
  for (const [inside, cut] of edges) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[(i + src.length - 1) % src.length], b = src[i];
      if (inside(b)) {
        if (!inside(a)) out.push(cut(a, b));
        out.push(b);
      } else if (inside(a)) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return openRing(out);
}

/**
 * Water polygon from a coastline piece that crosses the box (OSM coastlines keep land on the LEFT, water on the
 * RIGHT, as walked on a north-up map). The piece (already clipped, both ends on the box edge) is closed by walking
 * the box boundary CLOCKWISE (as seen from above, north up) from its end back to its start. Null if an end is
 * not on the boundary (the piece doesn't cross the box).
 */
export function seaFromCoast(piece: XZ[], x0: number, z0: number, x1: number, z1: number): Ring | null {
  const w = x1 - x0, h = z1 - z0, eps = 1e-6 * Math.max(w, h);
  // perimeter parameter, clockwise from the north-west corner: north edge 0..1, east 1..2, south 2..3, west 3..4
  const per = ([x, z]: XZ): number | null =>
    Math.abs(z - z0) < eps ? (x - x0) / w : Math.abs(x - x1) < eps ? 1 + (z - z0) / h : Math.abs(z - z1) < eps ? 2 + (x1 - x) / w : Math.abs(x - x0) < eps ? 3 + (z1 - z) / h : null;
  const a = per(piece[0]), b = per(piece[piece.length - 1]);
  if (a == null || b == null || piece.length < 2) return null;
  const corners: XZ[] = [[x1, z0], [x1, z1], [x0, z1], [x0, z0]]; // at perimeter 1, 2, 3, 4 (= 0)
  const ring: Ring = piece.slice();
  const end = b <= a ? a : a + 4; // walk forward from b to a (mod 4)
  for (let k = Math.floor(b) + 1; k <= Math.floor(end - 1e-9); k++) ring.push(corners[(k - 1) % 4]);
  return openRing(ring);
}

/**
 * Sea polygons from ALL coastline pieces crossing the box (OSM: land left, water right). Each piece's end is joined,
 * clockwise along the box edge, to the next piece's start, until the ring closes, so an estuary with coastline on both
 * banks becomes one water body (seaFromCoast closes each piece alone, which only works for one piece).
 * Pieces that don't touch the edge (closed islands) are ignored.
 */
export function seaFromCoasts(pieces: XZ[][], x0: number, z0: number, x1: number, z1: number): Ring[] {
  const w = x1 - x0, h = z1 - z0, eps = 1e-6 * Math.max(w, h);
  const per = ([x, z]: XZ): number | null =>
    Math.abs(z - z0) < eps ? (x - x0) / w : Math.abs(x - x1) < eps ? 1 + (z - z0) / h : Math.abs(z - z1) < eps ? 2 + (x1 - x) / w : Math.abs(x - x0) < eps ? 3 + (z1 - z) / h : null;
  const corners: XZ[] = [[x1, z0], [x1, z1], [x0, z1], [x0, z0]];
  // join pieces end -> start that meet inside the box (OSM coastline is split into many ways; a stitcher can leave
  // chains broken around tiny closed loops), dropping closed loops (islets drawn as ground)
  const near = (p: XZ, q: XZ) => Math.abs(p[0] - q[0]) < eps * 10 && Math.abs(p[1] - q[1]) < eps * 10;
  let list = pieces.filter((p) => p.length >= 2 && !near(p[0], p[p.length - 1]));
  for (let joined = true; joined; ) {
    joined = false;
    for (let i = 0; i < list.length && !joined; i++) {
      if (per(list[i][list[i].length - 1]) != null) continue;
      const j = list.findIndex((q, k) => k !== i && near(q[0], list[i][list[i].length - 1]));
      if (j >= 0) {
        list[i] = [...list[i], ...list[j].slice(1)];
        list = list.filter((_, k) => k !== j);
        joined = true;
      }
    }
  }
  const ps = list.map((p) => ({ p, a: per(p[0]), b: per(p[p.length - 1]) })).filter((q) => q.a != null && q.b != null) as { p: XZ[]; a: number; b: number }[];
  const used = new Set<number>(), rings: Ring[] = [];
  for (let s = 0; s < ps.length; s++) {
    if (used.has(s)) continue;
    const ring: XZ[] = [];
    let i = s;
    for (let guard = 0; guard <= ps.length; guard++) {
      used.add(i);
      ring.push(...ps[i].p);
      const b = ps[i].b;
      // the next start clockwise from b (forward distance mod 4; the starting piece closes the ring)
      let best = -1, bd = Infinity;
      for (let j = 0; j < ps.length; j++) {
        if (used.has(j) && j !== s) continue;
        const d = (((ps[j].a - b) % 4) + 4) % 4;
        if (d < bd) (bd = d), (best = j);
      }
      if (best < 0) break;
      const end = b + bd;
      for (let k = Math.floor(b) + 1; k <= Math.floor(end - 1e-9); k++) ring.push(corners[(k - 1) % 4]);
      if (best === s) break;
      i = best;
    }
    const r = openRing(ring);
    if (r.length >= 3) rings.push(r);
  }
  return rings;
}

/** Liang–Barsky: clip a polyline to the box; returns the pieces that lie inside (each >= 2 points). */
export function clipPolyline(pts: XZ[], x0: number, z0: number, x1: number, z1: number): XZ[][] {
  const pieces: XZ[][] = [];
  let cur: XZ[] = [];
  const flush = () => (cur.length >= 2 && pieces.push(cur), (cur = []));
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i];
    const dx = bx - ax, dz = bz - az;
    let t0 = 0, t1 = 1, ok = true;
    for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dz, az - z0], [dz, z1 - az]] as const) {
      if (p === 0) {
        if (q < 0) ok = false;
      } else {
        const t = q / p;
        if (p < 0) t0 = Math.max(t0, t);
        else t1 = Math.min(t1, t);
      }
    }
    if (!ok || t0 > t1) {
      flush();
      continue;
    }
    const a: XZ = [ax + t0 * dx, az + t0 * dz], b: XZ = [ax + t1 * dx, az + t1 * dz];
    if (t0 > 0 || !cur.length) {
      flush();
      cur.push(a);
    }
    cur.push(b);
    if (t1 < 1) flush();
  }
  flush();
  return pieces;
}

/** Parse an OSM length ("12", "12 m", "12.5m", "40'") to metres; null if unreadable. */
export function metres(v: string | undefined): number | null {
  if (!v) return null;
  const m = /^\s*([\d.]+)\s*(m|meters?|metres?|ft|'|)?\s*$/i.exec(v.replace(",", "."));
  if (!m) return null;
  const n = parseFloat(m[1]);
  if (!Number.isFinite(n)) return null;
  return /ft|'/i.test(m[2] ?? "") ? n * 0.3048 : n;
}

/** Default heights (m) by building type when OSM has neither height nor levels. */
const DEFAULT_H: Record<string, number> = {
  house: 7, detached: 7, semidetached_house: 7, terrace: 9, bungalow: 4, residential: 10, apartments: 15, hut: 3, shed: 3, garage: 3, garages: 3,
  roof: 4, carport: 3, kiosk: 3, service: 4, commercial: 12, retail: 8, office: 20, industrial: 9, warehouse: 9, school: 10, university: 14,
  hospital: 18, church: 16, cathedral: 28, chapel: 8, civic: 12, public: 12, train_station: 12, hotel: 18, yes: 10,
};
export const LEVEL_M = 3.2;

/** Building height (m) from its tags, and where it came from. */
export function buildingHeight(tags: Record<string, string>): { h: number; minH: number; src: "tag" | "levels" | "default" } {
  const minH = metres(tags.min_height) ?? (tags["building:min_level"] ? parseFloat(tags["building:min_level"]) * LEVEL_M : 0);
  const h = metres(tags.height);
  if (h && h > 0) return { h, minH: minH || 0, src: "tag" };
  const lv = parseFloat(tags["building:levels"] ?? "");
  const roof = parseFloat(tags["roof:levels"] ?? "") || 0;
  if (Number.isFinite(lv) && lv > 0) return { h: (lv + roof * 0.5) * LEVEL_M + 1, minH: minH || 0, src: "levels" };
  return { h: DEFAULT_H[tags.building] ?? DEFAULT_H.yes, minH: minH || 0, src: "default" };
}

/** Road width (m) from tags: `width` if tagged, else by highway class (carriageway incl. kerbs). */
export function roadWidth(tags: Record<string, string>): { w: number; k: "road" | "foot" } | null {
  const hw = tags.highway;
  if (!hw) return null;
  const W: Record<string, number> = {
    motorway: 22, trunk: 18, primary: 14, secondary: 12, tertiary: 10, unclassified: 8, residential: 8, living_street: 6, service: 5,
    pedestrian: 6, footway: 2.5, path: 2, cycleway: 2.5, steps: 2.5,
  };
  if (!(hw in W) && !/_link$/.test(hw)) return null;
  const k = /^(pedestrian|footway|path|cycleway|steps)$/.test(hw) ? "foot" : "road";
  const w = metres(tags.width) ?? W[hw] ?? W[hw.replace(/_link$/, "")] ?? 8;
  return { w, k };
}

/** Round to 0.01 unit (10 cm) and flatten a ring / polyline. */
export const flat = (pts: XZ[]): number[] => pts.flatMap(([x, z]) => [Math.round(x * 100) / 100, Math.round(z * 100) / 100]);

/** Height of the area's terrain at (x, z) in units (0 without terrain or outside the grid), bilinear. */
export function terrainAt(t: AreaData["terrain"], x: number, z: number): number {
  if (!t) return 0;
  const [x0, z0, x1, z1] = t.box, n = t.n;
  const fx = ((x - x0) / (x1 - x0)) * (n - 1), fz = ((z - z0) / (z1 - z0)) * (n - 1);
  if (fx < 0 || fz < 0 || fx > n - 1 || fz > n - 1) return 0;
  const i = Math.min(n - 2, Math.floor(fx)), j = Math.min(n - 2, Math.floor(fz)), ax = fx - i, az = fz - j;
  const h = t.h, k = j * n + i;
  return (h[k] * (1 - ax) + h[k + 1] * ax) * (1 - az) + (h[k + n] * (1 - ax) + h[k + n + 1] * ax) * az;
}
