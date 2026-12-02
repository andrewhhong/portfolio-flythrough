// Fetch raw OpenStreetMap layers for ONE area into a gitignored cache (ODbL 1.0: © OpenStreetMap contributors).
// Most people want scripts/osm/build-area.mjs instead (fetch + pack into the format AreaScene draws).
//
//   node scripts/osm/fetch-area.mjs <name> <south> <west> <north> <east> [layers]
//   node scripts/osm/fetch-area.mjs harbor 38.700 -9.150 38.715 -9.125 buildings,roads
//
// Writes .osm-cache/<name>/<layer>.json (cached: delete a file to refetch). Keep areas small (a few km²).
import { LAYERS, fetchLayers } from "./overpass.mjs";

const [name, ...rest] = process.argv.slice(2);
const bbox = rest.slice(0, 4).map(Number);
if (!name || bbox.length !== 4 || bbox.some((v) => !Number.isFinite(v))) {
  console.error(`usage: node scripts/osm/fetch-area.mjs <name> <south> <west> <north> <east> [${Object.keys(LAYERS).join(",")}]`);
  process.exit(1);
}
const layers = rest[4] ? rest[4].split(",") : Object.keys(LAYERS);
const got = await fetchLayers(name, bbox, layers);
for (const [k, v] of Object.entries(got)) console.log(`  ${k}: ${v.length} elements`);
