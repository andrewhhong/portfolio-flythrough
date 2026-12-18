/**
 * Round 10 (the client: "Needs to scroll SMOOTH"): one clock for everything that moves the camera, read from the FRAME's
 * timestamp instead of performance.now() at the moment a callback happens to run.
 *
 * R3F's useFrame delta is clock.getDelta(), i.e. performance.now() when the R3F callback runs; gsap's ticker (which
 * drives Lenis) likewise. Anything else queued before them in a frame (a worker reply, a streamed chunk, Lenis vs R3F
 * order) shifts that read by a few ms, so the camera stepped unevenly against the display's even cadence: judder at a
 * perfect 60 fps. document.timeline.currentTime is the animation frame's own time (the rAF timestamp, the same for
 * every callback of a frame, aligned to the display), so steps follow the frames actually shown.
 */
const timelineNow = (): number | null => {
  const t = typeof document !== "undefined" ? document.timeline?.currentTime : null;
  return typeof t === "number" && Number.isFinite(t) ? t : null;
};

/** A per-consumer frame clock: delta (s) between the frames it was called in; `fallback` when no frame time exists. */
export function makeFrameClock() {
  let last: number | null = null;
  return (fallback: number): number => {
    const now = timelineNow();
    if (now == null) return fallback;
    const d = last == null ? fallback : now > last ? (now - last) / 1000 : 0; // called twice in one frame: no time passed
    last = now;
    return d;
  };
}

/** The current frame's time in ms (the rAF timestamp), or `fallback` (e.g. gsap's time) outside a frame. */
export function frameTimeMs(fallback: number): number {
  return timelineNow() ?? fallback;
}
