/**
 * The frame-alpha marks for the round-6 screen-space reflection (waterReflect.ts). Kept free of imports: the
 * materials that write them (water.ts, city/cityMaterial.ts) load on the critical path, the effect (postprocessing)
 * does not have to.
 */
/** the alpha opaque water writes */
export const WATER_ALPHA = 0.2;
/** the alpha curtain-wall glass panes write. With 4x MSAA an edge pixel resolves to the mean of its samples:
 *  water | opaque → 0.2 / 0.4 / 0.6 / 0.8, glass | opaque → 0.775 / 0.85 / 0.925. The glass band (0.66–0.74)
 *  takes none of those, so silhouettes over water never read as glass (the speckled halo, Dec 15). */
export const GLASS_ALPHA = 0.7;
/** round 7: the alpha wet street puddles write (Times Square at night; pbr.ts roadDetail). Band 0.47–0.53: water | opaque
 *  edges resolve to 0.4 / 0.6, glass | wet to 0.55 / 0.6 / 0.65, wet | opaque to 0.625+, water | wet to 0.275–0.425. */
export const WET_ALPHA = 0.5;
/* Round 7b (B4): curtain-wall panes write GLASS_ALPHA ± 0.02 (their panel's deflection); the glass band is 0.67–0.74.
 * The nearest edge mixes: glass | opaque ≥ 0.76, wet | glass ≤ 0.665, water | glass ≤ 0.59: none land in it. */
/** 1 once the screen-space reflection runs (Grade.tsx); shared by every material that writes a mark */
export const reflectOn = { value: 0 };
