/**
 * Geometry for an OpenStreetMap "area" file (areaPack.ts AreaData): extruded buildings with metre-scaled facade
 * UVs and per-building tones, flat roofs, street / footway ribbons at real widths, park / water polygons, and
 * seeded scatter points for trees, cars and people. Pure three.js (no React), so it is unit-testable.
 */
import { type BufferAttribute, BufferGeometry, Float32BufferAttribute, ShapeUtils, Vector2 } from "three";
import type { AreaData } from "./areaPack";

export type Tones = { walls: string[]; roofs: string[] };

/** Mulberry32 (deterministic layouts: stable captures). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const hex = (h: string): [number, number, number] => {
  const n = parseInt(h.replace("#", ""), 16);
  const lin = (c: number) => Math.pow(c / 255, 2.2); // vertex colours are linear
  return [lin((n >> 16) & 255), lin((n >> 8) & 255), lin(n & 255)];
};

/** Shoelace sum in (x, z): > 0 means the interior is to the LEFT of each edge (counter-clockwise in x / z axes). */
function shoelace(r: number[]) {
  let s = 0;
  for (let i = 0, n = r.length / 2; i < n; i++) {
    const j = (i + 1) % n;
    s += r[2 * i] * r[2 * j + 1] - r[2 * j] * r[2 * i + 1];
  }
  return s;
}

class Builder {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  push(p: number[], n: number[], u: number[], c: [number, number, number]) {
    this.pos.push(...p);
    this.nor.push(...n);
    this.uv.push(...u);
    this.col.push(...c);
  }
  geometry() {
    const g = new BufferGeometry();
    g.setAttribute("position", new Float32BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new Float32BufferAttribute(this.nor, 3));
    g.setAttribute("uv", new Float32BufferAttribute(this.uv, 2));
    g.setAttribute("color", new Float32BufferAttribute(this.col, 3));
    g.computeBoundingSphere();
    return g;
  }
}

/** Walls (outward normals, UV in tiles of `tile` units so windows keep their size) and flat roofs. */
export function buildingGeometry(area: AreaData, tones: Tones, tile = 1.2, seed = 1) {
  const r = rng(seed), walls = new Builder(), roofs = new Builder();
  for (const b of area.buildings) {
    const ring = b.r, n = ring.length / 2;
    if (n < 3) continue;
    const y0 = b.mh ?? 0, y1 = b.h;
    const wc = hex(tones.walls[Math.floor(r() * tones.walls.length)]), rc = hex(tones.roofs[Math.floor(r() * tones.roofs.length)]);
    const out = shoelace(ring) > 0 ? 1 : -1; // interior on the left: outward = right of the edge direction
    let u = 0;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const ax = ring[2 * i], az = ring[2 * i + 1], bx = ring[2 * j], bz = ring[2 * j + 1];
      const len = Math.hypot(bx - ax, bz - az);
      if (len < 1e-4) continue;
      const nx = (out * (bz - az)) / len, nz = (out * -(bx - ax)) / len;
      const u0 = u / tile, u1 = (u + len) / tile, v0 = y0 / tile, v1 = y1 / tile;
      u += len;
      // two triangles, wound counter-clockwise as seen from outside (front faces)
      const A = [ax, y0, az], B = [bx, y0, bz], C = [bx, y1, bz], D = [ax, y1, az];
      const quad = out > 0 ? [A, D, C, A, C, B] : [A, B, C, A, C, D];
      const uvs = out > 0 ? [[u0, v0], [u0, v1], [u1, v1], [u0, v0], [u1, v1], [u1, v0]] : [[u0, v0], [u1, v0], [u1, v1], [u0, v0], [u1, v1], [u0, v1]];
      quad.forEach((p, k) => walls.push(p, [nx, 0, nz], uvs[k], wc));
    }
    const contour = Array.from({ length: n }, (_, i) => new Vector2(ring[2 * i], ring[2 * i + 1]));
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      const P = [contour[i], contour[j], contour[k]];
      // up-facing: the (x, z) winding must be clockwise in x / z axes for a +y normal
      const up = (P[1].y - P[0].y) * (P[2].x - P[0].x) - (P[1].x - P[0].x) * (P[2].y - P[0].y) > 0;
      for (const p of up ? P : [P[0], P[2], P[1]]) roofs.push([p.x, y1, p.y], [0, 1, 0], [0, 0], rc);
    }
  }
  return { walls: walls.geometry(), roofs: roofs.geometry() };
}

/** Flat polygons at height y (parks, water, plazas), up-facing. */
export function polygonGeometry(rings: number[][], y: number) {
  const g = new Builder(), white: [number, number, number] = [1, 1, 1];
  for (const ring of rings) {
    const contour = Array.from({ length: ring.length / 2 }, (_, i) => new Vector2(ring[2 * i], ring[2 * i + 1]));
    if (contour.length < 3) continue;
    for (const [i, j, k] of ShapeUtils.triangulateShape(contour, [])) {
      const P = [contour[i], contour[j], contour[k]];
      const up = (P[1].y - P[0].y) * (P[2].x - P[0].x) - (P[1].x - P[0].x) * (P[2].y - P[0].y) > 0;
      for (const p of up ? P : [P[0], P[2], P[1]]) g.push([p.x, y, p.y], [0, 1, 0], [p.x, p.y], white);
    }
  }
  return g.geometry();
}

/** Ribbons along polylines (mitred joints, capped mitre length), up-facing, at height y. */
export function ribbonGeometry(lines: { p: number[]; w: number }[], y: number) {
  const g = new Builder(), white: [number, number, number] = [1, 1, 1];
  for (const { p, w } of lines) {
    const n = p.length / 2;
    if (n < 2) continue;
    const L: [number, number][] = [], R: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      const pi = [p[2 * i], p[2 * i + 1]];
      const seg = (a: number, b: number) => {
        const dx = p[2 * b] - p[2 * a], dz = p[2 * b + 1] - p[2 * a + 1], l = Math.hypot(dx, dz) || 1;
        return [-dz / l, dx / l];
      };
      const n0 = i > 0 ? seg(i - 1, i) : seg(i, i + 1), n1 = i < n - 1 ? seg(i, i + 1) : n0;
      let mx = n0[0] + n1[0], mz = n0[1] + n1[1];
      const ml = Math.hypot(mx, mz) || 1;
      mx /= ml;
      mz /= ml;
      const k = Math.min(2, 1 / Math.max(0.5, mx * n1[0] + mz * n1[1])) * (w / 2);
      L.push([pi[0] + mx * k, pi[1] + mz * k]);
      R.push([pi[0] - mx * k, pi[1] - mz * k]);
    }
    for (let i = 0; i < n - 1; i++) {
      const tri = [L[i], R[i], R[i + 1], L[i], R[i + 1], L[i + 1]];
      for (let t = 0; t < 6; t += 3) {
        const P = tri.slice(t, t + 3);
        const up = (P[1][1] - P[0][1]) * (P[2][0] - P[0][0]) - (P[1][0] - P[0][0]) * (P[2][1] - P[0][1]) > 0;
        for (const q of up ? P : [P[0], P[2], P[1]]) g.push([q[0], y, q[1]], [0, 1, 0], [q[0], q[1]], white);
      }
    }
  }
  return g.geometry();
}

/** Point-in-ring (flat ring). */
export function inRing(x: number, z: number, r: number[]) {
  let inside = false;
  for (let i = 0, n = r.length / 2, j = n - 1; i < n; j = i++) {
    const xi = r[2 * i], zi = r[2 * i + 1], xj = r[2 * j], zj = r[2 * j + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Seeded life: OSM trees (or a scatter inside parks when the area has none), cars along roads, people on foot paths. */
export function scatter(area: AreaData, seed = 3) {
  const r = rng(seed);
  const trees: [number, number, number][] = [];
  for (let i = 0; i < area.trees.length; i += 2) trees.push([area.trees[i], area.trees[i + 1], 0.8 + r() * 0.4]);
  if (!trees.length)
    for (const p of area.parks) {
      if (!/park|garden|forest|grass|village_green/.test(p.k)) continue;
      let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (let i = 0; i < p.r.length; i += 2) (x0 = Math.min(x0, p.r[i])), (x1 = Math.max(x1, p.r[i])), (z0 = Math.min(z0, p.r[i + 1])), (z1 = Math.max(z1, p.r[i + 1]));
      const want = Math.min(80, Math.round(((x1 - x0) * (z1 - z0)) / 6));
      for (let k = 0, tries = 0; k < want && tries < want * 4; tries++) {
        const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
        if (inRing(x, z, p.r)) (trees.push([x, z, 0.7 + r() * 0.5]), k++);
      }
    }
  const cars: [number, number, number][] = [], people: [number, number][] = [];
  for (const road of area.roads) {
    const p = road.p;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], len = Math.hypot(bx - ax, bz - az);
      const step = road.k === "road" ? 4 : 2.5;
      for (let d = r() * step; d < len; d += step) {
        const t = d / len, x = ax + (bx - ax) * t, z = az + (bz - az) * t, side = r() < 0.5 ? -1 : 1;
        const nx = -(bz - az) / len, nz = (bx - ax) / len;
        if (road.k === "road" && road.w >= 0.7 && r() < 0.35) cars.push([x + nx * side * road.w * 0.25, z + nz * side * road.w * 0.25, Math.atan2(bx - ax, bz - az)]);
        if (road.k === "foot" && r() < 0.5) people.push([x + nx * side * road.w * 0.3, z + nz * side * road.w * 0.3]);
      }
    }
  }
  return { trees, cars, people };
}

export type Mover = { a: [number, number]; b: [number, number]; speed: number; phase: number };
/**
 * Moving life along the area's own lines (GPU-animated by scene/city/propMaterial: aA -> aB at `speed` units/s):
 * cars on carriageways (kept to the right of travel, both directions on wide roads), pedestrians on footways, and
 * standing / sitting figures in parks and squares. Deterministic (seeded).
 */
export function movers(area: AreaData, seed = 5, caps = { cars: 360, walkers: 480, standers: 260 }) {
  const r = rng(seed);
  const cars: (Mover & { color: number })[] = [], walkers: (Mover & { look: number })[] = [], standers: { x: number; z: number; yaw: number; pose: number; look: number }[] = [];
  for (const road of area.roads) {
    const p = road.p;
    for (let i = 0; i + 3 < p.length; i += 2) {
      const ax = p[i], az = p[i + 1], bx = p[i + 2], bz = p[i + 3], len = Math.hypot(bx - ax, bz - az);
      if (len < 1.2) continue;
      const nx = (bz - az) / len, nz = -(bx - ax) / len; // right of travel a -> b
      if (road.k === "road" && road.w >= 0.6) {
        const lanes = road.w >= 1.1 ? [1, -1] : [1];
        for (const dir of lanes)
          for (let k = 0; k < Math.max(1, Math.round(len / 7)); k++) {
            if (r() > 0.55 || cars.length >= caps.cars) continue;
            const off = road.w * 0.24;
            const A: [number, number] = dir > 0 ? [ax + nx * off, az + nz * off] : [bx - nx * off, bz - nz * off];
            const B: [number, number] = dir > 0 ? [bx + nx * off, bz + nz * off] : [ax - nx * off, az - nz * off];
            cars.push({ a: A, b: B, speed: 0.7 + r() * 0.5, phase: r(), color: Math.floor(r() * 1000) });
          }
      } else if (road.k === "foot") {
        for (let k = 0; k < Math.max(1, Math.round(len / 3)); k++) {
          if (r() > 0.6 || walkers.length >= caps.walkers) continue;
          const side = (r() - 0.5) * road.w * 0.6, fwd = r() < 0.5;
          const A: [number, number] = [ax + nx * side, az + nz * side], B: [number, number] = [bx + nx * side, bz + nz * side];
          walkers.push({ a: fwd ? A : B, b: fwd ? B : A, speed: 0.1 + r() * 0.05, phase: r(), look: Math.floor(r() * 1000) });
        }
      }
    }
  }
  for (const pk of area.parks) {
    if (!/park|garden|square|village_green|grass|playground|pedestrian/.test(pk.k)) continue;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let i = 0; i < pk.r.length; i += 2) (x0 = Math.min(x0, pk.r[i])), (x1 = Math.max(x1, pk.r[i])), (z0 = Math.min(z0, pk.r[i + 1])), (z1 = Math.max(z1, pk.r[i + 1]));
    const want = Math.min(30, Math.round(((x1 - x0) * (z1 - z0)) / 10));
    for (let k = 0, t = 0; k < want && t < want * 4 && standers.length < caps.standers; t++) {
      const x = x0 + r() * (x1 - x0), z = z0 + r() * (z1 - z0);
      if (inRing(x, z, pk.r)) (standers.push({ x, z, yaw: r() * Math.PI * 2, pose: Math.floor(r() * 4), look: Math.floor(r() * 1000) }), k++);
    }
  }
  return { cars, walkers, standers };
}

/**
 * Drape a flat (non-indexed or indexed) ground layer over terrain: triangles are split until no edge is longer
 * than `maxEdge` units (every attribute interpolated), then each vertex is lifted by `height(x, z)` and the normals
 * recomputed, so big park polygons and long road segments follow the slope instead of cutting through it.
 */
export function drape(geo: BufferGeometry, height: (x: number, z: number) => number, maxEdge = 1.5): BufferGeometry {
  const g = geo.index ? geo.toNonIndexed() : geo;
  const names = Object.keys(g.attributes);
  const src = names.map((n) => g.getAttribute(n) as BufferAttribute);
  const out: number[][] = names.map(() => []);
  const P = g.getAttribute("position") as BufferAttribute;
  const vert = (i: number) => src.map((a) => Array.from({ length: a.itemSize }, (_, c) => a.array[i * a.itemSize + c]));
  const mid = (a: number[][], b: number[][]) => a.map((v, k) => v.map((x, c) => (x + b[k][c]) / 2));
  const d2 = (a: number[][], b: number[][]) => (a[0][0] - b[0][0]) ** 2 + (a[0][2] - b[0][2]) ** 2;
  const pi = names.indexOf("position");
  const emit = (a: number[][], b: number[][], c: number[][], depth: number) => {
    const ab = d2(a, b), bc = d2(b, c), ca = d2(c, a), m = Math.max(ab, bc, ca);
    if (m > maxEdge * maxEdge && depth < 10) {
      // split the longest edge (keeps triangles well shaped)
      if (m === ab) { const p = mid(a, b); emit(a, p, c, depth + 1); emit(p, b, c, depth + 1); }
      else if (m === bc) { const p = mid(b, c); emit(a, b, p, depth + 1); emit(a, p, c, depth + 1); }
      else { const p = mid(c, a); emit(a, b, p, depth + 1); emit(p, b, c, depth + 1); }
      return;
    }
    for (const v of [a, b, c]) v.forEach((vals, k) => out[k].push(...(k === pi ? [vals[0], vals[1] + height(vals[0], vals[2]), vals[2]] : vals)));
  };
  for (let i = 0; i < P.count; i += 3) emit(vert(i), vert(i + 1), vert(i + 2), 0);
  const r = new BufferGeometry();
  names.forEach((n, k) => r.setAttribute(n, new Float32BufferAttribute(out[k], src[k].itemSize)));
  r.computeVertexNormals();
  r.computeBoundingSphere();
  return r;
}
