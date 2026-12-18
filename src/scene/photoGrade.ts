/**
 * Round 5 photographic grade (docs/BRIEF-tour-visual-round5.md §6), two tiny effects merged into the composer pass:
 *  - ExposureEffect, BEFORE the ACES curve: per-beat exposure in stops (palette.ev), so bright aerials are exposed
 *    for their sunlit roofs instead of clipping them to paper white;
 *  - PrintCurveEffect, AFTER it: a print-film response: a gentle shoulder that keeps highlight colour, a deeper toe
 *    (real shade side of a street is darker than a render's ambient fill), and slightly richer midtone colour.
 * Both are identity at their neutral settings (ev 0, amount 0), which `?look=r4` uses.
 */
import { Effect } from "postprocessing";
import { Uniform } from "three";

export class ExposureEffect extends Effect {
  constructor() {
    super(
      "ExposureEffect",
      /* glsl */ `
uniform float ev;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  outputColor = vec4(inputColor.rgb * exp2(ev), inputColor.a);
}`,
      { uniforms: new Map<string, Uniform>([["ev", new Uniform(0)]]) },
    );
  }
  set ev(v: number) {
    (this.uniforms.get("ev") as Uniform).value = v;
  }
}

export class PrintCurveEffect extends Effect {
  constructor() {
    super(
      "PrintCurveEffect",
      /* glsl */ `
uniform float amount;
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = clamp(inputColor.rgb, 0.0, 1.0);
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  // toe: shadows below ~0.25 sink (a power curve on the low end only); shoulder: roll-off above ~0.7
  float lt = l < 0.25 ? 0.25 * pow(l / 0.25, 1.22) : l;
  lt = lt > 0.7 ? 0.7 + 0.3 * (1.0 - exp(-(lt - 0.7) / 0.3 * 1.15)) / (1.0 - exp(-1.15)) : lt;
  vec3 g = c * (lt / max(l, 1e-4));
  // richer midtone colour (print dyes), none in the deep shadows or near white
  float mid = smoothstep(0.05, 0.3, l) * smoothstep(0.95, 0.6, l);
  g = mix(vec3(dot(g, vec3(0.2126, 0.7152, 0.0722))), g, 1.0 + 0.1 * mid);
  outputColor = vec4(mix(inputColor.rgb, g, amount), inputColor.a);
}`,
      { uniforms: new Map<string, Uniform>([["amount", new Uniform(0)]]) },
    );
  }
  set amount(v: number) {
    (this.uniforms.get("amount") as Uniform).value = v;
  }
}
