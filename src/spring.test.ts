import { describe, expect, it } from "vitest";
import { spring } from "./spring";

describe("critically damped spring", () => {
  it("settles on the target without overshoot, frame-rate independent", () => {
    for (const dt of [1 / 30, 1 / 60, 1 / 144]) {
      let x = 0, v = 0, max = 0;
      for (let t = 0; t < 1; t += dt) {
        [x, v] = spring(x, v, 1, 11, dt);
        max = Math.max(max, x);
      }
      expect(max).toBeLessThanOrEqual(1 + 1e-9);
      expect(Math.abs(1 - x)).toBeLessThan(1e-3);
    }
  });
  it("starts from rest (continuous speed: no jump on the first frame)", () => {
    const [x, v] = spring(0, 0, 1, 11, 1 / 60);
    expect(x).toBeLessThan(0.02);
    expect(v).toBeGreaterThan(0);
  });
});
