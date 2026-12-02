import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeLand } from "./landData";
import { buildLandSdf, sdfAt } from "./landSdf";
import { OCEAN, SHELF, SHELF_H, SHELF_SPREAD, SHELF_W, shelfAmount } from "./arcsSurface";

const buf = readFileSync("public/data/ne-50m-land.bin");
const rings = decodeLand(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const W = 4096, H = 2048, S = 8;
const t0 = performance.now();
const sdf = buildLandSdf(rings, W, H, S);
const ms = performance.now() - t0;

describe("globe land (Natural Earth 1:50m) SDF", () => {
  it("decodes the packed rings", () => {
    expect(rings.length).toBeGreaterThan(1000);
    for (const r of rings) for (let i = 0; i < r.length; i += 2) {
      expect(Math.abs(r[i])).toBeLessThanOrEqual(180);
      expect(Math.abs(r[i + 1])).toBeLessThanOrEqual(90);
    }
  });
  it("builds fast enough for a worker at load (< 3 s here)", () => {
    expect(ms).toBeLessThan(3000);
  });
  const at = (lat: number, lng: number) => sdfAt(sdf, W, H, S, lat, lng);
  it.each([
    ["the hometown", 43.06, -88.1],
    ["the college town, IL", 42.05, -87.69],
    ["Boston", 42.36, -71.06],
    ["Cairo", 30.04, 31.24],
    ["Saint Helena (≈ 50 km², 1:50m)", 32.32, -64.77],
    ["Chukotka (east of the antimeridian cut)", 66.0, -175.0],
    ["inland Antarctica", -80, 0],
  ])("%s is land", (_, lat, lng) => expect(at(lat as number, lng as number)).toBeGreaterThan(-0.6));
  it.each([
    ["Lake Michigan", 43.5, -87.2],
    ["Lake Superior", 47.7, -87.5],
    ["Lake Winnebago", 44.0, -88.42],
    ["Caspian Sea (land hole)", 42.0, 51.0],
    ["mid-Atlantic", 30, -40],
    ["Gulf of Mexico", 25, -90],
  ])("%s is water", (_, lat, lng) => expect(at(lat as number, lng as number)).toBeLessThan(0));
  it("is continuous across the antimeridian (no seam coast in Siberia / Antarctica)", () => {
    expect(at(67.5, 179.95)).toBeGreaterThan(S * 0.9);
    expect(at(67.5, -179.95)).toBeGreaterThan(S * 0.9);
    expect(at(-85, 179.95)).toBeGreaterThan(S * 0.9);
    expect(at(-89.98, 30)).toBeGreaterThan(S * 0.9); // the −90° closing edge isn't coast either
  });
});

// dec2: the continental-shelf tint (arcsSurface.ts): this field's narrow band + the coarse shelf field built from the
// same rings; lighter, more turquoise, near coasts only
describe("globe continental-shelf tint", () => {
  const shelfSdf = buildLandSdf(rings, SHELF_W, SHELF_H, SHELF_SPREAD);
  const at = (lat: number, lng: number) => sdfAt(sdf, W, H, S, lat, lng);
  // the shader's speck test reads the main SDF 6 mips down: a 64 × 64 texel box average
  const area = (lat: number, lng: number) => {
    const x0 = Math.floor((((lng + 180) / 360) * W) / 64) * 64, y0 = Math.floor((((90 - lat) / 180) * H) / 64) * 64;
    let sum = 0;
    for (let dy = 0; dy < 64; dy++) for (let dx = 0; dx < 64; dx++) sum += ((sdf[Math.min(H - 1, y0 + dy) * W + ((x0 + dx) % W)] - 128) * S) / 127;
    return sum / 4096;
  };
  const shelf = (lat: number, lng: number) => shelfAmount(at(lat, lng), sdfAt(shelfSdf, SHELF_W, SHELF_H, SHELF_SPREAD, lat, lng), area(lat, lng));
  const lum = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).reduce((a, v, i) => a + v * [0.299, 0.587, 0.114][i], 0);
  it("shelf colour is lighter and more turquoise than the deep ocean", () => {
    expect(lum(SHELF)).toBeGreaterThan(lum(OCEAN) + 25);
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(SHELF.slice(i, i + 2), 16));
    const [r0, g0] = [1, 3].map((i) => parseInt(OCEAN.slice(i, i + 2), 16));
    expect(g - r).toBeGreaterThan(g0 - r0 + 20); // greener than the navy: turquoise
    expect(b).toBeGreaterThan(r);
  });
  it.each([
    ["off Cape Hatteras", 35.0, -75.3],
    ["the Bahamas banks", 24.5, -77.5],
    ["the southern North Sea", 53.6, 4.0],
    ["off Long Island", 40.5, -73.0],
    ["the Gulf of Maine", 43.0, -69.0],
  ])("%s is shelf", (_, lat, lng) => expect(shelf(lat as number, lng as number)).toBeGreaterThan(0.4));
  it.each([
    ["mid-Atlantic", 30, -40],
    ["central Pacific", 0, -150],
    ["southern Indian Ocean", -35, 80],
    ["the Sargasso Sea (Saint Helena is a speck, ~600 km out)", 28, -60],
  ])("%s is deep ocean (no tint)", (_, lat, lng) => expect(shelf(lat as number, lng as number)).toBe(0));
  it("a lone speck gets no 300 km halo (Saint Helena, 150 km out)", () => expect(shelf(32.3, -63.2)).toBeLessThan(0.15));
  it("land is never tinted", () => {
    expect(shelf(43.06, -88.1)).toBe(0);
    expect(shelf(30.04, 31.24)).toBe(0);
  });
});
