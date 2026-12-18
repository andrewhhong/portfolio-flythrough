/**
 * Image-based lighting, one 2K CC0 HDRI (Poly Haven) per place / time of day (BRIEF-tour-visual-perf §1, Dec 14):
 *   cityDay (the opening square), citySunset (Broadway → Times Square: the deep-blue twilight + last warm glow, the client Nov 25), lake
 *   (the college town, the far city), harbor (Boston), country (the train, the school region, the hometown) — src/scene/hdri-manifest.json,
 *   chosen per beat by the palette's `hdri`.
 *  - Shipped as HDR-JPEG pairs (scripts/assets/hdri-pack.py: ~0.35-0.55 MB each instead of ~6 MB of RGBE),
 *    decoded in a worker (hdrPair.worker.ts), PMREM-filtered at the 2K source's native cube size (512).
 *  - Lazy, by priority: the opening one is on the critical path; the rest are jobs in the priority scheduler
 *    (prefetch.ts) at the priority of the first place that uses them, so the next place's sky arrives before it.
 *  - Each panorama is rotated (at decode) so its sun sits on the rig's authored key-light azimuth (SUN_DIR): the
 *    IBL's bright side, the sun's shadows and the sky dome's halo agree. `?sun=hdri` also matches the key light's
 *    ELEVATION and tint to the HDRI (lower, longer shadows); `?sun=authored` keeps the authored sun.
 *  - Travels between beats with different HDRIs crossfade (both PMREMs mixed into a blend target), instead of
 *    the old hard swap at night 0.35.
 *  - At most LRU_MAX filtered environments stay resident (25 MB each at 512); the rest are re-filtered from the
 *    kept decode... no: re-requested (the HTTP / service-worker cache makes that cheap) if the reader goes back.
 */
import { isPrerendering } from "../prerender";
import { useThree } from "@react-three/fiber";
import { useEffect } from "react";
import {
  Color,
  DataTexture,
  EquirectangularReflectionMapping,
  GLSL3,
  HalfFloatType,
  LinearFilter,
  LinearSRGBColorSpace,
  Mesh,
  OrthographicCamera,
  PlaneGeometry,
  PMREMGenerator,
  RGBAFormat,
  Scene,
  ShaderMaterial,
  Vector3,
  WebGLCubeRenderTarget,
  type WebGLRenderTarget,
  type Texture,
  type WebGLRenderer,
} from "three";
import manifest from "./hdri-manifest.json";
import { journey, registerLoad, timeline } from "../journey";
import { initTextures } from "./pbr";
import { whenSettled } from "./Precompile";
import { load as loadState, subscribeLoad, type Place } from "../loadProgress";
import { PACK } from "../pack/active";
import { batch, promote, rawFetch, schedule, whenQueued } from "../prefetch";
import type { Sample } from "../story/timeline";

type Entry = { file: string; gmax: number; sunDir: number[]; sunElevDeg: number; sunColor: number[] };
const HDRI = manifest as Record<string, Entry>;
export type HdriKey = keyof typeof manifest;

/** The authored key light (warm afternoon; high enough to light the avenues). Rig.tsx scales its height by palette.sunElev. */
export const SUN_DIR = new Vector3(0.38, 0.88, 0.28).normalize();
const SUN_PARAM = typeof location !== "undefined" ? new URLSearchParams(location.search).get("sun") : null;
/** match the key light's elevation + tint to the HDRI (`?sun=hdri`), or keep the authored sun (`?sun=authored`, default) */
export const SUN_MODE: "hdri" | "authored" = SUN_PARAM === "hdri" ? "hdri" : "authored";

/** equirect u of a direction (three.js equirectUv) */
const uOf = (x: number, z: number) => Math.atan2(z, x) / (2 * Math.PI) + 0.5;
/** column shift (fraction of a turn) that puts this HDRI's sun on SUN_DIR's azimuth */
const shiftFor = (e: Entry) => uOf(e.sunDir[0], e.sunDir[2]) - uOf(SUN_DIR.x, SUN_DIR.z);
/** night HDRIs (none shipped: a night city's "sun" is a neon sign — no rotation, no sun matching) */
const NIGHT = new Set<string>([]);
/** palette.sunElev that puts SUN_DIR at the HDRI's sun elevation (floored: the shadow map smears below ~29°) */
const elevScale = (key: string) => {
  const e = HDRI[key];
  if (!e || NIGHT.has(key)) return 1;
  const k = (Math.tan((e.sunElevDeg * Math.PI) / 180) * Math.hypot(SUN_DIR.x, SUN_DIR.z)) / SUN_DIR.y;
  return Math.min(1, Math.max(0.3, k));
};

/** The place that first needs each HDRI in reading order (its priority in the scheduler; null = the opening). */
const BEAT_PLACE: Partial<Record<string, Place>> = PACK.config.loading.beatPlace ?? {};
const firstUse = new Map<string, { place: Place | null; at: number }>();
timeline.beats.forEach((b, i) => {
  const key = b.palette.hdri ?? ((b.palette.night ?? 0) > 0.35 ? "citySunset" : "cityDay");
  const at = journey.direction === "rewind" ? i : timeline.beats.length - 1 - i;
  const place = b.locale === "globe" ? null : ((BEAT_PLACE[b.id] ?? b.locale) as Place);
  const cur = firstUse.get(key);
  if (!cur || at < cur.at) firstUse.set(key, { place: place === PACK.config.loading.opening ? null : place, at });
});

// ---- decode (worker) ---------------------------------------------------------------------------------------
let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, (r: { ok: boolean; data?: Uint16Array; W?: number; H?: number; error?: string }) => void>();
function decode(key: string): Promise<{ data: Uint16Array; W: number; H: number }> {
  const e = HDRI[key];
  const base = `${import.meta.env.BASE_URL}assets/hdri/`;
  return Promise.all([e.file, `${e.file}_gain`].map((f) => rawFetch(`${base}${f}.jpg`).then((r) => (r.ok ? r.blob() : Promise.reject(new Error(`hdri ${f}: ${r.status}`)))))).then(
    ([b, g]) =>
      new Promise((ok, fail) => {
        // prerendered from About (src/prerender.ts): no workers until the click: decode here
        if (!worker && isPrerendering()) return void import("./hdrPairDecode").then((m) => m.decodePair({ base: b, gain: g, gmax: e.gmax, shift: NIGHT.has(key) ? 0 : shiftFor(e) })).then(ok, fail);
        if (!worker) {
          worker = new Worker(new URL("./hdrPair.worker.ts", import.meta.url), { type: "module", name: "hdri" });
          worker.onmessage = (m) => {
            waiting.get(m.data.id)?.(m.data);
            waiting.delete(m.data.id);
          };
        }
        const id = ++seq;
        waiting.set(id, (r) => (r.ok ? ok({ data: r.data!, W: r.W!, H: r.H! }) : fail(new Error(r.error))));
        worker.postMessage({ id, base: b, gain: g, gmax: e.gmax, shift: NIGHT.has(key) ? 0 : shiftFor(e) });
      }),
  );
}

// ---- filtered environments (LRU) ---------------------------------------------------------------------------
let gl: WebGLRenderer | null = null;
const LRU_MAX = 3;
const ready = new Map<string, { rt: WebGLRenderTarget; used: number }>();
const loading = new Map<string, Promise<void>>();
let placeholderTex: Texture | null = null;
let placeholderSize = 0;

function filter(key: string, d: { data: Uint16Array; W: number; H: number }) {
  const t = new DataTexture(d.data, d.W, d.H, RGBAFormat, HalfFloatType);
  t.mapping = EquirectangularReflectionMapping;
  t.colorSpace = LinearSRGBColorSpace;
  t.minFilter = t.magFilter = LinearFilter;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  const pm = new PMREMGenerator(gl!);
  const rt = pm.fromEquirectangular(t);
  if (import.meta.env.DEV && placeholderTex && rt.width !== placeholderSize) console.warn("[env] HDRI PMREM size differs from the placeholder: programs will recompile");
  t.dispose();
  pm.dispose();
  ready.set(key, { rt, used: performance.now() });
  evict();
  prewarmBlend();
}
/** drop the least-recently-used environments beyond LRU_MAX (never one in use this frame) */
function evict() {
  if (ready.size <= LRU_MAX) return;
  const now = performance.now();
  const old = [...ready.entries()].filter(([, v]) => now - v.used > 500).sort((a, b) => a[1].used - b[1].used);
  for (const [k, v] of old.slice(0, ready.size - LRU_MAX)) {
    v.rt.dispose();
    ready.delete(k);
  }
}

/** Load (once) the environment for `key`; `urgent` = the camera needs it now (jumps the priority queue). */
export function requestHdri(key: string, urgent = false): Promise<void> {
  if (!HDRI[key] || !gl) return Promise.resolve();
  if (ready.has(key)) return Promise.resolve();
  const jobKey = `hdri:${key}`;
  let p = loading.get(key);
  if (!p) {
    const opening = firstUse.get(key)?.place == null && firstUse.get(key)?.at === 0;
    const run = () => decode(key);
    p = (opening || journey.capture || journey.shotP != null ? run() : schedule(jobKey, firstUse.get(key)?.place ?? null, run))
      .then(async (d) => {
        // the upload + PMREM (~16 MB of half floats) is a frame's work: at a quiet moment, unless it's needed now
        if (!urgent && loadState.critical) await whenSettled(1500);
        filter(key, d);
      })
      .catch((e) => console.warn(`[env] ${key} failed; a neighbour stands in`, e))
      .finally(() => loading.delete(key));
    loading.set(key, p);
  }
  if (urgent) promote(jobKey);
  return p;
}

// ---- crossfade -------------------------------------------------------------------------------------------
/**
 * The two PMREMs (mipmapped cube targets: one prefiltered roughness per mip) mixed face by face, mip by mip into a
 * third of the same shape. Each output texel samples both inputs at its own texel centre (exact, no filtering).
 * Only re-rendered when the mix changes (travels between two HDRIs).
 */
// GL cube-face texel → direction (the GL spec's face table, sc/tc in -1..1)
const FACE_DIR = [
  "vec3(1.0, -tc, -sc)", "vec3(-1.0, -tc, sc)", "vec3(sc, 1.0, tc)", "vec3(sc, -1.0, -tc)", "vec3(sc, -tc, 1.0)", "vec3(-sc, -tc, -1.0)",
];
let blend: { rt: WebGLCubeRenderTarget; mat: ShaderMaterial; scene: Scene; cam: OrthographicCamera; key: string } | null = null;
function makeBlend(A: WebGLRenderTarget) {
  if (!blend) {
    const size = A.width;
    const rt = new WebGLCubeRenderTarget(size, { type: HalfFloatType, colorSpace: LinearSRGBColorSpace, generateMipmaps: false, depthBuffer: false, minFilter: A.texture.minFilter, magFilter: LinearFilter });
    for (const m of A.texture.mipmaps as { width: number; height: number }[]) (rt.texture.mipmaps as unknown[]).push({ width: m.width, height: m.height });
    rt.texture.isPMREMTexture = true;
    const mat = new ShaderMaterial({
      glslVersion: GLSL3,
      uniforms: { a: { value: null }, b: { value: null }, t: { value: 0 }, face: { value: 0 }, lod: { value: 0 }, size: { value: size } },
      vertexShader: "void main() { gl_Position = vec4(position.xy * 2.0, 0.0, 1.0); }",
      fragmentShader: `precision highp float; uniform samplerCube a, b; uniform float t, lod, size; uniform int face; out vec4 o;
        void main() {
          vec2 st = gl_FragCoord.xy / size; float sc = st.x * 2.0 - 1.0, tc = st.y * 2.0 - 1.0;
          vec3 d = ${FACE_DIR.map((f, i) => `face == ${i} ? ${f} : `).join("")}vec3(0.0);
          o = mix(textureLod(a, d, lod), textureLod(b, d, lod), t);
        }`,
      depthTest: false,
      depthWrite: false,
    });
    const scene = new Scene();
    scene.add(new Mesh(new PlaneGeometry(1, 1), mat));
    blend = { rt, mat, scene, cam: new OrthographicCamera(), key: "" };
  }
  return blend;
}
/**
 * round 10: build the cross-fade and compile its program as soon as a second HDRI is in (KHR_parallel_shader_compile:
 * off the main thread), bound to its cube target so the key is the one the blend draws with. Built lazily on the first
 * mix instead, it linked synchronously mid-scroll (the first travel between two skies, around Broadway).
 */
function prewarmBlend() {
  if (blend || !gl || ready.size < 2) return;
  const b = makeBlend([...ready.values()][0].rt);
  const prev = gl.getRenderTarget(), prevFace = gl.getActiveCubeFace(), prevMip = gl.getActiveMipmapLevel();
  gl.setRenderTarget(b.rt, 0, 0);
  void gl.compileAsync(b.scene, b.cam).catch(() => undefined);
  gl.setRenderTarget(prev, prevFace, prevMip);
}
function blended(a: string, b: string, t: number): Texture {
  const A = ready.get(a)!.rt, B = ready.get(b)!.rt;
  const blend = makeBlend(A);
  const k = `${a}|${b}|${t.toFixed(3)}`;
  if (blend.key !== k) {
    blend.key = k;
    const u = blend.mat.uniforms;
    u.a.value = A.texture;
    u.b.value = B.texture;
    u.t.value = t;
    const prev = gl!.getRenderTarget(), prevFace = gl!.getActiveCubeFace(), prevMip = gl!.getActiveMipmapLevel();
    (blend.rt.texture.mipmaps as { width: number }[]).forEach((m, mip) => {
      u.lod.value = mip;
      u.size.value = m.width;
      for (let f = 0; f < 6; f++) {
        u.face.value = f;
        gl!.setRenderTarget(blend!.rt, f, mip);
        gl!.render(blend!.scene, blend!.cam);
      }
    });
    gl!.setRenderTarget(prev, prevFace, prevMip);
  }
  return blend.rt.texture;
}

const touch = (k: string) => {
  const e = ready.get(k);
  if (e) e.used = performance.now();
  return e?.rt.texture ?? null;
};
/** Some loaded environment to stand in for `key` (same night-ness first). */
function standIn(key: string): Texture | null {
  const night = NIGHT.has(key);
  for (const [k] of ready) if (NIGHT.has(k) === night) return touch(k);
  for (const [k] of ready) return touch(k);
  return placeholderTex;
}

/** Per frame (Rig.applySample): the sample's environment — crossfaded between two HDRIs on a travel. */
export function applyEnv(scene: Scene, s: Sample) {
  const p = s.palette;
  const a = p.hdri, b = p.hdriTo, t = p.hdriT;
  const need = a === b ? [a] : t < 0.5 ? [a, b] : [b, a];
  for (const k of need) if (!ready.has(k)) void requestHdri(k, true);
  let env: Texture | null;
  if (a !== b && t > 0.002 && t < 0.998 && ready.has(a) && ready.has(b)) {
    touch(a);
    touch(b);
    env = blended(a, b, t);
  } else env = touch(need[0]) ?? touch(need[1] ?? need[0]) ?? standIn(need[0]);
  if (env && scene.environment !== env) scene.environment = env;
}

const _sunCol = new Color();
/** `?sun=hdri`: the key light's elevation scale and tint for this sample (authored: the palette's own). */
export function sunFor(s: Sample, out: Color): number {
  const p = s.palette;
  out.copy(p.sun);
  if (SUN_MODE !== "hdri") return p.sunElev;
  const t = p.hdriT;
  const k = elevScale(p.hdri) + (elevScale(p.hdriTo) - elevScale(p.hdri)) * t;
  const tint = (key: string) => {
    const c = HDRI[key]?.sunColor;
    return c && !NIGHT.has(key) ? _sunCol.setRGB(c[0], c[1], c[2]) : null;
  };
  const ca = tint(t < 0.5 ? p.hdri : p.hdriTo);
  if (ca) out.lerp(ca.multiplyScalar(Math.max(p.sun.r, p.sun.g, p.sun.b)), 0.35);
  return Math.min(p.sunElev, k);
}

// ---- placeholder + mount ------------------------------------------------------------------------------------
/**
 * Neutral stand-in until the first HDRI arrives, pre-filtered at the SAME cube size a 2K HDRI produces (512):
 * the env defines in every material's program key (cube-UV texel size / mip count) are then final from the
 * first frame, so the real HDRI swapping in doesn't recompile every standard material (measured: a ~155 ms stall).
 */
let placeholderFor: WebGLRenderer | null = null;
function placeholder(r: WebGLRenderer) {
  if (placeholderFor === r) return;
  placeholderFor = r;
  const pm = new PMREMGenerator(r);
  const s = new Scene();
  s.background = new Color("#a7aeb3");
  const rt = pm.fromScene(s, 0, 0.1, 100, { size: 512 });
  placeholderTex = rt.texture;
  placeholderSize = rt.width;
  pm.dispose();
}

let started = false;
function start() {
  if (started) return;
  started = true;
  const keys = [...firstUse.entries()].sort((x, y) => x[1].at - y[1].at).map(([k]) => k);
  // the opening's sky is on the critical path (tracked: the loader waits for it)
  registerLoad(requestHdri(keys[0], true));
  // queued together with the places' files (same priorities: each with the first place that needs it)
  const rest = () => void whenQueued.then(() => batch(() => keys.slice(1).forEach((k) => void requestHdri(k))));
  // captures / pinned shots wait for everything (they may start on any beat)
  if (journey.capture || journey.shotP != null) return void registerLoad(Promise.all(keys.slice(1).map((k) => requestHdri(k, true))));
  // the others queue by priority once the opening scene has handed over (they'd otherwise share its bandwidth)
  if (loadState.critical) rest();
  else {
    const off = subscribeLoad(() => {
      if (!loadState.critical) return;
      off();
      rest();
    });
  }
}

/** Mount once per canvas: the placeholder at once, then the HDRIs by priority. */
export function SceneEnvironment() {
  const r = useThree((s) => s.gl);
  gl = r;
  placeholder(r);
  // configure KTX2 with this renderer and start the queued texture loads (before the world renders)
  initTextures(r);
  useEffect(start, [r]);
  return null;
}
if (typeof window !== "undefined") (window as unknown as { __env: () => unknown }).__env = () => ({ ready: [...ready.keys()], loading: [...loading.keys()], mode: SUN_MODE }); // QA
if (typeof window !== "undefined" && journey.debug)
  // QA (?debug): radiance of the filtered environment `key` in world direction (x, y, z), read back from the cube
  (window as unknown as { __envProbe: (key: string, x: number, y: number, z: number) => number[] | null }).__envProbe = (key, x, y, z) => {
    const rt = ready.get(key)?.rt;
    if (!rt || !gl) return null;
    const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z);
    // GL cube face selection (major axis) and face coordinates (the spec's table, inverse of FACE_DIR)
    const [face, sc, tc, ma] = ax >= ay && ax >= az ? (x > 0 ? [0, -z, -y, ax] : [1, z, -y, ax]) : ay >= az ? (y > 0 ? [2, x, z, ay] : [3, x, -z, ay]) : z > 0 ? [4, x, -y, az] : [5, -x, -y, az];
    const n = rt.width, px = Math.min(n - 1, Math.floor(((sc / ma + 1) / 2) * n)), py = Math.min(n - 1, Math.floor(((tc / ma + 1) / 2) * n));
    const buf = new Uint16Array(4);
    gl.readRenderTargetPixels(rt, px, py, 1, 1, buf, face);
    const half = (h: number) => (h & 0x7c00 ? Math.pow(2, ((h >> 10) & 31) - 15) * (1 + (h & 1023) / 1024) : (h & 1023) / 16777216) * (h & 0x8000 ? -1 : 1);
    return [...buf].slice(0, 3).map(half);
  };
