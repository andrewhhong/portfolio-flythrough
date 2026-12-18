/**
 * Runtime journey state + scroll wiring (Lenis + GSAP ScrollTrigger).
 *
 * A plain mutable singleton read inside useFrame — no React re-render per
 * scroll tick. `rawP` = scroll progress through the flight section; `p` =
 * damped value the camera actually uses; `pathU` = p mapped through the
 * direction flag.
 */
import Lenis from "lenis";
import { spring } from "./spring";
import { frameTimeMs } from "./scene/frameClock";
import { maxSpeed, rateAt, rateTable } from "./story/motionRate";
import { onStableHeight, stableHeight } from "./viewport";
import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { fromPathU, readDirection, toPathU, type Direction } from "./story/direction";
import { load, localeBytes, markLocaleReady, setHolding, type Place } from "./loadProgress";
import { PACK } from "./pack/active";
import { buildTimeline, type Sample } from "./story/timeline";

gsap.registerPlugin(ScrollTrigger);

export const timeline = buildTimeline(PACK.beats);

const params = new URLSearchParams(typeof location !== "undefined" ? location.search : "");
const shotParam = params.get("p");

export const journey = {
  /** the gated scroll target the camera eases toward (rawP clamped by the load gate; bugs.md #84) */
  targetP: 0,
  direction: readDirection() as Direction,
  rawP: 0,
  p: 0,
  /** `?p=0..1` pins progress (screenshots / GIF capture); scroll is ignored. */
  shotP: parseShot(shotParam),
  debug: params.has("debug"),
  /** `?capture` renders on demand for the prerendered fallback (see scene/Capture.tsx). */
  capture: params.has("capture"),
  /** Ambient time override during capture (deterministic traffic / shimmer). */
  captureTime: null as number | null,
  /** QA (capture mode): multiplies the camera's near plane — the z-fight probe (scripts/qa/zfight.mjs) renders
   *  each pose at two depth ranges; only coplanar / depth-precision-limited surfaces change (bugs.md #67). */
  nearScale: 1,
  /**
   * QA camera override (capture mode, scripts/qa/): the scene is staged as at the pinned
   * beat (locale, palette, grade) but the camera is placed exactly — e.g. a north-up
   * top-down aerial for comparison with satellite imagery. Fog is pushed back.
   */
  cameraOverride: null as null | { pos: [number, number, number]; look: [number, number, number]; up?: [number, number, number]; fov: number; fogFar?: number },
  /** `?post=0` disables the tilt-shift/grade stack (perf comparisons). */
  noPost: params.get("post") === "0",
  /** `?grain=0` drops the film grain (diagnostics: frame-to-frame stability measurements). */
  noGrain: params.get("grain") === "0",
  sample: timeline.createSample() as Sample,
  listeners: new Set<(s: Sample, p: number) => void>(),
  /** Outstanding asset loads; screenshots / still capture wait for 0 (after at least one started). */
  pending: 0,
  loadsStarted: false,
  /** Snap damped p to the first real scroll reading (avoids sweeping the story on reload). */
  snapNext: true,
  /** #87 tour bridge (`?at=` anchor / `?resume=1`): where the first initScroll lands instead of the top.
   *  Set before the first render (tour-bridge/boot.ts) together with p, so World mounts eagerly for p > 0.3. */
  startP: null as number | null,
};

/**
 * Locales whose build result has arrived but whose staged reveal (Precompile.tsx)
 * hasn't finished yet. Counted separately because the build's own load resolves
 * BEFORE React commits the reveal: in that gap the page looked ready with the city
 * still hidden (captures / the fallback recording could start too early).
 */
export const staging = { count: 0 };
export const isReady = () => journey.loadsStarted && journey.pending === 0 && staging.count === 0;

/**
 * Which place a load belongs to (nov29 #94): a locale's subtree registers its loads under its LocaleGate's
 * id (scene/LocaleGate.tsx, useLoadScope); null = shared (textures, the globe). A later place is ready when
 * ITS loads, the shared ones and its own staged reveals have drained, so it no longer waits on another
 * place's: on Slow 4G the opening city's build (the 4.7 MB corridor model) was still streaming when the
 * loader's cap handed over, and the college town sat 6 s at its gate with nothing of its own left to do.
 */
export type LoadScope = Place | null;
const pendingBy = new Map<LoadScope, number>();
const stagingBy = new Map<LoadScope, number>();
const bump = (m: Map<LoadScope, number>, s: LoadScope, d: number) => m.set(s, Math.max(0, (m.get(s) ?? 0) + d));
/** A build result arrived and is waiting for its staged reveal (scene/build/client.ts). */
export function holdStaging(scope: LoadScope) {
  staging.count++;
  bump(stagingBy, scope, 1);
}
/** Its staged reveal finished (Precompile.tsx Staged, once per token, with the scope it is mounted in: a
 *  locale's builds are revealed inside that locale — the token itself may be derived, e.g. the train's). */
export function releaseStaging(scope: LoadScope) {
  staging.count = Math.max(0, staging.count - 1);
  bump(stagingBy, scope, -1);
}
/** Outstanding work for one place: its own loads + staged reveals, plus the shared ones (the hold pill's steps). */
export const workFor = (scope: Place) => (pendingBy.get(scope) ?? 0) + (pendingBy.get(null) ?? 0) + (stagingBy.get(scope) ?? 0) + (stagingBy.get(null) ?? 0);
export const isScopeReady = (scope: Place) => journey.loadsStarted && workFor(scope) === 0;

/**
 * Track an asset load so captures wait for it (and, with a scope, that place's readiness).
 * `detail` (progressive refinement, the client's addendum Dec 14): a refinement layer (life / figurines, the lake's
 * shore shading, the globe's trip photos): captures and __ready still wait for it, but the place's readiness —
 * and so the scroll gate in front of it — does not: the place shows as soon as its core is in, and the detail
 * streams in on top.
 */
export function registerLoad<T>(p: Promise<T>, scope: LoadScope = null, opts?: { detail?: boolean }): Promise<T> {
  const counted = !opts?.detail;
  journey.pending++;
  if (counted) bump(pendingBy, scope, 1);
  journey.loadsStarted = true;
  const done = () => void (journey.pending--, counted && bump(pendingBy, scope, -1));
  p.then(done, (e) => {
    done();
    console.error(e);
  });
  return p;
}

function parseShot(v: string | null): number | null {
  if (v == null || v === "") return null;
  const n = parseFloat(v);
  if (!Number.isFinite(n)) {
    console.warn(`?p=${v} is not a number; ignoring`);
    return null;
  }
  return clamp01(n);
}

export function clamp01(x: number) {
  return Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0;
}

/** Frame-rate independent exponential damping. */
export function damp(current: number, target: number, lambda: number, dt: number) {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

let heldFor: Place | null = null;
const ALL_LOCALES: Place[] = [PACK.config.loading.opening, ...PACK.config.loading.order.flatMap((o) => (o.second ? [o.place, o.second] : [o.place]))];
/** beats gated on the second half of their locale (loadProgress.ts Place; pack data: JourneyConfig.loading.beatPlace) */
const BEAT_PLACE: Partial<Record<string, Place>> = PACK.config.loading.beatPlace ?? {};

/**
 * Each place's span of READING progress (0..1 scroll): its beats from travel start to hold end. A split locale's
 * first half also covers its second half's beats (they mount together). For the priority scheduler (prefetch.ts)
 * and the pass-through rule of the gate below.
 */
const SPANS = new Map<Place, [number, number]>();
/** each place's OWN beats only (the gate: a split locale's first half is passed once its own beats are) */
const OWN = new Map<Place, [number, number]>();
timeline.beats.forEach((b, i) => {
  if (b.locale === "globe") return;
  const place = (BEAT_PLACE[b.id] ?? b.locale) as Place;
  const r = timeline.ranges[i];
  const a = fromPathU(r.travelStart, journey.direction), e = fromPathU(r.holdEnd, journey.direction);
  const cur = SPANS.get(place);
  SPANS.set(place, [Math.min(a, e, cur?.[0] ?? 1), Math.max(a, e, cur?.[1] ?? 0)]);
});
for (const [k, v] of SPANS) OWN.set(k, [...v]);
for (const o of PACK.config.loading.order) {
  const a = SPANS.get(o.place), b = o.second ? SPANS.get(o.second) : null;
  if (a && b) SPANS.set(o.place, [Math.min(a[0], b[0]), Math.max(a[1], b[1])]);
}
export const placeSpan = (p: Place) => SPANS.get(p) ?? null;
/** reading progress past which a reader is no longer LOOKING at `place`, only flying over it on a jump */
const PASS_MARGIN = 0.02;
/**
 * The furthest scroll progress the camera may go right now: 0 until the opening locale is ready (the
 * loader covers the page), then up to just before the first beat whose locale is still loading. Entering
 * a locale from the globe, the gate is the globe beat's hold midpoint (where the locale swaps), so the
 * wait happens on the globe, never on an empty patch. Rewind direction only (forward visits the later
 * locales first; there everything is waited for by the loader).
 */
let holdSince = 0, holdLocale: Place | null = null;
/**
 * bugs.md #84: no hold may last longer than this; the scene shows with what's ready (the rest compiles on first
 * draw, staged builds reveal as they land). Was 20 s; the client's addendum (Dec 14): a fast scroller should never
 * stall, so the camera only eases to a brief stop while the place's core streams in (it is already first in the
 * priority queue: prefetch.ts), then flies on into whatever is there.
 */
const HOLD_MAX_MS = 1500;
/** ...unless the place's bytes are all in (it is only building / compiling now, usually ~1-2 s): a short wait
 *  then beats landing on bare ground and watching the whole place pop in */
const HOLD_BUILDING_MS = 3500;
const bytesIn = (p: Place) => {
  const e = localeBytes.get(p);
  return !!e && e.total > 0 && e.done >= e.total * 0.97;
};
function gateP(): number {
  if (!load.gating || load.eager || journey.capture || journey.shotP != null) return 1;
  if (!load.critical) return 0;
  if (journey.direction !== "rewind") return 1;
  const beats = timeline.beats;
  for (let i = 0; i < beats.length; i++) {
    const loc = beats[i].locale === "globe" ? "globe" : (BEAT_PLACE[beats[i].id] ?? beats[i].locale);
    if (loc === "globe" || load.localeReady.has(loc)) continue;
    // pass-through (the client's addendum, Dec 14): a reader who scrolled (or jumped) PAST this place is only flying
    // over it on the way to where they're going (~0.5 s of camera travel): don't stop them there, show it with
    // whatever has streamed in. Only the place they land in (or the next one they're about to enter) holds.
    const span = OWN.get(loc);
    if (span && journey.rawP > span[1] + PASS_MARGIN) continue;
    heldFor = loc;
    // watchdog: if the reader is actually waiting on this locale for too long, let them through
    if (load.holding === loc) {
      if (holdLocale !== loc) {
        holdLocale = loc;
        holdSince = performance.now();
      } else if (performance.now() - holdSince > (bytesIn(loc) ? HOLD_BUILDING_MS : HOLD_MAX_MS)) {
        console.warn(`[load] ${loc} not ready after ${Math.round(performance.now() - holdSince)} ms of holding; showing it as it is`);
        markLocaleReady(loc);
        continue;
      }
    }
    const prev = beats[i - 1];
    const u = prev && prev.locale === "globe" ? timeline.holdMid(i - 1) - 0.002 : timeline.ranges[i].travelStart - 0.002;
    return fromPathU(Math.max(0, u), journey.direction);
  }
  heldFor = null;
  return 1;
}

/** `?off=ease` (or prefers-reduced-motion) restores the first-order follow. */
const EASE = typeof location !== "undefined" && !(new URLSearchParams(location.search).get("off") ?? "").split(",").includes("ease") && !(typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
let pVel = 0;
/** At most this many frame-widths of apparent motion per second; gaps over `jump` (≈ 165 vh) are jumps. */
const MOTION_CAP = { maxSweep: 6, jump: 0.05, catchUp: 2.5 };
let rates: Float32Array | null = null, ratesQueued = false;
/** The motion table (~6 ms to build): built in idle time, the cap is off until then. */
function motionRates(): Float32Array | null {
  if (!rates && !ratesQueued) {
    ratesQueued = true;
    const build = () => void (rates = rateTable(timeline));
    if (typeof requestIdleCallback === "function") requestIdleCallback(build, { timeout: 2000 });
    else setTimeout(build, 0);
  }
  return rates;
}
/** The camera's speed along the journey (progress per second; the spring's velocity). */
export const journeySpeed = () => Math.abs(pVel);

/** Advance damped progress and resample the timeline. Called once per frame by the rig. */
export function stepJourney(dt: number): Sample {
  if (journey.shotP != null) (journey.p = journey.targetP = journey.shotP), (pVel = 0);
  else {
    // Lenis already smooths wheel input; this light damping only removes residual steps.
    // the scroll is held softly before a place that hasn't loaded yet (round nov26a): the camera waits
    // at the gate (on the globe, mid-hop) and catches up with the same damping once it's ready
    const target = Math.min(journey.rawP, gateP());
    journey.targetP = target; // Precompile's "settled" test compares against this (bugs.md #84)
    setHolding(journey.rawP > target + 1e-4 ? heldFor : null);
    if (EASE) {
      // camera feel (Dec 14): a critically damped spring, so the camera's speed is continuous (eases into and out
      // of every scroll) where the old first-order damp jumped straight to the scroll's speed
      // round 2 (the client, Dec 14: "too much motion in a short amount of time"): a softer spring (11 → 8), and the
      // camera's apparent speed is capped at MAX_SWEEP frame-widths per second (src/story/motionRate.ts), so a
      // fast scroll through a busy stretch eases through it; jumps / long flings still close the gap promptly
      const p0 = journey.p, h = Math.min(dt, 0.1);
      [journey.p, pVel] = spring(journey.p, pVel, target, 8, h);
      const gap = Math.abs(target - p0);
      const tab = motionRates();
      const cap = tab ? maxSpeed(rateAt(tab, toPathU(p0, journey.direction)), gap, MOTION_CAP) : Infinity;
      if (Math.abs(pVel) > cap && h > 0) {
        pVel = Math.sign(pVel) * cap;
        const step = journey.p - p0;
        if (Math.abs(step) > cap * h) journey.p = p0 + Math.sign(step) * cap * h;
      }
      if (Math.abs(journey.p - target) < 1e-5 && Math.abs(pVel) < 1e-4) (journey.p = target), (pVel = 0);
    } else {
      journey.p = damp(journey.p, target, 10, Math.min(dt, 0.1));
      if (Math.abs(journey.p - target) < 1e-5) journey.p = target;
    }
  }
  timeline.sample(toPathU(journey.p, journey.direction), journey.sample);
  for (const fn of journey.listeners) fn(journey.sample, journey.p);
  return journey.sample;
}

/** Wire Lenis + ScrollTrigger to the flight section. Returns a cleanup. */
let scrollLocked = false;
let everLocked = false;
let unlocked!: () => void;
const unlockedP = new Promise<void>((r) => (unlocked = r));
/**
 * Round 7b: resolves once the reader can scroll (the loader's hand-off), or at once if the page never locked: deferred
 * refinements (the 2K textures) wait for it, so they never compete with the critical loads behind the gate.
 */
export function whenScrollUnlocked(): Promise<void> {
  if (!everLocked && !scrollLocked) setTimeout(() => !everLocked && unlocked(), 3000); // never gated (no loader)
  return unlockedP;
}
/** While the loader covers the page the story can't be scrolled (round nov26a: no landing mid-flight). */
export function setScrollLocked(v: boolean) {
  // the loader's first hand-off: the reader can scroll (scripts/qa/tour-warm.mjs times click → this mark)
  if (!v && scrollLocked && typeof performance !== "undefined" && !performance.getEntriesByName("scroll-unlocked").length) performance.mark("scroll-unlocked");
  if (v) everLocked = true;
  else if (scrollLocked) unlocked();
  scrollLocked = v;
  if (typeof document !== "undefined") document.documentElement.classList.toggle("scroll-locked", v);
  if (v) active?.lenis.stop();
  else active?.lenis.start();
}

export function initScroll(flight: HTMLElement, opts: { keepPosition?: boolean } = {}): () => void {
  // a reload restores the old scroll offset before the page has its height (clamped / anchored to
  // the footer): always start the story from its top (bugs.md #52) — except when re-attaching after
  // a bfcache restore (bugs.md #66), where the reader's place must be kept
  if ("scrollRestoration" in history) history.scrollRestoration = "manual";
  // wheel input during the chunk load moved a blank page: the story starts at its top regardless
  if (journey.shotP == null && !opts.keepPosition) window.scrollTo(0, 0);
  const lenis = new Lenis({ autoRaf: false, lerp: 0.12, smoothWheel: true });
  if (scrollLocked) lenis.stop();
  Object.assign(window as unknown as Record<string, unknown>, { __lenis: lenis, __lenisN: ((window as unknown as { __lenisN?: number }).__lenisN ?? 0) + 1 }); // diagnostics (scrolljump.mjs)
  lenis.on("scroll", ScrollTrigger.update);
  // round 10: Lenis eases the wheel by the frame's own timestamp (frameClock.ts), not gsap's tick-time clock read
  const raf = (time: number) => lenis.raf(frameTimeMs(time * 1000));
  gsap.ticker.add(raf);
  gsap.ticker.lagSmoothing(0);

  active = { lenis, refresh: () => {} };
  // mobile toolbars (Dec 1): a height-only resize on a touch device is the URL bar collapsing / expanding; don't
  // re-measure for it. And the scroll length is measured against the STABLE viewport height (src/viewport.ts), not
  // innerHeight, so even a refresh that does run (a width change, a bfcache restore) maps the same scroll to the same
  // progress whatever state the toolbar is in: the flight never jumps when it shows or hides.
  ScrollTrigger.config({ ignoreMobileResize: true });
  const st = ScrollTrigger.create({
    trigger: flight,
    start: "top top",
    end: () => `+=${Math.max(1, flight.offsetHeight - stableHeight())}`,
    onUpdate: (self) => {
      journey.rawP = self.progress;
      if (journey.snapNext) {
        journey.p = journey.rawP;
        journey.snapNext = false;
      }
    },
  });

  if (journey.shotP != null) {
    const y = st.start + journey.shotP * (st.end - st.start);
    lenis.scrollTo(y, { immediate: true, force: true });
    journey.rawP = journey.p = journey.shotP;
  } else if (journey.startP != null && !opts.keepPosition) {
    // a deep link / resume (#87): land there at once. Not consumed: initScroll runs once per page in
    // production (twice under StrictMode in dev), and a bfcache re-attach passes keepPosition.
    const p = journey.startP;
    lenis.scrollTo(st.start + p * (st.end - st.start), { immediate: true, force: true });
    journey.rawP = journey.p = journey.targetP = p;
    journey.snapNext = false;
  } else {
    journey.rawP = journey.p = st.progress;
  }

  const mine = active;
  mine.refresh = () => {
    // after the page was hidden / restored: re-measure, adopt the native scroll position (iOS may
    // have moved it, Lenis may hold a stale animated value) and land the camera there at once
    lenis.resize();
    ScrollTrigger.refresh();
    if (journey.shotP == null) lenis.scrollTo(window.scrollY, { immediate: true, force: true });
    journey.rawP = journey.p = st.progress;
  };
  // a real viewport change (rotation, split view, or a browser without lvh learning a taller toolbar-hidden height):
  // the flight's height (stable-vh) and end changed together. Re-measure and put the reader back at the same point
  // of the story instead of letting the same scrollY mean a different progress.
  const offStable = onStableHeight(() => {
    const keep = journey.rawP;
    requestAnimationFrame(() => {
      ScrollTrigger.refresh();
      if (journey.shotP != null) return;
      lenis.scrollTo(st.start + keep * (st.end - st.start), { immediate: true, force: true });
      journey.rawP = keep;
    });
  });
  return () => {
    offStable();
    st.kill();
    gsap.ticker.remove(raf);
    lenis.destroy();
    if (active === mine) active = null;
  };
}

let active: { lenis: Lenis; refresh: () => void } | null = null;
/** Re-sync scroll state after the page comes back (visibilitychange / pageshow / focus; bugs.md #66). */
export function refreshScroll() {
  active?.refresh();
}

// Expose beat timings for scripts/shots.mjs (and future GIF capture).
if (typeof window !== "undefined") {
  (window as unknown as { __load: () => unknown }).__load = () => ({ gate: +gateP().toFixed(3), target: +journey.targetP.toFixed(3), pending: journey.pending, staging: staging.count, critical: load.critical, ready: [...load.localeReady], holding: load.holding }); // diagnostics
  // the WHOLE flight is loaded (round nov26a: later locales stream in after the opening scene)
  (window as unknown as { __ready: () => boolean }).__ready = () => isReady() && (!load.gating || load.eager || ALL_LOCALES.every((l) => load.localeReady.has(l)));
  (window as unknown as { __p: () => number }).__p = () => journey.p; // frame-time traces (scripts/qa/trace.mjs)
  (window as unknown as { __rawP: () => number }).__rawP = () => journey.rawP; // scroll robustness (scripts/qa/scrolljump.mjs)
  (window as unknown as { __holding: () => Place | null }).__holding = () => load.holding; // hitch traces (scripts/qa/hitch-trace.mjs)
  (window as unknown as { __story: unknown }).__story = {
    beats: timeline.beats.map((b, i) => ({ id: b.id, block: b.block, caption: !!b.caption, holdMid: timeline.holdMid(i), lastVia: b.via?.at(-1)?.pos ?? null, firstKey: b.keys[0].pos, ...timeline.ranges[i] })),
    /** camera position at scroll u (scripts/qa/shimmer-gate.mjs finds where a descent ends) */
    camAt: (u: number) => timeline.sample(u).pos.toArray(),
  };
}
