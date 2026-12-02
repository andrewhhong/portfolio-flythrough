/**
 * EXAMPLE scene registry: one <LocaleGate> per locale id in journey.config.ts. The opening locale mounts at
 * once (critical path); later ones mount as World's load sequence reaches them (`stage` = later locales mounted,
 * in JourneyConfig.loading.order).
 *
 * Two ways to build a place, one of each here:
 *  - "harbor": REAL data. public/data/example/harbor-area.json was generated from OpenStreetMap by
 *    `node scripts/osm/build-area.mjs` (see the file's ATTRIBUTION.txt) and is drawn by the engine's AreaScene.
 *  - "campus": the procedural template (ExampleTown.tsx), for a place you'd rather hand-build.
 */
import { AreaScene, type AreaLook } from "../../scene/area/AreaScene";
import { LocaleGate } from "../../scene/LocaleGate";
import { ExampleTown } from "./ExampleTown";

/** Module-level (stable identity): a new look object per render would rebuild the whole area. */
const HARBOR_LOOK: Partial<AreaLook> = { facade: "Facade020A", seed: 7 };

export function Locales({ stage }: { stage: number }) {
  return (
    <>
      <LocaleGate id="harbor">
        <AreaScene file={`${import.meta.env.BASE_URL}data/example/harbor-area.json`} look={HARBOR_LOOK} />
      </LocaleGate>
      <LocaleGate id="campus">{stage >= 1 && <ExampleTown kind="campus" seed={11} />}</LocaleGate>
    </>
  );
}

/** Anything drawn after the desk globe (none in the example). */
export function AfterGlobe() {
  return null;
}
