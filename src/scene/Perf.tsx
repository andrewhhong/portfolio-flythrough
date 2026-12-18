/**
 * M7 perf controls (all inside the Canvas):
 *  - Adaptive DPR: start at min(devicePixelRatio, 1.5); step down toward 1 when
 *    sustained fps drops, back up when it recovers (drei PerformanceMonitor).
 *  - Adaptive quality (Dec 1): once the DPR is already at 1 and fps still sags, drop a quality TIER:
 *    2 = full grade (MSAA, AO, DOF, 12-tap tilt-shift) + 2048 sun shadows; 1 = the "low" grade (no MSAA,
 *    low AO, softer DOF, 6-tap tilt-shift) + 1024 shadows; 0 = no post at all (no tilt-shift / grade).
 *    Tiers only go DOWN (each step recompiles the composer, so no oscillation), at most one per 3 s, and
 *    never while the opening scene is still loading. `?quality=0|1|2` pins a tier (QA).
 *  - Pause: frameloop "never" while the tab is hidden or the flight section is
 *    offscreen (nothing animates, nothing renders, no battery burn).
 *  - Altitude LOD for sub-pixel props (people, hydrants, cars…), via applySample.
 */
import { load, subscribeLoad } from "../loadProgress";
import { journey } from "../journey";
import { PerformanceMonitor } from "@react-three/drei";
import { Vector3, type Camera, type Object3D, type Sphere } from "three";
import { useFrame, useThree } from "@react-three/fiber";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { DirectionalLight } from "three";
import { Grade } from "./Grade";
import type { Scene } from "three";
import { perfInfo } from "../ui/Overlay";
import { globeState } from "./globe/globeState";

export const MAX_DPR = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, 1.5);

/**
 * Device class (perf retune, BRIEF-tour-visual-perf §5, Dec 14): phones / tablets that get the live flight, small
 * CPUs / RAM, Save-Data and known weak GPUs (lowGpu, checked on the live context) START at tier 1 and, on touch
 * devices, shed post effects before resolution: the fallback video catches the weakest phones, but anything in
 * between used to fight a full composer at 1.5 DPR for two fps checks before losing a single effect.
 */
const nav = typeof navigator !== "undefined" ? (navigator as Navigator & { deviceMemory?: number; connection?: { saveData?: boolean } }) : null;
export const TOUCH = typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches;
const LOW_END = !!nav && (TOUCH || (nav.deviceMemory ?? 8) <= 4 || (nav.hardwareConcurrency ?? 8) <= 4 || !!nav.connection?.saveData);
/** Renderer strings of GPUs that can't carry the full grade at 60 fps (mobile + old integrated + software). */
export const lowGpu = (renderer: string) => /Mali|Adreno \(TM\) [3-6]\d\d|PowerVR|Intel.*(HD|UHD) Graphics|SwiftShader|llvmpipe|Software/i.test(renderer);
/** Minimum time between two tier steps (each recompiles the composer). */
const TIER_GAP_MS = 3000;

/** Adaptive quality tier (2 full, 1 reduced, 0 no post). */
const pinned = typeof location !== "undefined" ? new URLSearchParams(location.search).get("quality") : null;
export const quality = {
  tier: (pinned === "0" || pinned === "1" || pinned === "2" ? +pinned : LOW_END ? 1 : 2) as 0 | 1 | 2,
  pinned: pinned != null,
  changedAt: 0,
  log: [] as { t: number; tier: number; dpr: number }[],
  listeners: new Set<() => void>(),
};
export function setQualityTier(tier: 0 | 1 | 2, dpr = 0) {
  if (tier === quality.tier) return;
  quality.tier = tier;
  quality.changedAt = performance.now();
  quality.log.push({ t: Math.round(performance.now()), tier, dpr });
  for (const fn of quality.listeners) fn();
}
export const subscribeQuality = (fn: () => void) => (quality.listeners.add(fn), () => void quality.listeners.delete(fn));
export function useQualityTier() {
  return useSyncExternalStore(subscribeQuality, () => quality.tier);
}
if (typeof window !== "undefined") (window as unknown as { __quality: () => unknown }).__quality = () => ({ tier: quality.tier, pinned: quality.pinned, log: quality.log }); // QA

/** The grade for the current tier (none at tier 0). */
export function AdaptiveGrade() {
  const tier = useQualityTier();
  if (tier === 0) return null;
  return <Grade quality={tier === 2 ? "high" : "low"} />;
}

/** Sun shadow-map resolution for the current tier (the map is re-allocated at the new size). */
export function useShadowTier(light: DirectionalLight) {
  const tier = useQualityTier();
  useEffect(() => {
    const size = tier === 2 ? 2048 : 1024;
    if (light.shadow.mapSize.x === size) return;
    light.shadow.mapSize.set(size, size);
    light.shadow.map?.dispose();
    (light.shadow as unknown as { map: unknown }).map = null;
    light.shadow.needsUpdate = true;
  }, [tier, light]);
}

export function AdaptiveDpr() {
  const setDpr = useThree((s) => s.setDpr);
  // progressive quality (round nov26a): render at DPR 1 while the opening scene loads and compiles,
  // then step up to the full DPR once the loader has handed over (a resolution change, no pop)
  const [dpr, set] = useState(load.critical ? MAX_DPR : 1);
  const dprNow = useRef(dpr); // the monitor may hold an old onDecline: read the live value
  dprNow.current = dpr;
  useEffect(() => setDpr(dpr), [dpr, setDpr]);
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    // a weak GPU starts at tier 1 too (decided once, before the opening has compiled its composer)
    if (quality.pinned || quality.tier < 2) return;
    const g = gl.getContext();
    const ext = g.getExtension("WEBGL_debug_renderer_info");
    const r = String(ext ? g.getParameter(ext.UNMASKED_RENDERER_WEBGL) : g.getParameter(g.RENDERER));
    if (lowGpu(r)) setQualityTier(1);
  }, [gl]);
  useEffect(() => {
    if (dpr === MAX_DPR || load.critical) return;
    let t = 0;
    const off = subscribeLoad(() => {
      if (load.critical && !t) t = window.setTimeout(() => set(MAX_DPR), 1800);
    });
    return () => {
      off();
      clearTimeout(t);
    };
  }, [dpr]);
  return (
    <PerformanceMonitor
      bounds={() => [48, 58]}
      flipflops={4}
      onDecline={() => {
        // shed post / shadow cost (not while loading, one step per TIER_GAP_MS); on touch devices effects go
        // FIRST (the composer is most of a phone's frame and resolution reads better on a small screen),
        // elsewhere once the DPR is down to 1
        const canTier = !quality.pinned && quality.tier > 0 && load.critical && performance.now() - quality.changedAt >= TIER_GAP_MS;
        if (canTier && (TOUCH || dprNow.current <= 1)) return setQualityTier((quality.tier - 1) as 0 | 1, dprNow.current);
        if (dprNow.current > 1) set((d) => Math.max(1, +(d - 0.25).toFixed(2)));
      }}
      onIncline={() => set((d) => Math.min(MAX_DPR, +(d + 0.25).toFixed(2)))}
    />
  );
}

/** Stop the render loop when the page is hidden or the flight is scrolled out of view. */
export function PauseWhenHidden({ target: given }: { target?: HTMLElement | null }) {
  const setFrameloop = useThree((s) => s.setFrameloop);
  useEffect(() => {
    const target = given ?? document.querySelector<HTMLElement>(".flight");
    let visible = true;
    // a prerendered tour (built hidden from About, index.html) is "hidden" but must keep building
    const shown = () => !document.hidden || (document as Document & { prerendering?: boolean }).prerendering === true;
    const apply = () => setFrameloop(shown() && visible ? "always" : "never");
    const io = target
      ? new IntersectionObserver(([e]) => {
          visible = e.isIntersecting;
          apply();
        })
      : null;
    if (target) io!.observe(target);
    document.addEventListener("visibilitychange", apply);
    return () => {
      io?.disconnect();
      document.removeEventListener("visibilitychange", apply);
      setFrameloop("always");
    };
  }, [given, setFrameloop]);
  return null;
}

/** Hide props that are sub-pixel at the current camera altitude (units = 10 m). */
const LOD: Record<string, number> = {
  people: 25, hydrants: 25, bins: 25, "signals-red": 30, "signals-green": 30, newsstands: 30,
  cars: 60, taxis: 60, buses: 70, parked: 60, benches: 40, sheds: 60, lights: 60, stalls: 45, kiosks: 35, carts: 30,
};
const smoothstep01 = (x: number) => {
  const t = Math.min(1, Math.max(0, x));
  return t * t * (3 - 2 * t);
};
/** Visibility + dither fade on a prop mesh (fade uniform lives on its material). */
function setFade(o: Object3D, f: number) {
  o.visible = f > 0.004;
  const u = ((o as unknown as { material?: { userData?: { uFade?: { value: number } } } }).material?.userData?.uFade);
  if (u) u.value = f;
}

/** LOD key for a mesh name ("cars-sedan" → "cars", "parked-van" → "parked"). */
const lodKey = (name: string) => (name in LOD ? name : name.split("-")[0] in LOD ? name.split("-")[0] : null);
/**
 * Optional sub-pixel cull on a figurine LOD pair (PropsLayer farCull: NYC since nov26e #86, every city since nov27 #90).
 * `size` = the model's on-screen extent (units), `px` = the projected size (CSS px) below which the
 * whole tile (figurine AND stand-in) is dropped. Saves the many far tiles that only drew 1-px specks
 * deep in the tilt-shift blur (the opening square / Broadway: ~1/3 of the frame's draw calls).
 */
export type LodCull = { size: number; px: number };
/** `group`: further figurine meshes of the same cell sharing `lo` (Props.groupedStatics): they switch with the leader. */
/** `lo` null: cull only (round 7g: rooftop clutter has no stand-in, it just drops out below a pixel). */
type LodPair = { lo: Object3D | null; dist: number; cull?: LodCull; group?: Object3D[]; /** round 7g: cast shadows only within this distance (tile bounds) */ shadowDist?: number };
type LodItem = { o: Object3D; max: number; pair?: LodPair; lo?: number; on?: number };
/**
 * Bumped whenever prop LOD pairs are created (Props.tsx). The object list below used to refresh only every
 * 120 calls, so a locale mounted in between drew figurine AND stand-in for every tile until then (in ?capture
 * stills, built before NYC loads, for many stills). Now: rebuilt every 8 calls for a while after a bump
 * (the meshes reach the scene a commit after they're made), every call in capture mode, and every 120 as before.
 */
export const propLodGen = { v: 0 };
let lastLodT = -1;
const lodCache = new WeakMap<Scene, { list: LodItem[]; n: number; gen: number; hot: number }>();
const _c = new Vector3();
export function applyPropLod(scene: Scene, camera?: Camera) {
  const now = performance.now() / 1000, dt = lastLodT < 0 ? 0 : now - lastLodT;
  lastLodT = now;
  let st = lodCache.get(scene);
  if (st && st.gen !== propLodGen.v) {
    st.gen = propLodGen.v;
    st.hot = 120;
  }
  const n = st ? st.n++ : 0;
  if (st && st.hot > 0) st.hot--;
  if (!st || n % 120 === 0 || journey.capture || (st.hot > 0 && n % 8 === 0)) {
    // keep each mesh's item (its switch / dissolve state) across rebuilds: a rebuild never pops a dissolve
    const prev = new Map(st?.list.map((it) => [it.o, it]));
    const list: LodItem[] = [];
    scene.traverse((o) => {
      if (o.userData.lodLo || o.userData.lodMember) return; // driven by its figurine twin / the cell's leader
      const k = lodKey(o.name);
      if (k || o.userData.lod) list.push(prev.get(o) ?? { o, max: k ? LOD[k] : Infinity, pair: o.userData.lod });
    });
    st = { list, n: n + 1, gen: st?.gen ?? propLodGen.v, hot: st?.hot ?? 0 };
    lodCache.set(scene, st);
  }
  for (const it of st.list) {
    // dissolve out over the last quarter of the altitude range instead of popping
    // QA overheads (camera override) keep props: the aerial diff must see our trees / boats
    const altFade = it.max === Infinity || journey.cameraOverride ? 1 : 1 - smoothstep01((globeState.alt - it.max * 0.75) / (it.max * 0.25));
    const group = it.pair?.group;
    if (!it.pair || !camera) {
      setFade(it.o, altFade);
      if (group) for (const g of group) setFade(g, altFade);
      if (it.pair?.lo) it.pair.lo.visible = false;
      continue;
    }
    // figurine near the camera, stand-in beyond (distance to the tile's bounds). The SWITCH is decided
    // by distance with hysteresis; the dissolve runs on time (~0.35 s). It used to be a continuous
    // function of distance, so while scrolling every tile in the transition band re-dithered its
    // screen-door pattern each frame: props shimmered (bugs.md #58).
    const bs = ((group && it.pair.lo ? it.pair.lo : it.o) as unknown as { boundingSphere: Sphere | null }).boundingSphere; // a cell: its merged bounds
    const d = bs ? Math.max(0, camera.position.distanceTo(_c.copy(bs.center)) - bs.radius) : 0;
    const was = it.lo ?? (d > it.pair.dist ? 1 : 0);
    const target = was >= 0.5 ? (d > it.pair.dist * 0.86 ? 1 : 0) : d > it.pair.dist ? 1 : 0;
    const snap = journey.capture || journey.cameraOverride || dt <= 0 || dt > 0.5; // stills / big jumps: no half-dissolved frames
    it.lo = snap ? target : was + Math.sign(target - was) * Math.min(Math.abs(target - was), dt / 0.35);
    // sub-pixel cull (opt-in, LodCull): same hysteresis + timed dissolve as the switch above
    let on = 1;
    const cull = it.pair.cull, fov = (camera as unknown as { fov?: number }).fov;
    if (cull && fov) {
      const dCull = (cull.size * window.innerHeight) / (2 * Math.tan((fov * Math.PI) / 360) * cull.px);
      const wasOn = it.on ?? (d < dCull ? 1 : 0);
      const want = wasOn >= 0.5 ? (d < dCull ? 1 : 0) : d < dCull * 0.86 ? 1 : 0;
      on = it.on = snap ? want : wasOn + Math.sign(want - wasOn) * Math.min(Math.abs(want - wasOn), dt / 0.35);
    }
    setFade(it.o, altFade * (1 - it.lo) * on);
    if (it.pair.shadowDist !== undefined) it.o.castShadow = d < it.pair.shadowDist;
    if (group) for (const g of group) setFade(g, altFade * (1 - it.lo) * on);
    if (it.pair.lo) setFade(it.pair.lo, altFade * it.lo * on);
  }
}

/** ?debug: copy renderer stats (all passes of the frame) into the HUD. */
export function PerfStats() {
  const gl = useThree((s) => s.gl);
  const viewport = useThree((s) => s.viewport);
  useEffect(() => {
    gl.info.autoReset = false;
    return () => void (gl.info.autoReset = true);
  }, [gl]);
  useFrame(() => {
    perfInfo.calls = gl.info.render.calls;
    perfInfo.triangles = gl.info.render.triangles;
    perfInfo.dpr = +viewport.dpr.toFixed(2);
    gl.info.reset();
  }, 2);
  return null;
}
