/**
 * First-load progress (round nov26a). Real numbers only:
 *  - bytes: every finished resource on the main thread (PerformanceObserver) plus the geometry worker's
 *    own fetches (it posts them; build/geometry.worker.ts), against the critical-path byte total from
 *    the build's manifest (critical-manifest.json, written by the vite plugin in vite.config.ts);
 *  - the status line names the asset group that just arrived ("Laying streets…" = street/coast/land
 *    data, "Raising buildings…" = massing / the official NYC model, …) and, once the bytes are in,
 *    "Warming up the lights…" while the scene's shader programs compile;
 *  - critical = the opening locale (NYC) is built, its programs linked and it has drawn: the loader can
 *    hand over ("Scroll to begin") without waiting for the rest of the flight;
 *  - localeReady: later locales load in flight order in idle time (scene/World.tsx); the scroll is held
 *    softly before a locale that isn't ready yet (journey.ts gateP), never a black frame.
 */
import { PACK } from "./pack/active";
import type { LocaleId } from "./story/types";

/**
 * A place the scroll gate waits for (nov29 #94). A pack may split a locale in two, each half with its own gate
 * in front of the beats that show it (JourneyConfig.loading.order[].second + loading.beatPlace), so the second
 * half streams in while the reader is in the first.
 */
/** A gated place: a locale id, or a split locale's second half (JourneyConfig.loading.order[].second). */
export type Place = LocaleId;

export type Group = { id: string; label: string; test: RegExp };
export const GROUPS: Group[] = [
  { id: "kit", label: "Unpacking the miniature kit…", test: /\.(js|mjs|wasm|css)(\?|$)/ },
  { id: "streets", label: "Laying streets…", test: /-(streets|coast|land|parking)\.json|surround-/ },
  { id: "buildings", label: "Raising buildings…", test: /-massing\.bin|nyc3d-corridor/ },
  { id: "roofs", label: "Painting rooftops…", test: /-roof\.bin|Facade|roof/ },
  { id: "paving", label: "Paving the sidewalks…", test: /Asphalt|PavingStones/ },
  { id: "trees", label: "Planting trees…", test: /trees|Grass|-parks\.json|canopy/ },
  { id: "people", label: "Placing the figurines…", test: /figurines|vehicles/ },
  { id: "sky", label: "Hanging the sky…", test: /hdri|\.hdr/ },
];
export const WARMUP_LABEL = "Warming up the lights…";

type Listener = () => void;
export const load = {
  /** bytes of finished resources (encoded) */
  doneBytes: 0,
  /** expected critical-path bytes (manifest); 0 until known */
  totalBytes: 0,
  /** the latest status line */
  label: GROUPS[0].label,
  critical: false,
  /** ms since navigation when the critical path was ready */
  criticalAt: 0,
  firstFrame: false,
  localeReady: new Set<Place | "globe">(["globe"]),
  /** the live 3D world is mounted (World.tsx): only then does the scroll gate apply (the prerendered
   *  fallback and the static story never gate) */
  gating: false,
  /** everything mounts at once (deep link / capture / pinned shot): no scroll gate */
  eager: false,
  /** the locale the scroll is being held for (journey.gateP), or null */
  holding: null as Place | null,
  /** when each asset group last delivered a file (ms; the loader rotates the live ones) */
  groupSeen: new Map<string, number>(),
  listeners: new Set<Listener>(),
};
const seen = new Set<string>();
/** later places' files (same regexes as vite.config.ts) → bytes so far / expected, for the hold pill (bugs.md #84) */
const LOCALE_FILES: [Place, RegExp][] = Object.entries(PACK.config.loading.files);
export const localeBytes = new Map<Place, { done: number; total: number }>();
function noteLocaleBytes(name: string, delta: number) {
  for (const [id, re] of LOCALE_FILES)
    if (re.test(name)) {
      const e = localeBytes.get(id) ?? { done: 0, total: 0 };
      e.done += delta;
      localeBytes.set(id, e);
    }
}
/** bytes received so far of big files still downloading (streamed: the bar moves during the 4.7 MB model) */
const partial = new Map<string, number>();
export function notePartial(name: string, bytes: number) {
  if (seen.has(name)) return;
  const prev = partial.get(name) ?? 0;
  if (bytes <= prev) return;
  partial.set(name, bytes);
  load.doneBytes += bytes - prev;
  noteLocaleBytes(name, bytes - prev);
  emit();
}
// the geometry worker (and main-thread fallbacks) report through this hook (scene/nyc/nyc3d.ts)
(globalThis as { __notePartial?: typeof notePartial }).__notePartial = notePartial;
const emit = () => load.listeners.forEach((f) => f());
export function subscribeLoad(f: Listener) {
  load.listeners.add(f);
  return () => void load.listeners.delete(f);
}

/** A resource finished (main thread or worker). */
export function noteResource(name: string, bytes: number) {
  if (seen.has(name)) return;
  seen.add(name);
  load.doneBytes += Math.max(0, bytes) - (partial.get(name) ?? 0);
  noteLocaleBytes(name, Math.max(0, bytes) - (partial.get(name) ?? 0));
  partial.delete(name);
  if (!load.critical) {
    const g = GROUPS.find((x) => x.test.test(name));
    if (g) {
      load.label = g.label;
      load.groupSeen.set(g.label, performance.now());
    }
  }
  emit();
}

export function markCritical() {
  if (load.critical) return;
  load.critical = true;
  load.criticalAt = performance.now();
  load.localeReady.add(PACK.config.loading.opening);
  performance.mark("critical-ready");
  emit();
}
/** Resolves once the opening is handed over (markCritical): refinement layers start after it, so the hand-off never
 *  waits behind their warm-ups (round 8: Central Park's staged reveal sometimes landed inside it, +~250 ms unlock). */
export function whenCritical(): Promise<void> {
  if (load.critical) return Promise.resolve();
  return new Promise((done) => {
    const off = subscribeLoad(() => {
      if (!load.critical) return;
      off();
      done();
    });
  });
}
export function markFirstFrame() {
  if (load.firstFrame) return;
  load.firstFrame = true;
  performance.mark("first-frame");
  emit();
}
export function markLocaleReady(id: Place) {
  if (load.localeReady.has(id)) return;
  load.localeReady.add(id);
  performance.mark(`locale-ready:${id}`);
  emit();
}
export function setHolding(id: Place | null) {
  if (load.holding === id) return;
  load.holding = id;
  emit();
}
export function setWarmup() {
  if (load.label !== WARMUP_LABEL && !load.critical) {
    load.label = WARMUP_LABEL;
    emit();
  }
}

/** dist/critical-manifest.json (vite.config.ts): critical bytes, per-place byte totals and file lists. */
type Manifest = { bytes: number; locales?: Record<string, number>; prefetch?: Record<string, string[]> };
let manifestP: Promise<Manifest | null> = Promise.resolve(null);
/** Each later place's data files in flight order (src/prefetch.ts); empty in dev (no manifest). */
export const placeFiles = () => manifestP.then((m) => Object.entries(m?.prefetch ?? {}) as [Place, string[]][]);

if (typeof window !== "undefined" && typeof PerformanceObserver !== "undefined") {
  try {
    const obs = new PerformanceObserver((list) => {
      for (const e of list.getEntries() as PerformanceResourceTiming[]) noteResource(e.name, e.encodedBodySize || e.transferSize || 0);
    });
    obs.observe({ type: "resource", buffered: true });
  } catch {
    /* old browser: the bar runs on the time-based creep alone */
  }
  // the build's critical-path manifest (absent in dev: a measured estimate stands in)
  manifestP = fetch(`${import.meta.env.BASE_URL}critical-manifest.json`)
    .then((r) => (r.ok ? (r.json() as Promise<Manifest>) : null))
    .catch(() => null);
  void manifestP.then((m) => {
    load.totalBytes = m?.bytes ?? 9.5e6;
    for (const [id, total] of Object.entries(m?.locales ?? {})) {
      const e = localeBytes.get(id as Place) ?? { done: 0, total: 0 };
      e.total = total;
      localeBytes.set(id as Place, e);
    }
    emit();
  });
}
