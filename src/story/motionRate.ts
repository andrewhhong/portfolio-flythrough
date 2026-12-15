/**
 * Apparent camera motion along the path (round 2, the client Dec 14: "too much motion in a short amount of time").
 * `rateTable` measures, per unit of pathU, how much of the frame the camera sweeps: its view turn over the field
 * of view, plus its travel relative to the distance to what it looks at (parallax). journey.stepJourney uses it to
 * cap the camera's apparent speed per second, so a fast scroll through a busy stretch eases through it instead of
 * whipping; scripts/qa/camera-motion.test.ts uses the same measure for the audit.
 */
import { Vector3 } from "three";
import type { Timeline } from "./timeline";

/** Frame-widths swept per unit pathU, at `n` + 1 evenly spaced points (max over each cell, so the cap is safe). */
export function rateTable(tl: Pick<Timeline, "sample" | "createSample">, n = 4000): Float32Array {
  const fine = 4, out = new Float32Array(n + 1);
  const a = tl.createSample(), b = tl.createSample();
  const da = new Vector3(), db = new Vector3();
  tl.sample(0, a);
  da.copy(a.look).sub(a.pos).normalize();
  const du = 1 / (n * fine);
  for (let i = 1; i <= n * fine; i++) {
    tl.sample(i * du, b);
    db.copy(b.look).sub(b.pos).normalize();
    out[Math.round(i / fine)] = Math.max(out[Math.round(i / fine)], frameSweep(a, b, da, db) / du);
    a.pos.copy(b.pos), a.look.copy(b.look), (a.fov = b.fov), (a.roll = b.roll), da.copy(db);
  }
  out[0] = out[1];
  return out;
}

/** Fraction of the frame swept between two nearby samples (with their unit view directions). */
export function frameSweep(a: { pos: Vector3; look: Vector3; fov: number; roll: number }, b: { pos: Vector3; look: Vector3; fov: number; roll: number }, da: Vector3, db: Vector3): number {
  const fov = (b.fov * Math.PI) / 180;
  const ang = Math.acos(Math.min(1, Math.max(-1, da.dot(db)))) + Math.abs(b.roll - a.roll) * 0.5 + Math.abs(Math.log(b.fov / a.fov)) * 0.6;
  const dist = Math.max(1e-3, b.pos.distanceTo(b.look));
  // travel across the view sweeps the frame (parallax); travel along it reads as a zoom (the edges move ~half as much)
  const dx = b.pos.x - a.pos.x, dy = b.pos.y - a.pos.y, dz = b.pos.z - a.pos.z;
  const along = dx * db.x + dy * db.y + dz * db.z;
  const across = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along));
  return ang / fov + across / dist / (2 * Math.tan(fov / 2)) + (Math.abs(along) / dist) * 0.5;
}

/** Read the table at pathU (nearest cell; the table is already a max over its cells). */
export const rateAt = (tab: Float32Array, u: number) => tab[Math.round(Math.min(1, Math.max(0, u)) * (tab.length - 1))];

/**
 * The cap: the progress speed (|dp/dt|) allowed at this point so the camera sweeps at most `maxSweep` frames per
 * second. A reader far behind the scroll (more than `jump`, a jump or a long fling) isn't held to it beyond needing
 * `catchUp` seconds to close the gap, so jump-ahead still arrives promptly.
 */
export function maxSpeed(rate: number, gap: number, opts: { maxSweep: number; jump: number; catchUp: number }): number {
  if (gap > opts.jump) return Infinity;
  return Math.max(opts.maxSweep / Math.max(1e-6, rate), gap / opts.catchUp);
}
