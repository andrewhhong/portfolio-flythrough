/** Ball-local geometry helpers for the desk globe (radius R, centre at origin). */
import { Quaternion, Vector3 } from "three";
import type { LatLng } from "../../story/geo";
import { latLngToSphere } from "../../story/globeMath";

export const toBall = (ll: LatLng, r: number) => new Vector3(...latLngToSphere(ll, r));

/** Great-circle arc a→b lifted off the surface by `lift` × angle × R at its apex. */
export function arcPoints(a: LatLng, b: LatLng, R: number, lift = 0.28, n = 64, out: Vector3[] = []): Vector3[] {
  const va = toBall(a, 1).normalize();
  const vb = toBall(b, 1).normalize();
  const ang = va.angleTo(vb);
  const q = new Quaternion();
  const full = new Quaternion().setFromUnitVectors(va, vb);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    q.identity().slerp(full, t);
    const v = va.clone().applyQuaternion(q);
    out.push(v.multiplyScalar(R * (1.004 + lift * ang * Math.sin(Math.PI * t))));
  }
  return out;
}

/** Quaternion orienting +z to the surface normal at ll (for discs/rings lying on the globe). */
export const tangentQuat = (ll: LatLng) => new Quaternion().setFromUnitVectors(new Vector3(0, 0, 1), toBall(ll, 1).normalize());

/** Quaternion that makes a ball-child face the camera (billboard), given the ball's world rotation. */
export function billboardLocal(ballWorld: Quaternion, camWorld: Quaternion, out = new Quaternion()) {
  return out.copy(ballWorld).invert().multiply(camWorld);
}

export const slot = (i: number, n: number) => 0.06 + (i * 0.3) / Math.max(1, n);
export const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
export const easeOutBack = (x: number) => {
  const c = 1.8;
  const t = clamp01(x) - 1;
  return 1 + (c + 1) * t * t * t + c * t * t;
};
