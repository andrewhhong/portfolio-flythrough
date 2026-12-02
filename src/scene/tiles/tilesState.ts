/**
 * Optional Google Photorealistic 3D Tiles REFERENCE layer (engine state; a pack decides where it shows, see
 * pack/types.ts onSample). Off by default: `?tiles=google` (or `?tiles=wide`) with VITE_GOOGLE_TILES_KEY set
 * in a gitignored .env.local. `status` anything but "ok" keeps the hand-built city (clean fallback: no key /
 * 4xx / quota / offline). `mix` cross-dissolves: 0 = tiles only, 1 = hand-built only. Maps Platform terms:
 * live display only, never extract, sample or bake from the tiles.
 */
const q = typeof location !== "undefined" ? new URLSearchParams(location.search) : new URLSearchParams();
export const TILES_FLAG = (q.get("tiles") === "google" || q.get("tiles") === "wide") && !!import.meta.env.VITE_GOOGLE_TILES_KEY;
/** REVIEW ONLY (`?tiles=wide`): the pack may put more beats on tiles, with a larger streaming radius. */
export const TILES_WIDE = q.get("tiles") === "wide";

export type TilesStatus = "off" | "checking" | "ok" | "failed";
export const tilesState = {
  active: false,
  status: (TILES_FLAG ? "checking" : "off") as TilesStatus,
  detail: "",
  /** 0 = photoreal tiles only … 1 = hand-built only (complementary dither cross-dissolve) */
  mix: 1,
  /** the flight has come near Midtown at least once: mount the tiles layer (never earlier) */
  near: false,
  /** the live TilesRenderer (capture waits for it to finish streaming) */
  renderer: null as null | { loadProgress?: number },
};

const subs = new Set<() => void>();
export function setTilesStatus(status: TilesStatus, detail = "") {
  tilesState.status = status;
  tilesState.detail = detail;
  subs.forEach((f) => f());
}
export function subscribeTiles(f: () => void) {
  subs.add(f);
  return () => void subs.delete(f);
}
