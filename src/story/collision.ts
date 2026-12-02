/**
 * Camera-vs-buildings collision, shared by the build-time gate (collision.test.ts, bugs.md #59) and the
 * runtime drag-to-look clamp (scene/dragLook.ts): each locale's OSM massing (footprint rings + heights,
 * the same data the scenes render). A position is blocked when it is under the ground, inside a
 * building, or within `margin` of a building's walls below its roof.
 */
export type Building = { ring: Float32Array; h: number; x0: number; x1: number; z0: number; z1: number };

/** Parse a `*-massing.bin` (see scripts/osm) into buildings, offset in the locale frame. */
export function parseMassing(data: ArrayBuffer | Uint8Array, off: readonly [number, number] = [0, 0]): Building[] {
  const u8 = data instanceof Uint8Array ? data : new Uint8Array(data);
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const n = dv.getUint32(4, true), out: Building[] = [];
  for (let i = 0, o = 8; i < n; i++) {
    const cx = dv.getFloat32(o, true) + off[0], cz = dv.getFloat32(o + 4, true) + off[1], h = dv.getUint16(o + 8, true) / 100, nv = dv.getUint16(o + 12, true);
    o += 16;
    const ring = new Float32Array(nv * 2);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < nv; k++, o += 4) {
      const x = cx + dv.getInt16(o, true) * 0.05, z = cz + dv.getInt16(o + 2, true) * 0.05;
      ring[k * 2] = x;
      ring[k * 2 + 1] = z;
      x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
    }
    out.push({ ring, h, x0, x1, z0, z1 });
  }
  return out;
}

export function insideRing(x: number, z: number, r: Float32Array): boolean {
  let c = false;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if (r[i + 1] > z !== r[j + 1] > z && x < ((r[j] - r[i]) * (z - r[i + 1])) / (r[j + 1] - r[i + 1]) + r[i]) c = !c;
  return c;
}

export function edgeDistance(x: number, z: number, r: Float32Array): number {
  let d = Infinity;
  for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) {
    const ax = r[j], az = r[j + 1], dx = r[i] - ax, dz = r[i + 1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    d = Math.min(d, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return d;
}

/** Lowest camera height above the (flat, y = 0) locale ground. */
export const GROUND_CLEARANCE = 0.15;

/** Buildings bucketed into a coarse grid, for per-frame queries at runtime. */
export class Collider {
  private cells = new Map<number, Building[]>();
  constructor(readonly buildings: Building[], private cell = 8) {
    for (const b of buildings)
      for (let gx = Math.floor(b.x0 / cell); gx <= Math.floor(b.x1 / cell); gx++)
        for (let gz = Math.floor(b.z0 / cell); gz <= Math.floor(b.z1 / cell); gz++) {
          const k = this.key(gx, gz);
          const l = this.cells.get(k);
          if (l) l.push(b);
          else this.cells.set(k, [b]);
        }
  }
  private key(gx: number, gz: number) {
    return (gx + 32768) * 65536 + (gz + 32768);
  }
  /** The building that contains / grazes (x, y, z), or null. `near` = also test the wall margin. */
  hit(x: number, y: number, z: number, margin: number, near = true): { b: Building; inside: boolean } | null {
    const seen = new Set<Building>();
    for (let gx = Math.floor((x - margin) / this.cell); gx <= Math.floor((x + margin) / this.cell); gx++)
      for (let gz = Math.floor((z - margin) / this.cell); gz <= Math.floor((z + margin) / this.cell); gz++)
        for (const b of this.cells.get(this.key(gx, gz)) ?? []) {
          if (seen.has(b)) continue;
          seen.add(b);
          if (x < b.x0 - margin || x > b.x1 + margin || z < b.z0 - margin || z > b.z1 + margin || y > b.h + margin) continue;
          if (insideRing(x, z, b.ring)) return { b, inside: true };
          if (near && y < b.h && edgeDistance(x, z, b.ring) < margin) return { b, inside: false };
        }
    return null;
  }
  /** Under the ground, inside a building or within `margin` of its walls below the roof. */
  blocked(x: number, y: number, z: number, margin: number): boolean {
    return y < GROUND_CLEARANCE || this.hit(x, y, z, margin) !== null;
  }
}
