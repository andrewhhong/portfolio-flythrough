/**
 * Camera "feel" metrics (the client, Nov 25: "the camera thrashes a little more than it needs to …
 * ideally moves around in a peaceful arc rather than sinusoiding").
 *
 * Pure, from the timeline sampler only. Per beat (its travel-in + hold), sampled uniformly in
 * scroll (pathU), with rates expressed per unit of beat WEIGHT (≈ 85 vh of scroll):
 *  - yawRev / pitchRev: direction reversals of the gaze. A zig-zag filter counts a reversal when
 *    the angle retreats more than a visible amount from its running extreme (yaw 2°, pitch 1.5°),
 *    so sub-degree numeric noise never counts but a real S-pan does;
 *  - turnRev: reversals of the flight's horizontal heading (the path itself S-curving, 3°);
 *  - rollRev: reversals of the bank (1°) — banks follow path curvature, so S-curves rock the horizon;
 *  - peakAcc: peak angular acceleration of the view direction (deg / weight²), singularity-free
 *    (|d/du (d × d')| on the unit view vector), lightly smoothed so it measures the motion a
 *    reader sees rather than finite-difference noise;
 *  - peakAccLow: the same below globe altitude (y < 600), i.e. without the globe dives, which must
 *    stare at their destination and are deliberately left as they are (bugs.md #53);
 *  - peakVel: peak angular velocity of the view (deg / weight).
 */
import { Vector3 } from "three";
import type { Timeline } from "./timeline";

export type BeatFeel = { id: string; yawRev: number; pitchRev: number; turnRev: number; rollRev: number; peakVel: number; peakAcc: number; peakAccLow: number };

const DEG = 180 / Math.PI;

/** Count direction reversals of a series with a hysteresis threshold (zig-zag filter). */
export function reversals(xs: ArrayLike<number>, thresh: number, valid?: ArrayLike<boolean>): number {
  let dir = 0, ext = NaN, n = 0;
  for (let i = 0; i < xs.length; i++) {
    if (valid && !valid[i]) { dir = 0; ext = NaN; continue; } // gap: restart (no reversal across it)
    const x = xs[i];
    if (Number.isNaN(ext)) { ext = x; continue; }
    if (dir === 0) {
      if (Math.abs(x - ext) > thresh) { dir = Math.sign(x - ext); ext = x; }
      else if (Math.abs(x - ext) < 1e-12) ext = x;
      continue;
    }
    if ((x - ext) * dir > 0) ext = x; // still going the same way: extend the extreme
    else if (Math.abs(x - ext) > thresh) { n++; dir = -dir; ext = x; }
  }
  return n;
}

const unwrap = (a: number[]) => {
  for (let i = 1; i < a.length; i++) {
    while (a[i] - a[i - 1] > Math.PI) a[i] -= 2 * Math.PI;
    while (a[i] - a[i - 1] < -Math.PI) a[i] += 2 * Math.PI;
  }
  return a;
};

export function cameraFeel(tl: Timeline, perWeight = 600): BeatFeel[] {
  const s = tl.createSample();
  const out: BeatFeel[] = [];
  tl.beats.forEach((b, i) => {
    const r = tl.ranges[i];
    const u0 = r.travelStart, u1 = r.holdEnd;
    const W = (u1 - u0) * tl.totalWeight; // beat length in weight units
    const n = Math.max(60, Math.round(W * perWeight));
    const h = W / n; // weight units per sample
    const dirs: Vector3[] = [], yaw: number[] = [], pitch: number[] = [], head: number[] = [], roll: number[] = [];
    const headOk: boolean[] = [], yawOk: boolean[] = [], low: boolean[] = [];
    let prev: Vector3 | null = null;
    for (let k = 0; k <= n; k++) {
      tl.sample(u0 + ((u1 - u0) * k) / n, s);
      const d = s.look.clone().sub(s.pos).normalize();
      dirs.push(d);
      low.push(s.pos.y < 600);
      yaw.push(Math.atan2(d.x, -d.z));
      pitch.push(Math.asin(Math.max(-1, Math.min(1, d.y))) * DEG);
      yawOk.push(Math.abs(d.y) < 0.96); // yaw is meaningless looking (almost) straight down
      roll.push(s.roll * DEG);
      if (prev) {
        const dx = s.pos.x - prev.x, dz = s.pos.z - prev.z, dy = s.pos.y - prev.y;
        const hz = Math.hypot(dx, dz);
        head.push(Math.atan2(dx, -dz));
        headOk.push(hz > 1e-5 && hz > Math.abs(dy) * 0.35);
      }
      prev = s.pos.clone();
    }
    unwrap(yaw); unwrap(head);
    // angular velocity vector w = d × d' (rad / weight), lightly smoothed
    const w: Vector3[] = [];
    for (let k = 1; k < dirs.length - 1; k++) {
      const dd = dirs[k + 1].clone().sub(dirs[k - 1]).divideScalar(2 * h);
      w.push(dirs[k].clone().cross(dd));
    }
    const R = Math.max(1, Math.round(perWeight * 0.01)); // ±1% of a weight
    const ws = w.map((_, k) => {
      const a = new Vector3();
      let c = 0;
      for (let j = Math.max(0, k - R); j <= Math.min(w.length - 1, k + R); j++) a.add(w[j]), c++;
      return a.divideScalar(c);
    });
    let peakVel = 0, peakAcc = 0, peakAccLow = 0;
    for (let k = 0; k < ws.length; k++) {
      peakVel = Math.max(peakVel, ws[k].length() * DEG);
      if (k > 0 && k < ws.length - 1) {
        const a = (ws[k + 1].clone().sub(ws[k - 1]).length() / (2 * h)) * DEG;
        peakAcc = Math.max(peakAcc, a);
        if (low[k + 1]) peakAccLow = Math.max(peakAccLow, a); // ws[k] ↔ sample k + 1
      }
    }
    out.push({
      id: b.id,
      yawRev: reversals(yaw.map((y) => y * DEG), 2, yawOk),
      pitchRev: reversals(pitch, 1.5),
      turnRev: reversals(head.map((y) => y * DEG), 3, headOk),
      rollRev: reversals(roll, 1),
      peakVel,
      peakAcc,
      peakAccLow,
    });
  });
  return out;
}

export function feelTable(rows: BeatFeel[]): string {
  const pad = (x: string | number, n: number) => String(x).padStart(n);
  const head = `${"beat".padEnd(24)}${pad("yawRev", 7)}${pad("pitchRev", 9)}${pad("turnRev", 8)}${pad("rollRev", 8)}${pad("peakVel°/w", 11)}${pad("peakAcc°/w²", 12)}${pad("street-level", 13)}`;
  const lines = rows.map((r) => `${r.id.padEnd(24)}${pad(r.yawRev, 7)}${pad(r.pitchRev, 9)}${pad(r.turnRev, 8)}${pad(r.rollRev, 8)}${pad(r.peakVel.toFixed(0), 11)}${pad(r.peakAcc.toFixed(0), 12)}${pad(r.peakAccLow.toFixed(0), 13)}`);
  const sum = rows.reduce((a, r) => ({ y: a.y + r.yawRev, p: a.p + r.pitchRev, t: a.t + r.turnRev, r: a.r + r.rollRev }), { y: 0, p: 0, t: 0, r: 0 });
  lines.push(`${"TOTAL".padEnd(24)}${pad(sum.y, 7)}${pad(sum.p, 9)}${pad(sum.t, 8)}${pad(sum.r, 8)}`);
  return [head, ...lines].join("\n");
}
