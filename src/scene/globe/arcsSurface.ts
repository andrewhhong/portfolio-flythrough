/**
 * The default ("arcs") globe surface, drawn in the fragment shader (round nov26e #85) instead of a
 * painted 2048 × 1024 canvas: resolution-independent, so it stays sharp from the hold views down
 * to the dive.
 *  - land / lakes / coast from an exact signed distance field of Natural Earth 1:50m (landSdf.ts):
 *    bilinear SDF + screen-space AA → a crisp coast at any magnification;
 *  - round dots on a near-equal-area lattice (each row's dot count ∝ cos(latitude), staggered), so
 *    they stay round and evenly spaced toward the poles instead of squeezing into streaks; a dot is
 *    drawn when its centre is on land (whole dots, GitHub-globe style);
 *  - every feature is filtered analytically: a dot or line smaller than a pixel fades to its average
 *    tone instead of aliasing — no moiré on the limb, no strobing while the ball spins. The scripted
 *    spin / low-altitude softening (Rig: globeMapUniforms.uMapBias, a texture mip bias for the canvas
 *    looks) is honoured as the same "mip bias" on the dot lattice.
 * Same colours / alphas as the old canvas look (sRGB, blended in sRGB like the 2D canvas did).
 */
import { isPrerendering } from "../../prerender";
import { ClampToEdgeWrapping, DataTexture, LinearFilter, LinearMipmapLinearFilter, NoColorSpace, RedFormat, RepeatWrapping, RGBAFormat, UnsignedByteType } from "three";
import { LAND_URL_PATH } from "./landData";
import { globeMapUniforms } from "./globeState";
import { inflate } from "../binData";

export const SDF_W = 4096;
export const SDF_H = 2048;
/** distance range encoded in the R8 SDF, ± texels */
export const SDF_SPREAD = 8;
/** dot lattice row spacing (degrees of latitude) and dot radius (cell units); was ~1.76° squares */
const DOT_DEG = 1.25;
const DOT_R = 0.24;

function sdfTexture(data: Uint8Array, w: number, h: number): DataTexture {
  const t = new DataTexture(data, w, h, RedFormat, UnsignedByteType);
  t.colorSpace = NoColorSpace;
  t.wrapS = RepeatWrapping; // continuous across the antimeridian (bilinear + mips)
  t.wrapT = ClampToEdgeWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 8;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}

/** Stand-in until the SDF is built (open ocean): the material's program is final from the first frame. */
export const placeholderSdf = sdfTexture(new Uint8Array([0]), 1, 1);

/** Vacation-trip mask (trips.ts buildTripMask: R lit trip, G clickable area, B glow), RGBA8, no mips. */
export function tripTexture(data: Uint8Array, w: number, h: number): DataTexture {
  const t = new DataTexture(data, w, h, RGBAFormat, UnsignedByteType);
  t.colorSpace = NoColorSpace;
  t.wrapS = RepeatWrapping;
  t.wrapT = ClampToEdgeWrapping;
  t.magFilter = LinearFilter;
  t.minFilter = LinearFilter;
  t.generateMipmaps = false;
  t.flipY = false;
  t.needsUpdate = true;
  return t;
}
/**
 * Trip uniforms (round nov26e #88): the mask, the hovered / focused trip (1-based, 0 = none) and its
 * eased glow (0-1), and how visible the lit areas are (0-1).
 */
export const tripUniforms = {
  uTrips: { value: tripTexture(new Uint8Array(4), 1, 1) },
  uTripHover: { value: 0 },
  uTripGlow: { value: 0 },
  uTripOn: { value: 1 },
};

/**
 * Spin softening (nov27, the client: "soften the streaks, don't remove them"): 0 at rest and for slow turns,
 * ramping to 1 only at high spin speed (spinSoftness below). The dots then stretch a little along the
 * spin (east-west, capped at ~1.6x) and lose some contrast — they stay readable dots, never stripes.
 */
export const spinUniforms = { uSpinK: { value: 0 } };
/** Scripted spin rate (globeSpinRate, 0-1 of the moment spin's peak): round dots below ~0.3, full softening by 0.8. */
export const SPIN_RATE_RAMP: [number, number] = [0.3, 0.8];
/** Trackball (grab-and-spin) angular speed, rad/s: round dots below 2, full softening by 5 (a flick is capped at 6). */
export const SPIN_OMEGA_RAMP: [number, number] = [2, 5];
const ramp = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
export const spinSoftness = (rate: number, omega: number) => Math.max(ramp(...SPIN_RATE_RAMP, rate), ramp(...SPIN_OMEGA_RAMP, omega));

/**
 * Continental-shelf tint (dec2): shallow water near a coast reads lighter and more turquoise than the deep ocean.
 * Derived from the same Natural Earth 1:50m land (no new data): a second, coarse distance field (SHELF_W × SHELF_H,
 * ±8 texels ≈ ±310 km at the equator) built with the main one, where the main SDF's ±8 texels (~80 km) would be a
 * 1–2 px line at the hold views. Full at the coast, fading out over ~300 km (not round lone specks: SHELF_SPECK); the main SDF's own band keeps narrow
 * bays and straits tinted. Lakes take it too (shallow-looking inland water). Smooth fields only: nothing to alias.
 */
export const OCEAN = "#121a2a";
export const SHELF = "#2b6170";
/** the SHELF mix at the coast (fraction) */
export const SHELF_MAX = 0.5;
export const SHELF_W = 1024;
export const SHELF_H = 512;
export const SHELF_SPREAD = 8;
/** the main SDF's narrow band and the coarse field's wide one (texels of each field, negative = water) */
export const SHELF_BAND: [number, number] = [-7.5, -0.5];
export const SHELF_WIDE: [number, number] = [-7.6, -1.0];
/**
 * The wide band only round land with some extent: the main SDF read 6 mips down (a 64-texel, ~600 km box average
 * of its ±80 km field) stays at open ocean round a lone speck (atolls, Saint Helena), which would otherwise wear a
 * 300 km halo like a spot, but rises near a coast or an archipelago (`swArea` in shelfAmount).
 */
export const SHELF_SPECK: [number, number] = [-7.85, -7.2];
const SHELF_SPECK_BIAS = 6;
const sstep = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
/** The shelf weight (0-1) for a water pixel at main-SDF distance `s` and coarse distance `sw` (texels); 0 on land. Mirrors the shader. */
export const shelfAmount = (s: number, sw: number, swArea = sw) =>
  s >= 0 ? 0 : Math.max(sstep(SHELF_BAND[0], SHELF_BAND[1], s), sstep(SHELF_WIDE[0], SHELF_WIDE[1], sw) * sstep(SHELF_SPECK[0], SHELF_SPECK[1], swArea));

/** Stand-in for the coarse shelf field until built (open ocean: no tint). */
const placeholderShelf = sdfTexture(new Uint8Array([0]), 1, 1);
export const shelfUniforms = { uShelf: { value: placeholderShelf as DataTexture } };

let sdfP: Promise<DataTexture> | null = null;
/**
 * Fetch the 1:50m land and build its SDF (+ the coarse shelf field) in a worker (main-thread fallback); resolves
 * with the SDF texture, and sets shelfUniforms.uShelf.
 */
export function loadLandSdf(): Promise<DataTexture> {
  sdfP ??= new Promise<{ sdf: Uint8Array; shelf: Uint8Array }>((resolve, reject) => {
    const url = new URL(`${import.meta.env.BASE_URL}${LAND_URL_PATH}`, location.href).href;
    const fallback = () =>
      Promise.all([fetch(url).then((r) => r.arrayBuffer()).then(inflate), import("./landData"), import("./landSdf")])
        .then(([buf, d, s]) => {
          const rings = d.decodeLand(buf);
          return { sdf: s.buildLandSdf(rings, SDF_W, SDF_H, SDF_SPREAD), shelf: s.buildLandSdf(rings, SHELF_W, SHELF_H, SHELF_SPREAD) };
        })
        .then(resolve, reject);
    let w: Worker;
    if (isPrerendering()) return void fallback(); // prerendered from About: no workers until the click (src/prerender.ts)
    try {
      w = new Worker(new URL("./landSdf.worker.ts", import.meta.url), { type: "module", name: "globe-land" });
    } catch {
      fallback();
      return;
    }
    w.onmessage = (e: MessageEvent<{ ok: boolean; sdf?: Uint8Array; shelf?: Uint8Array; error?: string }>) => {
      w.terminate();
      if (e.data.ok && e.data.sdf && e.data.shelf) resolve({ sdf: e.data.sdf, shelf: e.data.shelf });
      else fallback();
    };
    w.onerror = (e) => {
      e.preventDefault();
      w.terminate();
      fallback();
    };
    w.postMessage({ url, W: SDF_W, H: SDF_H, spread: SDF_SPREAD, shelf: { W: SHELF_W, H: SHELF_H, spread: SHELF_SPREAD } });
  }).then((d) => {
    shelfUniforms.uShelf.value = sdfTexture(d.shelf, SHELF_W, SHELF_H);
    return sdfTexture(d.sdf, SDF_W, SDF_H);
  });
  return sdfP;
}

const f = (x: number) => x.toFixed(5);
const rgb = (hex: string) => `vec3(${[1, 3, 5].map((i) => f(parseInt(hex.slice(i, i + 2), 16) / 255)).join(", ")})`;

/** onBeforeCompile for the arcs-look ball (MeshStandardMaterial with map = the land SDF). */
export function arcsSurfaceShader(shader: { uniforms: Record<string, unknown>; fragmentShader: string }) {
  shader.uniforms.uMapBias = globeMapUniforms.uMapBias;
  Object.assign(shader.uniforms, tripUniforms, spinUniforms, shelfUniforms);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform float uMapBias;\nuniform sampler2D uTrips;\nuniform float uTripHover, uTripGlow, uTripOn, uSpinK;\nuniform sampler2D uShelf;")
    .replace(
      "#include <map_fragment>",
      /* glsl */ `#ifdef USE_MAP
{
  // north-down equirect coords (the SDF's row 0 is 90°N): u = (lng+180)/360, v = (90-lat)/180
  vec2 uv = vec2(vMapUv.x, 1.0 - vMapUv.y);
  // pixel footprints; u wraps 1 → 0 at the antimeridian, so take the seam-free derivative
  float fu = max(min(fwidth(uv.x), fwidth(fract(uv.x + 0.5))), 1e-7);
  float fv = max(fwidth(uv.y), 1e-7);

  // --- land, lakes, coast (SDF texels at ${SDF_W}, + = land) ---
  float s = (texture2D(map, uv).r * 255.0 - 128.0) * ${f(SDF_SPREAD / 127)};
  float fs = max(fwidth(s), 1e-3);
  float fe = fs * exp2(max(uMapBias - 3.0, 0.0)); // soften only on the deep dive (alt bias)
  float land = smoothstep(-0.5 * fe, 0.5 * fe, s);
  float hw = max(0.45, 0.7 * fs); // coast half-width: ~4 km, never under ~1.4 px
  float coast = 1.0 - smoothstep(hw - 0.5 * fe, hw + 0.5 * fe, abs(s));

  // --- graticule every 15° (0.1° wide, at least ~1.2 px) ---
  float gdx = abs(fract(uv.x * 24.0 + 0.5) - 0.5) / (24.0 * fu);
  float gdy = abs(fract(uv.y * 12.0 + 0.5) - 0.5) / (12.0 * fv);
  float gwx = max(0.6, 0.000292 / fu), gwy = max(0.6, 0.000583 / fv);
  float grat = max(1.0 - smoothstep(gwx - 0.5, gwx + 0.5, gdx),
                   (1.0 - smoothstep(gwy - 0.5, gwy + 0.5, gdy)) * step(0.5, uv.y * 12.0) * step(uv.y * 12.0, 11.5));
  grat *= 1.0 - smoothstep(0.08, 0.25, max(24.0 * fu, 12.0 * fv)); // lines closer than ~4 px: fade

  // --- dot lattice: rows every ${DOT_DEG}°, n ∝ cos(lat) dots per row, odd rows staggered ---
  const float NR = ${f(180 / DOT_DEG)};
  float rf = uv.y * NR;
  float row = floor(rf);
  float n = max(1.0, floor(${f(360 / DOT_DEG)} * cos(radians(90.0 - (row + 0.5) * ${f(DOT_DEG)})) + 0.5));
  float st = mod(row, 2.0) * 0.5;
  float xf = uv.x * n + st;
  float ci = floor(xf);
  float asp = (360.0 / n) * max(cos(radians(90.0 - uv.y * 180.0)), 1e-3) / ${f(DOT_DEG)}; // cell width / height on the ball
  vec2 q = vec2((fract(xf) - 0.5) * asp, fract(rf) - 0.5);
  // pixel footprint in cells, per axis (east-west / north-south): anisotropic like the old texture's
  // 8× anisotropic filtering, so rows foreshortened toward the limb soften only across the rows
  vec2 fc = vec2(fu * n * asp, fv * NR);
  // Rig's mip bias (globeMapUniforms.uMapBias, made for the canvas looks) on a virtual 10-texel cell: only its
  // low-altitude part (> 3: the deep dive) melts the dots, both ways. The spin is handled by uSpinK (nov27):
  // a capped east-west stretch (the dots' footprint grows to at most 0.36 of a cell → ellipses ~1.6x long,
  // never stripes) plus a contrast drop below, instead of nov26e's long motion blur that read as stripes.
  vec2 bias = vec2(max(uMapBias - 3.0, 0.0));
  vec2 filt = max(fc, exp2(max(log2(fc * 10.0) + bias, 0.0)) * 0.1);
  filt.x = max(filt.x, mix(0.0, 0.76, uSpinK) * step(0.001, uSpinK));
  // box-filtered dot ≈ an ellipse of radii max(r, filt/2) (≤ half a cell) carrying the dot's energy; once a
  // filter spans a cell the rows melt into stripes (east-west) and then the flat land tone
  vec2 rad = clamp(0.5 * filt, vec2(${f(DOT_R)}), vec2(0.5));
  float w = 0.5 * max(filt.x / rad.x, filt.y / rad.y);
  float blob = (${f(DOT_R * DOT_R)} / (rad.x * rad.y)) * (1.0 - smoothstep(1.0 - w, 1.0 + w, length(q / rad)));
  float stripe = (${f((Math.PI * DOT_R * DOT_R) / 2)} / rad.y) * (1.0 - smoothstep(rad.y - 0.5 * filt.y, rad.y + 0.5 * filt.y, abs(q.y)));
  vec2 melt = smoothstep(vec2(0.8), vec2(1.6), filt);
  float cov = mix(mix(blob, stripe, melt.x), ${f(Math.PI * DOT_R * DOT_R)}, melt.y);
  // fast spin: pull the dots part-way toward their average tone (less contrast = no strobing), still dots
  cov = mix(cov, ${f(Math.PI * DOT_R * DOT_R)}, 0.5 * uSpinK);
  vec2 cuv = vec2(fract((ci + 0.5 - st) / n), (row + 0.5) / NR);
  float cland = step(0.0, textureLod(map, cuv, 0.0).r * 255.0 - 128.0);
  float dots = cov * mix(cland, land, max(melt.x, melt.y));

  // --- vacation trips (#88): warm, brighter dots inside each trip's country; a soft glow around the
  // hovered / focused one (static: nothing animates but the eased glow, so nothing shimmers) ---
  vec2 tsz = vec2(textureSize(uTrips, 0));
  float tripC = floor(texelFetch(uTrips, ivec2(min(cuv * tsz, tsz - 1.0)), 0).r * 255.0 + 0.5);
  vec4 tf = texelFetch(uTrips, ivec2(min(uv * tsz, tsz - 1.0)), 0);
  float tripF = floor(tf.r * 255.0 + 0.5), areaF = floor(tf.g * 255.0 + 0.5);
  float mm = max(melt.x, melt.y);
  float litDots = uTripOn * mix(step(0.5, tripC), step(0.5, tripF), mm);
  float hovDots = litDots * mix(step(abs(tripC - uTripHover), 0.1), step(abs(tripF - uTripHover), 0.1), mm) * step(0.5, uTripHover);
  float glowB = texture2D(uTrips, uv).b * uTripOn;
  float halo = glowB * step(0.5, uTripHover) * step(abs(areaF - uTripHover), 0.1) * uTripGlow;

  vec3 col = ${rgb(OCEAN)};
  // continental shelf (dec2): lighter, more turquoise shallows near every coast (SHELF_* above)
  float sw = (texture2D(uShelf, uv).r * 255.0 - 128.0) * ${f(SHELF_SPREAD / 127)};
  float swArea = (texture2D(map, uv, ${f(SHELF_SPECK_BIAS)}).r * 255.0 - 128.0) * ${f(SDF_SPREAD / 127)};
  float shelf = max(smoothstep(${f(SHELF_BAND[0])}, ${f(SHELF_BAND[1])}, s),
                    smoothstep(${f(SHELF_WIDE[0])}, ${f(SHELF_WIDE[1])}, sw) * smoothstep(${f(SHELF_SPECK[0])}, ${f(SHELF_SPECK[1])}, swArea));
  col = mix(col, ${rgb(SHELF)}, ${f(SHELF_MAX)} * shelf);
  col = mix(col, ${rgb("#96afd7")}, 0.10 * grat);
  col = mix(col, ${rgb("#1b2638")}, land);
  // a faint warm glow round every trip (so a speck like Saint Helena reads as lit), stronger on hover / focus
  col = mix(col, ${rgb("#f2a64a")}, 0.07 * glowB * step(0.5, areaF) + 0.3 * halo);
  vec3 dotCol = mix(${rgb("#cdbea0")}, mix(${rgb("#f3b35e")}, ${rgb("#ffe0a3")}, hovDots * uTripGlow), litDots);
  col = mix(col, dotCol, (0.75 + 0.2 * litDots) * dots);
  float litF = uTripOn * step(0.5, tripF);
  col = mix(col, mix(${rgb("#e1c8a0")}, ${rgb("#ffcf86")}, litF), (0.35 + 0.3 * litF) * coast);
  col = mix(col / 12.92, pow((col + 0.055) / 1.055, vec3(2.4)), step(0.04045, col)); // sRGB → linear
  diffuseColor.rgb *= col;
}
#endif`,
    );
}
