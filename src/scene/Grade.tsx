/**
 * Miniature / tilt-shift grade — ONE composer for the whole app.
 *   DepthOfField (focus on the beat's look target = the story's hero)
 *   → Bloom (hint) → ACES tone map → saturation/contrast lift
 *   → TiltShift2 (horizontal sharp band, per-beat height and strength) → vignette.
 * Per-beat values come from the timeline palette via applyGrade(), so the live
 * rig and still capture share one path.
 */
import { R2, R3, R5, R6, TILT_R4, R7, R9 } from "./look";
import { WaterReflectEffect } from "./waterReflect";
import { ExposureEffect, PrintCurveEffect } from "./photoGrade";
import {
  Bloom,
  ChromaticAberration,
  BrightnessContrast,
  DepthOfField,
  EffectComposer,
  HueSaturation,
  N8AO,
  Noise,
  TiltShift2,
  createEffectComponent,
  ToneMapping,
  Vignette,
} from "@react-three/postprocessing";
import { journey, registerLoad } from "../journey";
import { BlendFunction, CopyPass, EffectPass, ToneMappingMode, type BloomEffect, type DepthOfFieldEffect, type EffectComposer as Composer } from "postprocessing";
import { roadUniforms } from "./pbr";
import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import { Mesh, PlaneGeometry, Vector2, Vector3, type WebGLRenderTarget } from "three";
import { cityUniforms } from "./city/cityMaterial";
import { load, subscribeLoad } from "../loadProgress";
import { whenIdle } from "./idle";
import { GLOBE_CENTER, GLOBE_RADIUS } from "../story/stage";
import { globeState } from "./globe/globeState";
import { SplitToneEffect } from "./splitTone";
import type { Sample } from "../story/timeline";
import { feel, pullFocus } from "./cameraFeel";
import { installAoTransparencySkip } from "./aoTransparency";
import { FastTiltShiftEffect } from "./tiltShiftFast";

type TiltShift = { start: [number, number]; end: [number, number]; blur: number };
/** round 7g: the tilt shift with a focus-band early out (tiltShiftFast.ts); `?look=r6` keeps the stock effect */
const Tilt = R7 ? createEffectComponent(FastTiltShiftEffect) : TiltShift2;

export const grade: {
  composer: Composer | null;
  tilt: TiltShift | null;
  dof: DepthOfFieldEffect | null;
  /** the quality tier's base bokeh scale (palette.dofScale multiplies it) */
  bokeh: number;
  bloom: BloomEffect | null;
  enabled: boolean;
  /** the water-reflection pass once switched in (round 7g: rested on beats with nothing to reflect) */
  reflect: { enabled: boolean } | null;
} = { composer: null, tilt: null, dof: null, bloom: null, bokeh: 3.4, enabled: true, reflect: null };
// diagnostics: live A/B of the post stack (scripts/qa/_exp.mjs-style harnesses)
if (typeof window !== "undefined") (window as unknown as { __grade?: typeof grade }).__grade = grade;

/** Round 5 photographic grade (photoGrade.ts); neutral under `?look=r4` and earlier. */
const exposure = new ExposureEffect();
const printCurve = new PrintCurveEffect();
printCurve.amount = R5 ? 1 : 0;

/** round 9 (C): a night exposure lift (stops at full night) so Times Square is legible, not crushed */
const R9_NIGHT_EV = 0.3;
const _start: [number, number] = [0, 0.45];
const _end: [number, number] = [1, 0.45];
const _limb = new Vector3();
const _gc = new Vector3(...GLOBE_CENTER);
const _gcs = new Vector3();
let lastGradeAt = 0;
/** Round 4's high-aerial clarity for this sample (0 on close / street beats, the globe, and with `?tilt=r3`). */
const aerialK = (s: Sample) => (TILT_R4 ? s.palette.aerial : 0);
export function applyGrade(s: Sample) {
  // evening beats (Times Square): LEDs / crown / storefronts bloom harder, asphalt goes wet-ish
  const eve = Math.min(1, Math.max(0, (s.palette.night - 0.75) / 0.25));
  if (grade.bloom) {
    grade.bloom.intensity = 0.3 + 0.75 * eve;
    (grade.bloom.luminanceMaterial as unknown as { threshold: number }).threshold = 0.9 - 0.22 * eve;
  }
  roadUniforms.uWet.value = eve;
  // round 7g: react-postprocessing ends the chain with a full-screen CopyPass (it adds one whenever a non-effect
  // pass such as N8AO is in the list); the last EffectPass can draw to the screen itself, same pixels, one
  // full-resolution copy fewer. Re-applied if the composer rebuilds its passes.
  const ps = R7 ? (grade.composer as unknown as { passes?: { enabled: boolean; renderToScreen: boolean }[] } | null)?.passes : undefined;
  if (ps && ps.length > 2) {
    const last = ps[ps.length - 1], prev = ps[ps.length - 2];
    if (last instanceof CopyPass && last.enabled && prev instanceof EffectPass) (last.enabled = false), (prev.renderToScreen = true);
  }
  // round 7g: the reflection pass (and its material marks) rest where the beat has nothing to reflect
  if (R7 && grade.reflect) {
    const on = s.palette.reflect > 0.001;
    if (grade.reflect.enabled !== on) (grade.reflect.enabled = on), (cityUniforms.uReflect.value = on ? 1 : 0);
  }
  exposure.ev = R5 ? s.palette.ev + EV_Q + (R6 ? 0.15 * (1 - s.palette.night) : 0) + (R9 ? R9_NIGHT_EV * eve : 0) : 0;
  // round 9 (C): at night the print toe crushed the canyon's shade to black; ease it so the street reads
  if (R9) printCurve.amount = 1 - 0.6 * eve;
  if (grade.tilt) {
    _start[1] = _end[1] = s.palette.focusY;
    grade.tilt.start = _start;
    grade.tilt.end = _end;
    grade.tilt.blur = s.palette.tiltBlur * (1 - 0.6 * aerialK(s)); // round 4: a softer band on the high aerials
  }
  if (grade.dof) {
    // Focus pulling: the story's subject; at globe altitude the desk globe's NEAR LIMB is the
    // in-focus miniature (focusing its centre would put the visible surface out of the band).
    const onGlobe = globeState.alt > 0.35 * GLOBE_RADIUS;
    _gcs.copy(_gc).add(globeState.shift); // the globe may be shifted under the far city (bugs.md #70)
    const target = onGlobe ? _limb.copy(s.pos).sub(_gcs).setLength(GLOBE_RADIUS).add(_gcs) : s.look;
    // camera feel (Dec 14): the focal distance RACKS to a new subject (a critically damped pull, cameraFeel.ts)
    // instead of jumping with it; set directly (target = null), or the effect re-reads the target every frame
    grade.dof.target = null;
    const now = performance.now();
    const dist = pullFocus(s.pos.distanceTo(target), lastGradeAt ? (now - lastGradeAt) / 1000 : 0);
    lastGradeAt = now;
    const coc = grade.dof.cocMaterial as unknown as { focusDistance: number; focusRange: number; uniforms: { cameraNear: { value: number }; cameraFar: { value: number } } };
    coc.focusDistance = dist;
    // the CoC pass linearises depth with the camera's near / far, which postprocessing copies only once at
    // mount (0.2 / 4000); the rig changes both all the time (near scales with altitude, far per locale), so
    // distances came out wrong and distant layers / the globe blurred (round nov26c): track them per frame
    const cam = (grade.dof as unknown as { camera?: { near: number; far: number } }).camera;
    if (cam) {
      coc.uniforms.cameraNear.value = cam.near;
      coc.uniforms.cameraFar.value = cam.far;
    }
    // narrow, photographic focal plane; round 4 (the client, Dec 14: "do both"): on the high aerials the plane opens up
    // (×8 at aerial 1) and the bokeh eases, so whole blocks read sharp and only the far / near edges go soft
    const ak = aerialK(s);
    coc.focusRange = Math.max(1.5, dist * (0.3 + 2.2 * ak));
    grade.dof.bokehScale = grade.bokeh * s.palette.dofScale * (1 - 0.7 * ak); // long-lens shots soften the DOF and lean on the tilt band
  }
}

/** Chromatic aberration offset (UV) at the frame's corners. */
const CA_OFFSET = new Vector2(0.0011, 0.0007);
/** `?off=ao,dof,bloom,tilt,vignette` drops individual effects (diagnostics only; camera feel: cameraFeel.ts). */
/** `?ev=-0.3` offsets every beat's exposure (diagnostics: tuning palette.ev). */
const EV_Q = typeof location !== "undefined" ? +(new URLSearchParams(location.search).get("ev") ?? 0) || 0 : 0;
const OFF = new Set((typeof location !== "undefined" ? new URLSearchParams(location.search).get("off") ?? "" : "").split(","));

export function Grade({ quality = "high" }: { quality?: "high" | "low" }) {
  const high = quality === "high";
  const splitTone = useMemo(() => new SplitToneEffect({ amount: 0.2 }), []);
  // round 6: screen-space reflections on the water (waterReflect.ts), full tier only
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const waterReflect = useMemo(() => {
    if (!R6 || !high || OFF.has("ssr")) return null;
    const e = new WaterReflectEffect();
    e.blendMode.blendFunction = BlendFunction.DST; // left out of its pass's shader until switched on (below)
    return e;
  }, [high]);
  if (waterReflect) waterReflect.camera = camera;
  // ...kept off the loading path: its program (a long ray march) took ~250 ms to link on the critical path. The effect
  // starts out of the shader (DST: the pass skips); once the opening is ready and the page idle, it is switched in
  // with its pass held back while the program compiles in parallel (compileAsync: KHR_parallel_shader_compile, no
  // main-thread stall), then the pass and the materials' alpha marks (cityUniforms.uReflect) go on together
  useEffect(() => {
    if (!waterReflect) return;
    let alive = true;
    cityUniforms.uReflect.value = 0;
    const still = journey.capture || journey.shotP != null; // stills / QA: switched in at once, and the still waits for it
    const job = (async () => {
      if (!still) {
        await new Promise<void>((ok) => {
          if (load.critical) return ok();
          const off = subscribeLoad(() => load.critical && (off(), ok()));
        });
        await whenIdle(3000);
      }
      type P = { enabled: boolean; fullscreenMaterial?: unknown; effects?: unknown[] };
      let pass: P | undefined;
      for (let f = 0; alive && !pass && f < 300; f++) {
        pass = (grade.composer as unknown as { passes?: P[] } | null)?.passes?.find((p) => p.effects?.includes(waterReflect));
        if (!pass) await new Promise((r) => requestAnimationFrame(r));
      }
      if (!alive || !pass) return;
      const inputBuffer = (grade.composer as unknown as { inputBuffer?: WebGLRenderTarget }).inputBuffer ?? null;
      pass.enabled = false;
      waterReflect.blendMode.blendFunction = BlendFunction.NORMAL; // → the pass rebuilds its shader
      // round 10: no normals, like postprocessing's fullscreen triangle: `vertexNormals` is in the program key, so with
      // them this compiled a variant the pass never draws and the real one linked on the first reflected frame
      const quadGeo = new PlaneGeometry(2, 2).deleteAttribute("normal");
      const quad = new Mesh(quadGeo, pass.fullscreenMaterial as Mesh["material"]);
      quad.frustumCulled = false;
      const prev = gl.getRenderTarget();
      gl.setRenderTarget(inputBuffer); // the pass draws offscreen: key the program as it will run
      const compiled = gl.compileAsync(quad, camera).catch((e) => console.warn("[reflections]", e));
      gl.setRenderTarget(prev);
      await compiled;
      quad.geometry.dispose();
      pass.enabled = true;
      cityUniforms.uReflect.value = 1;
      grade.reflect = pass;
    })();
    if (still) registerLoad(job);
    return () => {
      alive = false;
      grade.reflect = null;
    };
  }, [waterReflect, gl, camera]);
  // round 7g: N8AO's transparency re-render only on frames with something transparent on screen (aoTransparency.ts)
  useEffect(() => {
    if (!R7 || OFF.has("ao")) return;
    let alive = true;
    void (async () => {
      for (let f = 0; alive && f < 600; f++) {
        const passes = (grade.composer as unknown as { passes?: unknown[] } | null)?.passes ?? [];
        if (passes.some((p) => installAoTransparencySkip(p) || (p as { __aoT?: true }).__aoT)) return;
        await new Promise((r) => requestAnimationFrame(r));
      }
    })();
    return () => void (alive = false);
  }, []);
  return (
    <EffectComposer
      ref={(c) => {
        grade.composer = (c as unknown as Composer) ?? null;
      }}
      multisampling={high ? 4 : 0}
    >
      {waterReflect ? <primitive object={waterReflect} dispose={null} /> : <></>}
      {/* soft ambient occlusion: contact shadows that make the model read as physical (round 6: more reach (1.4, not 2.0: at 2.0 it haloed silhouettes over water / ground, Dec 15) and
          deeper, so street canyons, building bases and tree crowns sit in their own shade) */}
      {OFF.has("ao") ? <></> : <N8AO halfRes aoRadius={R6 ? 1.4 : R3 ? 1.05 : 0.7} distanceFalloff={R6 ? 1.0 : R3 ? 0.95 : 0.8} intensity={high ? (R6 ? 3.3 : R3 ? 2.7 : 2.4) : R6 ? 2.4 : R3 ? 2.0 : 1.8} quality={high ? "medium" : "low"} />}
      {OFF.has("dof") ? <></> : <DepthOfField
        ref={(e) => {
          grade.dof = e ?? null;
          grade.bokeh = high ? 3.4 : 1.8;
        }}
        focusDistance={30}
        focusRange={20}
        bokehScale={high ? 3.4 : 1.8}
        resolutionScale={0.5}
      />}
      {OFF.has("bloom") ? <></> : <Bloom ref={(e) => void (grade.bloom = (e as unknown as BloomEffect) ?? null)} intensity={0.3} luminanceThreshold={0.9} luminanceSmoothing={0.2} mipmapBlur />}
      <primitive object={exposure} dispose={null} />
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      <primitive object={printCurve} dispose={null} />
      {/* round 2 (photoreal pass): the material colours carry the image now, the grade only nudges them (was +0.22 / +0.12, the "toy" look) */}
      {/* round 7 (B2, "bolder"): the miniature's toy saturation / contrast, back up from round 2's restraint */}
      <HueSaturation saturation={R7 ? 0.15 : R2 ? 0.08 : 0.22} />
      <BrightnessContrast brightness={R7 ? 0.0 : 0.015} contrast={R7 ? 0.15 : R2 ? 0.07 : 0.12} />
      <primitive object={splitTone} dispose={null} />
      {OFF.has("tilt") ? <></> : <Tilt
        ref={(e) => {
          grade.tilt = (e as unknown as TiltShift) ?? null;
        }}
        blur={0.16}
        taper={0.3}
        start={[0, 0.45]}
        end={[1, 0.45]}
        samples={high ? 12 : 6}
        direction={[0, 1]}
      />}
      {/* camera feel (Dec 14): a light lateral colour fringe toward the frame's edges, as a real lens shows
          (radial, none at the centre); full tier only (cameraFeel.ts, `?off=ca`) */}
      {high && feel.ca() ? <ChromaticAberration offset={CA_OFFSET} radialModulation modulationOffset={0.35} /> : <></>}
      {OFF.has("vignette") ? <></> : <Vignette offset={0.3} darkness={0.5} />}
      {/* very fine grain: reads as a photographic print, hides banding in skies + bokeh */}
      <Noise premultiply blendFunction={BlendFunction.OVERLAY} opacity={journey.noGrain ? 0 : high ? 0.08 : 0.05} />
    </EffectComposer>
  );
}
