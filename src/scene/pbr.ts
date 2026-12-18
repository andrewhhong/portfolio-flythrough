/**
 * CC0 PBR textures (public/assets/tex, see scripts/assets/fetch-cc0.mjs).
 *
 * Textures are SLOTS ({ value }): a 1×1 placeholder until loaded, so materials
 * can be created at import time. Real loads are queued until initTextures(gl)
 * runs inside the Canvas (the fallback / reduced-motion paths never download
 * them). With a renderer, KTX2 (Basis, GPU-compressed, mipmapped —
 * scripts/assets/encode-ktx2.sh) is used where supported; JPEG otherwise.
 */
import {
  DataTexture,
  ImageBitmapLoader,
  LinearSRGBColorSpace,
  MeshStandardMaterial,
  RepeatWrapping,
  SRGBColorSpace,
  Texture,
  TextureLoader,
  type WebGLRenderer,
} from "three";
import { KTX2Loader } from "three/examples/jsm/loaders/KTX2Loader.js";
import { R2, R3, R3_DEFINE, R7, R9 } from "./look";
import { WET_ALPHA, reflectOn } from "./reflectMarks";
import { journey, registerLoad, whenScrollUnlocked } from "../journey";
import { whenIdle } from "./idle";

export type MapKind = "color" | "normal" | "roughness";
export type Slot = { value: Texture; ready: Promise<Texture> };

const slots = new Map<string, Slot & { resolve: (t: Texture) => void; id: string; map: MapKind }>();
const listeners = new Map<string, ((t: Texture) => void)[]>();
let started = false;
let ktx2: KTX2Loader | null = null;
let setKtx2Ready!: () => void;
/** resolves once initTextures has run (with or without KTX2 support) */
const ktx2Ready = new Promise<void>((r) => (setKtx2Ready = r));

function placeholder(map: MapKind) {
  const px = map === "normal" ? [128, 128, 255, 255] : map === "roughness" ? [230, 230, 230, 255] : [200, 196, 188, 255];
  const t = new DataTexture(new Uint8Array(px), 1, 1);
  t.colorSpace = map === "color" ? SRGBColorSpace : LinearSRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

function configure(t: Texture, map: MapKind) {
  t.wrapS = t.wrapT = RepeatWrapping;
  t.anisotropy = 8;
  // KTX2 carries its own colour space from the file; set it for JPEG
  if (!(t as Texture & { isCompressedTexture?: boolean }).isCompressedTexture) t.colorSpace = map === "color" ? SRGBColorSpace : LinearSRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const jpeg = new TextureLoader();
function load(id: string, map: MapKind): Promise<Texture> {
  const key = `${id}_${map}`;
  const base = `${import.meta.env.BASE_URL}assets/tex/`;
  const viaJpeg = () => jpeg.loadAsync(`${base}${key}.jpg`);
  const p = ktx2 ? ktx2.loadAsync(`${base}ktx2/${key}.ktx2`).catch(viaJpeg) : viaJpeg();
  return p.then((t) => configure(t, map));
}

function start(slot: Slot & { resolve: (t: Texture) => void; id: string; map: MapKind }) {
  registerLoad(
    load(slot.id, slot.map).then((t) => {
      slot.value = t;
      slot.resolve(t);
      (listeners.get(`${slot.id}_${slot.map}`) ?? []).forEach((f) => f(t));
    }),
  );
}

/** A texture slot, e.g. pbr("Facade020A", "color"). Safe to call at import time. */
export function pbr(id: string, map: MapKind): Slot {
  const key = `${id}_${map}`;
  let s = slots.get(key);
  if (s) return s;
  let resolve!: (t: Texture) => void;
  const ready = new Promise<Texture>((r) => (resolve = r));
  s = { value: placeholder(map), ready, resolve, id, map };
  slots.set(key, s);
  if (started) start(s);
  return s;
}

/**
 * An aerial ground image (corridor band / surround) as a texture: the KTX2 (ETC1S + mips, transcoded in the loader's
 * workers, block-compressed on the GPU; scripts/assets/encode-aerials-ktx2.sh) when the transcoder is up, else the
 * JPEG via an off-thread ImageBitmap. `flip`: the JPEG path decodes y-flipped (the KTX2 was encoded flipped to match).
 * Resolves with a texture ready for initTexture; colour space sRGB, the caller sets filtering / anisotropy.
 */
/** `?aerial=jpg`: the JPEG path (QA A/B of the KTX2 aerials). */
const FORCE_JPEG = typeof location !== "undefined" && new URLSearchParams(location.search).get("aerial") === "jpg";
export async function loadAerial(url: string, flip: boolean): Promise<Texture> {
  await ktx2Ready;
  if (ktx2 && !FORCE_JPEG) {
    try {
      const t = await ktx2.loadAsync(`${url}.ktx2`);
      t.colorSpace = SRGBColorSpace;
      return t;
    } catch {
      // fall through to the JPEG
    }
  }
  const img = await new Promise<ImageBitmap>((res, rej) => new ImageBitmapLoader().setOptions({ imageOrientation: flip ? "flipY" : "none" }).load(`${url}.jpg`, res, undefined, rej));
  const t = new Texture(img);
  t.flipY = false;
  t.colorSpace = SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

/** Call once with the renderer (inside the Canvas): enables KTX2 and starts every queued load. */
export function initTextures(gl: WebGLRenderer) {
  if (started) return;
  started = true;
  try {
    ktx2 = new KTX2Loader().setTranscoderPath(`${import.meta.env.BASE_URL}basis/`).detectSupport(gl);
  } catch {
    ktx2 = null;
  }
  setKtx2Ready();
  slots.forEach(start);
  if (R7) void upgradeTextures();
}

/**
 * Round 7b (B1): the street-level ground colour maps at 2K (public/assets/tex/hi, scripts/assets/fetch-cc0-hi.mjs),
 * streamed in once the reader can scroll and the page is idle, and swapped into the 1K slots: detail goes low to high, the scroll gate never
 * waits for them (detail loads), and stills (journey.capture) take them straight away. KTX2 only (the JPEG path
 * stays at 1K); skipped under Save-Data.
 */
const HI_RES = ["Asphalt031", "PavingStones138", "Grass004"];
async function upgradeTextures() {
  const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { saveData?: boolean } }) : null;
  if (!ktx2 || nav?.connection?.saveData) return;
  if (!journey.capture) {
    await whenScrollUnlocked(); // never ahead of the gate (round 7b loading check: +0.7 s at 9 Mbps when they raced it)
    await whenIdle(6000);
  }
  for (const id of HI_RES) {
    const s = slots.get(`${id}_color`);
    if (!s) continue;
    await registerLoad(
      Promise.all([s.ready, ktx2.loadAsync(`${import.meta.env.BASE_URL}assets/tex/hi/${id}_color.ktx2`)]).then(([lo, hi]) => {
        configure(hi, "color");
        s.value = hi;
        (listeners.get(`${id}_color`) ?? []).forEach((f) => f(hi));
        lo.dispose();
      }),
      null,
      { detail: true },
    ).catch(() => undefined); // stays at 1K
  }
}

function onReady(id: string, map: MapKind, f: (t: Texture) => void) {
  const key = `${id}_${map}`;
  const arr = listeners.get(key) ?? [];
  arr.push(f);
  listeners.set(key, arr);
  const s = slots.get(key);
  if (s && !(s.value instanceof DataTexture)) f(s.value);
}

/**
 * Flat-ground PBR material sampled in WORLD xz (no UVs needed): colour +
 * normal (+ optional roughness), tinted. `scale` = texture repeats per unit
 * (1 unit = 10 m). Polygon offset tiers keep layered ground from z-fighting.
 */
export function groundMaterial(o: { id: string; scale: number; tint?: string; rough?: boolean; roughness?: number; offset?: number; farFade?: boolean; cover?: number }) {
  const m = new MeshStandardMaterial({
    color: o.tint ?? "#ffffff",
    roughness: o.roughness ?? 0.9,
    map: pbr(o.id, "color").value,
    normalMap: pbr(o.id, "normal").value,
    roughnessMap: o.rough ? pbr(o.id, "roughness").value : null,
    polygonOffset: !!o.offset,
    polygonOffsetFactor: -(o.offset ?? 0),
    polygonOffsetUnits: -(o.offset ?? 0),
  });
  onReady(o.id, "color", (t) => ((m.map = t), (m.needsUpdate = true)));
  onReady(o.id, "normal", (t) => ((m.normalMap = t), (m.needsUpdate = true)));
  if (o.rough) onReady(o.id, "roughness", (t) => ((m.roughnessMap = t), (m.needsUpdate = true)));
  // Ribbons / shapes have arbitrary UVs: drive every map from world xz instead.
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vGxz;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvGxz = (modelMatrix * vec4(transformed, 1.0)).xz;");
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nvarying vec2 vGxz;`)
      .replaceAll("vMapUv", `(vGxz * ${o.scale.toFixed(4)})`)
      .replaceAll("vNormalMapUv", `(vGxz * ${o.scale.toFixed(4)})`)
      .replaceAll("vRoughnessMapUv", `(vGxz * ${o.scale.toFixed(4)})`);
    // round 2 (photoreal pass): macro variation in world space (5–100 m), the thing that makes ground read
    // as real from the air; kept when the texture itself has faded to its mean far away
    const macro = !R2 ? 0 : o.id.startsWith("Grass") ? 1 : o.id.startsWith("Asphalt") ? 0.45 : 0.25;
    if (macro) {
      s.fragmentShader = s.fragmentShader
        .replace(
          "#include <common>",
          `#include <common>
          float gmH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
          float gmN(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
            return mix(mix(gmH(i), gmH(i + vec2(1, 0)), f.x), mix(gmH(i + vec2(0, 1)), gmH(i + vec2(1, 1)), f.x), f.y); }
          float gmF(vec2 p) { return gmN(p) * 0.5 + gmN(p * 2.07 + 5.2) * 0.3 + gmN(p * 4.3 + 1.7) * 0.2; }`,
        )
        .replace(
          "#include <color_fragment>",
          `#include <color_fragment>
          {
            float big = gmF(vGxz * 0.11), mid = gmF(vGxz * 0.47 + 9.1), fine = gmN(vGxz * 2.3 + 3.3);
            ${o.id.startsWith("Grass") ? `// lawn / field: lush dark patches, sun-dried straw patches, worn thin spots
            float dry = smoothstep(0.52, 0.78, big * 0.65 + mid * 0.35);
            float lush = smoothstep(0.5, 0.25, mid);
            vec3 g = diffuseColor.rgb;
            g *= mix(1.0, 0.68, lush);
            g = mix(g, vec3(dot(g, vec3(0.45, 0.45, 0.1))) * vec3(1.22, 1.08, 0.72), dry * 0.8);
            g *= 0.85 + 0.3 * fine;
            diffuseColor.rgb = mix(diffuseColor.rgb, g, ${macro.toFixed(2)});
            diffuseColor.rgb *= vec3(0.96, 0.97, 1.0); // less lime: real lawn is greyer than paint` : `diffuseColor.rgb *= 1.0 + ${macro.toFixed(2)} * ((big - 0.5) * 0.35 + (mid - 0.5) * 0.25 + (fine - 0.5) * 0.12);`}
            ${R7 && o.cover ? `// round 7b (A5, land cover): "land" is a whole city's ground. From the air that is yards, verges, vacant
            // lots and plazas, not one paving slab: lawn / scrub patches at 50–200 m (denser with the cover option), and the
            // paving that is left pulled from the photo's tan to concrete grey
            {
              float l = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
              diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l) * vec3(0.97, 0.98, 1.0), 0.6);
              float n = gmF(vGxz * 0.05 + 2.3) * 0.6 + big * 0.25 + fine * 0.15;
              float green = smoothstep(0.62 - 0.3 * ${o.cover.toFixed(2)}, 0.7 - 0.3 * ${o.cover.toFixed(2)}, n);
              vec3 lawn = vec3(0.105, 0.135, 0.07) * (0.75 + 0.5 * mid) * mix(1.0, 1.35, smoothstep(0.6, 0.9, fine)); // turf, darker scrub, straw
              lawn = mix(lawn, vec3(0.26, 0.24, 0.13), smoothstep(0.7, 0.95, big) * 0.6);
              diffuseColor.rgb = mix(diffuseColor.rgb, lawn, green);
            }` : ""}
          }`,
        );
    }
    if (o.farFade) {
      // far away a tiling texture beats against the pixel grid into big light / dark blotches that crawl
      // as the camera moves (bugs.md #62): once a pixel spans more than ~1/8 of a repeat, blend to the
      // texture's own average colour (its smallest mip) and flatten the normal map
      s.fragmentShader = s.fragmentShader
        .replace("#include <clipping_planes_fragment>", `#include <clipping_planes_fragment>\n  float farK = smoothstep(0.12, 0.45, length(fwidth(vGxz * ${o.scale.toFixed(4)})));`)
        .replace(
          "#include <map_fragment>",
          `#ifdef USE_MAP
  vec4 sampledDiffuseColor = mix(texture2D(map, vGxz * ${o.scale.toFixed(4)}), textureLod(map, vec2(0.5), 12.0), farK);
  diffuseColor *= sampledDiffuseColor;
#endif`,
        )
        .replace("mapN.xy *= normalScale;", "mapN.xy *= normalScale * (1.0 - farK);");
    }
  };
  m.customProgramCacheKey = () => `ground-${o.id}-${o.scale}${o.farFade ? "-far" : ""}${R2 ? "-r2" : ""}${R7 && o.cover ? `-cover${o.cover}` : ""}`;
  return m;
}

/**
 * NYC sidewalk concrete: grey flags (~1.5 m squares) with anti-aliased joint lines and
 * a slight per-slab tone variation, in world xz (no UVs). Joints settle to their average
 * tone below ~2 px per slab (no shimmer). Textured micro-detail from the paving maps.
 */
// `flat` (optional, 0..1; default 0 = unchanged for every existing caller): blends the paving map toward its
// own mean colour and softens its normal map, so the round cobbles under the slab grid stop showing and the
// surface reads as smooth concrete flags / granite slabs (NYC sidewalks + the opening square plazas, round nov26e #86).
// `dir` (optional, round 7g, round 7 only): the street grid's direction in world xz. The flags (and their joints) run
// along it instead of along the world axes: NYC's slabs are laid square to the curb, the Manhattan grid is 29° off.
export function concreteMaterial(o: { tint?: string; slab?: number; offset?: number; neutral?: boolean; flat?: number; dir?: readonly [number, number] } = {}) {
  const slab = (o.slab ?? 0.15).toFixed(4);
  const m = groundMaterial({ id: "PavingStones138", scale: 2.4, tint: o.tint ?? "#c4c1ba", offset: o.offset });
  const flat = Math.min(1, Math.max(0, o.flat ?? 0));
  const dir = R7 ? o.dir : undefined;
  if (flat) m.normalScale.setScalar(1 - 0.75 * flat);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.fragmentShader = s.fragmentShader.replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      {
        ${flat ? `#ifdef USE_MAP
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuse * textureLod(map, vec2(0.5), 12.0).rgb, ${flat.toFixed(3)});
        #endif` : ""}
        ${o.neutral ? "diffuseColor.rgb = vec3(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114))) * vec3(0.98, 0.99, 1.02); // grey granite, not tan cobble" : ""}
        vec2 q = ${dir ? `vec2(dot(vGxz, vec2(${dir[0].toFixed(6)}, ${dir[1].toFixed(6)})), dot(vGxz, vec2(${(-dir[1]).toFixed(6)}, ${dir[0].toFixed(6)})))` : "vGxz"} / ${slab};
        vec2 w = max(fwidth(q), vec2(1e-4));
        vec2 f = fract(q);
        vec2 jt = smoothstep(vec2(0.0), w * 1.5, f) * smoothstep(vec2(1.0), vec2(1.0) - w * 1.5, f);
        float joint = 1.0 - jt.x * jt.y;
        joint = mix(joint, 0.12, smoothstep(0.25, 0.5, max(w.x, w.y)));
        vec2 id = floor(q);
        float tone = 0.94 + 0.1 * fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
        diffuseColor.rgb = diffuseColor.rgb * mix(tone, 1.0, smoothstep(0.25, 0.5, max(w.x, w.y))) * (1.0 - 0.32 * joint);
      }`,
    );
  };
  m.customProgramCacheKey = () => `concrete-${slab}-${o.offset ?? 0}-${o.neutral ? 1 : 0}${flat ? `-f${flat}` : ""}${dir ? `-d${dir[0].toFixed(4)}` : ""}`;
  return m;
}

/**
 * Lived-in asphalt (the client, Nov 25: "wet-look asphalt sheen ... manholes ... ground detail"), shared
 * by every scene's street layer. World-space, on a groundMaterial (uses its vGxz):
 *  - repair patches + seal lines: blotches of fresher / older asphalt,
 *  - darker oil-stained wheel paths (from a world-space band noise, no lane data needed),
 *  - rain-wet puddles: darker and near-mirror (roughness 0.12), so the HDRI sky sheens in them,
 *  - manhole / utility covers: ~1 per 30 m of road, an iron disc with a rim.
 * Every term fades to its mean once sub-pixel (no shimmer from altitude).
 */
/** 0 dry → 1 evening-wet (set per frame from the palette: Grade.applyGrade). */
export const roadUniforms = { uWet: { value: 0 } };

export function roadDetail(m: MeshStandardMaterial) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.uniforms.uWet = roadUniforms.uWet;
    if (R7) s.uniforms.uReflect = reflectOn;
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        float rdH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float rdN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(rdH(i), rdH(i + vec2(1, 0)), f.x), mix(rdH(i + vec2(0, 1)), rdH(i + vec2(1, 1)), f.x), f.y); }
        float rdWet = 0.0; uniform float uWet;${R7 ? " uniform float uReflect;" : ""}
        ${R3_DEFINE}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          float px = length(fwidth(vGxz));
          float near = 1.0 - smoothstep(0.08, 0.5, px);
          float patchN = rdN(vGxz * 0.55) * 0.6 + rdN(vGxz * 1.7) * 0.4;
          float fresh = smoothstep(0.62, 0.66, patchN);
          float old = 1.0 - smoothstep(0.28, 0.33, patchN);
          vec3 c = diffuseColor.rgb * (1.0 - 0.18 * fresh) * (1.0 + 0.1 * old);
          // oil-stained wheel paths: thin bands in a hashed direction per 6-unit cell
          float band = 0.5 + 0.5 * sin(dot(vGxz, vec2(0.83, 0.56)) * 9.0 + rdN(vGxz * 0.3) * 6.0);
          c *= 1.0 - 0.07 * smoothstep(0.75, 1.0, band) * near;
          // puddles
          float wetN = rdN(vGxz * 0.9 + 17.0) * 0.7 + rdN(vGxz * 3.1) * 0.3;
          // evening: more puddles + a general damp darkening (wet-ish asphalt)
          #if ${R7 ? 1 : 0}
          // round 7b (the client, Dec 16): no puddle masks: they mirrored the pale sky by day ("spilled paint") and read as
          // camouflage blotches at dusk. Wet is now uniform: the asphalt darkens and its gloss rises with the evening
          c *= 1.0 - 0.12 * uWet;
          #else
          rdWet = smoothstep(0.66 - 0.2 * uWet, 0.72 - 0.2 * uWet, wetN) * mix(near, 1.0, 0.6 * uWet);
          c *= (1.0 - 0.32 * rdWet) * (1.0 - 0.18 * uWet);
          #endif
          // manhole covers: one candidate per 3×3-unit cell
          vec2 cell = floor(vGxz / 3.0), fc = vGxz - cell * 3.0;
          vec2 at = vec2(0.6) + vec2(rdH(cell), rdH(cell + 7.1)) * 1.8;
          float d = length(fc - at);
          float on = step(0.55, rdH(cell + 3.3));
          float cover = on * (1.0 - smoothstep(0.028, 0.032, d));
          float rim = on * smoothstep(0.024, 0.027, d) * (1.0 - smoothstep(0.03, 0.034, d));
          c = mix(c, vec3(0.13, 0.12, 0.11) * (0.85 + 0.3 * step(0.5, fract((fc.x - at.x) * 90.0))), cover * near);
          c = mix(c, vec3(0.32, 0.31, 0.29), rim * near);
          #if R3
          // round 3: utility-cut patches (rectangles of newer, darker asphalt, 2–8 m, at a hashed angle per 5-unit
          // cell) and sealed cracks (meandering tar lines, ridged noise, ~1 px wide at any distance)
          {
            vec2 pc = floor(vGxz / 5.0);
            float on = step(0.62, rdH(pc + 1.9));
            float ang = rdH(pc + 4.4) * 3.1416;
            vec2 q = vGxz - (pc + 0.25 + 0.5 * vec2(rdH(pc + 2.7), rdH(pc + 8.1))) * 5.0;
            q = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * q;
            vec2 half_ = vec2(0.1 + 0.3 * rdH(pc + 5.5), 0.08 + 0.14 * rdH(pc + 6.6));
            vec2 e = abs(q) - half_;
            float inside = on * (1.0 - smoothstep(-0.004, 0.004, max(e.x, e.y)));
            c = mix(c, c * vec3(0.74, 0.74, 0.76), inside);
            float rn = abs(rdN(vGxz * 1.3 + 31.0) - 0.5) + abs(rdN(vGxz * 4.1 + 7.0) - 0.5) * 0.35;
            float w = max(0.012, px * 0.9);
            float crack = (1.0 - smoothstep(0.0, w, rn)) * smoothstep(0.35, 0.6, rdN(vGxz * 0.21 + 3.0));
            c = mix(c, vec3(0.06, 0.06, 0.065), crack * 0.75);
          }
          #endif
          diffuseColor.rgb = mix(diffuseColor.rgb, c, 0.35 + 0.65 * near);
          ${R9 ? `// round 9 (K): roads are never one CG grey from the air: block-scale repaving (fresher, darker) and older,
          // sun-bleached stretches, 20-60 m patches, kept at every distance (it is the mean that varies, nothing crawls)
          {
            float mac = rdN(vGxz * 0.11 + 13.0) * 0.6 + rdN(vGxz * 0.33 + 5.0) * 0.4;
            diffuseColor.rgb *= mix(vec3(0.84, 0.85, 0.87), vec3(1.1, 1.08, 1.04), smoothstep(0.25, 0.75, mac));
          }` : ""}
        }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(mix(roughnessFactor, ${R7 ? "0.38" : "0.45"}, uWet * 0.6), 0.08, rdWet); // damp sheen picks up the signage`,
      );
    // round 9 (C): at night the street is lit by the signs and storefronts around it (a soft warm wash, uniform: no blotches)
    if (R9)
      s.fragmentShader = s.fragmentShader.replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        totalEmissiveRadiance += diffuseColor.rgb * vec3(1.0, 0.78, 0.66) * 0.55 * uWet;`,
      );
    // round 7 (B3): on wet evenings the puddles mark the frame for the screen-space reflection (the signs mirror in them)
    if (R7)
      s.fragmentShader = s.fragmentShader.replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
        if (uReflect > 0.5 && uWet > 0.3) gl_FragColor.a = ${WET_ALPHA.toFixed(3)}; // round 7b: all of the wet asphalt (the reflection only adds light)`,
      );
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-road${R3 ? "-r3" : ""}${R7 ? "-r7" : ""}${R9 ? "-r9" : ""}`;
  return m;
}

/** Scuffed road paint (crosswalks, lane marks): worn, patchy, a little grimy; world-space. */
export function paintWear(m: MeshStandardMaterial, key: string) {
  m.onBeforeCompile = (s) => {
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vPw;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvPw = (modelMatrix * vec4(transformed, 1.0)).xz;");
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec2 vPw;
        float pwH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float pwN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(pwH(i), pwH(i + vec2(1, 0)), f.x), mix(pwH(i + vec2(0, 1)), pwH(i + vec2(1, 1)), f.x), f.y); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          float near = 1.0 - smoothstep(0.06, 0.4, length(fwidth(vPw)));
          float wear = pwN(vPw * 9.0) * 0.6 + pwN(vPw * 31.0) * 0.4;
          diffuseColor.rgb *= mix(1.0, mix(0.55, 1.0, smoothstep(0.25, 0.55, wear)), near) * 0.94;
        }`,
      );
  };
  m.customProgramCacheKey = () => `paint-wear-${key}`;
  return m;
}

/**
 * NYC DOT pedestrian-plaza finish (dec2): the warm sand-tan epoxy gravel on Broadway's plazas (Flatiron /
 * Worth Square, Herald + Greeley Squares, the Garment District, Broadway at 17th–21st), distinct from the
 * grey sidewalk concrete. The tan is from the plazas in the USGS / NAIP orthos; a sidewalk is ~#c4c1ba.
 */
export const EPOXY_TAN = "#a3865f";
/** The painted dots NYC DOT sets into the gravel: a paler cream, low contrast. */
export const EPOXY_DOT = "#bba481";
const lin = (hex: string) => {
  const c = (i: number) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
  };
  return `vec3(${[1, 3, 5].map((i) => c(i).toFixed(4)).join(", ")})`;
};

/**
 * Turns a groundMaterial into tan epoxy gravel WHERE its geometry's `aEpoxy` vertex attribute is 1 (0 keeps the
 * material's own look, so one mesh / draw call carries both: streetsBuild.ts tags the Broadway plazas). Seamless
 * resin-bound gravel instead of cobbles: the paving map flattened toward its mean (a quarter of its variation
 * kept as wear), a soft ~6 m mottle, a fine aggregate speckle and a sparse lattice of painted dots. Every
 * term with detail under a few pixels settles to its average (no shimmer); no new texture, no new geometry.
 * The geometry must carry `aEpoxy` (StreetsLayer only applies this when it does).
 */
export function epoxyGravel(m: MeshStandardMaterial) {
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nattribute float aEpoxy; varying float vEpoxy;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvEpoxy = aEpoxy;");
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying float vEpoxy;
        float egH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float egN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(egH(i), egH(i + vec2(1, 0)), f.x), mix(egH(i + vec2(0, 1)), egH(i + vec2(1, 1)), f.x), f.y); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (vEpoxy > 0.001) {
          vec3 base = ${lin(EPOXY_TAN)};
          // the paving map's relative brightness, mostly flattened: seamless resin, a little wear left
          #ifdef USE_MAP
          float mean = max(dot(diffuse * textureLod(map, vec2(0.5), 12.0).rgb, vec3(0.299, 0.587, 0.114)), 1e-3);
          base *= mix(1.0, clamp(dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114)) / mean, 0.6, 1.4), 0.25);
          #endif
          // soft mottle (~6 m): uneven resin / gravel density, visible from the hold views
          base *= 0.96 + 0.08 * egN(vGxz * 1.6);
          // aggregate speckle (~4 cm grains) only while a grain spans a couple of pixels
          float gpx = length(fwidth(vGxz * 25.0));
          base *= 1.0 + (egH(floor(vGxz * 25.0)) - 0.5) * 0.16 * (1.0 - smoothstep(0.3, 0.7, gpx));
          // painted dots: ~0.5 m discs on a staggered 1.8 m lattice, anti-aliased; under ~5 px a cell they
          // melt to their mean coverage (≈ 6 %)
          vec2 dq = vGxz / 0.18;
          dq.x += 0.5 * mod(floor(dq.y), 2.0);
          float dw = max(length(fwidth(dq)), 1e-4);
          float dd = length(fract(dq) - 0.5);
          float dotC = 1.0 - smoothstep(0.14 - dw, 0.14 + dw, dd);
          dotC = mix(dotC, 0.06, smoothstep(0.12, 0.25, dw));
          base = mix(base, ${lin(EPOXY_DOT)}, 0.55 * dotC);
          diffuseColor.rgb = mix(diffuseColor.rgb, base, vEpoxy);
        }`,
      );
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-epoxy`;
  return m;
}

/**
 * Round 7g (A4 street level): the granite curb as a miniature photo shows it. The curb ribbon's across coordinate
 * (uv.y, streetsBuild: -1 at the roadway edge, +1 on the sidewalk side) shades a shadowed drop face and gutter on
 * the road side, a lit arris, then the granite top; once the 35 cm strip is under ~2 px it melts to its mean tone.
 * Round 7 only.
 */
export function curbProfile(m: MeshStandardMaterial) {
  if (!R7) return m;
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vCurb;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvCurb = uv.y;");
    s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying float vCurb;").replace(
      "#include <color_fragment>",
      `#include <color_fragment>
      {
        float cw = max(fwidth(vCurb), 1e-4);
        float face = 1.0 - smoothstep(-0.45 - cw, -0.45 + cw, vCurb);             // the drop face + gutter, in shade
        float arris = smoothstep(-0.45 - cw, -0.45 + cw, vCurb) * (1.0 - smoothstep(-0.3 - cw, -0.3 + cw, vCurb)); // the lit edge
        float k = mix(1.0, 0.42, face) * mix(1.0, 1.18, arris);
        diffuseColor.rgb *= mix(k, 0.86, smoothstep(0.5, 1.0, cw));            // under ~2 px: the strip's mean
      }`,
    );
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-curb7g`;
  return m;
}

/**
 * Suburban lawn mowing tone (dec2; the hometown aerial shows it): each ~22 m "yard" cell is mown along x or z
 * with its own phase (0.8 m passes, light / dark), fading out toward the cell edges so cells never seam, plus a
 * smooth ~30 m tone drift. Deliberately faint (±3 % stripes, ±3 % tone) and low frequency; the stripes fade
 * out once a pass is under ~3 px (the derivatives), so the far lawn is the old flat tone and nothing crawls in a
 * pan (shimmer gate: the hometown's settled pan). Call on a groundMaterial (uses its vGxz).
 */
export function mowingStripes(m: MeshStandardMaterial, o: { yard?: number; pass?: number; stripe?: number; tone?: number } = {}) {
  const yard = (o.yard ?? 2.2).toFixed(3), pass = (o.pass ?? 0.08).toFixed(4);
  const stripe = (o.stripe ?? 0.03).toFixed(3), tone = (o.tone ?? 0.03).toFixed(3);
  const prev = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => {
    prev.call(m, s, r);
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        float mwH(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        float mwN(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mwH(i), mwH(i + vec2(1, 0)), f.x), mix(mwH(i + vec2(0, 1)), mwH(i + vec2(1, 1)), f.x), f.y); }`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        {
          vec2 yq = vGxz / ${yard};
          vec2 cell = floor(yq), fy = fract(yq);
          // the pass coordinate in BOTH directions; the derivative is taken before the per-yard choice (no seam spikes)
          vec2 t = vGxz / (2.0 * ${pass});
          vec2 ft = fwidth(t);
          float alongX = step(0.5, mwH(cell));
          float tt = mix(t.y, t.x, alongX) + mwH(cell + 3.7);
          float fw = mix(ft.y, ft.x, alongX);
          vec2 e = smoothstep(vec2(0.0), vec2(0.15), fy) * smoothstep(vec2(1.0), vec2(0.85), fy);
          float band = clamp(sin(tt * 6.2832) * 1.6, -1.0, 1.0);
          float k = ${stripe} * e.x * e.y * (1.0 - smoothstep(0.12, 0.33, fw)) * (0.6 + 0.4 * mwH(cell + 9.1));
          float drift = (mwN(vGxz * 0.33) - 0.5) * 2.0 * ${tone} + (mwN(vGxz * 1.1 + 5.0) - 0.5) * ${tone};
          diffuseColor.rgb *= (1.0 + band * k) * (1.0 + drift);
        }`,
      );
  };
  const key = m.customProgramCacheKey();
  m.customProgramCacheKey = () => `${key}-mow-${yard}-${pass}-${stripe}-${tone}`;
  return m;
}
