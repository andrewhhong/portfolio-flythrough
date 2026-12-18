/**
 * Lighting depth (round 6, BRIEF-tour-visual-round6 B2). Until round 5 the HDRI's diffuse fill was nearly as strong as
 * the sun, so shaded faces sat barely below sunlit ones and the aerials read flat (a cloudy-day key-to-fill ratio
 * under a clear sky). Two halves:
 *  - here: the image-based DIFFUSE fill is scaled down in every lit material (three's envmap chunk, patched before any
 *    program compiles). Only the irradiance term: reflections (glass, water, wet roofs) keep the full sky;
 *  - Rig.tsx: the sun goes up by day (`R6_KEY`, weighted by 1 − palette.night), and the hemisphere light (the
 *    ground-bounce colour from below) a little, so shadowed faces keep a warm bounce rather than going grey.
 * `?look=r1..r5`: the chunk untouched.
 */
import { ShaderChunk } from "three";
import { R6, R7 } from "./look";

/** diffuse image-based fill under R6 */
export const R6_FILL = 0.55;
/** sun gain at full day (night beats keep theirs) */
export const R6_KEY = 0.55;
/** hemisphere (bounce) gain */
export const R6_BOUNCE = 1.8;
/**
 * Round 7 (BRIEF-tour-visual-round7 B2, "bolder light, still within Sun A"): a harder key-to-fill ratio (less sky
 * fill, more sun), and the bounce from below warmed toward sunlit masonry / pavement (light off the sunlit facades
 * and streets fills the shade warm, not grey). Exposure is held by Grade (R7_EV).
 */
export const R7_FILL = 0.32;
export const R7_KEY = 1.2;
export const R7_BOUNCE = 2.2;
/** the warm bounce colour the hemisphere's ground side is pulled toward (sunlit brick / limestone / asphalt) */
export const R7_WARM: [number, number, number] = [0.62, 0.46, 0.32];

let done = false;
export function installLightDepth(): void {
  if (done || !R6) return;
  done = true;
  const src = ShaderChunk.envmap_physical_pars_fragment;
  const from = "return PI * envMapColor.rgb * envMapIntensity;";
  if (!src.includes(from)) {
    console.warn("[light depth] three's envmap chunk changed: diffuse fill left as is");
    return;
  }
  ShaderChunk.envmap_physical_pars_fragment = src.replace(from, `return PI * envMapColor.rgb * envMapIntensity * ${(R7 ? R7_FILL : R6_FILL).toFixed(3)};`);
}
