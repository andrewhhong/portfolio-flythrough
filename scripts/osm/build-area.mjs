// OpenStreetMap -> a locale's AREA file (the pack format src/scene/area/AreaScene.tsx draws): buildings with
// heights, streets and footways at real widths, parks, water and trees, in locale units around the anchor.
// ODbL 1.0: the output is a derived database of OpenStreetMap; the script writes the attribution into the file and
// into public/data/ATTRIBUTION.txt. Raw downloads are cached in .osm-cache/<name>/ (gitignored).
//
//   node scripts/osm/build-area.mjs --name harbor --place "Praça do Comércio, Lisbon" [--radius 700]
//   node scripts/osm/build-area.mjs --name harbor --bbox 38.701,-9.145,38.714,-9.128 [--anchor 38.7075,-9.1364]
//   options: --out public/data (default) --file <name>-area.json --dry-run (stats only, write nothing)
//
// Then in your pack: set the locale's anchor to the printed anchor, and draw it with
//   <AreaScene file="/data/<name>-area.json" />    (docs/open-source/BUILD_A_PLACE.md §4–5)
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { projectLocal } from "../../src/story/project.ts";
import { ODBL, buildingHeight, clipPolygon, clipPolyline, flat, openRing, roadWidth, seaFromCoast, signedArea, stitchRings } from "../../src/scene/area/areaPack.ts";
import { bboxAround, fetchLayers, geocode } from "./overpass.mjs";

const arg = (k, d) => {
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

const L = await fetchLayers(name, bbox, ["buildings", "roads", "parks", "water", "coastline", "trees", "rail"]);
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
    const b = { r: flat(ccw(r)), h: Math.round((hh.h / 10) * 100) / 100 };
    if (hh.minH > 0) b.mh = Math.round((hh.minH / 10) * 100) / 100;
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
for (const chain of coast.open)
  for (const piece of clipPolyline(chain, x0, z0, x1, z1)) {
    const sea = seaFromCoast(piece, x0, z0, x1, z1);
    if (sea && sea.length >= 3 && Math.abs(signedArea(sea)) > 0.5) water.push({ r: flat(ccw(sea)) });
  }
stats.parks = parks.length;
stats.water = water.length;
const trees = [];
for (const n of L.trees) {
  const p = P(n.lat, n.lon);
  if (inBox(p)) trees.push(...flat([p]));
}
stats.trees = trees.length / 2;

const half = [Math.round(((x1 - x0) / 2) * 100) / 100, Math.round(((z1 - z0) / 2) * 100) / 100];
const area = { v: 1, name, anchor, bbox, half, attribution: `Map data ${ODBL}`, stats, buildings, roads, parks, water, trees };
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
const line = `${file}: ${ODBL}. Derived from OpenStreetMap by scripts/osm/build-area.mjs (bbox ${bbox.join(",")}, ${new Date().toISOString().slice(0, 10)}).`;
const prev = await readFile(attrFile, "utf8").catch(() => "");
await writeFile(attrFile, [...prev.split("\n").filter((l) => l && !l.startsWith(`${file}:`)), line].join("\n") + "\n");
console.log(`wrote ${outDir}/${file} (${(json.length / 1024).toFixed(0)} KB) and its line in ${attrFile}`);
