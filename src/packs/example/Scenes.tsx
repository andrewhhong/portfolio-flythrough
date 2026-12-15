/**
 * EXAMPLE scene registry: one <LocaleGate> per locale id in journey.config.ts. The opening locale mounts at
 * once (critical path); later ones mount as World's load sequence reaches them (`stage` = later locales mounted,
 * in JourneyConfig.loading.order).
 *
 * Every place is REAL data: public/data/example/<id>-area.json was generated from OpenStreetMap by
 * `node scripts/osm/build-area.mjs` (commands and licence in public/data/example/ATTRIBUTION.txt) and is drawn by
 * the engine's AreaScene. To hand-build a place instead, see BUILD_A_PLACE.md "Building it up by hand".
 */
import { AreaScene, type AreaLook } from "../../scene/area/AreaScene";
import { LocaleGate } from "../../scene/LocaleGate";
import type { LocaleId } from "../../story/types";

/** Module-level (stable identity): a new look object per render would rebuild the whole area. */
// pastel stucco and terracotta tile (a mixed stone / render waterfront)
const HARBOR_LOOK: Partial<AreaLook> = {
  seed: 7,
  surround: "#a9a48c",
  masonrySets: [1, 2],
  walls: ["#e8d9bf", "#f0e4cf", "#e3c7a4", "#d9b99a", "#efe9dc", "#cfd6d2", "#e9cfb6"],
  roofs: ["#9c5a42", "#a8694c", "#8a5442", "#7d6a5e", "#6b625a", "#a87a62"],
};
// sandstone, concrete and glass by a harbour
const QUAY_LOOK: Partial<AreaLook> = {
  seed: 11,
  surround: "#93a07c",
  masonrySets: [1, 2],
  walls: ["#d8c4a0", "#cdb48c", "#e2d6c0", "#bfb8ac", "#d6cfc2", "#c9b28e"],
  // metal and membrane roofs (no terracotta: the toy grade turns it traffic-cone orange on the wharves and towers)
  roofs: ["#6b625a", "#5a5550", "#7a7268", "#8a8378", "#6f747a", "#8e8a82"],
  water: "#2f6476",
};
// a grey stone old town with slate roofs
const OLDTOWN_LOOK: Partial<AreaLook> = {
  seed: 23,
  surround: "#98a080",
  masonrySets: [2],
  walls: ["#c9bda8", "#b5a891", "#d3c8b4", "#a99c86", "#c0b39c"],
  roofs: ["#6a6e73", "#7a7c7e", "#7d766c", "#626870", "#8a7f72", "#9a6a52"],
  grass: "#7f9a5e",
};

/** later places' code chunks to prefetch (none: the example's scenes are all one small AreaScene) */
export const PLACE_CHUNKS: (() => Promise<unknown>)[] = [];

export function Locales({ mounted }: { stage: number; mounted: ReadonlySet<LocaleId> }) {
  return (
    <>
      <LocaleGate id="harbor">
        <AreaScene file={`${import.meta.env.BASE_URL}data/example/harbor-area.json`} look={HARBOR_LOOK} />
      </LocaleGate>
      <LocaleGate id="quay">{mounted.has("quay") && <AreaScene file={`${import.meta.env.BASE_URL}data/example/quay-area.json`} look={QUAY_LOOK} />}</LocaleGate>
      <LocaleGate id="oldtown">{mounted.has("oldtown") && <AreaScene file={`${import.meta.env.BASE_URL}data/example/oldtown-area.json`} look={OLDTOWN_LOOK} />}</LocaleGate>
    </>
  );
}

/** Anything drawn after the desk globe (none in the example). */
export function AfterGlobe() {
  return null;
}
