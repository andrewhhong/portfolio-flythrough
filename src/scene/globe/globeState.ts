/**
 * Per-frame globe/locale state, computed in applySample (live + still capture)
 * and read by the locale gates, the ball and the moment layers.
 */
import { Quaternion, Vector3 } from "three";
import type { LocaleId } from "../../story/geo";

export const globeState = {
  locale: "nyc" as LocaleId,
  /** Camera altitude above the sphere surface (world units). */
  alt: 0,
  quat: new Quaternion(),
  /** Extra user rotation (grab-and-spin, globeSpin.ts), applied on top of `quat`; identity at rest. */
  spin: new Quaternion(),
  /**
   * Horizontal shift of the desk globe (and the curved-world bend centre) so its pole sits under a dive target
   * far from its locale's origin (bugs.md #70; pack data: JourneyPack.globeShift). At globe scale such an offset
   * is many degrees of arc, so a pole at the origin would put the dive somewhere else. Set per frame in Rig.applySample.
   */
  shift: new Vector3(),
  moment: { beat: null as string | null, t: 0, vis: 0 },
};

/**
 * Low over the ball (dives / pull-ups) its painted land dots are ~100 km squares
 * beside the street-scale locale: sample a coarser mip there so they melt into
 * soft land tones, sharpening as the camera climbs (set in applySample).
 */
export const globeMapUniforms = { uMapBias: { value: 0 } };
export function biasGlobeMap(shader: { uniforms: Record<string, unknown>; fragmentShader: string }) {
  shader.uniforms.uMapBias = globeMapUniforms.uMapBias;
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", "#include <common>\nuniform float uMapBias;")
    .replace(
      "#include <map_fragment>",
      `#ifdef USE_MAP
  diffuseColor *= texture2D( map, vMapUv, uMapBias );
#endif`,
    );
}
