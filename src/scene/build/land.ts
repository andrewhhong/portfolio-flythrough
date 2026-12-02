/**
 * Land / ground polygons tessellated on a square grid, so the curved-world patch can
 * bend them (a big flat triangle is a chord that sinks below the finer water plane:
 * buildings appeared to float on water in pull-outs, and the triangles showed as
 * shards on the globe). Each polygon is clipped against grid cells (shared cell edges →
 * no cracks), boundary cells are triangulated, interior cells are plain quads (found
 * by a per-row scanline). Pure — runs in the geometry worker.
 */
import { BufferAttribute, BufferGeometry, Shape, ShapeGeometry, ShapeUtils, Vector2 } from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";

type Ring = [number, number][];

function clipRect(poly: Ring, x0: number, x1: number, z0: number, z1: number): Ring {
  const planes: [(p: [number, number]) => number, (a: [number, number], b: [number, number]) => [number, number]][] = [
    [(p) => p[0] - x0, (a, b) => [x0, a[1] + ((b[1] - a[1]) * (x0 - a[0])) / (b[0] - a[0])]],
    [(p) => x1 - p[0], (a, b) => [x1, a[1] + ((b[1] - a[1]) * (x1 - a[0])) / (b[0] - a[0])]],
    [(p) => p[1] - z0, (a, b) => [a[0] + ((b[0] - a[0]) * (z0 - a[1])) / (b[1] - a[1]), z0]],
    [(p) => z1 - p[1], (a, b) => [a[0] + ((b[0] - a[0]) * (z1 - a[1])) / (b[1] - a[1]), z1]],
  ];
  let out = poly;
  for (const [inside, cut] of planes) {
    const src = out;
    out = [];
    for (let i = 0; i < src.length; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      const ia = inside(a) >= 0, ib = inside(b) >= 0;
      if (ia) out.push(a);
      if (ia !== ib) out.push(cut(a, b));
    }
    if (!out.length) break;
  }
  return out;
}

export function landGeometry(rings: Ring[], cell: number, y = 0): BufferGeometry {
  const pos: number[] = [];
  const quad = (x0: number, x1: number, z0: number, z1: number) =>
    pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0);
  for (const ring of rings) {
    if (ring.length < 3) continue;
    let bx0 = Infinity, bx1 = -Infinity, bz0 = Infinity, bz1 = -Infinity;
    for (const [x, z] of ring) {
      bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x); bz0 = Math.min(bz0, z); bz1 = Math.max(bz1, z);
    }
    const c0 = Math.floor(bx0 / cell), c1 = Math.floor(bx1 / cell), r0 = Math.floor(bz0 / cell), r1 = Math.floor(bz1 / cell);
    const W = c1 - c0 + 1, H = r1 - r0 + 1;
    // 1) mark boundary cells (cells any edge passes through, by sampling along the edge)
    const boundary = new Uint8Array(W * H);
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
      const n = Math.max(1, Math.ceil((Math.hypot(bx - ax, bz - az) / cell) * 3));
      for (let k = 0; k <= n; k++) {
        const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n;
        const c = Math.floor(x / cell) - c0, r = Math.floor(z / cell) - r0;
        for (let dr = -1; dr <= 1; dr++) for (let dc = -1; dc <= 1; dc++) {
          const cc = c + dc, rr = r + dr;
          if (cc >= 0 && cc < W && rr >= 0 && rr < H) boundary[rr * W + cc] = 1;
        }
      }
    }
    // 2) interior cells by scanline at each row's centre
    for (let r = 0; r < H; r++) {
      const zc = (r0 + r + 0.5) * cell;
      // crossings with direction: nonzero winding is robust to the tiny overlaps / spikes an
      // assembled coastline ring has (parity flipped whole runs of cells: streaks of water)
      const xs: [number, number][] = [];
      for (let i = 0; i < ring.length; i++) {
        const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length];
        if (az > zc !== bz > zc) xs.push([ax + ((bx - ax) * (zc - az)) / (bz - az), bz > az ? 1 : -1]);
      }
      xs.sort((a, b) => a[0] - b[0]);
      for (let c = 0; c < W; c++) {
        const x0 = (c0 + c) * cell, x1 = x0 + cell, z0 = (r0 + r) * cell, z1 = z0 + cell;
        if (boundary[r * W + c]) {
          const piece = clipRect(ring, x0, x1, z0, z1);
          if (piece.length < 3) continue;
          const v = piece.map(([x, z]) => new Vector2(x, z));
          if (ShapeUtils.isClockWise(v)) v.reverse();
          for (const [a, b, d] of ShapeUtils.triangulateShape(v, []))
            pos.push(v[a].x, y, v[a].y, v[d].x, y, v[d].y, v[b].x, y, v[b].y);
          continue;
        }
        const xc = x0 + cell / 2;
        let wind = 0;
        for (const [xi, d] of xs) if (xi < xc) wind += d;
        if (wind !== 0) quad(x0, x1, z0, z1);
      }
    }
  }
  const g = new BufferGeometry();
  g.setAttribute("position", new BufferAttribute(new Float32Array(pos), 3));
  const n = new Float32Array(pos.length);
  for (let i = 1; i < n.length; i += 3) n[i] = 1;
  g.setAttribute("normal", new BufferAttribute(n, 3));
  const uv = new Float32Array((pos.length / 3) * 2);
  for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) (uv[j] = pos[i]), (uv[j + 1] = pos[i + 2]);
  g.setAttribute("uv", new BufferAttribute(uv, 2));
  g.computeBoundingSphere();
  return g;
}

/**
 * Flat ground polygons as ONE merged geometry at height `y` (null when there are none): exactly the
 * triangles a `<mesh rotation-x={-π/2} position-y={y}><shapeGeometry args={[shape]} /></mesh>` per ring
 * drew, baked into world space, so a whole layer (parks, piers, ponds) is one draw call instead of one
 * per polygon (round #92: Boston drew ~720 of these a frame). Pure — runs in the geometry worker.
 */
export function flatGeometry(rings: Ring[], y = 0): BufferGeometry | null {
  const parts: BufferGeometry[] = [];
  for (const ring of rings) {
    if (ring.length < 3) continue;
    const s = new Shape();
    ring.forEach(([x, z], i) => (i ? s.lineTo(x, -z) : s.moveTo(x, -z)));
    s.closePath();
    parts.push(new ShapeGeometry(s).rotateX(-Math.PI / 2).translate(0, y, 0));
  }
  const g = parts.length ? mergeGeometries(parts) : null;
  parts.forEach((q) => q.dispose());
  g?.computeBoundingSphere();
  return g;
}
