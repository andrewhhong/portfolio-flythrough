/**
 * Fetch early, build late (nov29 #94). Each later place used to start downloading only when the previous
 * one had been built and compiled (World.tsx mounts one locale at a time), so the network sat idle through
 * every build / shader warm-up — and on Slow 4G the downloads, not the builds, are most of each hold.
 * Now, right after the loader hands over, every later place's data files (critical-manifest.json
 * `prefetch`, in flight order) download one place after another, into memory; the place's own code picks
 * them up when it mounts:
 *  - main thread: `fetch()` is wrapped, so a request for a prefetched path gets the stored (or still
 *    streaming) body instead of a second download — this covers the plain fetches and three's
 *    ImageBitmapLoader (it fetches too);
 *  - the geometry worker asks the page for /data files before fetching them itself (build/client.ts).
 * A path the app has already requested on its own is never prefetched (no double download). One place's
 * files at a time, so the prefetch never competes with the more urgent place's bytes; low priority hint.
 */
import type { Place } from "./loadProgress";

const store = new Map<string, Promise<Blob | null>>();
/** paths the app has asked for itself (directly or via the worker): the prefetch leaves them alone */
const claimed = new Set<string>();
const realFetch: typeof fetch | null = typeof fetch === "function" ? fetch.bind(globalThis) : null;

const pathOf = (u: string) => {
  try {
    const url = new URL(u, location.href);
    return url.origin === location.origin ? url.pathname : null;
  } catch {
    return null;
  }
};

/** The stored body for `path` (once: it is dropped from memory), or null when it wasn't prefetched. */
export function claimPrefetched(path: string): Promise<Blob | null> | null {
  claimed.add(path);
  const p = store.get(path);
  if (!p) return null;
  store.delete(path);
  return p;
}

if (realFetch && typeof window !== "undefined") {
  window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const req = input instanceof Request ? input : null;
    const method = (init?.method ?? req?.method ?? "GET").toUpperCase();
    const path = method === "GET" ? pathOf(req ? req.url : String(input)) : null;
    if (path?.startsWith("/data/")) {
      const p = claimPrefetched(path);
      if (p) return p.then((b) => (b ? new Response(b, { status: 200, headers: { "Content-Type": b.type || "application/octet-stream" } }) : realFetch(input, init)));
    }
    return realFetch(input, init);
  };
}

/**
 * The queue owns every later place's files from the moment it starts: a file is stored at once as a promise
 * that its turn comes, so a place that mounts early (the hometown's flight-west half mounts with the dive)
 * waits in line behind the more urgent files instead of splitting the bandwidth with them.
 */
const turns = new Map<string, (go: Promise<Blob | null>) => void>();
function enqueue(files: string[]): string[] {
  return files.filter((path) => {
    if (claimed.has(path) || store.has(path)) return false;
    store.set(path, new Promise<Promise<Blob | null>>((res) => turns.set(path, res)).then((go) => go));
    return true;
  });
}
/** Download the queued `files`; resolves when all have arrived. */
function fetchAll(files: string[]): Promise<unknown> {
  return Promise.all(
    files.map((path) => {
      const go = realFetch!(path, { priority: "low" } as RequestInit)
        .then((r) => (r.ok ? r.blob() : null))
        .catch(() => null);
      turns.get(path)?.(go);
      turns.delete(path);
      return go;
    }),
  );
}

let started = false, drained = false;
/** Start the queue (once): each place's files in order, the next place's only after the previous one's arrived. */
export function startPrefetch(places: [Place, string[]][]) {
  if (started || !realFetch) return;
  started = true;
  const queued = places.map(([, files]) => enqueue(files));
  void (async () => {
    for (const files of queued) await fetchAll(files);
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
