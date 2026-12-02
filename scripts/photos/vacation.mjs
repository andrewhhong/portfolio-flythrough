// Vacation photos → privacy-safe build derivatives + manifest for the clickable trips on the desk globe.
//   node scripts/photos/vacation.mjs <originals-dir> [ne_50m_admin_0_countries.geojson] [--out public/data/my-trips]
// Optional sidecar <originals-dir>/photos.json: { "<file>": { lat, lng, date: "YYYY-MM-DD", country?, credit?, href? } }
// for photos without GPS / date EXIF (stock / CC0 photos, scans) and for photo credits ("Jane Doe, CC0, Wikimedia
// Commons"): credit / href ship in the manifest and show under the photo in the lightbox.
// Reads EXIF (GPS + DateTimeOriginal) from the originals (kept OUT of the repo: refs/ is git-excluded),
// clusters them into trips (date gap + distance), names each trip's country / region from Natural Earth
// 1:50m admin-0 (public domain), and writes:
//   public/data/vacations/<trip>-<n>.webp      720 px long edge (card / lightbox)
//   public/data/vacations/<trip>-<n>-t.webp    200 px long edge (thumb)
//   public/data/vacations.json            trips: id, label {country, years}, stops (coords rounded to 0.05°),
//                                         photos, and the region outline (for the lit-up area on the globe)
// Every derivative is re-encoded from decoded pixels (orientation applied): NO EXIF / GPS / XMP / IPTC / ICC
// is written (sharp drops all metadata unless asked to keep it); the script re-reads each output and fails
// if any metadata block survived. File names carry no original names. Coordinates in the manifest are
// rounded to 0.05° (~5 km): no exact hotel / home positions ship.
import { readFile, readdir, writeFile, mkdir, rm } from "node:fs/promises";
import sharp from "sharp";

const args = process.argv.slice(2);
const outAt = args.indexOf("--out");
// --out <dir under public/>: where vacations.json + vacations/*.webp go (default public/data); the pack's
// JourneyConfig.trips points at <dir minus "public/">/vacations.json
const OUT = outAt >= 0 ? args.splice(outAt, 2)[1].replace(/\/$/, "") : "public/data";
const WEB = OUT.replace(/^public\/?/, "");
const [srcDir, countriesPath] = args;
if (!srcDir) throw new Error("usage: node scripts/photos/vacation.mjs <originals-dir> [countries.geojson]");

// ---------- EXIF (minimal TIFF reader: DateTimeOriginal + GPS) ----------
function readExif(buf) {
  if (!buf) return {};
  let o = buf.indexOf("Exif\0\0") === 0 ? 6 : 0;
  const le = buf.toString("ascii", o, o + 2) === "II";
  const u16 = (p) => (le ? buf.readUInt16LE(o + p) : buf.readUInt16BE(o + p));
  const u32 = (p) => (le ? buf.readUInt32LE(o + p) : buf.readUInt32BE(o + p));
  const ifd = (p) => {
    const n = u16(p), tags = {};
    for (let i = 0; i < n; i++) {
      const e = p + 2 + i * 12, tag = u16(e), type = u16(e + 2), cnt = u32(e + 4);
      const size = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1, 10: 8 }[type] ?? 1;
      const at = size * cnt > 4 ? u32(e + 8) : e + 8;
      if (type === 2) tags[tag] = buf.toString("ascii", o + at, o + at + cnt).replace(/\0.*$/, "");
      else if (type === 5) tags[tag] = Array.from({ length: cnt }, (_, k) => u32(at + k * 8) / (u32(at + k * 8 + 4) || 1));
      else if (type === 3) tags[tag] = u16(at);
      else if (type === 4) tags[tag] = u32(at);
    }
    return tags;
  };
  const ifd0 = ifd(u32(4));
  const exif = ifd0[0x8769] ? ifd(ifd0[0x8769]) : {};
  const gps = ifd0[0x8825] ? ifd(ifd0[0x8825]) : {};
  const dms = (v) => v && v[0] + v[1] / 60 + v[2] / 3600;
  let lat = dms(gps[2]), lng = dms(gps[4]);
  if (lat != null && gps[1] === "S") lat = -lat;
  if (lng != null && gps[3] === "W") lng = -lng;
  const dt = exif[0x9003] ?? ifd0[0x0132];
  const date = dt ? new Date(dt.replace(/^(\d+):(\d+):(\d+)/, "$1-$2-$3").replace(" ", "T") + "Z") : null;
  return { lat, lng, date };
}

// ---------- geography ----------
const km = (a, b) => {
  const r = Math.PI / 180, dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(h));
};
const countries = JSON.parse(
  countriesPath
    ? await readFile(countriesPath, "utf8")
    : await (await fetch("https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_50m_admin_0_countries.geojson", { headers: { "User-Agent": "portfolio-photo-build/0.1" } })).text(),
);
const polysOf = (g) => (g.type === "Polygon" ? [g.coordinates] : g.coordinates);
function inRing(r, x, y) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, yi] = r[i], [xj, yj] = r[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inFeature = (f, x, y) => polysOf(f.geometry).some((p) => inRing(p[0], x, y) && !p.slice(1).some((h) => inRing(h, x, y)));
/** country / region of a point (nearest vertex within 60 km for coastal shots just offshore) */
function countryOf(p) {
  let f = countries.features.find((f) => inFeature(f, p.lng, p.lat));
  if (!f) {
    let best = 60;
    for (const g of countries.features) for (const poly of polysOf(g.geometry)) for (const [x, y] of poly[0]) {
      const d = km(p, { lat: y, lng: x });
      if (d < best) (best = d), (f = g);
    }
  }
  return f;
}
// label names (country / region level only, never a city)
// shorter display names (photos.json "_labels": { "<Natural Earth NAME>": "<label>" } adds more)
let LABEL = { "United States of America": "United States" };
const labelOf = (f) => LABEL[f.properties.NAME] ?? f.properties.NAME;

// ---------- read + cluster ----------
// photos without GPS / date identified by hand: the folder's photos.json (and, if present, scripts/photos/overrides.json)
const readJson = (u) => readFile(u, "utf8").then(JSON.parse, () => ({}));
const OVERRIDES = { ...(await readJson(new URL("./overrides.json", import.meta.url))), ...(await readJson(`${srcDir}/photos.json`)) };
LABEL = { ...LABEL, ...(OVERRIDES._labels ?? {}) };
const files = (await readdir(srcDir)).filter((n) => /\.(jpe?g|png|heic|webp)$/i.test(n)).sort();
const photos = [];
for (const name of files) {
  const path = `${srcDir}/${name}`;
  const meta = await sharp(path).metadata();
  let e = readExif(meta.exif);
  const o = OVERRIDES[name];
  if (o && (e.lat == null || !e.date)) e = { ...e, lat: e.lat ?? o.lat, lng: e.lng ?? o.lng, date: e.date ?? new Date(o.date), countryOverride: o.country };
  if (o?.credit) e = { ...e, credit: String(o.credit).slice(0, 160), href: o.href ? String(o.href).slice(0, 300) : undefined };
  if (e.lat == null || !e.date) {
    console.warn(`skip (no GPS / date): ${name}`);
    continue;
  }
  photos.push({ path, ...e });
}
photos.sort((a, b) => a.date - b.date);
for (const p of photos) p.country = p.countryOverride ?? labelOf(countryOf(p) ?? { properties: { NAME: "?" } });
if (process.env.VERBOSE) for (const p of photos) console.log(p.date.toISOString().slice(0, 16), p.lat.toFixed(1), p.lng.toFixed(1), p.country, p.path.split("/").pop());
// a new trip when the country changes, or > 6 days or > 1,500 km pass between consecutive photos
const trips = [];
for (const p of photos) {
  const t = trips.at(-1), last = t?.photos.at(-1);
  if (!t || t.country !== p.country || p.date - last.date > 6 * 864e5 || km(last, p) > 1500) trips.push({ country: p.country, photos: [p] });
  else t.photos.push(p);
}
// one card per country / region: the globe lights the whole country, so its trips merge into one clickable
// area labelled with every year ("Saint Helena · 2025/2026"); the per-trip clusters are logged above for review
for (const t of trips) console.log(`  trip: ${t.country} ${t.photos[0].date.toISOString().slice(0, 10)} → ${t.photos.at(-1).date.toISOString().slice(0, 10)} (${t.photos.length})`);
for (let i = trips.length - 1; i > 0; i--) {
  const a = trips.findIndex((t, k) => k < i && t.country === trips[i].country);
  if (a >= 0) trips[a].photos.push(...trips.splice(i, 1)[0].photos);
}
const round = (v) => Math.round(v * 20) / 20;
const slug = (s) => s.toLowerCase().normalize("NFD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

// ---------- region outline (lit area) ----------
function simplify(r, tol) {
  if (r.length < 8) return r;
  // closed ring (first = last): split at the vertex farthest from the first
  let far = 0, fd = -1;
  for (let i = 1; i < r.length; i++) { const d = (r[i][0] - r[0][0]) ** 2 + (r[i][1] - r[0][1]) ** 2; if (d > fd) (fd = d), (far = i); }
  const keep = new Uint8Array(r.length);
  keep[0] = keep[far] = keep[r.length - 1] = 1;
  const st = [[0, far], [far, r.length - 1]];
  while (st.length) {
    const [a, b] = st.pop();
    const [ax, ay] = r[a], [bx, by] = r[b], dx = bx - ax, dy = by - ay, L = Math.hypot(dx, dy) || 1;
    let mi = -1, md = tol;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((r[i][0] - ax) * dy - (r[i][1] - ay) * dx) / L;
      if (d > md) (md = d), (mi = i);
    }
    if (mi >= 0) (keep[mi] = 1), st.push([a, mi], [mi, b]);
  }
  return r.filter((_, i) => keep[i]);
}
const regionOf = (country) => {
  const f = countries.features.find((g) => labelOf(g) === country);
  return f ? polysOf(f.geometry).map((p) => simplify(p[0], 0.03).map(([x, y]) => [Math.round(x * 100) / 100, Math.round(y * 100) / 100])).filter((r) => r.length >= 3) : [];
};

// ---------- derivatives ----------
await rm(`${OUT}/vacations`, { recursive: true, force: true });
await mkdir(`${OUT}/vacations`, { recursive: true });
const out = [];
let bytes = 0;
for (const t of trips) {
  t.photos.sort((a, b) => a.date - b.date);
  const years = [...new Set(t.photos.map((p) => p.date.getUTCFullYear()))].sort();
  const id = `${slug(t.country)}-${years.join("-")}`;
  // stops: photos within 25 km of a stop's first photo share it, in visit order
  const stops = [];
  for (const p of t.photos) {
    const s = stops.find((s) => km(s.at, p) < 25);
    if (s) s.n++;
    else stops.push({ at: { lat: p.lat, lng: p.lng }, n: 1 });
  }
  const list = [];
  for (const [k, p] of t.photos.entries()) {
    const base = `${id}-${k + 1}`;
    const img = sharp(p.path).rotate(); // apply EXIF orientation to the pixels; metadata is NOT copied
    const full = await img.clone().resize(720, 720, { fit: "inside", withoutEnlargement: true }).webp({ quality: 78, effort: 6 }).toBuffer({ resolveWithObject: true });
    const thumb = await img.clone().resize(200, 200, { fit: "inside" }).webp({ quality: 68, effort: 6 }).toBuffer();
    for (const b of [full.data, thumb]) {
      const m = await sharp(b).metadata();
      if (m.exif || m.icc || m.xmp || m.iptc) throw new Error(`metadata survived in ${base}`);
    }
    await writeFile(`${OUT}/vacations/${base}.webp`, full.data);
    await writeFile(`${OUT}/vacations/${base}-t.webp`, thumb);
    bytes += full.data.length + thumb.length;
    list.push({ src: `${WEB ? `${WEB}/` : ""}vacations/${base}.webp`, thumb: `${WEB ? `${WEB}/` : ""}vacations/${base}-t.webp`, w: full.info.width, h: full.info.height, ...(p.credit ? { credit: p.credit, ...(p.href ? { href: p.href } : {}) } : {}) });
  }
  const c = stops.reduce((a, s) => ({ lat: a.lat + s.at.lat / stops.length, lng: a.lng + s.at.lng / stops.length }), { lat: 0, lng: 0 });
  out.push({
    id,
    label: { country: t.country, years },
    center: [round(c.lat), round(c.lng)],
    stops: stops.map((s) => [round(s.at.lat), round(s.at.lng)]),
    photos: list,
    region: regionOf(t.country),
  });
  console.log(`${id}: ${t.country} · ${years.join(", ")}  ${t.photos[0].date.toISOString().slice(0, 10)} → ${t.photos.at(-1).date.toISOString().slice(0, 10)}  ${stops.length} stops, ${list.length} photos`);
}
await writeFile(`${OUT}/vacations.json`, JSON.stringify({ trips: out }));
console.log(`${out.length} trips, ${photos.length} photos, ${(bytes / 1024).toFixed(0)} KiB of images, manifest ${(JSON.stringify({ trips: out }).length / 1024).toFixed(1)} KiB`);
