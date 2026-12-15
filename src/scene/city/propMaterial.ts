/**
 * Shared patch for instanced diorama props (trees, lights, cars, people, rooftop
 * clutter). All GPU-driven, one draw call per kind:
 *
 *  moving  per-instance aA→aB segment + aMove (speed, phase): the prop loops
 *          along a street/sidewalk segment, yawed to face travel, scaling in/out
 *          at the ends to hide the wrap.
 *  grow    per-instance aGrow (p0, p1, base): rooftop props ride the skyline
 *          erect of their host building (same ramp as the city shader).
 *  glow    per-vertex aGlow mask × uGlowColor, scaled by night (lamp heads,
 *          headlights) — computed from uniforms so stills render correctly.
 *
 * The same vertex patch is applied to the shadow depth material so shadows
 * follow moving / erecting props.
 */
import { Color, Material, MeshDepthMaterial, MeshStandardMaterial, RGBADepthPacking, type Texture } from "three";
import { cityUniforms } from "./cityMaterial";
import { LOOK_COLORS, LOOK_SLOTS } from "./figurines";
import { R2, R3 } from "../look";

const LOOK_UNIFORM = { value: LOOK_COLORS };

export type PropOpts = {
  moving?: boolean;
  /** Figurines: only vertices with aTint = 1 take the instance colour (painted details stay fixed). */
  tintMask?: boolean;
  /** Figurines: vertices with aPart > 0 take that slot's colour from the per-instance look aLook (figurines LOOK_COLORS); then the tint as usual. */
  look?: boolean;
  grow?: boolean;
  glow?: string;
  glowAlways?: number;
  roughness?: number;
  metalness?: number;
  /** Self-lit screen: emissive = its cell of the billboard atlas (per-instance aUvOff), shimmering, brighter at night. */
  sign?: boolean;
  signAtlas?: Texture;
  signCell?: [number, number];
  /**
   * Round 2 (photoreal pass): trees. World-space leaf clusters break the crown into clumps (darker gaps, sunlit
   * tips, a little hue variation) with derivative bump so the sun picks them out; fades to the mean colour once
   * the clusters go sub-pixel. With tintMask, only the tinted (foliage) vertices; trunks stay as they are.
   */
  foliage?: boolean;
};

const VERT_HEAD = /* glsl */ `
uniform float uP; uniform float uPolicy; uniform float uTime;
#ifdef PROP_MOVING
attribute vec3 aA; attribute vec3 aB; attribute vec2 aMove;
#endif
#ifdef PROP_GROW
attribute vec3 aGrow;
#endif
#ifdef PROP_TINTMASK
attribute float aTint;
#endif
#ifdef PROP_LOOK
attribute float aPart; attribute float aLook; uniform vec3 uLookCol[${LOOK_COLORS.length / 3}];
#endif
#ifdef PROP_GLOW
attribute float aGlow; varying float vGlow;
#endif
varying float vPropG;
#ifdef PROP_FOLIAGE
varying vec3 vFolW; varying float vFol;
#endif
#ifdef PROP_SIGN
varying float vShim; varying vec2 vSignUv;
attribute vec2 aUvOff; uniform vec2 uSignCell;
#endif
float propGrowth(vec2 iv) {
  if (iv.x < -0.5) return 1.0;
  float t = clamp((uP - iv.x) / max(1e-5, iv.y - iv.x), 0.0, 1.0);
  t = t * t * (3.0 - 2.0 * t);
  return uPolicy > 0.0 ? t : 1.0 - t;
}`;

const MOTION = /* glsl */ `
float pmC = 1.0; float pmS = 0.0; float pmScale = 1.0; vec3 pmPos = vec3(0.0);
#ifdef PROP_MOVING
{
  vec3 d = aB - aA;
  float len = max(1e-4, length(d));
  float t = fract(aMove.y + uTime * aMove.x / len);
  float ang = atan(d.x, d.z);
  pmC = cos(ang); pmS = sin(ang);
  float fadeT = min(0.05, 0.3 / len); // hide the wrap over ~3 m at the run ends (a car length: lanes meeting head to tail never show two cars across the seam)
  pmScale = smoothstep(0.0, fadeT, t) * smoothstep(1.0, 1.0 - fadeT, t);
  pmPos = mix(aA, aB, t);
}
#endif`;

const VERT_NORMAL = /* glsl */ `
#include <beginnormal_vertex>
${MOTION}
#ifdef PROP_MOVING
objectNormal = vec3(pmC * objectNormal.x + pmS * objectNormal.z, objectNormal.y, -pmS * objectNormal.x + pmC * objectNormal.z);
#endif`;

const VERT_BEGIN = /* glsl */ `
#include <begin_vertex>
vPropG = 1.0;
#ifdef PROP_MOVING
transformed *= pmScale;
transformed = vec3(pmC * transformed.x + pmS * transformed.z, transformed.y, -pmS * transformed.x + pmC * transformed.z) + pmPos;
#endif
#ifdef PROP_GROW
{
  float g = propGrowth(aGrow.xy);
  vPropG = g;
  #ifdef USE_INSTANCING
  float iy = instanceMatrix[3].y;
  float sc = max(1e-4, length(instanceMatrix[1].xyz));
  transformed.y += ((aGrow.z + (iy - aGrow.z) * g) - iy) / sc;
  transformed *= step(0.02, g);
  #endif
}
#endif
#ifdef PROP_GLOW
vGlow = aGlow;
#endif
#ifdef PROP_FOLIAGE
{
  vec4 fw = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
  fw = instanceMatrix * fw;
  #endif
  vFolW = (modelMatrix * fw).xyz;
  #ifdef PROP_TINTMASK
  vFol = aTint;
  #else
  vFol = 1.0;
  #endif
}
#endif
#ifdef PROP_SIGN
{
  #ifdef USE_INSTANCING
  vec2 ip = instanceMatrix[3].xz;
  #else
  vec2 ip = vec2(0.0);
  #endif
  float h = fract(sin(dot(ip, vec2(12.9898, 78.233))) * 43758.5453);
  vShim = 0.82 + 0.18 * sin(uTime * (0.8 + 2.2 * h) + h * 40.0);
  // content cycles like a real LED wall: most screens change "spot" every ~6–14 s (cell hop in the atlas)
  vec2 cells = floor(1.0 / uSignCell + 0.5);
  vec2 cell = floor(aUvOff / uSignCell + 0.5);
  float hop = h > 0.25 ? floor(uTime * (0.07 + 0.09 * h) + h * 11.0) : 0.0;
  cell = mod(cell + vec2(hop * 5.0, hop), cells);
  vSignUv = uv * uSignCell + cell * uSignCell;
}
#endif`;

function patchVertex(shader: { vertexShader: string; uniforms: Record<string, unknown> }, depth: boolean) {
  Object.assign(shader.uniforms, cityUniforms);
  if (!depth) shader.uniforms.uLookCol = LOOK_UNIFORM;
  let v = shader.vertexShader.replace("#include <common>", `#include <common>\n${VERT_HEAD}`);
  v = v.replace(
    "#include <color_vertex>",
    `#if defined(PROP_TINTMASK) || defined(PROP_LOOK)
    vColor = vec4(1.0);
    #ifdef USE_COLOR
    vColor.rgb *= color.rgb;
    #endif
    #ifdef PROP_LOOK
    if (aPart > 0.5) vColor.rgb = uLookCol[int(aLook + 0.5) * ${LOOK_SLOTS.length} + int(aPart + 0.5) - 1];
    #endif
    #ifdef USE_INSTANCING_COLOR
    #ifdef PROP_TINTMASK
    vColor.rgb = mix(vColor.rgb, vColor.rgb * instanceColor.rgb, aTint);
    #else
    vColor.rgb *= instanceColor.rgb;
    #endif
    #endif
    #else
    #include <color_vertex>
    #endif`,
  );
  if (depth) {
    // depth shader has no (active) beginnormal chunk: compute motion right before begin_vertex
    v = v.replace("#include <begin_vertex>", `${MOTION}\n${VERT_BEGIN}`);
  } else {
    v = v.replace("#include <beginnormal_vertex>", VERT_NORMAL).replace("#include <begin_vertex>", VERT_BEGIN);
  }
  shader.vertexShader = v;
}

function defines(o: PropOpts) {
  const d: Record<string, string> = {};
  if (o.moving) d.PROP_MOVING = "";
  if (o.tintMask) d.PROP_TINTMASK = "";
  if (o.look) d.PROP_LOOK = "";
  if (o.grow) d.PROP_GROW = "";
  if (o.glow) d.PROP_GLOW = "";
  if (o.sign) d.PROP_SIGN = "";
  if (o.foliage && R2) d.PROP_FOLIAGE = "";
  if (o.foliage && R3) d.PROP_FOLIAGE_R3 = "";
  return d;
}

export function createPropMaterial(o: PropOpts = {}): MeshStandardMaterial {
  const m = new MeshStandardMaterial({ vertexColors: true, roughness: o.roughness ?? 0.85, metalness: o.metalness ?? 0 });
  m.defines = { ...(m.defines ?? {}), ...defines(o) };
  // LOD dissolve (Perf.applyPropLod): a uniform, so fading never changes the program key
  const uFade = { value: 1 };
  m.userData.uFade = uFade;
  const glow = new Color(o.glow ?? "#000000");
  const always = o.glowAlways ?? 0;
  m.onBeforeCompile = (shader) => {
    patchVertex(shader, false);
    shader.uniforms.uGlowColor = { value: glow };
    shader.uniforms.uFade = uFade;
    if (o.sign) {
      shader.uniforms.uSignAtlas = { value: o.signAtlas ?? null };
      shader.uniforms.uSignCell = { value: o.signCell ?? [1, 1] };
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        uniform float uNight; uniform vec3 uGlowColor; varying float vPropG; uniform float uFade;
        float propBayer(vec2 p) {
          vec2 q = mod(floor(p), 4.0);
          float i = q.x + q.y * 4.0;
          // 4×4 ordered dither thresholds
          return (i == 0.0 ? 0.0 : i == 1.0 ? 8.0 : i == 2.0 ? 2.0 : i == 3.0 ? 10.0 : i == 4.0 ? 12.0 : i == 5.0 ? 4.0 : i == 6.0 ? 14.0 : i == 7.0 ? 6.0 :
                  i == 8.0 ? 3.0 : i == 9.0 ? 11.0 : i == 10.0 ? 1.0 : i == 11.0 ? 9.0 : i == 12.0 ? 15.0 : i == 13.0 ? 7.0 : i == 14.0 ? 13.0 : 5.0) / 16.0 + 1.0 / 32.0;
        }
        #ifdef PROP_GLOW
        varying float vGlow;
        #endif
        #ifdef PROP_SIGN
        varying float vShim; varying vec2 vSignUv; uniform sampler2D uSignAtlas;
        #endif
        #ifdef PROP_FOLIAGE
        varying vec3 vFolW; varying float vFol;
        float folH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
        float folN(vec3 x) {
          vec3 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(mix(folH(i), folH(i + vec3(1, 0, 0)), f.x), mix(folH(i + vec3(0, 1, 0)), folH(i + vec3(1, 1, 0)), f.x), f.y),
                     mix(mix(folH(i + vec3(0, 0, 1)), folH(i + vec3(1, 0, 1)), f.x), mix(folH(i + vec3(0, 1, 1)), folH(i + vec3(1, 1, 1)), f.x), f.y), f.z);
        }
        // leaf clumps (~0.5 m) over finer leaf texture (~0.15 m); world units are ~10 m
        float folHeight(vec3 w) { return folN(w * 22.0) * 0.65 + folN(w * 61.0 + 7.3) * 0.35; }
        float folFar;
        #endif`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        if (vPropG < 0.02) discard;
        if (uFade < 0.999 && propBayer(gl_FragCoord.xy) > uFade) discard; // LOD dissolve, not a pop
        #ifdef PROP_SIGN
        diffuseColor.rgb *= 0.2;
        #endif
        #ifdef PROP_FOLIAGE
        folFar = smoothstep(0.35, 1.0, length(fwidth(vFolW)) * 22.0); // clumps sub-pixel → their mean
        if (vFol > 0.5) {
          float hF = folHeight(vFolW);
          float shade = mix(0.55 + 0.75 * hF, 0.88, folFar);             // gaps between clumps read dark
          float warm = folN(vFolW * 4.0 + 3.1);                           // per-crown hue drift
          vec3 leaf = diffuseColor.rgb * shade;
          leaf *= mix(vec3(0.92, 1.0, 0.86), vec3(1.06, 1.02, 0.86), warm); // yellower / bluer greens
          diffuseColor.rgb = mix(diffuseColor.rgb * 0.88, leaf, 1.0 - folFar * 0.6);
          #ifdef PROP_FOLIAGE_R3
          // round 3: real canopy from the air is darker and less saturated than paint, and never orange
          float fl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          vec3 fd = mix(vec3(fl), diffuseColor.rgb, 0.68);
          fd.r = min(fd.r, fd.g * 0.92);
          diffuseColor.rgb = fd * 0.84;
          #endif
        }
        #endif`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        #ifdef PROP_FOLIAGE
        if (vFol > 0.5 && folFar < 0.99) {
          // bump from the clump height (screen derivatives, as three's bumpmap): the sun catches the clumps
          float hB = folHeight(vFolW) * 0.02 * (1.0 - folFar);
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx);
          float det = dot(sx, r1);
          vec3 grad = sign(det) * (dFdx(hB) * r1 + dFdy(hB) * r2);
          normal = normalize(abs(det) * normal - grad);
        }
        #endif`,
      )
      .replace(
        "#include <emissivemap_fragment>",
        `#include <emissivemap_fragment>
        #ifdef PROP_GLOW
        totalEmissiveRadiance += uGlowColor * vGlow * max(${always.toFixed(3)}, smoothstep(0.25, 0.9, uNight));
        #endif
        #ifdef PROP_SIGN
        totalEmissiveRadiance += texture(uSignAtlas, vSignUv).rgb * mix(vec3(1.0), vColor.rgb, 0.25) * vShim * (${always.toFixed(3)} + (1.0 - ${always.toFixed(3)}) * smoothstep(0.2, 0.9, uNight)) * (1.5 + 1.3 * smoothstep(0.85, 1.0, uNight)); // full evening: the LED canyon blazes
        #endif`,
      );
  };
  m.customProgramCacheKey = () => `prop-${Object.keys(defines(o)).join("-")}-${o.glow ?? ""}-${always}`;
  return m;
}

/** Matching shadow-depth material so shadows follow motion / erect. */
export function createPropDepthMaterial(o: PropOpts = {}): Material {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  m.defines = { ...(m.defines ?? {}), ...defines(o) };
  m.onBeforeCompile = (shader) => patchVertex(shader, true);
  m.customProgramCacheKey = () => `propdepth-${Object.keys(defines(o)).join("-")}`;
  return m;
}
