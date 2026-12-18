// Round 7b (B1): 2K colour maps for the street-level ground textures, streamed in after the 1K set (src/scene/pbr.ts
// HI_RES). ambientCG, CC0 1.0 (same materials as fetch-cc0.mjs). → public/assets/tex/hi/<id>_color.ktx2 (ETC1S + mips)
// Usage: node scripts/assets/fetch-cc0-hi.mjs   (cache: .asset-cache/, gitignored; needs ffmpeg + basisu)
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const UA = { "User-Agent": "portfolio-asset-fetch/0.1" };
const CACHE = ".asset-cache";
const OUT = "public/assets/tex/hi";
[CACHE, OUT].forEach((d) => mkdirSync(d, { recursive: true }));
const IDS = ["Asphalt031", "PavingStones138", "Grass004"];

for (const id of IDS) {
  const zip = join(CACHE, `${id}_2K-JPG.zip`);
  if (!existsSync(zip)) {
    const r = await fetch(`https://ambientcg.com/get?file=${id}_2K-JPG.zip`, { headers: UA });
    if (!r.ok) throw new Error(`${id}: ${r.status}`);
    writeFileSync(zip, Buffer.from(await r.arrayBuffer()));
  }
  const dir = join(CACHE, `${id}-2K`);
  mkdirSync(dir, { recursive: true });
  execFileSync("unzip", ["-o", "-q", zip, "-d", dir]);
  const src = readdirSync(dir).find((f) => f.endsWith("_Color.jpg") || f.endsWith("_Color.png"));
  if (!src) throw new Error(`${id}: no colour map`);
  const png = join(CACHE, `${id}-2K.png`);
  execFileSync("ffmpeg", ["-loglevel", "error", "-y", "-i", join(dir, src), "-vf", "scale=2048:2048", "-pix_fmt", "rgb24", png]);
  execFileSync("basisu", ["-ktx2", "-mipmap", "-q", "190", png, "-output_file", join(OUT, `${id}_color.ktx2`)], { stdio: "ignore" });
  console.log(`hi ${id}`);
}
