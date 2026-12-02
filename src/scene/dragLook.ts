/**
 * Drag to look around (desktop / real-3D path; the client, Nov 25-26). Always FIRST-PERSON: while the
 * user drags on the scene, the look direction turns about the camera's own position (like turning
 * your head) by a small, clamped yaw / pitch on top of the authored camera. The camera position never
 * leaves the path, so no collision clamp is needed. A trackpad pinch (ctrl + wheel) narrows / widens
 * the lens a little (a subtle FOV change, never a dolly).
 * On scroll, or after IDLE_RETURN s without dragging, it eases back to zero with a critically damped
 * spring (no snap, no overshoot) while the scroll path carries on untouched underneath.
 * Over the desk globe, the drag spins the globe instead (scene/globe/globeSpin.ts).
 * Pure helpers are exported for tests; `dragLook` is the runtime singleton Rig / the input layer use.
 */
import { PACK } from "../pack/active";
import type { Vector3 } from "three";

export type Offset = { yaw: number; pitch: number; zoom: number };
/** ±29° yaw, ±15° pitch, lens ×0.86–1.16 (zoom = log of the FOV divisor) */
export const LIMITS = { yaw: 0.5, pitch: 0.26, zoom: 0.15 };
const EL_LIMIT = 1.3; // never look (nearly) straight up / down
export const IDLE_RETURN = 4; // s
/** Spring stiffness (rad/s): while dragging (follows the hand, damped) and on the way back (~0.8 s). */
export const OMEGA_DRAG = 16, OMEGA_RETURN = 7;

/**
 * Turn the gaze in place: (pos, look) → outLook, keeping the look distance. Positive yaw turns the
 * gaze left (grab semantics: drag right, the scene follows the hand), positive pitch tilts it up.
 */
export function turnGaze(pos: Vector3, look: Vector3, yaw: number, pitch: number, outLook: Vector3) {
  const dx = look.x - pos.x, dy = look.y - pos.y, dz = look.z - pos.z;
  const r = Math.hypot(dx, dy, dz) || 1e-6;
  const el = Math.asin(Math.max(-1, Math.min(1, dy / r))), az = Math.atan2(dx, dz);
  const el2 = Math.max(-EL_LIMIT, Math.min(EL_LIMIT, el + pitch)), az2 = az + yaw;
  return outLook.set(pos.x + r * Math.cos(el2) * Math.sin(az2), pos.y + r * Math.sin(el2), pos.z + r * Math.cos(el2) * Math.cos(az2));
}

/** The lens for a zoom offset (log units; + = closer), clamped to a sane range. */
export const zoomFov = (fov: number, zoom: number) => Math.max(8, Math.min(100, fov * Math.exp(-zoom)));

/** One exact step of a critically damped spring toward `target` (no overshoot from rest). */
export function springStep(x: number, v: number, target: number, omega: number, dt: number): [number, number] {
  const e = x - target, k = Math.exp(-omega * dt), t = (v + omega * e) * dt;
  return [target + (e + t) * k, (v - omega * t) * k];
}

/**
 * Spans where drag-to-look is OFF (pack data: JourneyConfig.camera.dragLockedTravels): a long flight over
 * deliberately low-detail ground (the client's pack: the full-scale flight west to the hometown, nov26d #73);
 * looking around there would expose it. Any active offset eases back (the normal return spring) and the grab cursor hides; drag works
 * again on arrival. By beat id + span kind, so it holds in either scroll direction.
 */
export const DRAG_LOCKED_TRAVELS = new Set(PACK.config.camera?.dragLockedTravels ?? []);
export const dragLockedAt = (beatId: string, span: "travel" | "hold") => span === "travel" && DRAG_LOCKED_TRAVELS.has(beatId);

// ---- runtime state ---------------------------------------------------------------------------------
type Axis = { x: number; v: number; target: number };
const axis = (): Axis => ({ x: 0, v: 0, target: 0 });

const lockListeners = new Set<(locked: boolean) => void>();

export const dragLook = {
  enabled: false,
  /** true over a locked span (dragLockedAt): input is ignored and any offset eases back */
  locked: false,
  dragging: false,
  returning: false,
  /** seconds since the last drag input (for the idle return) */
  idle: 0,
  /** scroll progress when the offset was last set: scrolling away from it starts the return */
  rawPAtDrag: 0,
  yaw: axis(),
  pitch: axis(),
  zoom: axis(),
  /** the last applied offset, exposed for QA (mode is always "inplace": first-person) */
  applied: { yaw: 0, pitch: 0, zoom: 0, f: 1, mode: "inplace" as const },
  /** add drag input (radians / log-zoom); clamped to the limits */
  input(dYaw: number, dPitch: number, dZoom: number, rawP: number) {
    const a = this;
    if (a.locked) return;
    a.yaw.target = Math.max(-LIMITS.yaw, Math.min(LIMITS.yaw, a.yaw.target + dYaw));
    a.pitch.target = Math.max(-LIMITS.pitch, Math.min(LIMITS.pitch, a.pitch.target + dPitch));
    a.zoom.target = Math.max(-LIMITS.zoom, Math.min(LIMITS.zoom, a.zoom.target + dZoom));
    a.idle = 0;
    a.returning = false;
    a.rawPAtDrag = rawP;
  },
  /** Rig, per frame: lock / unlock (listeners — the input layer's cursor — hear only the changes). */
  setLocked(v: boolean) {
    if (v === this.locked) return;
    this.locked = v;
    if (v) this.dragging = false;
    lockListeners.forEach((f) => f(v));
  },
  onLock(f: (locked: boolean) => void) {
    lockListeners.add(f);
    return () => void lockListeners.delete(f);
  },
  get active() {
    return Math.abs(this.yaw.x) + Math.abs(this.pitch.x) + Math.abs(this.zoom.x) + Math.abs(this.yaw.target) + Math.abs(this.pitch.target) + Math.abs(this.zoom.target) > 1e-5;
  },
};

function startReturn() {
  if (dragLook.returning) return;
  dragLook.returning = true;
  for (const a of [dragLook.yaw, dragLook.pitch, dragLook.zoom]) {
    // the return starts from the offset actually shown, at rest: a critically damped approach from
    // rest never overshoots
    a.target = 0;
    a.v = 0;
  }
}

/**
 * Per frame (Rig, after the authored sample is applied): advance the springs and write the turned
 * gaze into outLook (the camera position stays the authored one). Returns false when there is no
 * offset (camera = authored).
 */
export function stepDragLook(dt: number, rawP: number, pos: Vector3, look: Vector3, outLook: Vector3): boolean {
  const d = dragLook;
  if (!d.enabled || (!d.active && !d.dragging)) {
    d.applied.yaw = d.applied.pitch = d.applied.zoom = 0;
    return false;
  }
  dt = Math.min(dt, 0.1);
  if (d.locked) d.dragging = false;
  if (!d.dragging) {
    d.idle += dt;
    if (d.locked || Math.abs(rawP - d.rawPAtDrag) > 1e-4 || d.idle > IDLE_RETURN) startReturn();
  }
  const omega = d.returning ? OMEGA_RETURN : OMEGA_DRAG;
  for (const a of [d.yaw, d.pitch, d.zoom]) [a.x, a.v] = springStep(a.x, a.v, a.target, omega, dt);
  if (d.returning && !d.active) {
    for (const a of [d.yaw, d.pitch, d.zoom]) a.x = a.v = a.target = 0;
    d.returning = false;
    d.applied.yaw = d.applied.pitch = d.applied.zoom = 0;
    return false;
  }
  turnGaze(pos, look, d.yaw.x, d.pitch.x, outLook);
  Object.assign(d.applied, { yaw: d.yaw.x, pitch: d.pitch.x, zoom: d.zoom.x });
  return true;
}

// diagnostics (scripts/qa/drag-look.mjs)
if (typeof window !== "undefined") (window as unknown as { __dragLook: typeof dragLook }).__dragLook = dragLook;
