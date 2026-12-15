/**
 * Vacation trips on the ball (round nov26e #88), the scene side: loads the trip manifest, builds the
 * lit-area mask (trips.ts) for the globe shader (arcsSurface.ts tripUniforms), eases the hover / focus
 * glow, projects each trip's centre to the screen for the DOM controls (ui/TripsUI.tsx), and picks a
 * trip under the pointer: hover = glow + pointer cursor; a click (< 5 px of travel and < 300 ms — a drag
 * spins the ball, globeSpin.ts) opens it. Nothing here touches scrolling or prevents default.
 */
import { useEffect } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { Quaternion, Vector3, type Object3D, type PerspectiveCamera } from "three";
import { registerLoad } from "../../journey";
import { GLOBE_RADIUS as R } from "../../story/stage";
import { toBall } from "./arcs";
import { tripTexture, tripUniforms } from "./arcsSurface";
import { atGlobe } from "./globeSpin";
import { buildTripMask, loadTrips, MASK_H, MASK_W, openTrip, tripAtUv, tripStore } from "./trips";

const _c = new Vector3(), _d = new Vector3(), _o = new Vector3(), _p = new Vector3(), _q = new Quaternion(), _n = new Vector3(), _v = new Vector3();

/** Ray (NDC) → trip index under it on the ball (analytic sphere hit, ball-local lat/lng → mask), or -1. */
function pick(ball: Object3D, camera: PerspectiveCamera, nx: number, ny: number): number {
  const mask = tripStore.mask;
  if (!mask || !atGlobe()) return -1;
  ball.getWorldPosition(_c);
  _o.setFromMatrixPosition(camera.matrixWorld);
  _d.set(nx, ny, 0.5).unproject(camera).sub(_o).normalize();
  const r = R - 0.6;
  const oc = _p.copy(_o).sub(_c);
  const b = oc.dot(_d), cc = oc.lengthSq() - r * r, disc = b * b - cc;
  if (disc < 0) return -1;
  const t = -b - Math.sqrt(disc);
  if (t < 0) return -1;
  const hit = _p.copy(_o).addScaledVector(_d, t).sub(_c).normalize();
  ball.getWorldQuaternion(_q);
  hit.applyQuaternion(_q.invert());
  // inverse of latLngToSphere: y = cos(phi), (x, z) = sin(phi)·(−cos θ, sin θ), θ = lng + 180°
  const lat = 90 - (Math.acos(Math.max(-1, Math.min(1, hit.y))) * 180) / Math.PI;
  let lng = (Math.atan2(hit.z, -hit.x) * 180) / Math.PI - 180;
  if (lng < -180) lng += 360;
  return tripAtUv(mask, (lng + 180) / 360, (lat + 90) / 180, MASK_W, MASK_H);
}

export function TripLayer({ ball }: { ball: React.RefObject<Object3D | null> }) {
  const { camera, gl, size } = useThree();

  // the manifest (6 kB of JSON) + mask: at mount, in parallel with the opening (photos load only when a trip opens)
  useEffect(() => {
    registerLoad(
      loadTrips().then((trips) => {
        if (!trips.length) return;
        const mask = buildTripMask(trips);
        tripStore.trips = trips;
        tripStore.mask = mask;
        tripStore.screen = trips.map(() => ({ x: 0, y: 0, vis: false }));
        const t = tripTexture(mask, MASK_W, MASK_H);
        gl.initTexture(t);
        tripUniforms.uTrips.value = t;
        tripStore.emit();
      }),
      null,
      { detail: true }, // every place used to wait on this shared load; the globe's trip marks refine in (Dec 14)
    );
  }, [gl]);

  // pointer: hover glow + click-vs-drag
  useEffect(() => {
    const el = gl.domElement;
    let down: { x: number; y: number; t: number; id: number } | null = null;
    let lastHover = -1;
    const ndc = (e: PointerEvent): [number, number] => {
      const r = el.getBoundingClientRect();
      return [((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1];
    };
    const at = (e: PointerEvent) => (ball.current ? pick(ball.current, camera as PerspectiveCamera, ...ndc(e)) : -1);
    const move = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || down || tripStore.open >= 0) return;
      const i = at(e);
      if (i !== lastHover) {
        lastHover = i;
        tripStore.hover = i;
        document.documentElement.classList.toggle("trip-hover", i >= 0);
        tripStore.emit();
      }
    };
    const pdown = (e: PointerEvent) => {
      if (e.button > 0 || tripStore.open >= 0) return;
      down = { x: e.clientX, y: e.clientY, t: performance.now(), id: e.pointerId };
    };
    const up = (e: PointerEvent) => {
      const d = down;
      down = null;
      if (!d || d.id !== e.pointerId || tripStore.open >= 0) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5 || performance.now() - d.t > 300) return; // a drag / long press
      const i = at(e);
      if (i >= 0) openTrip(i, null);
    };
    const cancel = () => void (down = null);
    // window, bubbling, passive: the drag-look / globe-spin handlers on the stage run untouched
    window.addEventListener("pointermove", move, { passive: true });
    window.addEventListener("pointerdown", pdown, { passive: true });
    window.addEventListener("pointerup", up, { passive: true });
    window.addEventListener("pointercancel", cancel, { passive: true });
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerdown", pdown);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", cancel);
      document.documentElement.classList.remove("trip-hover");
    };
  }, [gl, camera, ball]);

  // per frame: glow easing + screen positions of the trip controls
  useFrame((_, dt) => {
    const target = tripStore.focus >= 0 ? tripStore.focus : tripStore.hover;
    const u = tripUniforms;
    if (target >= 0 && u.uTripHover.value !== target + 1) {
      u.uTripHover.value = target + 1;
      u.uTripGlow.value = 0;
    }
    const k = 1 - Math.exp(-Math.min(dt, 0.1) * 10);
    u.uTripGlow.value += ((target >= 0 ? 1 : 0) - u.uTripGlow.value) * k;
    if (target < 0 && u.uTripGlow.value < 0.01) u.uTripHover.value = 0;
    const b = ball.current;
    if (!b || !tripStore.trips.length) return;
    const show = atGlobe();
    b.getWorldPosition(_c);
    b.getWorldQuaternion(_q);
    _o.setFromMatrixPosition(camera.matrixWorld);
    tripStore.trips.forEach((t, i) => {
      const s = tripStore.screen[i];
      _n.copy(toBall(t.center, 1)).normalize().applyQuaternion(_q);
      _p.copy(_n).multiplyScalar(R).add(_c);
      // faces the camera (with a margin off the limb) and in front of it
      const facing = _v.copy(_o).sub(_p).normalize().dot(_n) > 0.25;
      _v.copy(_p).project(camera);
      s.vis = show && facing && Math.abs(_v.x) < 0.95 && Math.abs(_v.y) < 0.95 && _v.z < 1;
      s.x = ((_v.x + 1) / 2) * size.width;
      s.y = ((1 - _v.y) / 2) * size.height;
    });
  });
  return null;
}
