/**
 * Round 7g (frame headroom): TiltShift2 with an early out in the focus band.
 *
 * react-postprocessing's tilt shift runs its whole sample loop (12 taps on the full tier) on every pixel, including
 * the sharp band where the blur radius is exactly 0, so all 12 taps read the same texel and average back to the
 * input. There it now returns the input pixel: identical output (to ~1e-5, the loop's alpha round trip), no taps.
 * Everything else is the stock shader. Round 7 only (`?look=r6` keeps the stock effect).
 */
import { TiltShiftEffect } from "@react-three/postprocessing";

const EARLY_OUT = "float radius = smoothstep(0.0, 1.0, abs(dot(uv * resolution - startPixel, normal)) / gradientRadius) * blurRadius;";

export function patchTiltShift(src: string): string {
  if (!src.includes(EARLY_OUT)) throw new Error("tiltShiftFast: TiltShift2 shader changed; re-check the early out");
  return src.replace(EARLY_OUT, `${EARLY_OUT}\n        if (radius < 1e-4) { outputColor = inputColor; return; } // round 7g: focus band, no blur`);
}

type Opts = ConstructorParameters<typeof TiltShiftEffect>[0];

export class FastTiltShiftEffect extends TiltShiftEffect {
  constructor(o?: Opts) {
    super(o);
    const self = this as unknown as { fragmentShader: string; setFragmentShader(s: string): void };
    self.setFragmentShader(patchTiltShift(self.fragmentShader));
  }
}
