/** Shared bits for the globe-moment looks. */
import { AdditiveBlending, CanvasTexture, Color, ShaderMaterial, SRGBColorSpace } from "three";
import { MOMENTS, momentsFor, type LifeMoment } from "../../../story/moments";
import type { LatLng } from "../../../story/geo";
import { globeState } from "../globeState";

export const VACATIONS = MOMENTS.filter((m) => m.type === "vacation" || !m.toLatlng);
export const TRIPS = MOMENTS.filter((m) => m.type === "worktrip" && m.toLatlng);

/** Where a moment's label / card sits (its pin, nudged by labelOffset so neighbours don't overlap). */
export const labelLatLng = (m: LifeMoment): LatLng => (m.labelOffset ? [m.latlng[0] + m.labelOffset[0], m.latlng[1] + m.labelOffset[1]] : m.latlng);

/** Is this moment shown at the current globe beat? */
export const activeNow = (m: LifeMoment) => !!globeState.moment.beat && momentsFor(globeState.moment.beat).includes(m);

/** Additive "comet trace" material for tubes with uv.x along the arc. */
export function traceMaterial(color: string) {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uVis: { value: 0 },
      uDraw: { value: 0 },
      uColor: { value: new Color(color) },
    },
    vertexShader: /* glsl */ `
      attribute float aPhase; attribute float aDir;
      varying float vU; varying float vPhase; varying float vDir;
      void main() {
        vU = uv.x; vPhase = aPhase; vDir = aDir;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; uniform float uVis; uniform float uDraw; uniform vec3 uColor;
      varying float vU; varying float vPhase; varying float vDir;
      void main() {
        float a = vDir > 0.0 ? vU : 1.0 - vU;
        if (vU > uDraw) discard;
        float head = fract(uTime * 0.32 + vPhase) * 1.3;
        float d = head - a;
        float glow = d >= 0.0 && d < 0.28 ? 1.0 - d / 0.28 : 0.0;
        float alpha = (0.12 + 0.9 * glow * glow) * uVis;
        gl_FragColor = vec4(uColor * (0.55 + 0.9 * glow), alpha);
      }`,
  });
}

/** Canvas text/card textures (no external fonts: system stacks only). */
export function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void) {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new CanvasTexture(c);
  t.colorSpace = SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

export const SERIF = `"Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif`;
export const HAND = `"Bradley Hand", "Segoe Print", "Noteworthy", "Comic Sans MS", cursive`;
