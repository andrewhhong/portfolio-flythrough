/**
 * Curved world + locale dissolve, as a material patch that composes with any
 * existing onBeforeCompile (e.g. the city shader).
 *
 *  - uCurve 0→1 wraps flat locale geometry (world origin = top of the globe)
 *    onto the sphere of radius uGlobeR: flat (x,z) become arc length, y becomes
 *    height along the normal. 0 at street level, 1 once the camera has climbed.
 *  - uLocaleFade 1→0 dissolves the active locale (ordered dither, no sorting)
 *    as the camera reaches globe altitude, so the desk globe takes over.
 */
import { Group, Material, Mesh, Object3D, Vector2 } from "three";

export const curveUniforms = {
  uGlobeR: { value: 2400 },
  /** horizontal centre of the bend (the globe's pole), shifted under the far city for its dive (bugs.md #70) */
  uCurveC: { value: new Vector2(0, 0) },
  uCurve: { value: 0 },
  uLocaleFade: { value: 1 },
};

const VERT_HEAD = /* glsl */ `
uniform float uGlobeR; uniform float uCurve; uniform vec2 uCurveC;
vec3 curveWorld(vec3 p) {
  vec2 q = p.xz - uCurveC;
  float d = length(q);
  if (d < 1e-3 || uCurve <= 0.0) return p;
  float th = d / uGlobeR;
  vec2 dir = q / d;
  float r = uGlobeR + p.y;
  vec3 w = vec3(uCurveC.x + dir.x * r * sin(th), r * cos(th) - uGlobeR, uCurveC.y + dir.y * r * sin(th));
  return mix(p, w, uCurve);
}`;

const PROJECT = /* glsl */ `
vec4 cvW = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  cvW = batchingMatrix * cvW;
#endif
#ifdef USE_INSTANCING
  cvW = instanceMatrix * cvW;
#endif
cvW = modelMatrix * cvW;
cvW.xyz = curveWorld(cvW.xyz);
vec4 mvPosition = viewMatrix * cvW;
gl_Position = projectionMatrix * mvPosition;`;

const FRAG_HEAD = /* glsl */ `
uniform float uLocaleFade;
float cvBayer2(vec2 a) { a = floor(a); return fract(dot(a, vec2(0.5, a.y * 0.75))); }
float cvBayer4(vec2 a) { return cvBayer2(0.5 * a) * 0.25 + cvBayer2(a); }`;

const FRAG_CLIP = /* glsl */ `
if (uLocaleFade < 0.999 && cvBayer4(gl_FragCoord.xy) + 0.03 > uLocaleFade) discard;
#include <clipping_planes_fragment>`;

export function curveMaterial(m: Material) {
  if (m.userData.curved) return;
  m.userData.curved = true;
  const prev = m.onBeforeCompile;
  const prevKey = m.customProgramCacheKey.bind(m);
  const prevKeyValue = prevKey();
  m.onBeforeCompile = (shader, renderer) => {
    prev.call(m, shader, renderer);
    Object.assign(shader.uniforms, curveUniforms);
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${VERT_HEAD}`)
      .replace("#include <project_vertex>", PROJECT);
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", `#include <common>\n${FRAG_HEAD}`)
      .replace("#include <clipping_planes_fragment>", FRAG_CLIP);
  };
  m.customProgramCacheKey = () => `${prevKeyValue}|curved`;
  m.needsUpdate = true;
}

/** Patch every material under `root` (idempotent; call again after async children mount). */
export function curveTree(root: Object3D | Group, curved: boolean) {
  root.traverse((o) => {
    const mesh = o as Mesh;
    if (!mesh.material) return;
    (Array.isArray(mesh.material) ? mesh.material : [mesh.material]).forEach(curveMaterial);
    if (mesh.customDepthMaterial) curveMaterial(mesh.customDepthMaterial);
    // Bent geometry leaves its unbent bounds: cull only while the world is flat.
    if (mesh.userData.cull === undefined) mesh.userData.cull = mesh.frustumCulled;
    mesh.frustumCulled = curved ? false : mesh.userData.cull;
  });
}
