/**
 * Geometry worker: fetches + parses locale data and builds every BufferGeometry
 * / placement list off the main thread. Results are packed (transfer.ts) so the
 * vertex buffers are transferred, not copied.
 */
import type { Direction } from "../../story/direction";
import type { Job } from "../../pack/builds";
import { pack } from "./transfer";

type Req = { id: number; job: Job; direction: Direction; search: string; land?: { rings: [number, number][][]; cell: number; y: number } };

// report this worker's downloads to the page's loading bar (loadProgress.ts): the main thread's
// PerformanceObserver can't see a worker's resource timeline
try {
  new PerformanceObserver((list) => {
    const res = (list.getEntries() as PerformanceResourceTiming[]).map((e) => [e.name, e.encodedBodySize || e.transferSize || 0] as const);
    if (res.length) (self as unknown as Worker).postMessage({ res });
  }).observe({ type: "resource", buffered: true });
} catch {
  /* no resource timing in workers here: the bar leans on the main thread's numbers */
}

// /data files the page may already have prefetched (src/prefetch.ts, nov29 #94): ask it first, and fetch
// here only when it has nothing (the page then won't prefetch that file either: no double download)
const realFetch = self.fetch.bind(self);
const asks = new Map<number, (b: Blob | null) => void>();
let nextAsk = 1;
self.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = input instanceof Request ? input.url : String(input);
  const path = new URL(url, self.location.href).pathname;
  if (path.startsWith("/data/") && (init?.method ?? "GET") === "GET" && !(input instanceof Request)) {
    const b = await new Promise<Blob | null>((res) => {
      const ask = nextAsk++;
      asks.set(ask, res);
      (self as unknown as Worker).postMessage({ pf: [ask, path] });
    });
    if (b) return new Response(b, { status: 200, headers: { "Content-Type": b.type || "application/octet-stream" } });
  }
  return realFetch(input, init);
};

self.onmessage = async (e: MessageEvent<Req | { pfr: [number, Blob | null] }>) => {
  if ("pfr" in e.data) {
    const [ask, blob] = e.data.pfr;
    asks.get(ask)?.(blob);
    asks.delete(ask);
    return;
  }
  const { id, job, direction, search } = e.data;
  try {
    // flag readers (?massing, ?dir) must see the PAGE's query, not the worker URL's
    (globalThis as { __PAGE_SEARCH__?: string }).__PAGE_SEARCH__ = search;
    const t0 = performance.now();
    // a one-off ground tessellation (client.ts landGeometryAsync, nov26e #80): main-thread landGeometry for
    // the corridor rivers / driveways cost 118–200 ms frames when the hometown mounted
    const result = e.data.land ? (await import("./land")).landGeometry(e.data.land.rings, e.data.land.cell, e.data.land.y) : await (await import("../../pack/builds")).runJob(job, direction);
    const transfer = new Set<ArrayBuffer>();
    const packed = pack(result, transfer);
    (self as unknown as Worker).postMessage({ id, ok: true, result: packed, ms: performance.now() - t0 }, [...transfer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String((err as Error)?.stack ?? err) });
  }
};
