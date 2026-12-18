/**
 * Round 8 (the client: "glitching" over Midtown / the far city lakefront): a fixed depth bias per object, so where two
 * buildings' roofs or facades lie in the same plane (official-model parts overlapping, OSM + model doubles, building
 * parts drawn as separate instances) the same one always wins, instead of the winner flipping with every sub-pixel
 * camera move. SEED_BIAS_LEVELS levels of SEED_BIAS_STEP in NDC (3 ULPs of a 24-bit depth buffer each, so two
 * neighbouring levels never tie), picked by a per-building seed in [0, 1). At most ~1.4 m of depth at 1 km from the
 * camera (near 0.2), centimetres at street level: nothing that is really in front can fall behind.
 * Round-7 look only (callers gate it): `?look=r6` stays as it was.
 */
export const SEED_BIAS_LEVELS = 12;
export const SEED_BIAS_STEP = 3.6e-7;
/** The level a seed lands on (the GLSL's floor(fract(seed * 7.31) * levels)); for the z-fight sweep / tests. */
export const seedBiasLevel = (seed: number) => Math.floor(((((seed * 7.31) % 1) + 1) % 1) * SEED_BIAS_LEVELS);

/**
 * The seed expression for instanced meshes: level = instance id mod SEED_BIAS_LEVELS (through the same formula), so
 * instances near each other in the data (an OSM building and its parts) never share a level.
 */
export const INSTANCE_SEED = `((float(gl_InstanceID) + 0.5) / ${(SEED_BIAS_LEVELS * 7.31).toFixed(2)})`;
export const instanceSeed = (i: number) => (i + 0.5) / Number((SEED_BIAS_LEVELS * 7.31).toFixed(2));

/** Vertex-shader patch: insert after gl_Position is written (before the clipping planes, which read mvPosition only). */
export function withSeedBias(vertexShader: string, seedExpr: string): string {
  return vertexShader.replace(
    "#include <clipping_planes_vertex>",
    `gl_Position.z -= (1.0 + floor(fract((${seedExpr}) * 7.31) * ${SEED_BIAS_LEVELS.toFixed(1)})) * ${SEED_BIAS_STEP.toExponential(2)} * gl_Position.w;
    #include <clipping_planes_vertex>`,
  );
}

/**
 * A constant bias behind every seed level: for a layer that duplicates buildings another layer already draws (Central
 * Park's small park buildings are in the far-city OSM massing too): where both exist the massing always wins, elsewhere
 * nothing changes.
 */
export function withBiasBehind(vertexShader: string): string {
  return vertexShader.replace(
    "#include <clipping_planes_vertex>",
    `gl_Position.z += ${(SEED_BIAS_STEP * 4).toExponential(2)} * gl_Position.w;
    #include <clipping_planes_vertex>`,
  );
}
