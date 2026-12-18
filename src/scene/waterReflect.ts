/**
 * Reflective water and glass (round 6, BRIEF-tour-visual-round6 B4). Until round 5 the water only mirrored the HDRI (a sky that
 * isn't the beat's, and no shores, skyline or boats in it), so lakes and harbours read as painted blue sheets.
 *
 * Screen-space reflection, for water pixels only:
 *  - opaque water (water.ts) writes WATER_ALPHA into the frame's alpha; everything else is opaque (alpha 1) and the
 *    sky is cleared opaque, so the mark is unambiguous; something transparent drawn over the water lifts the alpha
 *    and fades the reflection out under it;
 *  - this effect, first in the chain (before AO / DOF), reconstructs the water point from depth, reflects the view
 *    ray about a rippled water normal and marches it through the depth buffer (geometric steps, binary refine);
 *    a hit's colour is blended in by Fresnel (Schlick, water F0 0.02, lifted a little: from these heights true
 *    Fresnel is a few %, and the brief asks for the reflection to read). A miss keeps the HDRI reflection
 *    the material already has. Every pixel leaves with alpha 1 again.
 * Glass: curtain-wall panes (city/cityMaterial.ts) write GLASS_ALPHA; their normal is rebuilt from the depth
 * buffer and the same march mirrors the neighbouring towers into them (the analytic sky sheen they already have stays
 * where the ray leaves the screen).
 * Other pixels return after one texture read. `?look=r1..r5`: not in the chain, water writes alpha 1.
 */
import { Effect, EffectAttribute } from "postprocessing";
import { Matrix4, Uniform, type Camera, type PerspectiveCamera, type WebGLRenderer, type WebGLRenderTarget } from "three";
import { cityUniforms } from "./city/cityMaterial";
import { R7 } from "./look";

export { GLASS_ALPHA, WATER_ALPHA } from "./reflectMarks";

const frag = /* glsl */ `
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform mat4 uView;
uniform mat4 uCamWorld;
uniform float uTime;

vec3 viewAt(vec2 uv, float d) {
  vec4 v = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return v.xyz / v.w;
}

// geometric steps along R out to ~1.6× the surface's distance, binary refine; the hit's screen uv, or (-1, -1)
vec2 march(vec3 P, vec3 R, float dist, bool fine) {
  float t = dist * 0.012 + 0.05;
  float prevT = 0.0;
  for (int i = 0; i < 24; i++) {
    vec3 Q = P + R * t;
    vec4 c = uProj * vec4(Q, 1.0);
    if (c.w <= 0.0) break;
    vec2 s = c.xy / c.w * 0.5 + 0.5;
    if (s.x < 0.0 || s.x > 1.0 || s.y < 0.0 || s.y > 1.0) break;
    float sz = viewAt(s, readDepth(s)).z;
    float thick = max(0.6, t * 0.08);
    if (Q.z < sz && sz - Q.z < thick) {
      float lo = prevT, hi = t;
      for (int k = 0; k < ${R7 ? 6 : 4}; k++) {
        ${R7 ? "if (!fine && k >= 4) break; // round 7k: glass refines further (water as before)" : ""}
        float mid = 0.5 * (lo + hi);
        vec3 M = P + R * mid;
        vec4 cm = uProj * vec4(M, 1.0);
        vec2 sm = cm.xy / cm.w * 0.5 + 0.5;
        if (M.z < viewAt(sm, readDepth(sm)).z) hi = mid; else lo = mid;
      }
      ${R7 ? `// round 7k (B4): a secant step between the bounds (the ray's depth gap to the scene at each end): the hit
      // moves continuously pixel to pixel instead of snapping to the bisection grid, which tiled mirrored roofs
      // into blocks on Boston's dark towers
      {
        vec3 L = P + R * lo, U = P + R * hi;
        vec4 cl = uProj * vec4(L, 1.0), cu = uProj * vec4(U, 1.0);
        float gl = L.z - viewAt(cl.xy / cl.w * 0.5 + 0.5, readDepth(cl.xy / cl.w * 0.5 + 0.5)).z;
        float gu = U.z - viewAt(cu.xy / cu.w * 0.5 + 0.5, readDepth(cu.xy / cu.w * 0.5 + 0.5)).z;
        if (fine && gl > 0.0 && gu < 0.0) hi = mix(lo, hi, clamp(gl / (gl - gu), 0.0, 1.0));
      }` : ""}
      vec3 H = P + R * hi;
      vec4 ch = uProj * vec4(H, 1.0);
      vec2 sh = ch.xy / ch.w * 0.5 + 0.5;
      // the refined point must sit on a surface (not behind a thin edge): otherwise a miss, not a sparkle
      if (abs(viewAt(sh, readDepth(sh)).z - H.z) < thick) return sh;
      break;
    }
    prevT = t;
    t *= 1.21;
    if (t > dist * 1.6 + 40.0) break;
  }
  return vec2(-1.0);
}

// a soft, glossy sample of the frame around a hit: 12 taps on an ellipse of radii r (texels); taps that land on
// water / glass or the sky (alpha < 1) count less, so a reflection fades out instead of breaking off
vec4 glossy(vec2 h, vec2 r) {
  vec4 acc = vec4(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 12; i++) {
    float a = float(i) * 2.39996 + 0.4;
    vec2 o = vec2(cos(a), sin(a)) * sqrt((float(i) + 0.5) / 12.0) * r * texelSize;
    vec4 c = texture2D(inputBuffer, h + o);
    float wt = smoothstep(0.45, 0.95, c.a);
    acc += vec4(c.rgb * wt, wt);
    wsum += 1.0;
  }
  return vec4(acc.rgb / max(acc.a, 1e-3), acc.a / wsum);
}

void mainImage(const in vec4 inputColor, const in vec2 uv, const in float depth, out vec4 outputColor) {
  float a = inputColor.a;
  outputColor = vec4(inputColor.rgb, 1.0);
  if (a > 0.9) return;
  // glass band (GLASS_ALPHA ± 0.04) or water (WATER_ALPHA, fading out by 0.32); MSAA edge mixes are neither
  bool glass = a > 0.67 && a < 0.74; // round 7b: panes write 0.68–0.72 (reflectMarks.ts)
  bool wet = a > 0.47 && a < 0.53; // round 7: wet street puddles (WET_ALPHA)
  float w = glass || wet ? 1.0 : 1.0 - smoothstep(0.24, 0.32, a);
  if (w <= 0.0) return;

  vec3 P = viewAt(uv, depth);
  vec3 V = normalize(P);
  float near = 1.0 - smoothstep(60.0, 400.0, -P.z);
  vec3 nw;
  vec2 rip = vec2(0.0);
  if (glass) {
    // facade normal from depth: of each pair of neighbours, the one on the same surface (smaller step), over a
    // 3-texel baseline (depth precision makes a 1-texel normal jitter pane to pane); kept level in the world
    // (curtain walls are vertical: no jitter up / down the tower)
    // round 7k (B4): distant glass widens the baseline to 8 texels (Boston's towers at 150-300 u: a 3-texel normal
    // there swung pane to pane with depth precision, and the reflection broke into blocks and speckles)
    vec2 tx = texelSize * ${R7 ? "mix(3.0, 8.0, smoothstep(60.0, 300.0, -P.z))" : "3.0"};
    vec3 px1 = viewAt(uv + vec2(tx.x, 0.0), readDepth(uv + vec2(tx.x, 0.0))) - P;
    vec3 px0 = P - viewAt(uv - vec2(tx.x, 0.0), readDepth(uv - vec2(tx.x, 0.0)));
    vec3 py1 = viewAt(uv + vec2(0.0, tx.y), readDepth(uv + vec2(0.0, tx.y))) - P;
    vec3 py0 = P - viewAt(uv - vec2(0.0, tx.y), readDepth(uv - vec2(0.0, tx.y)));
    vec3 dx = abs(px1.z) < abs(px0.z) ? px1 : px0;
    vec3 dy = abs(py1.z) < abs(py0.z) ? py1 : py0;
    nw = (uCamWorld * vec4(normalize(cross(dx, dy)), 0.0)).xyz;
    nw.y = 0.0;
    if (dot(nw, nw) < 1e-4) return;
  } else {
    // water: march the flat mirror (every pixel's ray coherent with its neighbours', so thin trees and edges
    // reflect whole, not as hit / miss fragments); the ripple only distorts where the reflection is sampled
    nw = vec3(0.0, 1.0, 0.0);
    vec2 q = (uCamWorld * vec4(P, 1.0)).xz;
    rip = vec2(sin(q.x * 1.3 + uTime * 1.1 + sin(q.y * 0.7)), cos(q.y * 1.5 - uTime * 0.9 + sin(q.x * 0.8)))
      + 0.5 * vec2(sin(q.y * 3.1 - uTime * 1.7), cos(q.x * 2.9 + uTime * 1.5));
  }
  vec3 N = normalize((uView * vec4(normalize(nw), 0.0)).xyz);
  if (dot(N, V) > 0.0) N = -N;
  vec2 h = march(P, reflect(V, N), length(P), glass);
  if (h.x < 0.0) return;
  // glass: a slightly blurred mirror; water: ripple-distorted (stronger up close) and glossier the further the
  // reflected point is from the water in the image
  // water at these heights mirrors soft and streaked down toward the viewer: a wide, vertical blur, which also
  // hides where a screen-space ray found nothing (a hard-edged hole otherwise)
  float far_ = clamp(length((h - uv) / texelSize) / 300.0, 0.0, 1.0);
  vec2 r = glass ? vec2(${R7 ? "1.5 + 7.0 * far_" : "1.5"}) : wet ? vec2(2.0 + 2.0 * far_, 10.0 + 14.0 * far_) : vec2(4.0 + 6.0 * far_, 12.0 + 18.0 * far_);
  // round 7b (B4): the curtain-wall panel's deflection, carried in the glass band, shifts where it reflects
  // (round 7k: fading out with distance, where a panel is a pixel or two and the shift only scatters the reflection)
  if (glass) h += vec2(1.0, 0.6) * ((a - 0.7) / 0.02) * texelSize * 10.0${R7 ? " * (1.0 - 0.8 * smoothstep(60.0, 300.0, -P.z))" : ""};
  if (!glass && !wet) h += rip * vec2(0.6, 1.4) * (0.0015 + 0.004 * near);
  vec4 hit = glossy(h, r);
  float edge = glass ? 0.06 : 0.08;
  vec2 e = smoothstep(vec2(0.0), vec2(edge), h) * smoothstep(vec2(0.0), vec2(edge), 1.0 - h);
  float F = pow(1.0 - clamp(dot(-V, N), 0.0, 1.0), 5.0);
  // glass: coated panes, a strong mirror of the neighbours, tinted by the pane; water (F0 0.02, lifted a little:
  // from these heights true Fresnel is a few %) tinted a little darker and blue-green
  float k = glass ? clamp(0.3 + (0.04 + 0.96 * F) * 1.6, 0.0, 0.75)${R7 ? " * (1.0 - 0.55 * smoothstep(0.08, 0.45, far_))" : ""} : clamp((0.02 + 0.98 * F) * 2.0 + 0.22, 0.0, 0.7) * w;
  vec3 tint = glass ? mix(vec3(1.0), normalize(inputColor.rgb + 0.02) * 1.732, 0.35) * 0.85 : vec3(0.82, 0.88, 0.9);
  if (wet) {
    // wet asphalt: a dark mirror; what shows is the light in it (signs, windows, headlights), streaked toward the viewer
    outputColor.rgb = inputColor.rgb + max(hit.rgb - inputColor.rgb, 0.0) * 0.55 * e.x * e.y * hit.a;
    return;
  }
  outputColor.rgb = mix(inputColor.rgb, hit.rgb * tint, k * e.x * e.y * hit.a${R7 ? "" : ""});
}
`;

export class WaterReflectEffect extends Effect {
  camera: Camera | null = null;
  constructor() {
    super("WaterReflectEffect", frag, {
      attributes: EffectAttribute.DEPTH | EffectAttribute.CONVOLUTION,
      uniforms: new Map<string, Uniform>([
        ["uProj", new Uniform(new Matrix4())],
        ["uInvProj", new Uniform(new Matrix4())],
        ["uView", new Uniform(new Matrix4())],
        ["uCamWorld", new Uniform(new Matrix4())],
        ["uTime", cityUniforms.uTime as Uniform],
      ]),
    });
  }
  override update(_r: WebGLRenderer, _i: WebGLRenderTarget, _dt?: number): void {
    const c = this.camera as PerspectiveCamera | null;
    if (!c) return;
    (this.uniforms.get("uProj")!.value as Matrix4).copy(c.projectionMatrix);
    (this.uniforms.get("uInvProj")!.value as Matrix4).copy(c.projectionMatrixInverse);
    (this.uniforms.get("uView")!.value as Matrix4).copy(c.matrixWorldInverse);
    (this.uniforms.get("uCamWorld")!.value as Matrix4).copy(c.matrixWorld);
  }
}
