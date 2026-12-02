import { describe, expect, it } from "vitest";
import { spinSoftness } from "./arcsSurface";

describe("globe spin softening curve (nov27)", () => {
  it("round dots at rest, on slow hop turns and moderate trackball drags", () => {
    expect(spinSoftness(0, 0)).toBe(0);
    expect(spinSoftness(0.25, 0)).toBe(0);
    expect(spinSoftness(0, 1.8)).toBe(0);
  });
  it("ramps smoothly, full only at high speed", () => {
    const a = spinSoftness(0.45, 0), b = spinSoftness(0.6, 0);
    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(a);
    expect(b).toBeLessThan(1);
    expect(spinSoftness(0.8, 0)).toBe(1);
    expect(spinSoftness(0, 5)).toBe(1);
  });
});
