/**
 * Globe layers register an update(camera) here; applySample calls them after
 * globeState is computed, so moment animations follow scroll in the live view
 * AND in still capture (where useFrame never runs).
 */
import type { PerspectiveCamera } from "three";

type Hook = (camera: PerspectiveCamera) => void;
export const globeHooks = new Set<Hook>();
export function applyGlobeHooks(camera: PerspectiveCamera) {
  for (const h of globeHooks) h(camera);
}
