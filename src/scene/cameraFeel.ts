/**
 * Camera feel (BRIEF-tour-visual-perf §4, Dec 14): the physical habits of someone photographing a miniature by hand.
 *  - handheld: a slow, aperiodic drift + breathing of the gaze (sum of incommensurate sines, ~0.1–0.4 Hz) and a
 *    hair of roll; angles only (the camera stays on the authored path, so framing / gates / LOD are untouched).
 *  - focus pull: the focal distance racks to a new subject over ~0.9 s instead of jumping (Grade.applyGrade).
 *  - ease: the camera follows the scroll on a critically damped spring (journey.stepJourney, `?off=ease`):
 *    continuous speed, so starts and stops ease in and out instead of jerking to the scroll's speed.
 *  - ca: a light radial chromatic aberration at the frame's edges (Grade, full tier only).
 * Every one is toggleable with `?off=handheld,focuspull,ease,ca` (as `?off=dof,…`), scaled down by the perf tier,
 * off for prefers-reduced-motion (the motion ones) and off in pinned shots / still capture (deterministic frames).
 */
import type { PerspectiveCamera } from "three";
import { journey } from "../journey";
import { quality } from "./Perf";
import { spring } from "../spring";

const OFF = new Set((typeof location !== "undefined" ? new URLSearchParams(location.search).get("off") ?? "" : "").split(","));
const reduced = typeof matchMedia !== "undefined" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
/** Deterministic frames: pinned (?p=) shots and the fallback capture. */
const still = () => journey.shotP != null || journey.capture;

export const feel = {
  handheld: () => !OFF.has("handheld") && !still() && !reduced?.matches,
  focusPull: () => !OFF.has("focuspull") && !still(),
  ca: () => !OFF.has("ca") && quality.tier === 2,
};

/**
 * Amplitudes (radians) at tier 2: yaw / pitch drift and roll. Tier 1 keeps 70 %, tier 0 half.
 * Round 2 (the client, Dec 14: "too much motion"): halved from 0.0026 / 0.002 / 0.0012.
 */
const YAW = 0.0013, PITCH = 0.001, ROLL = 0.0006;
const wave = (t: number, f: readonly number[], ph: number) => (Math.sin(t * f[0] + ph) * 0.55 + Math.sin(t * f[1] + ph * 1.7) * 0.3 + Math.sin(t * f[2] + ph * 2.3) * 0.15);
const F_YAW = [0.71, 1.63, 2.9] as const, F_PITCH = [0.53, 1.31, 3.4] as const, F_ROLL = [0.37, 0.97, 2.2] as const;
let t = 0, amt = 0;

/**
 * Apply the handheld drift to the camera (after the rig has aimed it). `dt` in seconds. Fades in / out over ~1 s
 * when toggled, and is weaker while the camera is travelling fast (a photographer steadies a moving shot).
 */
export function applyHandheld(camera: PerspectiveCamera, dt: number, speed: number) {
  const on = feel.handheld();
  t += Math.min(dt, 0.1);
  const tierScale = quality.tier === 2 ? 1 : quality.tier === 1 ? 0.7 : 0.5;
  const goal = on ? tierScale / (1 + speed * 40) : 0;
  amt += (goal - amt) * Math.min(1, dt * 1.5);
  if (amt < 1e-4) return;
  camera.rotateY(wave(t, F_YAW, 0.3) * YAW * amt);
  camera.rotateX(wave(t, F_PITCH, 1.1) * PITCH * amt);
  camera.rotateZ(wave(t, F_ROLL, 2.0) * ROLL * amt);
}

/** Focus pull: the focal distance follows the subject's on a critically damped spring (~0.9 s to settle; round 2: was ~0.4 s). */
let fd = -1, fv = 0;
export function pullFocus(dist: number, dt: number): number {
  if (!feel.focusPull() || fd < 0 || dt <= 0) {
    fd = dist;
    fv = 0;
    return dist;
  }
  // a huge change (a cut between scales: city ↔ globe) is a cut, not a rack
  if (dist > fd * 4 || dist < fd / 4) {
    fd = dist;
    fv = 0;
    return dist;
  }
  [fd, fv] = spring(fd, fv, dist, 4.5, Math.min(dt, 0.1));
  return fd;
}
