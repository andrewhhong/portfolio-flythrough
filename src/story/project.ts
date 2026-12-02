/**
 * Geography primitives shared by every journey pack (engine). World units: 1 unit = 10 m. Each locale has
 * its own origin; positions inside a locale are projected from real lat/lng around that origin so
 * street-level scenes stay locally proportioned. The globe hops between locales hide the compression.
 */
export type LatLng = readonly [lat: number, lng: number];
export type Vec3 = readonly [x: number, y: number, z: number];

export const METERS_PER_UNIT = 10;
const M_PER_DEG_LAT = 110_574;
const M_PER_DEG_LNG_EQ = 111_320;

/** Equirectangular projection around `origin`. +x = east, -z = north (three.js convention). */
export function projectLocal(ll: LatLng, origin: LatLng, y = 0): Vec3 {
  const cosLat = Math.cos((origin[0] * Math.PI) / 180);
  const dx = (ll[1] - origin[1]) * cosLat * M_PER_DEG_LNG_EQ;
  const dz = -(ll[0] - origin[0]) * M_PER_DEG_LAT;
  return [dx / METERS_PER_UNIT, y, dz / METERS_PER_UNIT];
}

export function add(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}
