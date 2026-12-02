/**
 * Stable viewport height for the flight (mobile smoothness, Dec 1).
 *
 * Mobile browsers change `innerHeight` whenever the URL bar / toolbars collapse or expand while scrolling. Anything
 * sized or mapped from that height (the sticky stage, the flight's scroll length, ScrollTrigger's end, the WebGL
 * canvas) then moves or resizes mid-scroll: on Chrome Android the stage (100svh) slid up and exposed an empty strip.
 *
 * `stableHeight()` is the LARGE viewport (toolbars hidden), the same value CSS `100lvh` gives. On touch devices it only
 * changes when the width changes (rotation, split view); toolbar-only height changes never move it. It's published as
 * CSS custom properties on <html>:
 *   --stable-vh   1% of the stable height, in px (scroll lengths: `calc(N * var(--stable-vh))`)
 *   --stable-h    the stable height, in px (the stage: `max(100lvh, var(--stable-h))`)
 * Mouse / trackpad devices follow every resize (a desktop window's height is a real size change).
 */
type Listener = (h: number) => void;

let width = 0;
let height = 0;
let probe: HTMLDivElement | null = null;
const listeners = new Set<Listener>();
const hasLvh = typeof CSS !== "undefined" && typeof CSS.supports === "function" && CSS.supports("height", "100lvh");
const touch = () => typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;

/** CSS 100lvh in px (one layout read; only called on init and width changes). */
function lvh(): number {
  if (!hasLvh || typeof document === "undefined" || !document.body) return 0;
  if (!probe) {
    probe = document.createElement("div");
    probe.setAttribute("aria-hidden", "true");
    probe.style.cssText = "position:fixed;left:0;top:0;width:0;height:100lvh;visibility:hidden;pointer-events:none;contain:strict";
    document.body.appendChild(probe);
  }
  return probe.offsetHeight;
}

function publish() {
  const s = document.documentElement.style;
  s.setProperty("--stable-h", `${height}px`);
  s.setProperty("--stable-vh", `${(height / 100).toFixed(3)}px`);
  for (const fn of listeners) fn(height);
}

function measure(reason: "init" | "resize") {
  const w = window.innerWidth, ih = window.innerHeight;
  const widthChanged = w !== width;
  let next: number;
  if (reason === "init" || widthChanged || !touch()) next = Math.max(ih, lvh()); // a real size change: start over
  else next = Math.max(height, ih); // touch, height only = toolbars: never shrink; grow only past the largest seen
  width = w;
  if (next !== height) {
    height = next;
    publish();
  }
}

/** Install once, before the first render (main.tsx). Safe to call again. */
export function initViewport() {
  if (typeof window === "undefined" || height) return;
  measure("init");
  // passive, and coalesced to one measure per frame
  let queued = 0;
  const onResize = () => {
    if (queued) return;
    queued = requestAnimationFrame(() => {
      queued = 0;
      measure("resize");
    });
  };
  window.addEventListener("resize", onResize, { passive: true });
  window.addEventListener("orientationchange", onResize, { passive: true });
  // the probe needs <body>; if init ran from <head>, re-measure once it exists
  if (!document.body) document.addEventListener("DOMContentLoaded", () => measure("resize"), { once: true });
}

/** The stable viewport height in px (initialises on first use). */
export function stableHeight(): number {
  if (!height) initViewport();
  return height || (typeof window !== "undefined" ? window.innerHeight : 800);
}

/** Called with the new height whenever it changes (width / orientation changes on touch devices). */
export function onStableHeight(fn: Listener): () => void {
  listeners.add(fn);
  return () => void listeners.delete(fn);
}

/** A scroll length of `n` stable-vh, for inline styles (falls back to vh before init / without JS vars). */
export const stableVh = (n: number) => `calc(${n} * var(--stable-vh, 1vh))`;
