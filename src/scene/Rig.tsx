import { useFrame, useThree } from "@react-three/fiber";
import { R6, R7, R9 } from "./look";
import { R6_BOUNCE, R6_KEY, R7_BOUNCE, R7_KEY, R7_WARM } from "./lightDepth";
import { load, markFirstFrame } from "../loadProgress";
import { useLayoutEffect, useMemo } from "react";
import { Color, DirectionalLight, Fog, HemisphereLight, PerspectiveCamera, Scene, Vector3 } from "three";
import { journey, journeySpeed, stepJourney, timeline } from "../journey";
import { PACK } from "../pack/active";
import { GLOBE_CENTER, GLOBE_RADIUS } from "../story/stage";
import { globeQuaternion, globeSpinRate, localeAt, momentState } from "../story/globe";
import { curveUniforms } from "./curve";
import { globeMapUniforms, globeState } from "./globe/globeState";
import { applyLocaleGates } from "./LocaleGate";
import { applyPropLod, useShadowTier } from "./Perf";
import { skyUniforms } from "./Sky";
import { groundUniforms } from "./Surround";
import { applyGlobeHooks } from "./globe/hooks";
import { fromPathU } from "../story/direction";
import { cityUniforms } from "./city/cityMaterial";
import { applyGrade } from "./Grade";
import { makeFrameClock } from "./frameClock";
import { applyNight } from "./night";
import { applyEnv, SUN_DIR, sunFor } from "./envMaps";
import type { Sample } from "../story/timeline";
import { dragLockedAt, stepDragLook, zoomFov, dragLook } from "./dragLook";
import { stepGlobeSpin } from "./globe/globeSpin";

const _dragLook = new Vector3();

/** Apply a timeline sample to camera, fog, sky and lights. Shared by the live rig and still capture. */
const _c = new Vector3(...GLOBE_CENTER);
const smooth = (a: number, b: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

const _shiftC = new Vector3(), _pole = new Vector3();
/**
 * The pack's optional globe shift (pack/types.ts GlobeShift; the client's pack: bugs.md #70, the final dive lands
 * on the far city, far from the hometown origin): the globe, the bend centre and globe-beat cameras move together
 * by `offset`, so the dive's target is on top of the ball.
 */
const SHIFT = PACK.globeShift;

export function applySample(s: Sample, camera: PerspectiveCamera, scene: Scene) {
  const beat = timeline.beats[s.beat];
  const k = SHIFT ? SHIFT.weight(beat, s) : 0;
  globeState.shift.set((SHIFT?.offset[0] ?? 0) * k, 0, (SHIFT?.offset[1] ?? 0) * k);
  curveUniforms.uCurveC.value.set(globeState.shift.x, globeState.shift.z);
  // the globe beat's authored camera is relative to the (unshifted) ball: it moves with it (pack hook)
  const camK = SHIFT ? SHIFT.cameraWeight(beat, s, k) : 0;
  if (camK > 0) {
    s.pos.addScaledVector(globeState.shift, camK);
    s.look.addScaledVector(globeState.shift, camK);
  }
  // ...and while the ball is still what you see (above the locale fade), the dive LOOKS at its target
  // itself — the shifted pole — whatever the blended position does; the authored look takes over as the
  // city fades in (altitude 1,104 → 576 u)
  if (SHIFT?.diveBeat && beat.id === SHIFT.diveBeat && s.span === "travel") {
    const a = s.pos.distanceTo(_shiftC.copy(_c).add(globeState.shift)) - GLOBE_RADIUS;
    const w = smooth(0.24 * GLOBE_RADIUS, 0.46 * GLOBE_RADIUS, a);
    if (w > 0) s.look.lerp(_pole.set(globeState.shift.x, 0, globeState.shift.z), w);
  }
  camera.position.copy(s.pos);
  camera.lookAt(s.look);
  if (s.roll) camera.rotateZ(s.roll); // bank into turns (timeline.ts)

  // --- globe / locale state ---
  // from the (possibly shifted, bugs.md #70) globe centre
  const sphereAlt = s.pos.distanceTo(_shiftC.copy(_c).add(globeState.shift)) - GLOBE_RADIUS;
  globeState.locale = localeAt(timeline, s);
  globeQuaternion(timeline, s, globeState.quat);
  globeState.moment = momentState(timeline, s, journey.direction);
  curveUniforms.uGlobeR.value = GLOBE_RADIUS;
  // Over the flat locale patch "altitude" is height above the ground (pos.y), not above the sphere:
  // the patch is tangent at the pole, so far out (the school at ~710 u, the far city at ~2,060 u) the
  // sphere distance read ~100 u on the ground and half-switched the bend on, sinking the scene ~7-12 u
  // under a low camera (bugs.md #64). Blends back to the sphere altitude on the climb / off the patch.
  const r = Math.hypot(s.pos.x, s.pos.z);
  // nov26d #73 (the pack's globe-shift offset now the real ~20.6 km): the patch reaches out past the far city's lakefront
  // pan (r ≈ 2,050–2,600 u), so the "on the patch" radius grew from 1,000–1,500 u to 2,800–3,400 u
  const onPatch = (1 - smooth(2800, 3400, r)) * (1 - smooth(300, 600, s.pos.y));
  const lowAlt = sphereAlt + (Math.max(0, s.pos.y) - sphereAlt) * onPatch;
  // nov26d #73: ~2 km out on the patch (a real-scale far target) the sphere distance reads ~800 u at street
  // level: the locale dissolve, prop LOD, near plane, grade and globe-grab all half-switched to "globe".
  // Everything downstream now reads the patch-aware altitude (identical to the sphere one above y 600 u).
  const alt = lowAlt;
  globeState.alt = alt;
  curveUniforms.uCurve.value = smooth(40, 420, lowAlt);
  curveUniforms.uLocaleFade.value = 1 - smooth(0.24 * GLOBE_RADIUS, 0.46 * GLOBE_RADIUS, alt);
  groundUniforms.uAltFade.value = 1 - smooth(110, 330, lowAlt); // patch ground → aerial on the dives
  // round nov26c: with the depth of field now crisp on the globe, the dot matrix strobed while the ball
  // spins fast; soften it in proportion to the scripted spin speed (like motion blur): crisp at rest, up to two
  // mips softer while it turns (square root: even a moderate spin strobes)
  const spinBias = 1 + 2 * Math.sqrt(globeSpinRate(timeline, s));
  globeMapUniforms.uMapBias.value = Math.max(spinBias, 7 * (1 - smooth(0.14 * GLOBE_RADIUS, 0.5 * GLOBE_RADIUS, alt)));
  applyLocaleGates(scene);
  applyPropLod(scene, camera);
  // the pack's per-frame hook (pack/types.ts onSample; the client's pack: the opt-in Google tiles reference layer)
  PACK.onSample?.(timeline.beats[s.beat], s, scene);
  const far = Math.min(50000, s.palette.fogFar * 1.1 + 50);
  // Near plane scales with altitude: tight at the 11th-floor window, coarse in the air (depth precision).
  // bugs.md #62: over a flat, building-low patch seen from 200–600 u away, near = 0.2 left the depth buffer
  // ~3 cm resolution and the ground layers flickered; there (pack data: JourneyConfig.camera.groundNearLocales)
  // near scales with the height above the ground (nothing is ever that close)
  const nearH = PACK.config.camera?.groundNearLocales?.includes(globeState.locale) ? Math.max(0, s.pos.y) * 0.05 : 0;
  const near = Math.min(40, Math.max(0.2, alt * 0.004, nearH)) * journey.nearScale;
  if (camera.fov !== s.fov || camera.far !== far || camera.near !== near) {
    camera.fov = s.fov;
    camera.far = far;
    camera.near = near;
    camera.updateProjectionMatrix();
  }
  if (!(scene.background instanceof Color)) scene.background = new Color();
  (scene.background as Color).copy(s.palette.sky);
  if (!(scene.fog instanceof Fog)) scene.fog = new Fog(0xffffff, 1, 1000);
  const fog = scene.fog as Fog;
  // sky dome (Sky.tsx): zenith / horizon glow / low-sun halo / stars
  skyUniforms.uZenith.value.copy(s.palette.sky);
  skyUniforms.uHorizon.value.copy(s.palette.horizon);
  // the key light: authored, or matched to the beat's HDRI (`?sun=hdri`, envMaps.sunFor)
  const elev = sunFor(s, _sunCol);
  skyUniforms.uSunCol.value.copy(_sunCol);
  skyUniforms.uSunGlow.value = Math.max(0, 1 - s.palette.sunElev) * Math.min(1, s.palette.sunIntensity);
  skyUniforms.uStars.value = s.palette.stars;
  skyUniforms.uTime.value = cityUniforms.uTime.value;
  skyUniforms.uSunDir.value.set(SUN_DIR.x, SUN_DIR.y * elev, SUN_DIR.z).normalize();
  sunElev = elev;
  fog.color.copy(s.palette.fog);
  fog.near = s.palette.fogNear;
  fog.far = s.palette.fogFar;

  const sun = scene.getObjectByName("sun") as DirectionalLight | undefined;
  if (sun) {
    sun.color.copy(_sunCol);
    // round 6 (lightDepth.ts): a stronger key by day, against the reduced sky fill
    sun.intensity = s.palette.sunIntensity * (R6 ? 1 + (R7 ? R7_KEY : R6_KEY) * (1 - s.palette.night) : 1);
    followShadow(sun, s, camera);
  }
  // Skyline erect is driven by SCROLL p (intervals were mapped through the direction flag).
  cityUniforms.uP.value = fromPathU(s.pathU, journey.direction);
  cityUniforms.uPolicy.value = (PACK.skyline?.policy ?? "erect") === "erect" ? 1 : -1;
  cityUniforms.uNight.value = s.palette.night;
  applyNight(s.palette.night);

  const hemi = scene.getObjectByName("hemi") as HemisphereLight | undefined;
  if (hemi) {
    hemi.color.copy(s.palette.hemiSky);
    hemi.groundColor.copy(s.palette.hemiGround);
    // round 7: by day the bounce from below is the sun off warm facades and pavement
    if (R7) hemi.groundColor.lerp(_warm.setRGB(R7_WARM[0], R7_WARM[1], R7_WARM[2]), 0.6 * (1 - s.palette.night));
    hemi.intensity = s.palette.hemiIntensity * 0.35 * (R6 ? (R7 ? R7_BOUNCE : R6_BOUNCE) : 1); // HDRI carries the ambient now (round 6: more bounce, lightDepth.ts)
    // round 9 (C, the client: "very hard to see what's in Times Square - it's a little too dark"): on the night beats the
    // signage canyon is lit by its own screens and storefronts: a warm-magenta spill from below and a stronger fill,
    // so the plaza, the street walls and the crowd read (still night: the sky and the upper floors stay dark)
    if (R9) {
      const e = nightEve(s.palette.night);
      if (e > 0) {
        hemi.groundColor.lerp(_spill.setRGB(R9_SPILL[0], R9_SPILL[1], R9_SPILL[2]), 0.55 * e);
        hemi.intensity *= 1 + R9_FILL * e;
      }
    }
  }
  // the beat's HDRI (per place / time of day; crossfaded on travels between two: envMaps.applyEnv)
  applyEnv(scene, s);
  scene.environmentIntensity = s.palette.envIntensity * (R9 ? 1 + R9_ENV * nightEve(s.palette.night) : 1);
  applyGrade(s);
  applyGlobeHooks(camera);
}

const _sunCol = new Color();
const _warm = new Color();
const _spill = new Color();
/** round 9: 0 by day / dusk, 1 at full night (the Times Square evening); the same ramp as Grade's evening bloom */
export const nightEve = (n: number) => Math.min(1, Math.max(0, (n - 0.75) / 0.25));
/** round 9 (C): the night canyon's sign / storefront spill (linear RGB) and how much it lifts the fill / environment */
const R9_SPILL = [1.0, 0.55, 0.42] as const;
const R9_FILL = 0.8;
const R9_ENV = 0.8;
let sunElev = 1; // palette.sunElev (sunset beats lower the sun)
const _focus = new Vector3();
/**
 * Shadow frustum follows the subject: centred between the camera and its look
 * target, sized by altitude, snapped to shadow texels so edges don't swim.
 */
/**
 * Sun shadows follow the camera. Shimmer-free: the extent only changes in discrete
 * steps (×1.25), and the follow point is snapped to whole shadow texels IN LIGHT
 * SPACE, so shadow edges stay put while the camera moves instead of crawling.
 */
const _lx = new Vector3();
const _ly = new Vector3();
const _lz = new Vector3();
/** Above this altitude (u) the sun's shadow map is no longer re-rendered (followShadow). */
export const SHADOW_STALE_ALT = 160;
/** Shadow strength by altitude: full near the ground, 0 from SHADOW_STALE_ALT up (a stale map must never show). */
export const shadowFade = (alt: number) => 1 - smooth(SHADOW_STALE_ALT * 0.75, SHADOW_STALE_ALT * 0.95, alt);
const lastShadow = { px: NaN, py: NaN, pz: NaN, ext: NaN, lz: new Vector3(), n: 0, low: false };
function followShadow(sun: DirectionalLight, s: Sample, camera: PerspectiveCamera) {
  const alt = Math.max(1, globeState.alt);
  const want = Math.min(220, Math.max(28, alt * 2.2 + s.pos.distanceTo(s.look) * 0.35));
  const ext = Math.min(220, 28 * Math.pow(1.25, Math.ceil(Math.log(want / 28) / Math.log(1.25))));
  _focus.copy(s.pos).lerp(s.look, 0.55);
  _focus.y = 0;
  const cam = sun.shadow.camera;
  const texel = (ext * 2) / sun.shadow.mapSize.x;
  // light basis: z = towards the light, x / y span the shadow map
  _lz.set(SUN_DIR.x, SUN_DIR.y * Math.max(0.3, sunElev), SUN_DIR.z).normalize(); // low sun at sunset: long soft shadows (floored: no shadow-map smear at night)
  _lx.set(0, 1, 0).cross(_lz).normalize();
  _ly.copy(_lz).cross(_lx);
  const px = Math.round(_focus.dot(_lx) / texel) * texel;
  const py = Math.round(_focus.dot(_ly) / texel) * texel;
  const pz = _focus.dot(_lz);
  _focus.copy(_lx).multiplyScalar(px).addScaledVector(_ly, py).addScaledVector(_lz, pz);
  sun.target.position.copy(_focus);
  sun.position.copy(_focus).addScaledVector(_lz, 400);
  // round 7e: PCSS penumbra scale for this frustum (UV per unit of light-space depth; contactShadows.ts)
  if (R7) sun.shadow.radius = pcssRadius(cam.far - cam.near, ext * 2);
  if (cam.right !== ext) {
    cam.left = -ext;
    cam.right = ext;
    cam.top = ext;
    cam.bottom = -ext;
    cam.updateProjectionMatrix();
  }
  // Shadows only matter near the ground: in the air, stop RE-RENDERING the shadow map
  // instead of toggling castShadow — toggling changes every material's program key
  // (shadow count), so each globe climb / dive recompiled the scene (~140 ms hitches,
  // bugs.md #36). The map is only valid for the frustum it was drawn with (see the round-9 fade below).
  const low = alt < SHADOW_STALE_ALT;
  // round 9 (brief G, the client: "dark black splotches ... at the start of the fly-in"): above SHADOW_STALE_ALT the map is
  // NOT re-rendered, but the frustum above keeps following the camera, so the last map drawn near the ground (the
  // previous locale's streets, e.g. Times Square on the NYC climb) was re-projected over the next locale on the
  // dive: a black, stair-stepped stain on the lake and the land. Fade the shadow out before the map goes stale
  // (shadow.intensity is a uniform: no recompile) and back in once the dive is low enough to refresh it.
  if (R7) sun.shadow.intensity = shadowFade(alt);
  if (R7 && low && !journey.capture && journey.shotP == null) {
    // round 7g (frame headroom): the frustum is texel-snapped, so at a hold it is usually unchanged from the last
    // frame and only animated casters (walkers, wind) differ: refresh the map every other frame then (a walker's
    // shadow lags ~0.2 px), every frame whenever the frustum moved (travel) or the sun turned
    const moved = px !== lastShadow.px || py !== lastShadow.py || ext !== lastShadow.ext || Math.abs(pz - lastShadow.pz) > 0.01 || !_lz.equals(lastShadow.lz);
    lastShadow.px = px;
    lastShadow.py = py;
    lastShadow.pz = pz;
    lastShadow.ext = ext;
    lastShadow.lz.copy(_lz);
    sun.shadow.autoUpdate = false;
    if (moved || ++lastShadow.n % 2 === 0 || !lastShadow.low) sun.shadow.needsUpdate = true;
    lastShadow.low = true;
  } else {
    if (low && !sun.shadow.autoUpdate) sun.shadow.needsUpdate = true;
    sun.shadow.autoUpdate = low;
    lastShadow.low = false;
  }
  sun.target.updateMatrixWorld();
  void camera;
}

export { SceneEnvironment } from "./envMaps";
import { pcssRadius } from "./contactShadows";
import { applyHandheld } from "./cameraFeel";

export function Lights() {
  const sun = useMemo(() => {
    const l = new DirectionalLight("#ffffff", 2);
    l.name = "sun";
    l.castShadow = true;
    l.shadow.mapSize.set(2048, 2048);
    l.shadow.camera.near = 50;
    l.shadow.camera.far = 900;
    l.shadow.bias = -0.0004;
    l.shadow.normalBias = 0.03;
    return l;
  }, []);
  useShadowTier(sun); // adaptive quality: 1024 shadows below tier 2 (Perf.tsx)
  return (
    <>
      <hemisphereLight name="hemi" args={["#ffffff", "#444444", 0.8]} />
      <primitive object={sun} />
      <primitive object={sun.target} />
    </>
  );
}

/** Drives the render camera from scroll every frame. */
export function Rig() {
  const camera = useThree((s) => s.camera) as PerspectiveCamera;
  const scene = useThree((s) => s.scene);
  useLayoutEffect(() => {
    applySample(stepJourney(0), camera, scene);
    (window as unknown as { __camera?: PerspectiveCamera }).__camera ??= camera; // diagnostics (scripts/qa/drag-look.mjs)
    (window as unknown as { __sceneLive?: unknown }).__sceneLive = scene; // diagnostics (scripts/qa/flyin-stain.mjs, live-mode bisects)
  }, [camera, scene]);
  const frameDt = useMemo(makeFrameClock, []);
  useFrame((_, rawDt) => {
    // round 10: the live loop steps by the frame's own timestamp (frameClock.ts: no judder from when the callback runs);
    // captures / stills advance R3F by hand outside any frame and keep its delta
    const dt = journey.capture || journey.shotP != null ? rawDt : frameDt(rawDt);
    if (!load.firstFrame) markFirstFrame(); // loadProgress: the canvas is drawing
    if (journey.captureTime != null) cityUniforms.uTime.value = journey.captureTime;
    else cityUniforms.uTime.value += Math.min(dt, 0.1); // ambient life; rAF pauses when the tab is hidden
    const smp = stepJourney(dt);
    // grab-and-spin over the desk globe: the ball's extra rotation, stepped before the sample so the
    // globe hook shows it this frame
    stepGlobeSpin(dt, journey.rawP, camera);
    applySample(smp, camera, scene);
    // drag to look around (desktop): a clamped, damped first-person turn of the gaze on top of the
    // authored camera (the position stays on the path); the authored sample (locale, palette,
    // near/far, gates) is untouched, so the path resumes exactly
    // (off over the full-scale the far city → the hometown flight, nov26d #73: dragLockedAt)
    dragLook.setLocked(dragLockedAt(timeline.beats[smp.beat].id, smp.span));
    if (stepDragLook(dt, journey.rawP, smp.pos, smp.look, _dragLook)) {
      camera.lookAt(_dragLook);
      if (smp.roll) camera.rotateZ(smp.roll);
      if (dragLook.zoom.x) {
        camera.fov = zoomFov(smp.fov, dragLook.zoom.x); // applySample restores the beat's lens next frame
        camera.updateProjectionMatrix();
      }
    }
    // camera feel (Dec 14): handheld drift / breathing on top of the aimed camera (cameraFeel.ts)
    applyHandheld(camera, dt, journeySpeed());
    const o = journey.cameraOverride;
    if (o) {
      camera.position.set(...o.pos);
      camera.up.set(...(o.up ?? [0, 1, 0]));
      camera.lookAt(...o.look);
      camera.up.set(0, 1, 0);
      camera.fov = o.fov;
      camera.far = 50000;
      camera.near = Math.max(0.2, camera.position.distanceTo(new Vector3(...o.look)) * 0.02); // depth precision at QA altitudes
      camera.updateProjectionMatrix();
      if (o.fogFar && scene.fog instanceof Fog) (scene.fog.near = o.fogFar * 0.8), (scene.fog.far = o.fogFar);
      applyPropLod(scene, camera); // QA views: figurine / stand-in choice from the override camera, not the beat's
    }
  });
  return null;
}
