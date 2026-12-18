/**
 * Round 10 (workstream M, "needs to scroll SMOOTH" on the client's iPhone): the phone scrub of the prerendered flight
 * without <video> seeks. iOS Safari serializes `currentTime` seeks and each one costs a round trip through the media
 * pipeline, so the picture followed the finger in steps. Here the H.264 samples (public/fallback/frames/, cut out of
 * an MP4 by scripts/build-fallback-frames.mjs, no re-encode) are decoded with WebCodecs (Safari 16.4+, Chrome 94+)
 * into a small cache of decoded frames, decoded AHEAD of the scroll in its direction, and drawn to a canvas every
 * display frame. Between two recorded frames the canvas cross-fades (`frac`), so even a slow drag changes the picture
 * at the display's rate instead of stepping at the recording's.
 *
 * Data streams in small segment files (a few hundred kB each, each starting on a keyframe): the reader's segment
 * first, then a window ahead in the scroll's direction, never the whole flight up front.
 *
 * Anything unexpected (no WebCodecs, unsupported config, a decoder that keeps dying, segments that won't load) calls
 * `onFatal` and src/ui/FallbackFlight.tsx falls back to the <video> scrub (and from there, the GIF).
 */

export interface FrameIndex {
  codec: string;
  width: number;
  height: number;
  fps: number;
  frames: number;
  gop: number;
  description: string;
  segments: { file: string; first: number; sizes: number[] }[];
}

type Seg = { state: "none" | "loading" | "ready" | "failed"; data?: Uint8Array; offs?: number[]; tries: number; retryAt: number };

/** Recording seconds to keep fetched around the reader (the scroll's direction gets the long side; ~2.5 MB ahead). */
const AHEAD_S = 12, BEHIND_S = 4, CONCURRENCY = 2;
/** frames decoded ahead of the shown pair in the scroll's direction: at least this many, more for a fast scroll */
const LOOKAHEAD = 3;

export class DecodedFlight {
  readonly ready: Promise<boolean>;
  index!: FrameIndex;
  /** stats for scripts/qa/fallback-scrub-perf.mjs: decode latency (feed → output) per frame, ms */
  lat: number[] = [];
  drawn = 0;
  /** the frame position (float, recording frames) currently on the canvas */
  shownF = NaN;
  targetF = 0;

  private ctx: CanvasRenderingContext2D;
  private decoder: VideoDecoder | null = null;
  private segs: Seg[] = [];
  private cache = new Map<number, HTMLCanvasElement | OffscreenCanvas>();
  private pool: (HTMLCanvasElement | OffscreenCanvas)[] = [];
  private cap = 0;
  /** frame index → feed time, for frames fed to the decoder and not out yet */
  private inflight = new Map<number, number>();
  /** next frame the decoder can take without a keyframe (-1: it needs a keyframe) */
  private next = -1;
  private dir = 1;
  /** smoothed |target step| per update, in frames */
  private speed = 0;
  private lastTarget = 0;
  private drawnKey = "";
  private errors: number[] = [];
  private stalledSince = 0;
  private lastFeed = 0;
  private lastOut = 0;
  private dead = false;
  private desc!: Uint8Array;

  constructor(
    private canvas: HTMLCanvasElement,
    private base: string,
    private onFatal: (why: string) => void,
    private log: (msg: string) => void = () => {},
  ) {
    this.ctx = canvas.getContext("2d", { alpha: false, desynchronized: false })!;
    this.ready = this.init().catch((e) => {
      this.fail(`init: ${e}`);
      return false;
    });
  }

  private async init(): Promise<boolean> {
    if (typeof VideoDecoder === "undefined" || typeof EncodedVideoChunk === "undefined") throw new Error("no WebCodecs");
    const r = await fetch(`${this.base}index.json`, { credentials: "same-origin" });
    if (!r.ok) throw new Error(`index ${r.status}`);
    this.index = (await r.json()) as FrameIndex;
    const ix = this.index;
    this.desc = Uint8Array.from(atob(ix.description), (c) => c.charCodeAt(0));
    const sup = await VideoDecoder.isConfigSupported(this.config());
    if (!sup.supported) throw new Error(`unsupported ${ix.codec}`);
    this.canvas.width = ix.width;
    this.canvas.height = ix.height;
    // two GOPs (a backward step into the previous GOP decodes all of it) + the pair being shown + lookahead slack.
    // Each slot is a 960x600 RGBA canvas (2.3 MB): 30 slots ≈ 70 MB at GOP 12.
    this.cap = 2 * ix.gop + 6;
    this.segs = ix.segments.map(() => ({ state: "none", tries: 0, retryAt: 0 }));
    this.makeDecoder();
    return !this.dead;
  }

  private config(): VideoDecoderConfig {
    const ix = this.index;
    return { codec: ix.codec, codedWidth: ix.width, codedHeight: ix.height, description: this.desc, optimizeForLatency: true };
  }

  private makeDecoder() {
    try {
      this.decoder?.close();
    } catch {
      /* already closed */
    }
    this.inflight.clear();
    this.next = -1;
    const d = new VideoDecoder({
      output: (f) => this.onFrame(f),
      error: (e) => {
        if (d !== this.decoder) return;
        this.log(`decoder error: ${e?.message ?? e}`);
        this.decoderDied();
      },
    });
    d.configure(this.config());
    this.decoder = d;
  }

  /** A dead / errored decoder (iOS releases it in the background; bugs.md #65 / #66): rebuild it. Only failures
   *  while the page is visible count against the budget (more than 3 a minute → the <video> path); one that died in the
   *  background is rebuilt by the next update() once the page is back. */
  private decoderDied() {
    if (document.visibilityState === "hidden") {
      try {
        this.decoder?.close();
      } catch {
        /* closed */
      }
      this.decoder = null;
      return;
    }
    const now = performance.now();
    this.errors = this.errors.filter((t) => now - t < 60000);
    this.errors.push(now);
    if (this.errors.length > 3) return this.fail("decoder keeps failing");
    this.makeDecoder();
  }

  private fail(why: string) {
    if (this.dead) return;
    this.dead = true;
    this.log(`giving up on the decoder: ${why}`);
    this.destroy();
    this.onFatal(why);
  }

  private onFrame(f: VideoFrame) {
    const i = Math.round(f.timestamp / 1000);
    this.lastOut = performance.now();
    const at = this.inflight.get(i);
    this.inflight.delete(i);
    if (at != null && this.lat.length < 5000) this.lat.push(performance.now() - at);
    if (this.dead || this.cache.has(i)) return f.close();
    let c = this.pool.pop();
    if (!c) c = typeof OffscreenCanvas !== "undefined" ? new OffscreenCanvas(this.index.width, this.index.height) : Object.assign(document.createElement("canvas"), { width: this.index.width, height: this.index.height });
    (c.getContext("2d") as CanvasRenderingContext2D).drawImage(f, 0, 0);
    f.close();
    this.cache.set(i, c);
    this.evict();
  }

  /** keep the frames nearest the target (and on its leading side) */
  private evict() {
    if (this.cache.size <= this.cap) return;
    const t = this.lastTarget, d = this.dir;
    const score = (i: number) => Math.abs(i - t) + (Math.sign(i - t) === -d ? 2 : 0);
    const keys = [...this.cache.keys()].sort((a, b) => score(b) - score(a));
    for (const k of keys.slice(0, this.cache.size - this.cap)) {
      this.pool.push(this.cache.get(k)!);
      this.cache.delete(k);
    }
  }

  // ---- data --------------------------------------------------------------------------------------
  private segOf(i: number) {
    const s = this.index.segments;
    const per = s[0].sizes.length;
    return Math.min(s.length - 1, Math.floor(i / per));
  }

  private pump(cur: number) {
    const now = performance.now();
    let loading = this.segs.filter((s) => s.state === "loading").length;
    const per = this.index.segments[0].sizes.length / this.index.fps;
    const ahead = Math.ceil(AHEAD_S / per), behind = Math.ceil(BEHIND_S / per);
    const order = [cur];
    for (let k = 1; k <= ahead; k++) {
      order.push(cur + k * this.dir);
      if (k <= behind) order.push(cur - k * this.dir);
    }
    for (const n of order) {
      if (loading >= (this.drawn ? CONCURRENCY : 1)) break; // the first frame's segment gets the whole link
      const s = this.segs[n];
      if (!s || s.state === "ready" || s.state === "loading" || (s.state === "failed" && now < s.retryAt)) continue;
      loading++;
      this.load(n);
    }
  }

  private async load(n: number) {
    const s = this.segs[n], meta = this.index.segments[n];
    s.state = "loading";
    try {
      const r = await fetch(this.base + meta.file, { credentials: "same-origin" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      s.data = new Uint8Array(await r.arrayBuffer());
      let o = 0;
      s.offs = meta.sizes.map((z) => ((o += z), o - z));
      if (o !== s.data.length) throw new Error(`segment ${n}: ${s.data.length} bytes, expected ${o}`);
      s.state = "ready";
    } catch (e) {
      s.state = "failed";
      s.tries++;
      s.retryAt = performance.now() + Math.min(8000, 500 * 2 ** s.tries);
      this.log(`segment ${meta.file} failed (${e})`);
      if (s.tries >= 6 && !this.segs.some((x) => x.state === "ready")) this.fail("segments won't load");
    }
  }

  private chunk(i: number): EncodedVideoChunk | null {
    const n = this.segOf(i), s = this.segs[n];
    if (s.state !== "ready") return null;
    const k = i - this.index.segments[n].first;
    const size = this.index.segments[n].sizes[k], off = s.offs![k];
    return new EncodedVideoChunk({ type: i % this.index.gop === 0 ? "key" : "delta", timestamp: i * 1000, data: s.data!.subarray(off, off + size) });
  }

  // ---- per display frame ----------------------------------------------------------------------------
  /** Show recording position `f` (float, in frames). Call once per animation frame. */
  update(f: number) {
    if (this.dead || !this.index) return;
    if (!this.decoder || this.decoder.state === "closed") this.makeDecoder(); // released in the background
    const ix = this.index;
    f = Math.max(0, Math.min(ix.frames - 1, f));
    const step = f - this.lastTarget;
    if (Math.abs(step) > 0.02) this.dir = step > 0 ? 1 : -1;
    this.speed = this.speed * 0.7 + Math.min(Math.abs(step), this.index.gop) * 0.3;
    this.lastTarget = this.targetF = f;
    const n = Math.floor(f), frac = f - n;
    this.pump(this.segOf(n));
    if (!this.decoder) return;
    // a decoder that holds frames back until more input arrives (no output for a while, nothing queued): flush it.
    // After a flush the stream restarts at a keyframe.
    const now0 = performance.now();
    if (this.inflight.size && this.decoder.decodeQueueSize === 0 && now0 - Math.max(this.lastFeed, this.lastOut) > 120) {
      this.lastFeed = now0;
      this.next = -1;
      this.decoder.flush().catch(() => {});
    }
    this.schedule(n);
    this.draw(n, frac);
    // watchdog: data is here, nothing in flight and still nothing to show for 4 s → rebuild the decoder
    const ok = this.cache.has(n);
    const now = performance.now();
    if (ok || this.segs[this.segOf(n)].state !== "ready") this.stalledSince = 0;
    else if (!this.stalledSince) this.stalledSince = now;
    else if (now - this.stalledSince > 4000) {
      this.stalledSince = 0;
      this.log("no frame for 4 s: rebuilding the decoder");
      this.decoderDied();
    }
  }

  private schedule(n: number) {
    const d = this.decoder!, ix = this.index, G = ix.gop;
    if (this.inflight.size > G || d.decodeQueueSize > 2) return; // still busy: the latest target wins next frame
    // the pair being shown, then LOOKAHEAD frames ahead in the scroll's direction
    const want = [n, n + 1];
    const ahead = Math.min(G, Math.max(LOOKAHEAD, Math.ceil(this.speed * 3)));
    for (let k = 1; k <= ahead; k++) want.push(this.dir > 0 ? n + 1 + k : n - k);
    const missing = want.filter((i) => i >= 0 && i < ix.frames && !this.cache.has(i) && !this.inflight.has(i));
    if (!missing.length) {
      // moving backward near the start of a GOP: decode the previous GOP before the reader gets there
      const k = n - (n % G);
      if (this.dir < 0 && n - k < 3 && k - G >= 0 && !this.cache.has(k - 1) && !this.inflight.has(k - 1)) this.decodeRange(k - G, k - 1);
      return;
    }
    const lo = Math.min(...missing), hi = Math.max(...missing);
    // backward: from the keyframe, so the whole stretch below the reader is cached and stepping back is free
    this.decodeRange(this.dir > 0 ? lo : lo - (lo % G), hi);
  }

  /** feed frames a..b (inclusive): continue the decoder's stream when it is already inside a's GOP, else restart at
   *  a's keyframe (P-frames need their GOP from the keyframe on; frames decoded only as references are cached too) */
  private decodeRange(a: number, b: number) {
    const G = this.index.gop, d = this.decoder!;
    const key = a - (a % G);
    const from = this.next >= key && this.next <= a ? this.next : key;
    for (let i = from; i <= b; i++) {
      const c = this.chunk(i);
      if (!c) return; // its segment isn't here yet: the stream stays valid, we continue from here later
      this.inflight.set(i, performance.now());
      this.lastFeed = performance.now();
      try {
        d.decode(c);
      } catch (e) {
        this.log(`decode threw: ${e}`);
        return this.decoderDied();
      }
      this.next = i + 1;
    }
  }

  private draw(n: number, frac: number) {
    let a = this.cache.get(n);
    if (!a) {
      // the target isn't decoded yet (a fast scroll): show the nearest frame we have, if it moves the picture the
      // right way; else keep the last picture (never blank, never a step back)
      let best = -1;
      for (const i of this.cache.keys()) if (best < 0 || Math.abs(i - n) < Math.abs(best - n)) best = i;
      if (best < 0 || (Number.isFinite(this.shownF) && (best - this.shownF) * this.dir <= 0)) return;
      ((n = best), (frac = 0), (a = this.cache.get(best)!));
    }
    // between two recorded frames: cross-fade (the picture changes every display frame, even on a slow drag)
    const b = frac > 0.02 ? this.cache.get(n + 1) : undefined;
    const q = b ? Math.round(frac * 32) / 32 : 0;
    const key = `${n}:${q}`;
    if (key === this.drawnKey) return;
    this.drawnKey = key;
    const ctx = this.ctx;
    ctx.globalAlpha = 1;
    ctx.drawImage(a as CanvasImageSource, 0, 0);
    if (b && q > 0) {
      ctx.globalAlpha = q;
      ctx.drawImage(b as CanvasImageSource, 0, 0);
      ctx.globalAlpha = 1;
    }
    this.shownF = n + q;
    this.drawn++;
  }

  /** QA (scripts/qa/fallback-resume.mjs): what iOS does to a backgrounded page's decoder */
  killDecoderForTest() {
    this.decoder?.close();
  }

  /** after the page was hidden / restored (iOS may have released the decoder): rebuild if it's gone */
  resume() {
    if (this.dead) return;
    if (!this.decoder || this.decoder.state === "closed") this.makeDecoder();
    this.drawnKey = "";
  }

  /** diagnostics (?debug / QA) */
  state() {
    const n = Math.floor(this.targetF);
    return { n, cached: this.cache.has(n), seg: this.segs[this.segOf(n)]?.state, inflight: this.inflight.size, next: this.next, q: this.decoder?.decodeQueueSize, loaded: this.segs.filter((s) => s.state === "ready").length, cacheSize: this.cache.size };
  }

  get failed() {
    return this.dead;
  }

  destroy() {
    try {
      this.decoder?.close();
    } catch {
      /* closed */
    }
    this.decoder = null;
    this.cache.clear();
    this.pool = [];
    this.inflight.clear();
  }
}
