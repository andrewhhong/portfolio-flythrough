/**
 * The tour built hidden in the background (round 3: src/shell/tourPrefetch.ts prerenders it from About /
 * Projects). A prerendered page runs scripts, timers and WebGL, but no rendering steps until the click: no
 * animation frames (index.html paces the frame loop with a timer instead) and no ResizeObserver callbacks, so
 * the canvas would never learn its size and never draw. PrerenderResizeObserver (R3F's `resize.polyfill`)
 * also reports once by timer while prerendering; after activation it is the real ResizeObserver.
 */
export const isPrerendering = (): boolean => typeof document !== "undefined" && (document as Document & { prerendering?: boolean }).prerendering === true;

export class PrerenderResizeObserver implements ResizeObserver {
  private ro: ResizeObserver;
  constructor(private cb: ResizeObserverCallback) {
    this.ro = new ResizeObserver(cb);
  }
  observe(el: Element, opts?: ResizeObserverOptions): void {
    this.ro.observe(el, opts);
    if (isPrerendering()) setTimeout(() => this.cb([], this), 0);
  }
  unobserve(el: Element): void {
    this.ro.unobserve(el);
  }
  disconnect(): void {
    this.ro.disconnect();
  }
}

/**
 * Blob-URL workers (three's KTX2 transcoder: the Basis WASM + its message loop, built into a blob by KTX2Loader)
 * run INLINE while prerendering: the worker source is evaluated on the hidden page's own thread (it is its own
 * process, so the page in front never feels it) with a `self` that speaks the worker protocol. At activation each
 * inline worker hands over to a real Worker (its init messages replayed), so after the click no transcode runs on
 * the main thread. Module workers by URL (geometry, HDRI, globe land) are not patched: their callers take their
 * main-thread paths while prerendering (isPrerendering()).
 */
export function installPrerenderWorkers(): void {
  if (!isPrerendering() || typeof Worker === "undefined") return;
  const Real = Worker;
  class InlineWorker extends EventTarget {
    onmessage: ((e: MessageEvent) => void) | null = null;
    onerror: ((e: Event) => void) | null = null;
    private scope = Object.assign(new EventTarget(), { postMessage: (data: unknown) => this.emit(data), location });
    private ready: Promise<void>;
    private real: Worker | null = null;
    private inits: unknown[] = [];
    constructor(private url: string) {
      super();
      this.ready = fetch(url)
        .then((r) => r.text())
        .then((src) => void new Function("self", src)(this.scope))
        .catch((e: unknown) => {
          const ev = new ErrorEvent("error", { message: String(e) });
          this.onerror?.(ev);
          this.dispatchEvent(ev);
        });
      document.addEventListener("prerenderingchange", () => this.handOver(), { once: true });
    }
    private emit(data: unknown) {
      setTimeout(() => {
        const ev = new MessageEvent("message", { data });
        this.onmessage?.(ev);
        this.dispatchEvent(ev);
      }, 0);
    }
    private handOver() {
      this.real = new Real(this.url);
      this.real.onmessage = (e) => this.emit(e.data);
      for (const m of this.inits) this.real.postMessage(m);
    }
    postMessage(data: unknown, transfer?: Transferable[]): void {
      if (this.real) return this.real.postMessage(data, transfer ?? []);
      // keep the worker's setup (e.g. { type: "init", transcoderBinary }) for the real worker after the click
      if ((data as { type?: string } | null)?.type === "init") this.inits.push(structuredClone(data));
      void this.ready.then(() => setTimeout(() => this.scope.dispatchEvent(new MessageEvent("message", { data })), 0));
    }
    terminate(): void {
      this.real?.terminate();
    }
  }
  (window as unknown as { Worker: unknown }).Worker = function (url: string | URL, opts?: WorkerOptions) {
    const u = String(url);
    return u.startsWith("blob:") && isPrerendering() ? new InlineWorker(u) : new Real(url, opts);
  };
}
