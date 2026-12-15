/** Exact critically damped spring step toward `target` (angular frequency w, 1/s): continuous position AND
 *  velocity, no overshoot. Returns [x, v]. Used for the camera's scroll follow and the focus pull (cameraFeel.ts). */
export function spring(x: number, v: number, target: number, w: number, dt: number): [number, number] {
  const d = x - target;
  const e = Math.exp(-w * dt);
  const k = v + w * d;
  return [target + (d + k * dt) * e, (v - w * k * dt) * e];
}
