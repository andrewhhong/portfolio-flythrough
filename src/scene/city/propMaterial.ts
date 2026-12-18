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
import { R2, R3, R5, R7, R11 } from "../look";
import { INSTANCE_SEED, withSeedBias } from "../depthBias";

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
  /** round 7b (A4): per-tree tone / hue and crown shade, cheap enough for the far LODs (foliage implies it) */
  canopy?: boolean;
  /**
   * round 9 (brief J, the client: "areas of trees appear lighter green until train gets closer"): a far stand-in whose
   * near twin has `foliage` takes the foliage shading's far limit (clumps sub-pixel: the mean shade, the round-3
   * darker / less saturated canopy) so the LOD switch keeps the colour. Set by the LOD pairing (nyc/Props.tsx).
   */
  foliageFar?: boolean;
  /** with foliageFar: the stand-in's extra shade for what its smooth crown lacks (default 0.84; per model, calibrated) */
  farShade?: number;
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
#ifdef PROP_CANOPY
varying vec4 vFolC; varying vec2 vCan; // round 7b: the crown's origin (world) + height scale; fragment world y, tinted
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
#ifdef PROP_CANOPY
{
  vec4 c0 = vec4(0.0, 0.0, 0.0, 1.0), fw = vec4(transformed, 1.0);
  float hs = 1.0;
  #ifdef USE_INSTANCING
  c0 = instanceMatrix * c0;
  fw = instanceMatrix * fw;
  hs = length(instanceMatrix[1].xyz);
  #endif
  vFolC = vec4((modelMatrix * c0).xyz, hs * length(modelMatrix[1].xyz));
  #ifdef PROP_TINTMASK
  vCan = vec2((modelMatrix * fw).y, aTint);
  #else
  vCan = vec2((modelMatrix * fw).y, 1.0);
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
  if (o.foliage && R5) d.PROP_FOLIAGE_R5 = "";
  if ((o.foliage || o.canopy) && R7) d.PROP_CANOPY = "";
  if ((o.foliage || o.canopy) && R11) d.PROP_CANOPY_R11 = "";
  if (o.foliageFar && !o.foliage && R7) {
    d.PROP_FOLIAGE_FAR = (o.farShade ?? 0.84).toFixed(3);
    if (R3) d.PROP_FOLIAGE_FAR_R3 = "";
  }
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
  // round 8: static instances (rooftop units, tanks, signs) overlap at one height in places: a fixed depth bias per
  // instance (../depthBias.ts), so the same one always wins instead of z-fighting
  const bias = R7 && !o.moving;
  if (bias) m.userData.seedBias = "instance";
  m.onBeforeCompile = (shader) => {
    patchVertex(shader, false);
    if (bias) shader.vertexShader = withSeedBias(shader.vertexShader, INSTANCE_SEED);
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
        #ifdef PROP_CANOPY
        varying vec4 vFolC; varying vec2 vCan;
        float canH(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }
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
        #ifdef PROP_CANOPY
        if (vCan.y > 0.5) {
          // round 7b (A4, canopies): from the air a canopy is a mosaic, not one green: per tree a tone (dark oak /
          // maple to light locust / birch) and a hue (olive, yellow-green, blue-green), and the lower crown in its
          // own shade. Crowns span ~0.25–0.65 model units (figurines.ts clumpTree)
          float t1 = canH(floor(vFolC.xyz * 7.0) + 0.5), t2 = canH(floor(vFolC.zyx * 7.0) + 3.5);
          #ifdef PROP_CANOPY_R11
          // round 11 (A.7): a broader species mosaic, mean tone kept (the LOD pair shares this block, so the far /
          // near colour check is unaffected): dark Norway maple / oak, mid linden, light honey locust / birch, a
          // silvery silver-maple, a few bronze-cast (late-summer oak, copper beech) and deep blue-green crowns
          float t3 = canH(floor(vFolC.zxy * 7.0) + 9.5);
          diffuseColor.rgb *= 0.66 + 0.7 * t1 * t1 + 0.12 * t3;
          diffuseColor.rgb *= t2 < 0.2 ? vec3(1.12, 1.03, 0.68) : t2 < 0.36 ? vec3(1.0) : t2 < 0.52 ? vec3(0.93, 1.02, 0.84)
            : t2 < 0.66 ? vec3(0.8, 0.96, 1.04) : t2 < 0.78 ? vec3(0.97, 1.0, 1.02) * 1.06 : t2 < 0.88 ? vec3(0.86, 0.94, 0.78)
            : t2 < 0.95 ? vec3(1.14, 0.94, 0.74) : vec3(0.72, 0.9, 0.86);
          float y = (vCan.x - vFolC.y) / max(vFolC.w, 1e-3);
          float yS = smoothstep(0.22, 0.7, y);
          // sun-warmed light outer crown over a cooler, bluer, darker interior (light through and under the leaves)
          diffuseColor.rgb *= mix(vec3(0.66, 0.7, 0.74), vec3(1.08, 1.06, 0.96), yS);
          #else
          diffuseColor.rgb *= 0.66 + 0.62 * t1;
          diffuseColor.rgb *= t2 < 0.3 ? vec3(1.1, 1.02, 0.72) : t2 < 0.55 ? vec3(1.0) : t2 < 0.8 ? vec3(0.95, 1.02, 0.86) : vec3(0.82, 0.98, 1.04);
          float y = (vCan.x - vFolC.y) / max(vFolC.w, 1e-3);
          diffuseColor.rgb *= mix(0.7, 1.06, smoothstep(0.28, 0.62, y));
          #endif
        }
        #endif
        #ifdef PROP_FOLIAGE_FAR
        // round 9 (J): PROP_FOLIAGE below with folFar = 1 (its value at a stand-in's distances): shade 0.88, 40 % of
        // the per-crown hue drift at its mean, then the round-3 darker, less saturated canopy. Foliage vertices
        // only, as the near twin (tinted ones with a tint mask; the stand-ins are all crown otherwise)
        #if defined(PROP_TINTMASK) && defined(PROP_CANOPY)
        if (vCan.y > 0.5)
        #endif
        {
          // × PROP_FOLIAGE_FAR (farShade): the near crowns' clump gaps and leaf holes (or a darker near model) still
          // average darker at stand-in distances than a smooth stand-in crown (calibrated per model with
          // scripts/qa/tree-lod-color.mjs: far / near luminance within ±6 %)
          diffuseColor.rgb *= 0.88 * PROP_FOLIAGE_FAR * mix(vec3(1.0), vec3(0.99, 1.01, 0.86), 0.4);
          #ifdef PROP_FOLIAGE_FAR_R3
          float flF = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          vec3 fdF = mix(vec3(flF), diffuseColor.rgb, 0.68);
          #ifdef PROP_CANOPY_R11
          fdF.r = min(fdF.r, fdF.g * mix(0.92, 1.45, smoothstep(0.95, 1.25, vColor.r / max(vColor.g, 1e-3))));
          #else
          fdF.r = min(fdF.r, fdF.g * 0.92);
          #endif
          diffuseColor.rgb = fdF * 0.84;
          #endif
        }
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
          #ifdef PROP_FOLIAGE_R5
          // round 5: leaf-scale gaps (dark holes into the crown) on top of the clump relief
          float gap = folN(vFolW * 140.0 + 1.3);
          diffuseColor.rgb *= mix(1.0, 0.62 + 0.5 * smoothstep(0.2, 0.65, gap), 1.0 - folFar);
          #endif
          #ifdef PROP_FOLIAGE_R3
          // round 3: real canopy from the air is darker and less saturated than paint, and never orange
          float fl = dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11));
          vec3 fd = mix(vec3(fl), diffuseColor.rgb, 0.68);
          #ifdef PROP_CANOPY_R11
          // round 11: a turned (autumn-tinted) crown keeps its red / orange; green crowns still never go orange
          fd.r = min(fd.r, fd.g * mix(0.92, 1.45, smoothstep(0.95, 1.25, vColor.r / max(vColor.g, 1e-3))));
          #else
          fd.r = min(fd.r, fd.g * 0.92);
          #endif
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
        #ifdef PROP_FOLIAGE_R5
        if (vFol > 0.5 && folFar < 0.6) {
          // round 5: a crown is thousands of leaves, not a smooth lump. Toward the silhouette (grazing view) the
          // canopy thins into leaf clusters with sky between them, so the outline breaks up instead of reading
          // as a ball; face-on stays solid. Leaf-scale (~10 cm) noise, faded out before it could alias.
          float facing = abs(dot(normalize(nonPerturbedNormal), normalize(vViewPosition)));
          float leafN = folN(vFolW * 42.0) * 0.55 + folN(vFolW * 120.0 + 3.7) * 0.45;
          float edge = smoothstep(0.72, 0.1, facing) * (1.0 - folFar / 0.6);
          if (leafN < edge * 0.9) discard;
        }
        #endif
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
  // define VALUES too (round 9: PROP_FOLIAGE_FAR carries the stand-in's shade): same names, different value = other program
  m.customProgramCacheKey = () => `prop-${Object.entries(defines(o)).map(([k, v]) => (v ? `${k}=${v}` : k)).join("-")}-${o.glow ?? ""}-${always}`;
  return m;
}

/** Matching shadow-depth material so shadows follow motion / erect. */
export function createPropDepthMaterial(o: PropOpts = {}): Material {
  const m = new MeshDepthMaterial({ depthPacking: RGBADepthPacking });
  // the round-11 canopy define is colour-only: left out of the depth program (same shader, same program key)
  const dd = defines(o);
  delete dd.PROP_CANOPY_R11;
  m.defines = { ...(m.defines ?? {}), ...dd };
  m.onBeforeCompile = (shader) => patchVertex(shader, true);
  m.customProgramCacheKey = () => `propdepth-${Object.keys(dd).join("-")}`;
  return m;
}
