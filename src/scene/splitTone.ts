/**
 * Split-tone grade: warm highlights, cool shadows — the colour signature of
 * printed miniature / tilt-shift photography. Tiny fullscreen effect, merged
 * into the single composer pass by postprocessing.
 */
import { Effect } from "postprocessing";
import { Color, Uniform } from "three";

const frag = /* glsl */ `
uniform vec3 shadows;
uniform vec3 highlights;
uniform float amount;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  float l = dot(inputColor.rgb, vec3(0.299, 0.587, 0.114));
  vec3 tone = mix(shadows, highlights, smoothstep(0.08, 0.85, l));
  outputColor = vec4(mix(inputColor.rgb, inputColor.rgb * tone * 2.0, amount), inputColor.a);
}`;

export class SplitToneEffect extends Effect {
  constructor({ shadows = "#4d6a8c", highlights = "#ffd9a8", amount = 0.22 } = {}) {
    super("SplitToneEffect", frag, {
      uniforms: new Map<string, Uniform>([
        ["shadows", new Uniform(new Color(shadows).multiplyScalar(0.5).addScalar(0.25))],
        ["highlights", new Uniform(new Color(highlights).multiplyScalar(0.5).addScalar(0.25))],
        ["amount", new Uniform(amount)],
      ]),
    });
  }
  set amount(v: number) {
    (this.uniforms.get("amount") as Uniform).value = v;
  }
}
