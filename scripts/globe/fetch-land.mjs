// Natural Earth 1:50m land + lakes (public domain) → one compact binary of rings for the desk globe
// (round nov26e #85: was 1:110m land at 0.1° + a handful of 1:50m Great Lakes).
//   node scripts/globe/fetch-land.mjs [dir-with-geojson]   (default: fetch from the natural-earth-vector repo)
// Output: public/data/ne-50m-land.bin — every ring (land outer rings, land holes = the Caspian, lake rings and
// the islands inside lakes) to be filled with the EVEN-ODD rule: lakes cut out of the land, islands in lakes
// back in. Coordinates quantised to 0.01° (~1 km, finer than a 4096-px globe texel ≈ 10 km).
// Format (little-endian): "NEL1", uint32 ringCount, then per ring: uint32 pointCount, then zig-zag
// varint deltas of (lng·100, lat·100), starting from (0, 0) for each ring. Decoded by src/scene/globe/landData.ts.
import { readFile, writeFile } from "node:fs/promises";
const dir = process.argv[2];
const SRC = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson";
async function load(name) {
  if (dir) return JSON.parse(await readFile(`${dir}/${name}.geojson`, "utf8"));
  const r = await fetch(`${SRC}/${name}.geojson`, { headers: { "User-Agent": "portfolio-globe-build/0.2" } });
  if (!r.ok) throw new Error(`${name}: fetch failed ${r.status}`);
  return r.json();
}
const Q = 50;
/** ring → quantised [x, y] ints, consecutive duplicates and collinear points dropped (exact, on the grid) */
function quant(ring) {
  const out = [];
  for (const [lng, lat] of ring) {
    const p = [Math.round(lng * Q), Math.round(lat * Q)];
    const l = out[out.length - 1];
    if (l && l[0] === p[0] && l[1] === p[1]) continue;
    const m = out[out.length - 2];
    if (m && (l[0] - m[0]) * (p[1] - m[1]) === (l[1] - m[1]) * (p[0] - m[0])) out[out.length - 1] = p;
    else out.push(p);
  }
  const f = out[0], l = out[out.length - 1];
  if (out.length > 1 && f[0] === l[0] && f[1] === l[1]) out.pop(); // closed implicitly
  return simplify(out, TOL);
}
// Douglas–Peucker on the closed ring, tolerance in grid units (1 = 0.02° ≈ 2 km ≈ a fifth of a 4096-px texel)
const TOL = 1;
function simplify(r, tol) {
  if (r.length < 8) return r;
  let far = 0, fd = -1; // split the ring at its first point and the vertex farthest from it
  for (let i = 1; i < r.length; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > fd) (fd = d), (far = i); }
  const keep = new Uint8Array(r.length);
  keep[0] = keep[far] = 1;
  const stack = [[0, far], [far, r.length]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const A = r[a], B = r[b % r.length];
    const dx = B[0] - A[0], dy = B[1] - A[1], L = Math.hypot(dx, dy) || 1;
    let mi = -1, md = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((r[i][0] - A[0]) * dy - (r[i][1] - A[1]) * dx) / L;
      if (d > md) (md = d), (mi = i);
    }
    if (mi >= 0) (keep[mi] = 1), stack.push([a, mi], [mi, b]);
  }
  return r.filter((_, i) => keep[i]);
}
/** spherical-ish ring area in km² (shoelace on lng·cos(lat), lat) */
function areaKm2(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [x1, y1] = ring[j], [x2, y2] = ring[i];
    const c = Math.cos((((y1 + y2) / 2) * Math.PI) / 180);
    a += (x1 * c * y2 - x2 * c * y1);
  }
  return Math.abs(a / 2) * 111.32 * 111.32;
}
const rings = [];
const polysOf = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
const land = await load("ne_50m_land");
for (const f of land.features) for (const poly of polysOf(f.geometry)) for (const r of poly) rings.push(quant(r));
// lakes: permanent lakes / reservoirs ≥ 250 km² (Lake Winnebago, north-west of the the far city dive, is ~300 km² at 1:50m);
// NE's "Alkaline Lake" class (dry salt pans: Lake Eyre etc.) stays land
const lakes = await load("ne_50m_lakes");
let nl = 0;
for (const f of lakes.features) {
  if (f.properties.featurecla === "Alkaline Lake") continue;
  for (const poly of polysOf(f.geometry)) {
    if (areaKm2(poly[0]) < 250) continue;
    nl++;
    for (const r of poly) rings.push(quant(r));
  }
}
const kept = rings.filter((r) => r.length >= 3);
// encode
const bytes = [];
const u32 = (v) => bytes.push(v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255);
const varint = (v) => {
  let z = v >= 0 ? v * 2 : -v * 2 - 1;
  while (z >= 128) bytes.push((z & 127) | 128), (z = Math.floor(z / 128));
  bytes.push(z);
};
bytes.push(78, 69, 76, 49); // "NEL1"
u32(kept.length);
for (const r of kept) {
  u32(r.length);
  let px = 0, py = 0;
  for (const [x, y] of r) varint(x - px), varint(y - py), (px = x), (py = y);
}
await writeFile("public/data/ne-50m-land.bin", Buffer.from(bytes));
console.log(`${kept.length} rings (${nl} lakes), ${kept.reduce((a, r) => a + r.length, 0)} points, ${bytes.length} bytes`);
