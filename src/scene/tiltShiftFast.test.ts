import { describe, expect, it } from "vitest";
import { TiltShiftEffect } from "@react-three/postprocessing";
import { FastTiltShiftEffect, patchTiltShift } from "./tiltShiftFast";

describe("tilt shift focus-band early out (round 7g)", () => {
  it("returns the input pixel where the blur radius is 0, and changes nothing else", () => {
    const stock = (new TiltShiftEffect() as unknown as { fragmentShader: string }).fragmentShader;
    const fast = (new FastTiltShiftEffect() as unknown as { fragmentShader: string }).fragmentShader;
    expect(fast).toContain("if (radius < 1e-4) { outputColor = inputColor; return; }");
    const i = fast.indexOf("        if (radius < 1e-4)");
    const line = fast.slice(i, fast.indexOf("\n", i) + 1);
    expect(fast.replace(line, "")).toBe(stock);
  });
  it("fails loudly if the stock shader changes under it", () => {
    expect(() => patchTiltShift("void mainImage() {}")).toThrow(/re-check/);
  });
});
