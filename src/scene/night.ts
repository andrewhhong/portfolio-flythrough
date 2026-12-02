/**
 * Night-reactive emissives for one-off hero meshes (crowns, screens, the ball).
 * Driven from applySample (live AND still capture), not useFrame.
 */
import type { MeshStandardMaterial } from "three";

const entries: { m: MeshStandardMaterial; day: number; night: number }[] = [];

export function nightMaterial<T extends MeshStandardMaterial>(m: T, day: number, night: number): T {
  entries.push({ m, day, night });
  return m;
}
export function releaseNight(m: MeshStandardMaterial) {
  const i = entries.findIndex((e) => e.m === m);
  if (i >= 0) entries.splice(i, 1);
}
export function applyNight(n: number) {
  const k = Math.min(1, Math.max(0, (n - 0.2) / 0.65));
  for (const e of entries) e.m.emissiveIntensity = e.day + (e.night - e.day) * k;
}
