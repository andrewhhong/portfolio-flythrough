import { describe, expect, it } from "vitest";
import { SHADOW_STALE_ALT, shadowFade } from "./Rig";

// Round 9 (brief G): above SHADOW_STALE_ALT the sun's shadow map is not re-rendered while its frustum follows the
// camera, so a stale map must never be visible (it showed as black streaks over the next locale on the dive).
describe("sun shadow fade by altitude", () => {
  it("is off wherever the map is stale", () => {
    for (const alt of [SHADOW_STALE_ALT * 0.95, SHADOW_STALE_ALT, 400, 2400]) expect(shadowFade(alt)).toBe(0);
  });
  it("is full at street level and on the low aerials (holds unchanged)", () => {
    for (const alt of [1, 20, 60, 100, SHADOW_STALE_ALT * 0.75]) expect(shadowFade(alt)).toBe(1);
  });
  it("fades monotonically in between", () => {
    let prev = 1;
    for (let a = SHADOW_STALE_ALT * 0.75; a <= SHADOW_STALE_ALT; a += 2) {
      const f = shadowFade(a);
      expect(f).toBeLessThanOrEqual(prev);
      prev = f;
    }
  });
});
