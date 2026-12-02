import type { LatLng, Vec3 } from "./geo";

/**
 * lat/lng → point on a sphere of radius r (local to the globe group).
 * Oriented so lng ≈ -80 (eastern North America) faces +z, i.e. toward the
 * default globe-hold camera.
 */
export function latLngToSphere([lat, lng]: LatLng, r: number): Vec3 {
  const phi = ((90 - lat) * Math.PI) / 180;
  const theta = ((lng + 180) * Math.PI) / 180;
  return [-r * Math.sin(phi) * Math.cos(theta), r * Math.cos(phi), r * Math.sin(phi) * Math.sin(theta)];
}
