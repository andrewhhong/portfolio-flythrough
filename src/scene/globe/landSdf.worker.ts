/** Builds the globe's land SDF off the main thread (landSdf.ts; round nov26e #85). */
import { decodeLand } from "./landData";
import { buildLandSdf } from "./landSdf";
import { inflate } from "../binData";

self.onmessage = async (e: MessageEvent<{ url: string; W: number; H: number; spread: number; shelf: { W: number; H: number; spread: number } }>) => {
  const { url, W, H, spread, shelf: sh } = e.data;
  try {
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    const rings = decodeLand(await inflate(await r.arrayBuffer()));
    const sdf = buildLandSdf(rings, W, H, spread);
    // the coarse continental-shelf field (arcsSurface.ts SHELF_*, dec2): same rings, ~1/16 the texels
    const shelf = buildLandSdf(rings, sh.W, sh.H, sh.spread);
    (self as unknown as Worker).postMessage({ ok: true, sdf, shelf }, [sdf.buffer, shelf.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ ok: false, error: String(err) });
  }
};
