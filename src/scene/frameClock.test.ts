import { afterEach, describe, expect, it, vi } from "vitest";
import { frameTimeMs, makeFrameClock } from "./frameClock";

const setTimeline = (t: number | null) => vi.stubGlobal("document", { timeline: { currentTime: t } });

describe("frameClock", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("steps by the frame timestamps, not by when it is called", () => {
    const dt = makeFrameClock();
    setTimeline(1000);
    expect(dt(0.02)).toBe(0.02); // first call: the fallback
    setTimeline(1016.6);
    expect(dt(0.0191)).toBeCloseTo(0.0166, 6); // a late callback (R3F read 19.1 ms) still steps one frame
    setTimeline(1033.3);
    expect(dt(0.0142)).toBeCloseTo(0.0167, 6);
  });

  it("returns 0 when called twice in the same frame", () => {
    const dt = makeFrameClock();
    setTimeline(500);
    dt(0.016);
    expect(dt(0.016)).toBe(0);
  });

  it("falls back without a document timeline", () => {
    const dt = makeFrameClock();
    setTimeline(null);
    expect(dt(0.03)).toBe(0.03);
    expect(frameTimeMs(1234)).toBe(1234);
    setTimeline(99);
    expect(frameTimeMs(1234)).toBe(99);
  });
});
