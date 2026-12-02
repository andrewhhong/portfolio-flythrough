// Shared OpenStreetMap fetching for scripts/osm/{fetch-area,build-area}.mjs: Overpass layers (cached per area in
// .osm-cache/<name>/, gitignored) and Nominatim place lookup (cached in .osm-cache/_places.json).
// Requests carry a generic client id only (no personal data). Be polite: small areas, cached, one request at a time.
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";

export const UA = "portfolio-flythrough-osm/0.1";
// OVERPASS_URL=<interpreter url> tries that server first (any public Overpass instance; comma-separate several)
const MIRRORS = [
  ...(process.env.OVERPASS_URL ?? "").split(",").filter(Boolean),
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
  "https://maps.mail.ru/osm/tools/overpass/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
];

/** Overpass QL per layer for bbox "s,w,n,e". `out body geom` keeps multipolygon members (`out tags` drops them). */
export const LAYERS = {
  buildings: (B) => `[out:json][timeout:180];(way["building"](${B});relation["building"]["type"="multipolygon"](${B}););out body geom;`,
  roads: (B) => `[out:json][timeout:120];(way["highway"~"^(motorway|trunk|primary|secondary|tertiary|residential|unclassified|living_street|pedestrian|footway|path|cycleway|service|steps)(_link)?$"](${B}););out body geom;`,
  parks: (B) => `[out:json][timeout:120];(way["leisure"~"^(park|garden|pitch|playground|track)$"](${B});relation["leisure"~"^(park|garden)$"](${B});way["landuse"~"^(grass|meadow|recreation_ground|village_green|forest)$"](${B});relation["landuse"~"^(grass|forest)$"](${B}););out body geom;`,
  // closed water ways + SMALL multipolygons only: a river / estuary relation can be hundreds of thousands of nodes;
  // big water is rebuilt from the coastline instead (areaPack.ts seaFromCoast)
  water: (B) => `[out:json][timeout:120];(way["natural"="water"](${B});relation["natural"="water"](${B})(if:count_members()<150);way["waterway"="riverbank"](${B});relation["waterway"="riverbank"](${B})(if:count_members()<150););out body geom;`,
  coastline: (B) => `[out:json][timeout:60];way["natural"="coastline"](${B});out body geom;`,
  trees: (B) => `[out:json][timeout:60];node["natural"="tree"](${B});out skel;`,
  // ids + names only: the big water relations the water layer skips (build-area warns about them)
  bigwater: (B) => `[out:json][timeout:60];(relation["natural"="water"](${B})(if:count_members()>=150);relation["waterway"="riverbank"](${B})(if:count_members()>=150););out tags;`,
  rail: (B) => `[out:json][timeout:60];way["railway"~"^(rail|light_rail|tram)$"](${B});out body geom;`,
};

async function overpass(q) {
  for (const url of MIRRORS) {
    try {
      const r = await fetch(url, { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", "user-agent": UA }, body: `data=${encodeURIComponent(q)}`, signal: AbortSignal.timeout(240_000) });
      if (r.ok) return await r.text();
      console.warn(`  ${url}: HTTP ${r.status}, trying the next mirror`);
    } catch (e) {
      console.warn(`  ${url}: ${e.message}, trying the next mirror`);
    }
  }
  throw new Error("every Overpass mirror failed (busy?): retry in a few minutes");
}

/** Fetch (or read from cache) the given layers for bbox [s, w, n, e]. Returns { layer: elements[] }. */
export async function fetchLayers(name, bbox, layers = Object.keys(LAYERS), { log = console.log, optional = ["trees", "rail", "bigwater"] } = {}) {
  const B = bbox.join(","), dir = `.osm-cache/${name}`;
  await mkdir(dir, { recursive: true });
  const meta = `${dir}/bbox.json`;
  const prev = await readFile(meta, "utf8").then(JSON.parse, () => null);
  if (prev && prev.join(",") !== B) throw new Error(`.osm-cache/${name} was fetched for another bbox (${prev.join(",")}); delete it or use another name`);
  await writeFile(meta, JSON.stringify(bbox));
  const out = {};
  for (const layer of layers) {
    if (layer.startsWith("relation:")) {
      // one OSM relation by id (a big harbour / bay / lake the water layer's member cap skips)
      const id = +layer.slice(9), file = `${dir}/relation-${id}.json`;
      let text = await readFile(file, "utf8").catch(() => null);
      if (text) log(`relation ${id}: cached (${file})`);
      else (text = await overpass(`[out:json][timeout:180];relation(${id});out body geom;`)), await writeFile(file, text), log(`relation ${id}: fetched -> ${file}`);
      out[layer] = JSON.parse(text).elements ?? [];
      continue;
    }
    if (!LAYERS[layer]) throw new Error(`unknown layer "${layer}" (have: ${Object.keys(LAYERS).join(", ")})`);
    const file = `${dir}/${layer}.json`;
    let text;
    if (await stat(file).then(() => true, () => false)) {
      text = await readFile(file, "utf8");
      log(`${layer}: cached (${file})`);
    } else {
      try {
        text = await overpass(LAYERS[layer](B));
      } catch (e) {
        if (!optional.includes(layer)) throw e;
        log(`${layer}: skipped (${e.message}); re-run later to add it`);
        out[layer] = [];
        continue;
      }
      await writeFile(file, text);
      log(`${layer}: fetched -> ${file}`);
    }
    out[layer] = JSON.parse(text).elements ?? [];
  }
  return out;
}

/** Place name -> { lat, lng, label } via Nominatim (usage policy: identify the client, cache, <= 1 request / s). */
export async function geocode(place) {
  await mkdir(".osm-cache", { recursive: true });
  const file = ".osm-cache/_places.json";
  const cache = await readFile(file, "utf8").then(JSON.parse, () => ({}));
  if (cache[place]) return cache[place];
  const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(place)}`;
  const r = await fetch(url, { headers: { "user-agent": UA, accept: "application/json" } });
  if (!r.ok) throw new Error(`Nominatim HTTP ${r.status}`);
  const [hit] = await r.json();
  if (!hit) throw new Error(`no place found for "${place}"`);
  const res = { lat: +hit.lat, lng: +hit.lon, label: hit.display_name };
  cache[place] = res;
  await writeFile(file, JSON.stringify(cache, null, 1));
  return res;
}

/** A square bbox [s, w, n, e] of `radius` metres around a point. */
export function bboxAround(lat, lng, radius) {
  const dLat = radius / 110_574, dLng = radius / (111_320 * Math.cos((lat * Math.PI) / 180));
  const r6 = (v) => Math.round(v * 1e6) / 1e6;
  return [r6(lat - dLat), r6(lng - dLng), r6(lat + dLat), r6(lng + dLng)];
}
