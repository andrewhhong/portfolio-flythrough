/**
 * Grab-and-spin the desk globe (the client, Nov 26). Over the globe a drag turns the BALL (and everything
 * on it: arcs, pins, city clusters) trackball-style in any direction, the camera stays on its path.
 * The surface point under the cursor follows the hand; on release the spin coasts with inertia and
 * decays. On scroll, or after IDLE_RETURN s, the extra rotation eases back (critically damped, from
 * rest: no overshoot) to the scripted orientation, so the arcs / pins line up with the story again.
 * The extra rotation `globeState.spin` is applied on top of the scripted quaternion (DeskGlobe).
 * Pure helpers are exported for tests; `globeSpin` is the runtime singleton.
 */
import { Quaternion, Vector3, type PerspectiveCamera } from "three";
import { GLOBE_RADIUS as R } from "../../story/stage";
import { IDLE_RETURN, springStep } from "../dragLook";
import { globeState } from "./globeState";

/** The globe takes the drag once the camera is high enough that the city has faded out (Rig: uLocaleFade). */
export const GLOBE_ALT = 0.46 * R;
export const atGlobe = () => globeState.alt > GLOBE_ALT;
/** Inertia decay (1/s): the coast halves in ~0.35 s. */
export const SPIN_DECAY = 2;
/** Return spring (rad/s): a half-turn comes home in ~1.3 s, a nudge in ~0.8 s. */
export const OMEGA_SPIN_RETURN = 5;
/** The release velocity is the hand's average over the last ~100 ms (still before letting go = no coast). */
const VEL_WINDOW = 100; // ms

const _axis = new Vector3(), _q = new Quaternion(), _up = new Vector3(), _right = new Vector3();

/**
 * Radians of ball rotation per CSS pixel so the front surface point tracks the cursor: the world size
 * of a pixel at the sphere's near surface (distance = altitude) over the radius.
 */
export const radPerPx = (alt: number, fovDeg: number, viewH: number) => (2 * Math.max(1, alt) * Math.tan((fovDeg * Math.PI) / 360)) / Math.max(1, viewH) / R;

/**
 * World-space angular step for a screen drag (dx right, dy down, px) seen by a camera with the given
 * up / right axes: drag right → rotate about up (front point moves right); drag down → about right.
 */
export function dragAxisAngle(dx: number, dy: number, k: number, up: Vector3, right: Vector3, out: Vector3) {
  return out.copy(up).multiplyScalar(dx * k).addScaledVector(right, dy * k);
}

/** Apply a rotation vector (axis × angle, world) to q: q ← exp(w) · q. */
export function rotateBy(q: Quaternion, w: Vector3) {
  const a = w.length();
  if (a < 1e-9) return q;
  _q.setFromAxisAngle(_axis.copy(w).divideScalar(a), a);
  return q.premultiply(_q).normalize();
}

export const globeSpin = {
  enabled: false,
  dragging: false,
  returning: false,
  idle: 0,
  rawPAtDrag: 0,
  /** screen px accumulated since the last frame */
  pending: { dx: 0, dy: 0 },
  /** angular velocity (rad/s, world axis × rate) for the coast after release */
  omega: new Vector3(),
  /** return spring: angle about a fixed axis */
  ret: { axis: new Vector3(0, 1, 0), angle: 0, v: 0 },
  /** recent drag input [ms timestamp, dx, dy] — the release velocity is read from the last VEL_WINDOW */
  hist: [] as [number, number, number][],
  /** a gesture ended and its coast velocity hasn't been taken yet */
  released: false,
  input(dx: number, dy: number, rawP: number) {
    this.pending.dx += dx;
    this.pending.dy += dy;
    const now = performance.now();
    this.hist.push([now, dx, dy]);
    while (this.hist.length && now - this.hist[0][0] > VEL_WINDOW * 2) this.hist.shift();
    this.idle = 0;
    this.returning = false;
    this.rawPAtDrag = rawP;
  },
  get active() {
    const s = globeState.spin;
    return this.dragging || this.released || this.omega.lengthSq() > 1e-8 || 1 - Math.abs(s.w) > 1e-9;
  },
  /** angle (rad) of the current extra rotation, for QA */
  get angle() {
    return 2 * Math.acos(Math.min(1, Math.abs(globeState.spin.w)));
  },
};

/**
 * Per frame (Rig, before the sample is applied so the ball shows it this frame). `camera` is last
 * frame's camera (its axes / lens set the grab scale).
 */
export function stepGlobeSpin(dt: number, rawP: number, camera: PerspectiveCamera) {
  const g = globeSpin, s = globeState.spin;
  if (!g.active) return;
  dt = Math.min(dt, 0.1);
  if (g.dragging || g.pending.dx || g.pending.dy) {
    const k = radPerPx(globeState.alt, camera.fov, typeof innerHeight === "number" ? innerHeight : 800);
    _up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const w = dragAxisAngle(g.pending.dx, g.pending.dy, k, _up, _right, new Vector3());
    g.pending.dx = g.pending.dy = 0;
    rotateBy(s, w);
    g.omega.set(0, 0, 0);
    if (g.dragging) return;
  }
  if (g.released) {
    // let go: coast at the hand's recent velocity (px/s → rad/s about the same screen axes)
    g.released = false;
    const now = performance.now();
    let dx = 0, dy = 0;
    for (const [t, x, y] of g.hist) if (now - t <= VEL_WINDOW) (dx += x), (dy += y);
    g.hist.length = 0;
    const k = radPerPx(globeState.alt, camera.fov, typeof innerHeight === "number" ? innerHeight : 800);
    _up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    _right.set(1, 0, 0).applyQuaternion(camera.quaternion);
    dragAxisAngle(dx / (VEL_WINDOW / 1000), dy / (VEL_WINDOW / 1000), k, _up, _right, g.omega);
    if (g.omega.length() > 6) g.omega.setLength(6); // a flick, not a blur
    return;
  }
  g.idle += dt;
  if (!g.returning && (Math.abs(rawP - g.rawPAtDrag) > 1e-4 || g.idle > IDLE_RETURN)) {
    g.returning = true;
    g.omega.set(0, 0, 0);
    // decompose the extra rotation into axis / angle (shortest way home) and spring the angle to 0 from rest
    if (s.w < 0) s.set(-s.x, -s.y, -s.z, -s.w);
    const ang = 2 * Math.acos(Math.min(1, s.w)), sn = Math.sqrt(Math.max(0, 1 - s.w * s.w));
    if (sn > 1e-9) g.ret.axis.set(s.x / sn, s.y / sn, s.z / sn);
    g.ret.angle = ang;
    g.ret.v = 0;
  }
  if (g.returning) {
    [g.ret.angle, g.ret.v] = springStep(g.ret.angle, g.ret.v, 0, globeState.alt < GLOBE_ALT ? 3 * OMEGA_SPIN_RETURN : OMEGA_SPIN_RETURN, dt); // quicker once diving back into a city
    if (Math.abs(g.ret.angle) < 1e-3) { // 0.06°: the final snap is invisible
      s.identity();
      g.returning = false;
      g.ret.angle = g.ret.v = 0;
    } else s.setFromAxisAngle(g.ret.axis, g.ret.angle);
    return;
  }
  // coast
  if (g.omega.lengthSq() > 1e-8) {
    rotateBy(s, _axis.copy(g.omega).multiplyScalar(dt));
    g.omega.multiplyScalar(Math.exp(-SPIN_DECAY * dt));
    if (g.omega.lengthSq() < 1e-8) g.omega.set(0, 0, 0);
  }
}

// diagnostics (scripts/qa/drag-look.mjs)
if (typeof window !== "undefined") (window as unknown as { __globeSpin: typeof globeSpin }).__globeSpin = globeSpin;
