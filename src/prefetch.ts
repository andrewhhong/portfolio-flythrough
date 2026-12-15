/**
 * Priority loading (BRIEF-tour-visual-perf, the client's addendum Dec 14; replaces the nov29 #94 flight-order queue).
 *
 * Every later place's downloads (its /data files from critical-manifest.json `prefetch`, its HDRI, its code
 * chunk) are JOBS in one scheduler. Whenever a download slot frees up, the job with the best priority runs:
 *   priority = distance along the reading path from where the reader is HEADING (journey.rawP, so a fast
 *              scroll or a jump re-prioritises at once) to the job's place: the place under the camera first
 *              (0), then the next one or two ahead, then the rest; places behind the reader cost 3x.
 * Downloads are capped (MAX_SLOTS concurrent; 1 on Save-Data / 2G-3G), and while the place under the camera
 * is still loading only ITS jobs (and the next place's, if a slot is spare) may run: background work never
 * starves the current scene. On Save-Data / slow links places more than DEFER_AHEAD ahead wait until the reader
 * comes within range (re-checked as they scroll).
 *
 * The bodies land in memory and the place's own code picks them up when it mounts:
 *  - main thread: `fetch()` is wrapped, so a request for a scheduled path gets the stored (or still
 *    streaming, or not yet started: it is promoted to the front) body instead of a second download — this
 *    covers plain fetches and three's ImageBitmapLoader;
 *  - the geometry worker asks the page for /data files before fetching them itself (build/client.ts).
 * A path the app has already requested on its own is never scheduled (no double download).
 */
import type { Place } from "./loadProgress";

/** Where each place sits on the reading path (0..1 scroll progress) and whether it is still loading:
 *  provided by World.tsx (journey timeline + load state), so this module stays free of scene imports. */
export type PlaceInfo = { span: (p: Place) => [number, number] | null; loading: (p: Place) => boolean; readerP: () => number };
let info: PlaceInfo | null = null;
export const setPlaceInfo = (i: PlaceInfo) => void (info = i);

type Job = { key: string; place: Place | null; run: () => Promise<unknown>; urgent?: boolean };

const conn = typeof navigator !== "undefined" ? (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string; addEventListener?: (t: string, f: () => void) => void } }).connection : undefined;
/** Save-Data or a 2G / 3G-class link: one download at a time, far places deferred. */
export const constrained = () => !!conn && (conn.saveData === true || /(^|-)(2g|3g)$/.test(conn.effectiveType ?? ""));
const MAX_SLOTS = 3;
/** on a constrained link, places further ahead than this (reading progress) wait until the reader is nearer */
const DEFER_AHEAD = 0.2;
const BEHIND_COST = 3;

const queue: Job[] = [];
let running = 0;
const stats = { done: 0, order: [] as string[] };

/** Reading-path distance from the reader to `place` (0 = under the camera; null place = shared: urgent-ish). */
export function placeDistance(place: Place | null): number {
  if (!place || !info) return 0.05;
  const span = info.span(place);
  if (!span) return 1;
  const r = info.readerP();
  if (r < span[0]) return span[0] - r;
  if (r > span[1]) return (r - span[1]) * BEHIND_COST;
  return 0;
}
/** The place the reader is in or heading into (smallest distance among `places`). */
export function nearest<T extends Place>(places: T[]): T | null {
  let best: T | null = null, bd = Infinity;
  for (const p of places) {
    const d = placeDistance(p);
    if (d < bd) ((bd = d), (best = p));
  }
  return best;
}

function pick(): number {
  const slots = constrained() ? 1 : MAX_SLOTS;
  if (running >= slots || !queue.length) return -1;
  // the place under the camera, if it's still loading, owns the link (one spare slot for the next place)
  const here = info ? queue.map((j) => j.place).find((p) => p && placeDistance(p) === 0 && info!.loading(p)) : undefined;
  let best = -1, bd = Infinity;
  for (let i = 0; i < queue.length; i++) {
    const j = queue[i];
    // claimed by mounted code (it is building now): a strong bias, not absolute — a place the reader has
    // jumped away from must not keep the link from the place they're landing in
    const d = j.urgent ? placeDistance(j.place) * 0.25 - 0.01 : placeDistance(j.place);
    if (constrained() && d > DEFER_AHEAD) continue;
    if (here && j.place !== here && !j.urgent && (running >= slots - 1 || d > 0.25)) continue;
    if (d < bd) ((bd = d), (best = i));
  }
  return best;
}
function pump() {
  for (let i = pick(); i >= 0; i = pick()) {
    const [job] = queue.splice(i, 1);
    running++;
    stats.order.push(job.key);
    void job
      .run()
      .catch(() => undefined)
      .finally(() => {
        running--;
        stats.done++;
        pump();
      });
  }
}
// re-evaluate as the reader moves (cheap: a few dozen jobs) and when the link changes
if (typeof window !== "undefined") {
  setInterval(() => queue.length && pump(), 250);
  conn?.addEventListener?.("change", pump);
  (window as unknown as { __prefetch: () => unknown }).__prefetch = () => ({ queued: queue.map((j) => `${j.key} @${placeDistance(j.place).toFixed(3)}`), running, ...stats, constrained: constrained() });
}

let batching = false;
/** Schedule a job (deduplicated by key). Resolves with its result once it has run. */
export function schedule<T>(key: string, place: Place | null, run: () => Promise<T>): Promise<T> {
  const known = results.get(key);
  if (known) return known as Promise<T>;
  const p = new Promise<T>((ok, fail) => queue.push({ key, place, run: () => run().then(ok, (e) => (fail(e), Promise.reject(e))) }));
  results.set(key, p);
  if (!batching) pump();
  return p;
}
/** Queue several jobs, then pick: the best of them starts first, not simply the first queued. */
export function batch(fn: () => void) {
  batching = true;
  try {
    fn();
  } finally {
    batching = false;
    pump();
  }
}
let queuedAll: () => void;
/** Resolves once the later places' file list has been queued (so other jobs then compete on priority with it). */
export const whenQueued = new Promise<void>((r) => (queuedAll = r));
const results = new Map<string, Promise<unknown>>();
/** Move a queued job to the front (the app needs it now). */
export function promote(key: string) {
  const j = queue.find((q) => q.key === key);
  if (j) ((j.urgent = true), pump());
}

// ---- /data files (prefetched bodies, claimed by the fetch wrapper / the geometry worker) -------------------
const store = new Map<string, Promise<Blob | null>>();
/** paths the app has asked for itself (directly or via the worker): never scheduled */
const claimed = new Set<string>();
const realFetch: typeof fetch | null = typeof fetch === "function" ? fetch.bind(globalThis) : null;
export const rawFetch = (input: RequestInfo | URL, init?: RequestInit) => realFetch!(input, init);

const pathOf = (u: string) => {
  try {
    const url = new URL(u, location.href);
    return url.origin === location.origin ? url.pathname : null;
  } catch {
    return null;
  }
};

/** The stored body for `path` (once: it is dropped from memory), or null when it wasn't scheduled. A
 *  scheduled file that hasn't started yet jumps the queue: the app needs it now. */
export function claimPrefetched(path: string): Promise<Blob | null> | null {
  claimed.add(path);
  const p = store.get(path);
  if (!p) return null;
  store.delete(path);
  promote(path);
  return p;
}

if (realFetch && typeof window !== "undefined") {
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    const path = method === "GET" ? pathOf(req ? req.url : String(input)) : null;
    if (path && (path.startsWith("/data/") || path.startsWith("/assets/hdri/"))) {
      const p = claimPrefetched(path);
      if (p) return p.then((b) => (b ? new Response(b, { status: 200, headers: { "Content-Type": b.type || "application/octet-stream" } }) : realFetch(input, init)));
    }
    return realFetch(input, init);
  };
}

/** Fetch `path` through the scheduler at `place`'s priority (body kept for the app to claim). */
export function prefetchFile(path: string, place: Place | null) {
  if (!realFetch || claimed.has(path) || store.has(path)) return;
  store.set(
    path,
    schedule(path, place, () =>
      realFetch(path, { priority: "low" } as RequestInit)
        .then((r) => (r.ok ? r.blob() : null))
        .catch(() => null),
    ),
  );
}

let started = false, drained = false;
/** Queue every later place's files (once). They run by priority, not in this order. */
export function startPrefetch(places: [Place, string[]][]) {
  if (started || !realFetch) return;
  started = true;
  batch(() => {
    for (const [place, files] of places) for (const f of files) prefetchFile(f, place);
  });
  queuedAll();
  void (async () => {
    while (queue.length || running) await new Promise((r) => setTimeout(r, 300));
    drained = true;
  })();
}

/**
 * Resolves once the queue has drained, or as soon as `now()` holds (polled). For the opening city's lazy
 * extras (far city, Central Park: ~0.8 MB): while the reader is still in NYC they load as before; once the
 * reader has moved on they wait for the later places' files instead of competing with them.
 */
export async function whenPrefetchDone(now: () => boolean) {
  while (!drained && !now()) await new Promise((r) => setTimeout(r, 300));
}
