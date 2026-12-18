/**
 * Photoreal-ish lake water: low-roughness PBR surface that reflects the HDRI,
 * with gently animated multi-octave wave normals (world space, shared time
 * uniform) so the tilt-shift has glints to bokeh. Cheap: no reflection pass.
 */
import { Color, MeshStandardMaterial, Vector2, Vector4, type Texture } from "three";
import { cityUniforms } from "./city/cityMaterial";
import { R2, R2_DEFINE, R6 } from "./look";
import { WATER_ALPHA } from "./reflectMarks";

/**
 * `lake`: a water body coloured by depth (src/scene/lake.ts: Lake Michigan): `shallow` over the near-shore
 * shelf, deepening to `deep` between shelf[0] and shelf[1] metres from the shore. The distance is read from a
 * shore-field texture over a world square (`LakeUniforms`, filled in once it has loaded); without one, or
 * outside its square, the water is `deep`.
 */
export type LakeParams = { readonly deep: string; readonly shallow: string; readonly shelf: readonly [number, number]; readonly mPerLevel: number };
export type LakeUniforms = { uShore: { value: Texture | null }; uShoreRect: { value: Vector4 }; uShoreOn: { value: number } };

/**
 * `fade`: optional GLSL float expression in world xz (`vWxz`) multiplied into alpha: rivers that must
 * dissolve where their frame's ground does (the compressed the far city / the hometown frames, Nov 26).
 * Makes the material transparent: draw it after the feathered ground (renderOrder > FEATHER_ORDER).
 */
/**
 * `calm` (round 9 B, the lakefront park lagoon: "a smeared, blocky reflection of the buildings"): world-xz rectangles
 * [x0, z0, x1, z1] feathered over `w` units, where the water is sheltered: smaller ripples, a slightly greener, darker
 * body, a soft sky sheen and no screen-space reflection (the marching mirror smeared the halls into streaks there).
 */
/* `murk` (round 9 B, the far city's harbor and rivers: "so bland ... needs depth-colour variation"): 0..1, large silty /
 * deeper patches (60-400 m) in the body colour, and the wind slicks a little stronger. */
export type CalmWater = { rects: readonly (readonly [number, number, number, number])[]; w: number };
export function waterMaterial(o: { color?: string; scale?: number; strength?: number; offset?: number; fade?: string; lake?: LakeParams; roughness?: number; calm?: CalmWater; murk?: number } = {}) {
  const m = new MeshStandardMaterial({
    color: new Color(o.color ?? "#2d5366"),
    roughness: o.roughness ?? 0.06, // far / surround water: ~0.3 (mirror glints blur into bokeh blobs under the tilt-shift)
    metalness: 0.15,
    polygonOffset: !!o.offset,
    polygonOffsetFactor: -(o.offset ?? 0),
    polygonOffsetUnits: -(o.offset ?? 0),
    transparent: !!o.fade,
  });
  const lake = o.lake;
  const lu = {
    uShore: { value: null as Texture | null },
    uShoreRect: { value: new Vector4(0, 0, 1, 1) },
    uShoreOn: { value: 0 },
    uDeep: { value: new Color(lake?.deep ?? "#000000") },
    uShallow: { value: new Color(lake?.shallow ?? "#000000") },
    uShelf: { value: new Vector2(lake?.shelf[0] ?? 0, lake?.shelf[1] ?? 1) },
  };
  if (lake) m.userData.lake = lu satisfies LakeUniforms;
  const ssr = R6 && !o.fade;
  const calm = o.calm;
  const calmGlsl = calm
    ? `float wCalm(vec2 p) { float c = 0.0;${calm.rects
        .map((r) => ` c = max(c, 1.0 - smoothstep(0.0, ${calm.w.toFixed(3)}, max(max(${r[0].toFixed(3)} - p.x, p.x - ${r[2].toFixed(3)}), max(${r[1].toFixed(3)} - p.y, p.y - ${r[3].toFixed(3)}))));`)
        .join("")} return c; }`
    : "";
  const scale = (o.scale ?? 1.6).toFixed(3);
  const strength = (o.strength ?? 0.22).toFixed(3);
  m.onBeforeCompile = (s) => {
    s.uniforms.uTime = cityUniforms.uTime;
    if (ssr) s.uniforms.uReflect = cityUniforms.uReflect;
    if (lake) Object.assign(s.uniforms, lu);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec2 vWxz;")
      .replace("#include <worldpos_vertex>", "#include <worldpos_vertex>\nvWxz = (modelMatrix * vec4(transformed, 1.0)).xz;");
    s.fragmentShader = s.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        ${R2_DEFINE}
        uniform float uTime; varying vec2 vWxz; float wWind = 0.5;${ssr ? " uniform float uReflect;" : ""}
        ${calmGlsl}
        float wNoise2(vec2 x) { vec2 i = floor(x), f = fract(x); f = f * f * (3.0 - 2.0 * f);
          float a = fract(sin(dot(i, vec2(127.1, 311.7))) * 43758.5453), b = fract(sin(dot(i + vec2(1, 0), vec2(127.1, 311.7))) * 43758.5453);
          float c = fract(sin(dot(i + vec2(0, 1), vec2(127.1, 311.7))) * 43758.5453), d = fract(sin(dot(i + vec2(1, 1), vec2(127.1, 311.7))) * 43758.5453);
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y); }${lake ? `
        uniform sampler2D uShore; uniform vec4 uShoreRect; uniform float uShoreOn;
        uniform vec3 uDeep; uniform vec3 uShallow; uniform vec2 uShelf;
        // metres from the shore (eased out to open lake over the field square's outer 6 %)
        float shoreDist(vec2 p) {
          if (uShoreOn < 0.5) return 1.0e4;
          vec2 uv = (p - uShoreRect.xy) / uShoreRect.zw;
          float edge = min(min(uv.x, 1.0 - uv.x), min(uv.y, 1.0 - uv.y));
          if (edge <= 0.0) return 1.0e4;
          float d = texture2D(uShore, uv).r * ${(255 * lake.mPerLevel).toFixed(1)};
          return mix(1.0e4, d, smoothstep(0.0, 0.06, edge));
        }` : ""}
        // octaves fade out by screen-space footprint (fw) so distant water doesn't alias into blocks
        // Gradient value noise, rotated + scaled per octave and drifting in different directions.
        // (Was a sum of cosines: even rotated / detuned, its crests interfered into a grid of
        // rectangular blobs that swam with the camera — the "blocky" harbor, glitch pass Nov 25.)
        float wHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
        vec2 wNoiseGrad(vec2 x) {
          vec2 i = floor(x), f = fract(x);
          vec2 u = f * f * (3.0 - 2.0 * f), du = 6.0 * f * (1.0 - f);
          float a = wHash(i), b = wHash(i + vec2(1.0, 0.0)), c = wHash(i + vec2(0.0, 1.0)), d = wHash(i + vec2(1.0, 1.0));
          return du * (vec2(b - a, c - a) + (a - b - c + d) * u.yx);
        }
        vec2 waveGrad(vec2 p, float t, float fw) {
          vec2 g = vec2(0.0);
          mat2 R = mat2(0.80, 0.60, -0.60, 0.80);
          vec2 q = p * 0.9;
          float amp = 0.55, fr = 1.0;
          for (int k = 0; k < 4; k++) {
            vec2 drift = vec2(cos(float(k) * 2.1), sin(float(k) * 2.1)) * t * (0.35 + 0.18 * float(k));
            vec2 gk = wNoiseGrad(q + drift);
            // back to p-space directions (q = R^k p · s): rotate the gradient back by the octave's R
            mat2 Rk = mat2(1.0);
            for (int j = 0; j < 4; j++) if (j < k) Rk = Rk * R;
            g += (transpose(Rk) * gk) * amp * (1.0 - smoothstep(0.6, 2.4, fw * fr * 1.3));
            q = R * q * 1.93 + 17.3;
            amp *= 0.55; fr *= 1.93;
          }
          return g;
        }`,
      )
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        {
          vec2 wp = vWxz * ${scale};
          float fw = length(fwidth(wp));
          // from altitude: calmer normals (no sun-glint sprinkle), see roughness below
          float farW = smoothstep(120.0, 420.0, length(vViewPosition));
          #if R2
          // round 2: wind slicks / cat's paws (20–150 m): calm glassy lanes and rougher, rippled patches, so
          // the sky's reflection breaks up the way real water does from the air (was one uniform sheet)
          vec2 gr = waveGrad(wp, uTime, fw) * ${strength} * (1.0 - 0.6 * farW) * mix(0.45, 1.5, wWind); // wWind: roughness block (runs first)
          #else
          vec2 gr = waveGrad(wp, uTime, fw) * ${strength} * (1.0 - 0.85 * farW);
          #endif
          ${calm ? "gr *= 1.0 - 0.7 * wCalm(vWxz);" : ""}${o.murk ? `
          // round 9 B: harbor wind: stronger gust patches (cat's paws) against glassy lee lanes
          gr *= mix(0.5, 1.7, smoothstep(0.2, 0.8, wNoise2(vWxz * 0.11 + vec2(uTime * 0.03, uTime * 0.012))));` : ""}
          vec3 nW = normalize(vec3(-gr.x, 1.0, -gr.y));
          normal = normalize((viewMatrix * vec4(nW, 0.0)).xyz);
        }`,
      )
      .replace(
        "#include <roughnessmap_fragment>",
        `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, 0.28, smoothstep(120.0, 420.0, length(vViewPosition)));
        #if R2
        wWind = smoothstep(0.25, 0.75, wNoise2(vWxz * 0.045 + vec2(uTime * 0.01, 0.0)) * 0.65 + wNoise2(vWxz * 0.16 + 3.7) * 0.35);
        roughnessFactor = mix(roughnessFactor * 0.6, roughnessFactor * 1.35 + 0.05, wWind);
        #endif${calm ? "\n        roughnessFactor = mix(roughnessFactor, 0.16, wCalm(vWxz));" : ""}`,
      )
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        ${lake ? `// Lake Michigan (lake.ts): turquoise over the sandy near-shore shelf, blue-green offshore
        diffuseColor.rgb = mix(uShallow, uDeep, smoothstep(uShelf.x, uShelf.y, shoreDist(vWxz)));
        diffuseColor.rgb *= 0.92 + 0.08 * sin(vWxz.x * 0.05 + vWxz.y * 0.03);` : `// deeper water further out reads darker; shallows a touch greener
        diffuseColor.rgb *= 0.85 + 0.15 * sin(vWxz.x * 0.05 + vWxz.y * 0.03);`}
        #if R2
        // real water's body colour is dark and muted; the sky reflection supplies the blue
        diffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.55, 0.15))), diffuseColor.rgb, 0.7) * 0.82;
        #endif${o.murk ? `
        {
          // round 9 B: silt plumes and dredged channels: greener-browner shallows, darker deeps, drifting very slowly
          float mk = wNoise2(vWxz * 0.025 + vec2(uTime * 0.002, 0.0)) * 0.6 + wNoise2(vWxz * 0.09 + 11.0) * 0.4;
          vec3 silt = diffuseColor.rgb * vec3(1.18, 1.12, 0.82);
          diffuseColor.rgb = mix(diffuseColor.rgb * mix(0.78, 1.0, smoothstep(0.2, 0.5, mk)), silt, smoothstep(0.55, 0.85, mk) * ${o.murk.toFixed(2)});
          // wind rows (Langmuir streaks): faint pale lines down-wind (from the WSW), stretched noise, broken up
          vec2 wd = vec2(0.94, 0.34), wq = vec2(dot(vWxz, wd) * 0.05, dot(vWxz, vec2(-wd.y, wd.x)) * 0.9);
          float st = smoothstep(0.78, 0.95, wNoise2(wq + vec2(uTime * 0.02, 0.0))) * smoothstep(0.35, 0.7, wNoise2(vWxz * 0.06 + 5.0));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.42, 0.46, 0.45), st * 0.22 * (1.0 - smoothstep(150.0, 600.0, length(vViewPosition))));
        }` : ""}${calm ? "\n        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.8, 0.92, 0.82), wCalm(vWxz));" : ""}${o.fade ? `\n        diffuseColor.a *= clamp(${o.fade}, 0.0, 1.0);` : ""}`,
      );
    // round 6: opaque water marks itself in the frame's alpha for the screen-space reflection (waterReflect.ts).
    // Not when a wrapper made it transparent (altitudeFade: AreaScene's water): there the mark would be the blend
    // alpha, and the water would show the ground under it at ~20% opacity.
    if (ssr && !m.transparent) s.fragmentShader = s.fragmentShader.replace("#include <dithering_fragment>", `#include <dithering_fragment>\n        if (uReflect > 0.5) gl_FragColor.a = ${calm ? `mix(${WATER_ALPHA.toFixed(3)}, 1.0, wCalm(vWxz))` : WATER_ALPHA.toFixed(3)};`);
  };
  m.customProgramCacheKey = () => `water3-${R2 ? "r2-" : ""}${ssr ? "ssr-" : ""}${scale}-${strength}-${o.fade ?? ""}-${lake ? lake.mPerLevel : 0}${calm ? `-calm${JSON.stringify(calm)}` : ""}${o.murk ? `-murk${o.murk}` : ""}`;
  return m;
}
