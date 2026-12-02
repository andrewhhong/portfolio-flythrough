import { describe, expect, it } from "vitest";
import { bandPos, fitPhoto, rubber, snapTarget, velocity } from "./lightboxMotion";

describe("lightbox motion", () => {
  it("fits photos by aspect, never upscaled past the cap", () => {
    expect(fitPhoto(720, 501, 1300, 700)).toEqual({ w: 900, h: 626 }); // cap 1.25
    expect(fitPhoto(540, 720, 1300, 700)).toEqual({ w: 525, h: 700 });
    expect(fitPhoto(720, 501, 390, 600)).toEqual({ w: 390, h: 271 });
    const p = fitPhoto(540, 720, 390, 560);
    expect(p.w).toBeLessThanOrEqual(390);
    expect(p.h).toBeLessThanOrEqual(560);
  });
  it("rubber-bands past the ends, bounded", () => {
    expect(bandPos(1.5, 4)).toBe(1.5);
    expect(bandPos(-0.1, 4)).toBeLessThan(0);
    expect(bandPos(-0.1, 4)).toBeGreaterThan(-0.1);
    expect(Math.abs(rubber(-50))).toBeLessThan(0.22);
    expect(bandPos(3.4, 4)).toBeGreaterThan(3);
    expect(bandPos(3.4, 4)).toBeLessThan(3.22);
  });
  it("snaps by velocity, one slide at most, within the ends", () => {
    expect(snapTarget(1.1, 2, 1, 5)).toBe(2); // a flick
    expect(snapTarget(0.9, -2, 1, 5)).toBe(0);
    expect(snapTarget(1.2, 0, 1, 5)).toBe(1); // a slow short drag springs back
    expect(snapTarget(1.6, 0, 1, 5)).toBe(2); // past half
    expect(snapTarget(2.9, 30, 1, 5)).toBe(2); // never skips
    expect(snapTarget(4.1, 3, 4, 5)).toBe(4); // the end
    expect(snapTarget(-0.1, -3, 0, 5)).toBe(0);
  });
  it("measures velocity over the recent window", () => {
    const s = [{ t: 0, x: 0 }, { t: 100, x: 0 }, { t: 150, x: 30 }, { t: 180, x: 60 }];
    expect(velocity(s)).toBeCloseTo(0.75, 2);
    expect(velocity([{ t: 0, x: 0 }])).toBe(0);
  });
});
