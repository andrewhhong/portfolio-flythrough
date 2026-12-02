// OpenStreetMap -> a locale's AREA file (the pack format src/scene/area/AreaScene.tsx draws): buildings with
// heights, streets and footways at real widths, parks, water and trees, in locale units around the anchor.
// ODbL 1.0: the output is a derived database of OpenStreetMap; the script writes the attribution into the file and
// into public/data/ATTRIBUTION.txt. Raw downloads are cached in .osm-cache/<name>/ (gitignored).
//
//   node scripts/osm/build-area.mjs --name harbor --place "Praça do Comércio, Lisbon" [--radius 700]
//   node scripts/osm/build-area.mjs --name harbor --bbox 38.701,-9.145,38.714,-9.128 [--anchor 38.7075,-9.1364]
//   options: --out public/data (default) --file <name>-area.json --surround 6 (surround water box, x the tile; 1 = none)
//            --dry-run (stats only, write nothing)
//
// Then in your pack: set the locale's anchor to the printed anchor, and draw it with
//   <AreaScene file="/data/<name>-area.json" />    (docs/open-source/BUILD_A_PLACE.md §4–5)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { projectLocal } from "../../src/story/project.ts";
import { ODBL, buildingHeight, clipPolygon, clipPolyline, colourHex, facadeClass, flat, openRing, roadWidth, seaFromCoast, seaFromCoasts, signedArea, stitchRings } from "../../src/scene/area/areaPack.ts";
import { bboxAround, fetchLayers, geocode } from "./overpass.mjs";
import { TERRAIN_ATTRIBUTION, terrainSampler } from "./terrain.mjs";

const arg = (k, d) => {
  const eq = process.argv.find((a) => a.startsWith(`--${k}=`)); // --bbox=-33.87,151.20,... (southern latitudes)
  if (eq) return eq.slice(k.length + 3);
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const name = arg("name");
const dry = process.argv.includes("--dry-run");
if (!name || (!arg("place") && !arg("bbox"))) {
  console.error('usage: node scripts/osm/build-area.mjs --name <id> (--place "<name>" [--radius m] | --bbox s,w,n,e) [--anchor lat,lng] [--out dir] [--dry-run]');
  process.exit(1);
}
let bbox, anchor;
if (arg("bbox")) {
  bbox = arg("bbox").split(",").map(Number);
  anchor = [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2];
} else {
  const p = await geocode(arg("place"));
  console.log(`place: ${p.label}`);
  anchor = [p.lat, p.lng];
  bbox = bboxAround(p.lat, p.lng, +arg("radius", 700));
}
if (arg("anchor")) anchor = arg("anchor").split(",").map(Number);
anchor = anchor.map((v) => Math.round(v * 1e5) / 1e5);
if (bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) throw new Error("bad --bbox");

// --water-relation <id,id>: big water bodies the water layer skips (relations with >= 150 members: a harbour, a bay,
// a big lake). The script warns when a skipped relation crosses the area; add its id here.
const REL = (arg("water-relation") ?? "").split(",").filter(Boolean).map((id) => `relation:${id}`);
const L = await fetchLayers(name, bbox, ["buildings", "roads", "parks", "water", "coastline", "trees", "rail", "bigwater", ...REL]);
for (const k of REL) L.water.push(...L[k]);
for (const r of L.bigwater ?? [])
  if (!REL.includes(`relation:${r.id}`))
    console.warn(`WARNING: big water relation ${r.id} (${r.tags?.name ?? "unnamed"}) crosses the area and is NOT drawn; if it should be water, re-run with --water-relation ${r.id}`);
const P = (lat, lon) => {
  const v = projectLocal([lat, lon], anchor);
  return [v[0], v[2]];
};
const [x0, z1] = P(bbox[0], bbox[1]), [x1, z0] = P(bbox[2], bbox[3]); // south -> +z, north -> -z
const ptsOf = (geom) => geom.map((g) => P(g.lat, g.lon));
const inBox = ([x, z]) => x >= x0 && x <= x1 && z >= z0 && z <= z1;
const centroid = (r) => r.reduce((a, p) => [a[0] + p[0] / r.length, a[1] + p[1] / r.length], [0, 0]);

/** Element -> outer rings (closed way, or a multipolygon's stitched outer members). Inner rings are ignored. */
function ringsOf(el) {
  if (el.type === "way" && el.geometry) {
    const r = openRing(ptsOf(el.geometry));
    return r.length >= 3 && el.geometry.length >= 4 && el.geometry[0].lat === el.geometry.at(-1).lat && el.geometry[0].lon === el.geometry.at(-1).lon ? [r] : [];
  }
  if (el.type === "relation" && el.members) {
    const { rings } = stitchRings(el.members.filter((m) => m.type === "way" && m.role !== "inner" && m.geometry).map((m) => ptsOf(m.geometry)));
    return rings;
  }
  return [];
}
const ccw = (r) => (signedArea(r) < 0 ? r.slice().reverse() : r);

const stats = { buildings: 0, heightTagged: 0, heightFromLevels: 0, heightDefault: 0, roads: 0, parks: 0, water: 0, trees: 0 };
const buildings = [];
for (const el of L.buildings) {
  if (el.tags?.building === "no") continue;
  const hh = buildingHeight(el.tags ?? {});
  for (const r of ringsOf(el)) {
    if (!inBox(centroid(r)) || Math.abs(signedArea(r)) < 0.04) continue; // outside, or under ~4 m²
    const t = el.tags ?? {};
    const b = { r: flat(ccw(r)), h: Math.round((hh.h / 10) * 100) / 100 };
    if (hh.minH > 0) b.mh = Math.round((hh.minH / 10) * 100) / 100;
    if (t.building && t.building !== "yes") b.k = t.building;
    const m = facadeClass(t, hh.h);
    if (m) b.m = m;
    const rc = colourHex(t["roof:colour"]);
    if (rc) b.rc = rc;
    const pitched = /gabled|hipped|pyramidal|mansard|gambrel|half-hipped/.test(t["roof:shape"] || "") || (/^(house|detached|semidetached_house|bungalow|farm)$/.test(t.building) && hh.h <= 12);
    if (pitched && Math.abs(signedArea(r)) < 60) b.g = 1;
    buildings.push(b);
    stats.buildings++;
    stats[hh.src === "tag" ? "heightTagged" : hh.src === "levels" ? "heightFromLevels" : "heightDefault"]++;
  }
}
const roads = [];
for (const el of L.roads) {
  const rw = roadWidth(el.tags ?? {});
  if (!rw || !el.geometry || el.tags?.area === "yes") continue;
  for (const piece of clipPolyline(ptsOf(el.geometry), x0, z0, x1, z1)) {
    roads.push({ p: flat(piece), w: Math.round((rw.w / 10) * 100) / 100, k: rw.k });
    stats.roads++;
  }
}
for (const el of L.rail) for (const piece of clipPolyline(ptsOf(el.geometry ?? []), x0, z0, x1, z1)) roads.push({ p: flat(piece), w: 0.3, k: "rail" });
const polys = (els, kindOf) => {
  const out = [];
  for (const el of els)
    for (const r of ringsOf(el)) {
      const c = clipPolygon(ccw(r), x0, z0, x1, z1);
      if (c.length >= 3 && Math.abs(signedArea(c)) > 0.5) out.push({ r: flat(c), k: kindOf(el.tags ?? {}) });
    }
  return out;
};
const parks = polys(L.parks, (t) => t.leisure ?? t.landuse ?? "park");
const water = polys(L.water, () => "water").map(({ r }) => ({ r }));
// sea / estuary: coastline pieces crossing the box, closed along its edge (land left, water right)
const coast = stitchRings(L.coastline.filter((w) => w.geometry).map((w) => ptsOf(w.geometry)));
for (const r of coast.rings) {
  const c = clipPolygon(r.length && signedArea(r) > 0 ? r : r.slice().reverse(), x0, z0, x1, z1); // islands (closed coastline)
  void c; // land islands inside the sea: drawn as ground (nothing to add)
}
for (const sea of seaFromCoasts(coast.open.flatMap((c) => clipPolyline(c, x0, z0, x1, z1)), x0, z0, x1, z1))
  if (Math.abs(signedArea(sea)) > 0.5) water.push({ r: flat(ccw(sea)) });
stats.parks = parks.length;
stats.water = water.length;
const trees = [];
for (const n of L.trees) {
  const p = P(n.lat, n.lon);
  if (inBox(p)) trees.push(...flat([p]));
}
stats.trees = trees.length / 2;

// the surround: low-detail water (and sea from the coastline) in a box 3x the tile, so the edge isn't a cliff into nothing
const OUTER = +arg("surround", 6); // 6x: the aerial beat frames ~2.5 tile widths; a smaller box fades out in view and the globe shows through
const cLat = (bbox[0] + bbox[2]) / 2, cLng = (bbox[1] + bbox[3]) / 2, rLat = ((bbox[2] - bbox[0]) / 2) * OUTER, rLng = ((bbox[3] - bbox[1]) / 2) * OUTER;
const bbox2 = [cLat - rLat, cLng - rLng, cLat + rLat, cLng + rLng].map((v) => Math.round(v * 1e6) / 1e6);
const L2 = OUTER > 1 ? await fetchLayers(`${name}-surround`, bbox2, ["water", "coastline", ...REL], { optional: ["water", "coastline"] }) : { water: [], coastline: [] };
for (const k of REL) L2.water.push(...(L2[k] ?? []));
const [X0, Z1] = P(bbox2[0], bbox2[1]), [X1, Z0] = P(bbox2[2], bbox2[3]);
const surroundWater = [];
for (const el of L2.water)
  for (const r of ringsOf(el)) {
    const c = clipPolygon(ccw(r), X0, Z0, X1, Z1);
    if (c.length >= 3 && Math.abs(signedArea(c)) > 4) surroundWater.push({ r: flat(c) });
  }
const coast2 = stitchRings(L2.coastline.filter((w) => w.geometry).map((w) => ptsOf(w.geometry)));
for (const sea of seaFromCoasts(coast2.open.flatMap((c) => clipPolyline(c, X0, Z0, X1, Z1)), X0, Z0, X1, Z1))
  if (Math.abs(signedArea(sea)) > 4) surroundWater.push({ r: flat(ccw(sea)) });
// split big water polygons into grid cells: the scene bends every vertex onto the globe (curve.ts), so a sea
// triangle hundreds of units long sags as a chord under the paving / land skirt and the water shows straight-edged
// holes; cell-sized pieces follow the curve
function splitCells(list, CELL = 40) {
  const out = [];
  for (const { r } of list) {
    const ring = [];
    for (let i = 0; i < r.length; i += 2) ring.push([r[i], r[i + 1]]);
    let bx0 = Infinity, bz0 = Infinity, bx1 = -Infinity, bz1 = -Infinity;
    for (const [x, z] of ring) (bx0 = Math.min(bx0, x)), (bz0 = Math.min(bz0, z)), (bx1 = Math.max(bx1, x)), (bz1 = Math.max(bz1, z));
    if (bx1 - bx0 <= CELL && bz1 - bz0 <= CELL) {
      out.push({ r });
      continue;
    }
    for (let cx = Math.floor(bx0 / CELL) * CELL; cx < bx1; cx += CELL)
      for (let cz = Math.floor(bz0 / CELL) * CELL; cz < bz1; cz += CELL) {
        const c = clipPolygon(ring, cx, cz, cx + CELL, cz + CELL);
        if (c.length >= 3 && Math.abs(signedArea(c)) > 0.05) out.push({ r: flat(ccw(c)) });
      }
  }
  return out;
}
surroundWater.splice(0, Infinity, ...splitCells(surroundWater));
water.splice(0, Infinity, ...splitCells(water));
const half = [Math.round(((x1 - x0) / 2) * 100) / 100, Math.round(((z1 - z0) / 2) * 100) / 100];
const outerHalf = [Math.round(((X1 - X0) / 2) * 100) / 100, Math.round(((Z1 - Z0) / 2) * 100) / 100];
// --terrain [--relief k]: an elevation grid over the tile (AWS Terrain Tiles), in units above the tile's lowest
// point, tapered to 0 over the outer 18 % so the edge meets the flat surround. For hill towns (a castle rock, a
// ridge); waterfront places read fine flat. --relief scales it (1 = true scale).
let terrain;
if (process.argv.includes("--terrain")) {
  const sample = await terrainSampler(name, bbox);
  const N = 97, relief = +arg("relief", 1);
  const [aLat, aLng] = anchor, [px1] = P(aLat, aLng + 0.01), [, pz1] = P(aLat + 0.01, aLng);
  const lngOf = (x) => aLng + (x / px1) * 0.01, latOf = (z) => aLat + (z / pz1) * 0.01; // P is linear
  const raw = [];
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) raw.push(sample(latOf(z0 + ((z1 - z0) * j) / (N - 1)), lngOf(x0 + ((x1 - x0) * i) / (N - 1))) / 10);
  const base = Math.min(...raw), hw = (x1 - x0) / 2, hd = (z1 - z0) / 2;
  const ss = (a, b, v) => { const t = Math.min(1, Math.max(0, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
  const h = raw.map((v, k) => {
    const i = k % N, j = Math.floor(k / N), dx = Math.min(i, N - 1 - i) / (N - 1) * 2 * hw, dz = Math.min(j, N - 1 - j) / (N - 1) * 2 * hd;
    return Math.round((v - base) * relief * ss(0, 0.18 * hw, dx) * ss(0, 0.18 * hd, dz) * 100) / 100;
  });
  terrain = { n: N, box: [x0, z0, x1, z1].map((v) => Math.round(v * 100) / 100), h };
  console.log(`terrain: ${(Math.max(...raw) - base) * 10 | 0} m of relief in the tile (base ${(base * 10) | 0} m), relief x${relief}`);
}
const area = { v: 1, name, anchor, bbox, half, attribution: `Map data ${ODBL}`, stats, buildings, roads, parks, water, trees, surroundWater, outerHalf, ...(terrain ? { terrain } : {}) };
const coastline = L.coastline.length ? ` (incl. sea from ${L.coastline.length} coastline way(s))` : "";
console.log(`anchor ${anchor.join(", ")}  half-extent ${half.join(" x ")} units`);
console.log(`buildings ${stats.buildings} (height: ${stats.heightTagged} tagged, ${stats.heightFromLevels} from levels, ${stats.heightDefault} default)  roads ${stats.roads}  parks ${stats.parks}  water ${stats.water}${coastline}  trees ${stats.trees}`);
if (dry) process.exit(0);
const outDir = arg("out", "public/data"), file = arg("file", `${name}-area.json`);
await mkdir(outDir, { recursive: true });
const json = JSON.stringify(area);
await writeFile(`${outDir}/${file}`, json);
// attribution next to the data (one line per area file, replaced on rebuild)
const attrFile = `${outDir}/ATTRIBUTION.txt`;
const line = `${file}: ${ODBL}. Derived from OpenStreetMap by scripts/osm/build-area.mjs (bbox ${bbox.join(",")}, ${new Date().toISOString().slice(0, 10)}).${terrain ? ` ${TERRAIN_ATTRIBUTION}.` : ""}`;
const prev = await readFile(attrFile, "utf8").catch(() => "");
await writeFile(attrFile, [...prev.split("\n").filter((l) => l && !l.startsWith(`${file}:`)), line].join("\n") + "\n");
console.log(`wrote ${outDir}/${file} (${(json.length / 1024).toFixed(0)} KB) and its line in ${attrFile}`);
