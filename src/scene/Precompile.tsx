/**
 * Staged reveal: freshly built content stays hidden until everything its first visible frame would do has
 * been done — every program variant compiled + linked (compileReady: renderer.compile, then a poll of
 * KHR_parallel_shader_compile per program instead of blocking), each variant's GPU pipeline created by a real draw,
 * vertex buffers / VAOs uploaded, bounding spheres computed — then appears. Without it the first frame that
 * drew a new locale linked ~20 programs synchronously (150-190 ms stalls, Nov 24) and later still uploaded
 * hundreds of geometries + linked the variants compile() never saw at once (50 ms frames on arrival at
 * the lakeshore / Boston, nov26e #80).
 */
import { useThree } from "@react-three/fiber";
import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { BackSide, DoubleSide, FrontSide, MeshDepthMaterial, WebGLRenderTarget, type BufferGeometry, type Camera, type Group, type Material, type Mesh, type Object3D, type Scene, type Side, type WebGLRenderer } from "three";
import { journey, registerLoad, releaseStaging } from "../journey";
import { useLoadScope } from "./loadScope";
import { load } from "../loadProgress";
import { yieldToMain } from "./idle";
import { curveTree, curveUniforms } from "./curve";
import { grade } from "./Grade";

/**
 * The scene is drawn into the post-processing composer's buffer, and three keys programs on the CURRENT
 * render target (screen = sRGB + tone mapping; offscreen = working colour space, none), so compiles and
 * warm-up draws bind an offscreen target. It is a 1×1 copy of the composer's input buffer (half float,
 * 4× MSAA, its depth attachment): the GPU pipeline a first draw creates (ANGLE / Metal builds them at draw
 * time, keyed on the attachment formats + sample count; ~75 ms each on the GPU thread, measured) is then the
 * one the real frame needs.
 */
let offscreen: WebGLRenderTarget | null = null;
let offscreenFrom: unknown = null;
function target(): WebGLRenderTarget {
  const input = (grade.composer as unknown as { inputBuffer?: WebGLRenderTarget } | null)?.inputBuffer ?? null;
  if (!offscreen || offscreenFrom !== input) {
    offscreen?.dispose();
    offscreen = input ? input.clone() : new WebGLRenderTarget(1, 1);
    offscreen.setSize(1, 1);
    offscreenFrom = input;
  }
  return offscreen;
}
const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));

/**
 * One main-thread budget per FRAME shared by every staged warm-up (nov26e #80): a locale mounts several
 * <Staged> layers at once (base plane, surrounds, corridor bands, the city, …) and each spent its own
 * slice in the same frame — 7 programs issued in one 81–85 ms frame as the hometown mounted. `slot()` waits
 * until the current frame has budget left; `spend()` books the work done. Unpaced (`rush`) work skips it.
 */
const FRAME_BUDGET = 7;
/**
 * Round 11 B: the budget adapts to the frame it lands in. A flat 7 ms on top of a heavier hold (round 11's the far city
 * hold, ~8-9 ms of its own) pushed the frames that streamed the hometown in to 16-20 ms. The frame's own cost (start of
 * the frame → end of its last render call, minus the warm-up work booked in it) is metered on the renderer, and a
 * frame gets at most FRAME_TARGET minus that, between FRAME_FLOOR and FRAME_BUDGET (light frames keep the full 7 ms).
 */
const FRAME_TARGET = 15, FRAME_FLOOR = 2.5;
let frameNo = 0, budgetFrame = -1, spent = 0, ticking = false;
let frameStart = 0, lastRenderEnd = 0, baseCost = 0;
function tick(t: number) {
  // close the frame that just ended: its own cost, without the warm-up work booked in it
  if (lastRenderEnd > frameStart && frameStart > 0) baseCost = Math.max(0, lastRenderEnd - frameStart - (budgetFrame === frameNo ? spent : 0));
  frameStart = t;
  frameNo++;
  requestAnimationFrame(tick);
}
const metered = new WeakSet<WebGLRenderer>();
/** time the end of every render call (main frame, shadow and post passes) for the adaptive budget */
function meter(gl: WebGLRenderer) {
  if (metered.has(gl)) return;
  metered.add(gl);
  const render = gl.render.bind(gl);
  gl.render = (scene, camera) => {
    render(scene, camera);
    lastRenderEnd = performance.now();
  };
}
const budget = () => Math.min(FRAME_BUDGET, Math.max(FRAME_FLOOR, FRAME_TARGET - baseCost));
async function slot() {
  if (!ticking && typeof requestAnimationFrame !== "undefined") (ticking = true), requestAnimationFrame(tick);
  for (;;) {
    if (frameNo !== budgetFrame) (budgetFrame = frameNo), (spent = 0);
    if (spent < budget()) return;
    await nextFrame();
  }
}
const spend = (ms: number) => void (spent += ms);
/** under the loader, stills, or the camera parked at a load gate: no pacing (see warmUp) */
const rushing = () => !load.critical || load.holding != null || journey.capture || journey.shotP != null;

/**
 * compile(obj, camera, targetScene) collects the lights with targetScene.traverseVisible() — the WHOLE
 * scene (every locale's meshes, props, figurines) on every call: 30–55 ms per compiled material in the
 * entry-gate profile (nov26e #80), most of each staged-compile stall. The scene's lights (Rig.tsx Lights:
 * the sun + the hemisphere) are its direct children, so for the duration of a compile the scene's traversal
 * visits only those (an own-property shadow of the method, deleted right after). Same scene object = same
 * render state, so the lights-state version the materials are stamped with matches the real render's.
 */
type Lightish = Object3D & { isLight?: boolean };
const sceneLights = (scene: Scene) => scene.children.filter((c) => c.visible && (c as Lightish).isLight);
function withLightsOnly<T>(scene: Scene, fn: () => T): T {
  const lights = sceneLights(scene);
  scene.traverseVisible = (cb: (o: Object3D) => void) => lights.forEach(cb);
  try {
    return fn();
  } finally {
    delete (scene as Partial<Pick<Scene, "traverseVisible">>).traverseVisible;
  }
}

/** compileAsync resolves only once every program reports ready; if one of its materials is disposed in the
 *  meantime three's poll throws inside a timer and the promise never settles: never let that hang a reveal. */
const capped = (p: Promise<unknown>, ms = 5000) => Promise.race([p.catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);

/**
 * Round 10b: compile `obj` and wait until every PROGRAM it needs has finished its parallel compile + link.
 * renderer.compileAsync waits per MATERIAL, on `properties.get(material).currentProgram`: whichever variant that
 * material was compiled (or drawn) for LAST. Every warm-up compiles one material for several variants (instanced or
 * not, instance colours, other attribute layouts) and the shadow-depth warm-up compiles one shared depth material for
 * every caster variant, so all but the last variant were never waited for, and the real frame drawing the camera into
 * them could beat the driver: its first use (three's getProgramInfoLog / getUniforms) then blocked until the compile
 * finished, 33-45 ms on fast scrolls into Broadway and the far city (perf-round10-REPORT.md). Here the wait is on the
 * program objects themselves: every program the compile created (renderer.info.programs, before vs after) plus each
 * compiled material's current one (a cached program can still be compiling for an earlier warm-up). A program that
 * is released meanwhile (gone from info.programs) counts as done; the 5 s cap still guards the reveal. Each program's
 * first use is done here too, as soon as it is ready (below).
 */
type ProgramLike = { isReady(): boolean; getUniforms(): unknown; getAttributes(): unknown };
export function compileReady(gl: WebGLRenderer, obj: Object3D, camera: Camera, scene: Scene): Promise<unknown> {
  const info = gl.info as unknown as { programs: ProgramLike[] | null };
  const before = new Set(info.programs ?? []);
  const progs = new Set<ProgramLike>();
  // the compile itself is synchronous; only the wait is async
  const mats = withLightsOnly(scene, () => gl.compile(obj, camera, scene));
  for (const p of info.programs ?? []) if (!before.has(p)) progs.add(p);
  mats.forEach((m) => {
    const p = (gl.properties.get(m) as { currentProgram?: ProgramLike }).currentProgram;
    if (p) progs.add(p);
  });
  return capped(
    new Promise<void>((resolve) => {
      const check = () => {
        const live = new Set(info.programs ?? []);
        const t0 = performance.now();
        for (const p of progs) {
          if (live.has(p) && !p.isReady()) continue;
          if (performance.now() - t0 > 4) break; // the rest next tick: one long task per program at most, not a pile-up
          // first use now (three's onFirstUse: info logs + the active uniform / attribute lists), not on the frame that
          // first draws it: these are synchronous round trips to the GPU process, which wait behind whatever it is
          // busy with — a shadow-depth program (never drawn by the warm-up, which suspends the shadow map) first used
          // on the arrival into Boston, while Boston's own warm-up kept the GPU process busy, spent 37-45 ms there
          if (live.has(p)) p.getUniforms(), p.getAttributes();
          progs.delete(p);
        }
        if (progs.size === 0) resolve();
        else setTimeout(check, 10);
      };
      check();
    }),
  );
}

export function compileLikeRender(gl: WebGLRenderer, obj: Object3D, camera: Camera, scene: Scene) {
  const prev = gl.getRenderTarget();
  if (!journey.noPost) gl.setRenderTarget(target());
  try {
    return compileReady(gl, obj, camera, scene);
  } finally {
    gl.setRenderTarget(prev);
  }
}

/**
 * Shadow-pass programs: the shadow map draws each caster with its depth material
 * (customDepthMaterial, else a plain MeshDepthMaterial) after copying state from
 * the caster's main material (side via shadowSide, map, alphaMap/Test, clipping,
 * displacement) — all part of the program key — into an offscreen target.
 * compile() never visits these, so mirror WebGLShadowMap.getDepthMaterial here,
 * one compile per unique variant. (Programs are cached by key, so our plain depth
 * material shares three's internal one's program.)
 */
const plainDepth = new MeshDepthMaterial();
const SHADOW_SIDE: Record<Side, Side> = { [FrontSide]: BackSide, [BackSide]: FrontSide, [DoubleSide]: DoubleSide };
type DepthLike = Material & Partial<Record<"map" | "alphaMap" | "displacementMap", unknown>> & { displacementScale?: number; displacementBias?: number; wireframe?: boolean; alphaToCoverage: boolean };

function mirrorShadowState(depth: DepthLike, main: DepthLike) {
  depth.visible = main.visible;
  depth.wireframe = main.wireframe;
  depth.side = main.shadowSide !== null ? main.shadowSide : SHADOW_SIDE[main.side];
  depth.alphaMap = main.alphaMap;
  depth.alphaTest = main.alphaToCoverage === true ? 0.5 : main.alphaTest;
  depth.map = main.map;
  depth.clipShadows = main.clipShadows;
  depth.clippingPlanes = main.clippingPlanes;
  depth.clipIntersection = main.clipIntersection;
  depth.displacementMap = main.displacementMap;
  depth.displacementScale = main.displacementScale;
  depth.displacementBias = main.displacementBias;
}

export async function compileShadowDepth(gl: WebGLRenderer, obj: Object3D, camera: Camera, scene: Scene) {
  const seen = new Set<string>();
  const list: Mesh[] = [];
  obj.traverse((o) => {
    const m = o as Mesh;
    // hidden ones too: altitude / reach LOD toggles props' visibility after reveal, and their depth
    // variants (propdepth-PROP_MOVING|curved …) linked on first draw on a globe hop (nov26e #80)
    if (!m.isMesh || !m.castShadow) return;
    const main = (Array.isArray(m.material) ? m.material[0] : m.material) as DepthLike;
    const depth = (m.customDepthMaterial ?? plainDepth) as DepthLike;
    const inst = m as Mesh & { isInstancedMesh?: boolean; instanceColor?: unknown };
    const key = [depth.uuid, main.side, main.shadowSide, (main.map as { uuid?: string } | null)?.uuid, main.alphaTest, inst.isInstancedMesh, !!inst.instanceColor, Object.keys(m.geometry.attributes).join()].join("|");
    if (seen.has(key)) return;
    seen.add(key);
    list.push(m);
  });
  const compiled: Promise<unknown>[] = [];
  for (const m of list) {
    if (!rushing()) await slot();
    const t0 = performance.now();
    const main = (Array.isArray(m.material) ? m.material[0] : m.material) as DepthLike;
    const depth = (m.customDepthMaterial ?? plainDepth) as DepthLike;
    mirrorShadowState(depth, main);
    // compile this one object with the depth material (children parked so only it is visited)
    const material = m.material, kids = m.children;
    const prev = gl.getRenderTarget();
    gl.setRenderTarget(target());
    m.material = depth;
    m.children = [];
    // round 10: three draws the shadow map with an EMPTY scene (WebGLShadowMap: renderBufferDirect(shadowCamera, null,
    // …) → no fog, no environment), and the fog is part of the program key (`fog` / `fogExp2`, even for depth
    // materials that don't use it). Compiled against the real (fogged) scene, every variant here was one the shadow
    // pass never asks for, and the real one linked synchronously the first time a caster reached the shadow map:
    // 15-40 ms frames on arrival (the college town's people, the far city's port, Boston's boats, NYC landmarks; scroll-perf.mjs)
    const fog = scene.fog, env = scene.environment;
    scene.fog = null;
    scene.environment = null;
    try {
      // round 10b: per program, not per material (the depth material is shared: see compileReady)
      compiled.push(compileReady(gl, m, camera, scene));
    } finally {
      scene.fog = fog;
      scene.environment = env;
      m.material = material;
      m.children = kids;
      gl.setRenderTarget(prev);
    }
    spend(performance.now() - t0);
  }
  return Promise.all(compiled);
}

/**
 * At rest = the damped progress has caught up with where the camera is heading (journey.targetP: the raw
 * scroll, capped by the load gate) for a few frames. A camera waiting at a gate with the scroll ahead of it
 * IS at rest: comparing with the raw scroll kept every staged compile waiting out its full timeout there,
 * one material at a time — minutes held at the Boston gate in the entry gate (nov26e #80).
 */
const isSettled = () => journey.capture || journey.shotP != null || Math.abs(journey.targetP - journey.p) < 2e-4;
export async function whenSettled(maxWait = 6000) {
  if (isSettled()) return; // fast path: nothing moving (loading, holds) — no frame waits at all
  const t0 = performance.now();
  for (let ok = 0; performance.now() - t0 < maxWait; await nextFrame()) {
    if (!isSettled()) ok = 0;
    else if (++ok >= 4) return;
  }
}

/**
 * Warm-up (nov26e #80). For the hidden content under `roots`:
 *  1. compile every program VARIANT: compile() prepares only the first object per material, but the program
 *     also depends on the object (instanced or not, instance colours, vertex colours / tangents …), so one
 *     compile per (material, object layout) — the rest used to link synchronously on the first real frame.
 *     Issuing a compile costs a few ms of JS (the link runs on the driver's threads): a time budget per frame.
 *  2. draw one object per variant into the offscreen target: the GPU pipeline objects (built at first draw,
 *     ~75 ms each on the GPU thread — a dropped frame whatever the main thread does) — ONLY while the camera
 *     is at rest, adaptively a few per frame, so no pipeline build ever lands mid-flight.
 *  3. draw everything else in small batches (vertex buffers + VAOs; computing bounding spheres first, as the
 *     first culled frame would): cheap per object, a time / byte budget per frame, also while moving.
 * Draws swap the scene's children for [lights, batch] for the one synchronous render call (same scene =
 * same fog / environment / render state), with matrix updates and the shadow map suspended.
 */
type Drawable = Object3D & { isMesh?: boolean; isPoints?: boolean; isLine?: boolean; isInstancedMesh?: boolean; isBatchedMesh?: boolean; instanceColor?: unknown; geometry?: BufferGeometry; material?: Material | Material[]; boundingSphere?: unknown; computeBoundingSphere?: () => void };
/**
 * Round 8 (the client: "gets stuck for a second"): how long, in total, one warm-up waits for the camera to come to rest
 * before drawing its pipelines anyway. Was 8 s: a reader who keeps scrolling never lets the camera rest, so every
 * staged layer sat out the full 8 s and the place was ready only once the camera had parked at its load gate (the
 * hold pill, ~1.5 s at each of the college town, Boston and the hometown at 9 Mbps). With the pipelines keyed by program (below)
 * a layer has a few dozen to build, not ~1400, and the hitch trace (scripts/qa/hitch-trace.mjs) shows them drawn
 * mid-flight without a frame over 50 ms; the per-frame back-off after a slow frame stays.
 */
const MOTION_BUDGET = 600;
const warmed = new Set<string>(); // pipelines already drawn (session-wide: programs are shared across locales)

/**
 * What the GPU pipeline a draw creates depends on (ANGLE / Metal build it at first draw): the linked program, the
 * vertex layout, the blend state. Not the material: hundreds of materials share a program (each locale's city /
 * prop / ground variants), and keying by material drew ~1400 "cold" variants for the college town alone, 8 per two frames.
 * Falls back to the material key if the program isn't known yet.
 */
function pipelineKey(gl: WebGLRenderer, o: Drawable, fallback: string) {
  const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
  const progs: string[] = [];
  for (const m of mats) {
    const prog = (gl.properties.get(m) as { currentProgram?: { id: number } }).currentProgram;
    if (!prog) return fallback;
    progs.push(`${prog.id}:${m.blending}:${m.transparent ? 1 : 0}:${m.premultipliedAlpha ? 1 : 0}`);
  }
  return `${progs.join("+")}|${fallback.slice(fallback.indexOf("|") + 1)}`;
}

function variantKey(o: Drawable) {
  const g = o.geometry;
  const mats = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
  const attrs = g ? Object.keys(g.attributes).sort().map((k) => `${k}${g.attributes[k].itemSize}`).join(",") : "";
  return `${mats.map((m) => m.uuid).join("+")}|${o.isInstancedMesh ? 1 : 0}${o.instanceColor ? 1 : 0}${o.isBatchedMesh ? 1 : 0}${o.isPoints ? "p" : o.isLine ? "l" : "m"}|${attrs}|${g?.index ? 1 : 0}`;
}
const bytesOf = (o: Drawable) => {
  const g = o.geometry;
  if (!g) return 0;
  let n = (g.index?.array as { byteLength?: number } | undefined)?.byteLength ?? 0;
  for (const k in g.attributes) n += (g.attributes[k] as unknown as { array?: { byteLength?: number } }).array?.byteLength ?? 0;
  return n;
};

/** Run `fn` with the scene's children temporarily = the lights + `batch` (synchronously; restored after). */
function withBatch<T>(gl: WebGLRenderer, scene: Scene, batch: Drawable[], fn: () => T): T {
  const kids = scene.children, mwa = scene.matrixWorldAutoUpdate;
  const sm = gl.shadowMap, au = sm.autoUpdate, nu = sm.needsUpdate;
  const prev = gl.getRenderTarget(), autoReset = gl.info.autoReset;
  const culled = batch.map((o) => o.frustumCulled), shown = batch.map((o) => o.visible);
  batch.forEach((o) => ((o.frustumCulled = false), (o.visible = true)));
  scene.children = [...sceneLights(scene), ...batch];
  scene.matrixWorldAutoUpdate = false;
  sm.autoUpdate = sm.needsUpdate = false;
  gl.info.autoReset = false;
  gl.setRenderTarget(target());
  try {
    return fn();
  } finally {
    gl.setRenderTarget(prev);
    gl.info.autoReset = autoReset;
    sm.autoUpdate = au;
    sm.needsUpdate = nu;
    scene.matrixWorldAutoUpdate = mwa;
    scene.children = kids;
    batch.forEach((o, i) => ((o.frustumCulled = culled[i]), (o.visible = shown[i])));
  }
}
function drawBatch(gl: WebGLRenderer, scene: Scene, camera: Camera, batch: Drawable[]) {
  for (const o of batch) {
    // what the first culled frame would compute (getX/getY/getZ over every vertex)
    if (o.geometry && !o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
    if ((o.isInstancedMesh || o.isBatchedMesh) && !o.boundingSphere) o.computeBoundingSphere?.();
  }
  if (journey.noPost) return; // diagnostics mode renders straight to the screen: CPU-side parts only
  withBatch(gl, scene, batch, () => gl.render(scene, camera));
}

/** Per warm-up timings (ms) for the hitch / hold traces (scripts/qa/hitch-trace.mjs reads window.__warm). */
type WarmLog = { name: string; at: number; compile: number; restWait: number; pipelines: number; buffers: number; variants: number; cold: number };
const warmLog: WarmLog[] = [];
if (typeof window !== "undefined") (window as unknown as { __warm: WarmLog[] }).__warm = warmLog;

export async function warmUp(gl: WebGLRenderer, roots: Object3D[], camera: Camera, scene: Scene, alive: () => boolean = () => true, name = "") {
  const log: WarmLog = { name, at: Math.round(performance.now()), compile: 0, restWait: 0, pipelines: 0, buffers: 0, variants: 0, cold: 0 };
  warmLog.push(log);
  let tPhase = performance.now();
  const list: Drawable[] = [];
  // every renderable, including currently hidden ones (LOD / reach toggles show them later: drawn here
  // with visibility forced on for the warm-up draw)
  for (const r of roots) r.traverse((o) => void (((o as Drawable).isMesh || (o as Drawable).isPoints || (o as Drawable).isLine) && (o as Drawable).material && list.push(o as Drawable)));
  // under the loader (the opening scene, before hand-off) nothing is on screen yet: no pacing, the sooner
  // the better (the loader's critical path, nov26a); likewise for stills / captures, and while the camera is
  // parked at a load gate waiting for a place (the hold pill shows; a slow frame on the still globe beats a
  // longer hold, #84)
  const rush = rushing;
  const reps = new Map<string, Drawable>();
  for (const o of list) {
    const k = variantKey(o);
    if (!reps.has(k)) reps.set(k, o);
  }
  // 1. compile each variant (≤ ~6 ms of compile issuing per frame)
  const pending: Promise<unknown>[] = [];
  for (const o of reps.values()) {
    if (!alive()) return;
    if (!rush()) await slot();
    const t0 = performance.now();
    pending.push(compileLikeRender(gl, o, camera, scene));
    spend(performance.now() - t0);
  }
  await Promise.all(pending);
  log.variants = reps.size;
  log.compile = Math.round(performance.now() - tPhase);
  tPhase = performance.now();
  // 2. pipelines: one draw per not-yet-drawn variant, at rest only (adaptive: back off after a slow frame)
  const pipes = new Map<string, Drawable>();
  for (const [k, o] of reps) {
    const pk = pipelineKey(gl, o, k);
    if (!pipes.has(pk)) pipes.set(pk, o);
  }
  const cold = [...pipes].filter(([k]) => !warmed.has(k));
  // waiting for the camera to come to rest is budgeted per warm-up (i.e. per locale / staged layer), not
  // per draw: after MOTION_BUDGET ms of waiting in total the rest is drawn regardless, so a reveal (and
  // the `staging` hold the load gate waits on) can never be held up for long by scrolling (cf. #84)
  let k = 2, budget = MOTION_BUDGET;
  for (let i = 0; i < cold.length; ) {
    if (!alive()) return;
    // under the loader / for stills: all at once. Held at a gate: no waiting for rest (the camera is parked),
    // but still a frame per batch (all at once put ~2500 geometries / 77 MB into one frame on the hometown hop)
    const unpaced = !load.critical || journey.capture || journey.shotP != null;
    if (unpaced) k = cold.length;
    else if (!rush() && budget > 0) {
      const w = performance.now();
      await whenSettled(budget);
      budget -= performance.now() - w;
      log.restWait += Math.round(performance.now() - w);
    }
    const batch: typeof cold = [];
    for (let bytes = 0; i < cold.length && batch.length < k && (unpaced || bytes < 24e6 || !batch.length); i++) {
      bytes += bytesOf(cold[i][1]);
      batch.push(cold[i]);
    }
    drawBatch(gl, scene, camera, batch.map(([, o]) => o));
    batch.forEach(([key]) => warmed.add(key));
    if (unpaced) continue;
    if (rush()) {
      // held: one byte-capped batch per frame, growing fast (a long hold is worse than a slow globe frame)
      await nextFrame();
      k = Math.min(64, k * 2);
      continue;
    }
    const a = await nextFrame(), b = await nextFrame();
    k = b - a > 34 ? 1 : Math.min(8, k * 2);
  }
  log.cold = cold.length;
  log.pipelines = Math.round(performance.now() - tPhase);
  tPhase = performance.now();
  // 3. everything else: buffers / VAOs / bounds, a few ms + ≤ 24 MB per frame
  let n = 8;
  for (let i = 0; i < list.length; ) {
    if (!alive()) return;
    const batch: Drawable[] = [];
    let bytes = 0;
    while (i < list.length && batch.length < n && (bytes < 24e6 || !batch.length)) {
      const o = list[i++];
      bytes += bytesOf(o);
      batch.push(o);
    }
    // under the loader / for stills: back to back; otherwise the shared frame budget — also while held at
    // a gate, where back-to-back uploads put ~100 MB into one 65 ms frame on the hometown hop
    const unpaced = !load.critical || journey.capture || journey.shotP != null;
    if (!unpaced) await slot();
    const s = performance.now();
    drawBatch(gl, scene, camera, batch);
    const ms = performance.now() - s;
    spend(ms);
    n = Math.max(1, Math.min(256, Math.round(ms < 2 ? n * 2 : ms > 6 ? n / 2 : n)));
    if (unpaced) await yieldToMain();
  }
  log.buffers = Math.round(performance.now() - tPhase);
}

const released = new WeakSet<object>();

/** `counted`: the token is a buildLocale() result, which holds `staging` until revealed. Static content
 *  (base planes, surround imagery) passes false so it never releases another build's hold. */
export function Staged({ token, name, children, counted = true, onShown }: { token: unknown; name?: string; children: ReactNode; counted?: boolean; onShown?: () => void }) {
  const ref = useRef<Group>(null);
  // read renderer / scene / camera at call time: depending on their identities restarted
  // (and could cancel) the compile mid-way, leaving a locale hidden (bugs.md #37)
  const get = useThree((s) => s.get);
  const [shown, setShown] = useState(false);
  const scope = useLoadScope();
  useLayoutEffect(() => {
    const root = ref.current;
    if (!token || !root) return;
    meter(get().gl);
    let alive = true;
    registerLoad(
      (async () => {
        try {
          const { gl, scene, camera } = get();
          // the curved-world patch is part of every program key; LocaleGate would attach it a few
          // frames after reveal (forcing a recompile), so attach it now (idempotent)
          curveTree(root, curveUniforms.uCurve.value > 0.002);
          for (const child of [...root.children]) {
            if (!alive) return;
            await compileShadowDepth(gl, child, camera, scene).catch(() => undefined);
            await yieldToMain();
          }
          if (!alive) return;
          await warmUp(gl, [...root.children], camera, scene, () => alive, `${scope ?? ""}:${name ?? ""}`);
        } finally {
          // never leave content hidden: worst case it compiles on first draw
          if (alive) {
            setShown(true);
            onShown?.();
            // release the "built but not yet revealed" hold (once per build result)
            if (counted && !released.has(token as object)) {
              released.add(token as object);
              releaseStaging(scope);
            }
          }
        }
      })(),
      scope,
    );
    return () => {
      alive = false;
    };
  }, [token, get, scope]);
  return (
    <group ref={ref} name={name} visible={shown}>
      {children}
    </group>
  );
}
