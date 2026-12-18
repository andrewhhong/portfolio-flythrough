/**
 * Sky dome (the client, Nov 25: day at the opening square → a warm sunset up Broadway → a darker night sky with
 * subtle stars by the tower approach). The scene background was a flat colour; this dome draws, behind
 * everything and unfogged:
 *  - a vertical gradient from the palette's horizon glow to its zenith (`sky`), with a warm halo
 *    toward the (low) sun's azimuth;
 *  - sparse procedural stars (hashed on a direction grid), faint twinkle, fading toward the horizon
 *    haze; strength = palette.stars (0 everywhere else, so other scenes are unchanged).
 * Rig.applySample writes the uniforms; the dome follows the camera inside its far plane.
 */
import { useFrame } from "@react-three/fiber";
import { useMemo, useRef } from "react";
import { BackSide, Color, Mesh, ShaderMaterial, SphereGeometry, Vector3 } from "three";
import { R6 } from "./look";

export const skyUniforms = {
  uZenith: { value: new Color("#c3d3dc") },
  uHorizon: { value: new Color("#ccd5d8") },
  uSunDir: { value: new Vector3(0.38, 0.88, 0.28).normalize() },
  uSunCol: { value: new Color("#ffd7a6") },
  uSunGlow: { value: 0 },
  uStars: { value: 0 },
  uTime: { value: 0 },
};

const VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = normalize(position);
  vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  gl_Position = p.xyww; // at the far plane
}`;
const FRAG = /* glsl */ `
uniform vec3 uZenith, uHorizon, uSunCol, uSunDir;
uniform float uSunGlow, uStars, uTime;
varying vec3 vDir;
float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
void main() {
  vec3 d = normalize(vDir);
  float el = clamp(d.y, -0.2, 1.0);
  // horizon glow hugs the horizon, zenith takes over above ~25°
  vec3 col = mix(uHorizon, uZenith, smoothstep(0.0, 0.3, el));
  // warm halo toward the sun's azimuth (low sun): strongest near the horizon
  vec3 sd = normalize(vec3(uSunDir.x, 0.0, uSunDir.z));
  float az = max(0.0, dot(normalize(vec3(d.x, 0.0, d.z)), sd));
  col += uSunCol * uSunGlow * pow(az, 6.0) * (1.0 - smoothstep(0.0, 0.3, el)) * 0.4;${R6 ? `
  // round 6: daylight forward scatter: the sky brightens toward the sun's side, and a pale band hugs the horizon
  float day = smoothstep(0.25, 0.55, dot(uZenith, vec3(0.333)));
  col += vec3(1.0, 0.97, 0.9) * 0.1 * day * pow(az, 3.0) * (1.0 - smoothstep(0.0, 0.4, el));
  col = mix(col, col * 1.06 + 0.035, day * exp(-abs(el) * 22.0));` : ""}
  // stars: one candidate per cell of a lat-long grid, sparse, tiny, faint twinkle; none in the haze
  if (uStars > 0.001) {
    vec2 g = vec2(atan(d.z, d.x) * 140.0, asin(clamp(d.y, -1.0, 1.0)) * 140.0);
    vec2 c = floor(g), f = fract(g) - 0.5;
    float h = h21(c);
    float keep = step(0.985, h); // ~1.5 % of cells hold a star
    float r = length(f - (vec2(h21(c + 7.1), h21(c + 3.7)) - 0.5) * 0.6);
    float tw = 0.75 + 0.25 * sin(uTime * (1.5 + h * 3.0) + h * 40.0);
    float star = keep * smoothstep(0.16, 0.02, r) * tw * (0.5 + 0.5 * h21(c + 11.0));
    col += vec3(0.95, 0.96, 1.0) * star * uStars * smoothstep(0.03, 0.2, el) * 1.6;
  }
  gl_FragColor = vec4(col, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function Sky() {
  const mesh = useRef<Mesh>(null);
  const mat = useMemo(() => new ShaderMaterial({ uniforms: skyUniforms, vertexShader: VERT, fragmentShader: FRAG, side: BackSide, depthWrite: false, depthTest: false, fog: false }), []);
  const geo = useMemo(() => new SphereGeometry(1, 48, 24), []);
  useFrame(({ camera }) => {
    const m = mesh.current;
    if (!m) return;
    m.position.copy(camera.position);
    const far = (camera as { far?: number }).far ?? 1000;
    m.scale.setScalar(far * 0.9);
  });
  return <mesh ref={mesh} geometry={geo} material={mat} renderOrder={-1000} frustumCulled={false} name="sky-dome" />;
}
