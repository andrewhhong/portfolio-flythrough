/**
 * Miniature / tilt-shift grade — ONE composer for the whole app.
 *   DepthOfField (focus on the beat's look target = the story's hero)
 *   → Bloom (hint) → ACES tone map → saturation/contrast lift
 *   → TiltShift2 (horizontal sharp band, per-beat height and strength) → vignette.
 * Per-beat values come from the timeline palette via applyGrade(), so the live
 * rig and still capture share one path.
 */
import { R2, R3, TILT_R4 } from "./look";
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
  ToneMapping,
  Vignette,
} from "@react-three/postprocessing";
import { journey } from "../journey";
import { BlendFunction, ToneMappingMode, type BloomEffect, type DepthOfFieldEffect, type EffectComposer as Composer } from "postprocessing";
import { roadUniforms } from "./pbr";
import { useMemo } from "react";
import { Vector2, Vector3 } from "three";
import { GLOBE_CENTER, GLOBE_RADIUS } from "../story/stage";
import { globeState } from "./globe/globeState";
import { SplitToneEffect } from "./splitTone";
import type { Sample } from "../story/timeline";
import { feel, pullFocus } from "./cameraFeel";

type TiltShift = { start: [number, number]; end: [number, number]; blur: number };

export const grade: {
  composer: Composer | null;
  tilt: TiltShift | null;
  dof: DepthOfFieldEffect | null;
  /** the quality tier's base bokeh scale (palette.dofScale multiplies it) */
  bokeh: number;
  bloom: BloomEffect | null;
  enabled: boolean;
} = { composer: null, tilt: null, dof: null, bloom: null, bokeh: 3.4, enabled: true };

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
const OFF = new Set((typeof location !== "undefined" ? new URLSearchParams(location.search).get("off") ?? "" : "").split(","));

export function Grade({ quality = "high" }: { quality?: "high" | "low" }) {
  const high = quality === "high";
  const splitTone = useMemo(() => new SplitToneEffect({ amount: 0.2 }), []);
  return (
    <EffectComposer
      ref={(c) => {
        grade.composer = (c as unknown as Composer) ?? null;
      }}
      multisampling={high ? 4 : 0}
    >
      {/* soft ambient occlusion: contact shadows that make the model read as physical */}
      {OFF.has("ao") ? <></> : <N8AO halfRes aoRadius={R3 ? 1.05 : 0.7} distanceFalloff={R3 ? 0.95 : 0.8} intensity={high ? (R3 ? 2.7 : 2.4) : R3 ? 2.0 : 1.8} quality={high ? "medium" : "low"} />}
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
      <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
      {/* round 2 (photoreal pass): the material colours carry the image now, the grade only nudges them (was +0.22 / +0.12, the "toy" look) */}
      <HueSaturation saturation={R2 ? 0.08 : 0.22} />
      <BrightnessContrast brightness={0.015} contrast={R2 ? 0.07 : 0.12} />
      <primitive object={splitTone} dispose={null} />
      {OFF.has("tilt") ? <></> : <TiltShift2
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
