// Fetch CC0 PBR textures (ambientCG) + HDRIs (Poly Haven) for the photoreal look.
// Usage: node scripts/assets/fetch-cc0.mjs   → public/assets/{tex,hdri}/  (cache: .asset-cache/, gitignored)
// Keeps only the maps we use, resized + re-encoded (JPEG) to stay in budget. All assets CC0.
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const UA = { "User-Agent": "portfolio-asset-fetch/0.1" };
const CACHE = ".asset-cache";
const TEX = "public/assets/tex";
const HDRI = "public/assets/hdri";
[CACHE, TEX, HDRI].forEach((d) => mkdirSync(d, { recursive: true }));

// id → which maps, output size
const MATERIALS = {
  Facade020A: { maps: ["Color", "NormalGL"], size: 1024 }, // prewar brick (day)
  Facade020C: { maps: ["Color"], size: 1024 }, // … lit at night
  Facade018A: { maps: ["Color", "NormalGL"], size: 1024 }, // brick + stone bands
  Facade018C: { maps: ["Color"], size: 1024 },
  Facade019A: { maps: ["Color", "NormalGL"], size: 1024 }, // grey stone
  Facade019C: { maps: ["Color"], size: 1024 },
  Facade001: { maps: ["Color", "NormalGL"], size: 1024 }, // glass curtain wall
  Asphalt031: { maps: ["Color", "NormalGL", "Roughness"], size: 1024 },
  PavingStones138: { maps: ["Color", "NormalGL", "Roughness"], size: 1024 },
  Grass004: { maps: ["Color", "NormalGL"], size: 1024 },
};
const HDRIS = { potsdamer_platz: "1k", venice_sunset: "1k" };

async function download(url, file) {
  if (existsSync(file)) return;
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  writeFileSync(file, Buffer.from(await r.arrayBuffer()));
}

for (const [id, { maps, size }] of Object.entries(MATERIALS)) {
  const zip = join(CACHE, `${id}_1K-JPG.zip`);
  await download(`https://ambientcg.com/get?file=${id}_1K-JPG.zip`, zip);
  const dir = join(CACHE, id);
  mkdirSync(dir, { recursive: true });
  execFileSync("unzip", ["-o", "-q", zip, "-d", dir]);
  for (const m of maps) {
    const src = readdirSync(dir).find((f) => f.endsWith(`_${m}.jpg`) || f.endsWith(`_${m}.png`));
    if (!src) throw new Error(`${id}: no ${m} map`);
    const out = join(TEX, `${id}_${m.replace("GL", "").toLowerCase()}.jpg`);
    execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", join(dir, src), "-vf", `scale=${size}:${size}`, "-q:v", m === "Color" ? "3" : "5", out]);
  }
  console.log(`tex ${id}: ${maps.join(", ")}`);
}
for (const [id, res] of Object.entries(HDRIS)) {
  const out = join(HDRI, `${id}_${res}.hdr`);
  await download(`https://dl.polyhaven.org/file/ph-assets/HDRIs/hdr/${res}/${id}_${res}.hdr`, out);
  console.log(`hdri ${id}`);
}
writeFileSync(
  "public/assets/ATTRIBUTION.txt",
  `CC0 assets (no attribution required; credited anyway):\n` +
    `- Textures from ambientCG (https://ambientcg.com), CC0 1.0: ${Object.keys(MATERIALS).join(", ")}\n` +
    `- HDRIs from Poly Haven (https://polyhaven.com), CC0 1.0: ${Object.keys(HDRIS).join(", ")}\n`,
);
