// Round 10 (workstream M): the decoded-canvas phone scrub, against a fake WebCodecs decoder that enforces H.264 stream
// rules (a delta frame must continue the stream it follows; after configure / flush the next chunk must be a key).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DecodedFlight, type FrameIndex } from "./fallbackDecoder";

const G = 12, FRAMES = 480, PER = 96;
const index: FrameIndex = {
  codec: "avc1.640028",
  width: 960,
  height: 600,
  fps: 48,
  frames: FRAMES,
  gop: G,
  description: btoa("desc"),
  segments: Array.from({ length: FRAMES / PER }, (_, s) => ({ file: `s${s}.bin`, first: s * PER, sizes: Array(PER).fill(10) })),
};

type Chunk = { type: string; timestamp: number; data: Uint8Array };
let violations: string[] = [];
let decoded: number[] = [];
let decoders: FakeDecoder[] = [];
let failDecodes = false;
class FakeDecoder {
  state = "unconfigured";
  decodeQueueSize = 0;
  private last = -1; // -1: needs a key
  constructor(private init: { output: (f: unknown) => void; error: (e: unknown) => void }) {
    decoders.push(this);
  }
  static async isConfigSupported() {
    return { supported: true };
  }
  configure() {
    this.state = "configured";
    this.last = -1;
  }
  decode(c: Chunk) {
    if (this.state !== "configured") throw new Error("decode on a closed decoder");
    const i = c.timestamp / 1000;
    if (failDecodes) return void queueMicrotask(() => this.init.error(new Error("boom")));
    if (c.type === "key") {
      if (i % G) violations.push(`frame ${i} marked key`);
    } else if (this.last < 0 || i !== this.last + 1) violations.push(`delta ${i} after ${this.last}`);
    if (c.data.length !== 10) violations.push(`frame ${i}: ${c.data.length} bytes`);
    this.last = i;
    decoded.push(i);
    queueMicrotask(() => this.state !== "closed" && this.init.output({ timestamp: c.timestamp, close() {} }));
  }
  async flush() {
    this.last = -1;
  }
  close() {
    this.state = "closed";
  }
}
class FakeCanvas {
  width = 0;
  height = 0;
  draws: number[] = [];
  getContext() {
    return { globalAlpha: 1, drawImage: () => {} };
  }
}

const G_ = globalThis as unknown as Record<string, unknown>;
const saved: Record<string, unknown> = {};
beforeEach(() => {
  violations = [];
  decoded = [];
  decoders = [];
  failDecodes = false;
  for (const k of ["VideoDecoder", "EncodedVideoChunk", "OffscreenCanvas", "fetch", "document"]) saved[k] = G_[k];
  G_.VideoDecoder = FakeDecoder;
  G_.EncodedVideoChunk = class {
    constructor(o: Chunk) {
      Object.assign(this, o);
    }
  };
  G_.OffscreenCanvas = FakeCanvas;
  G_.document = { visibilityState: "visible" };
  G_.fetch = async (url: string) => {
    if (url.endsWith("index.json")) return { ok: true, json: async () => index };
    return { ok: true, arrayBuffer: async () => new ArrayBuffer(PER * 10) };
  };
});
afterEach(() => {
  for (const k of Object.keys(saved)) G_[k] = saved[k];
});

const settle = async () => {
  for (let k = 0; k < 3; k++) await new Promise((r) => setImmediate(r));
};
async function make() {
  const canvas = new FakeCanvas() as unknown as HTMLCanvasElement;
  let fatal = "";
  const d = new DecodedFlight(canvas, "/fallback/frames/", (why) => (fatal = why));
  expect(await d.ready).toBe(true);
  return { d, fatal: () => fatal };
}
/** drive the scrub through positions, a few "display frames" each, and check it lands on the last */
async function drive(d: DecodedFlight, path: number[]) {
  for (const f of path) {
    for (let k = 0; k < 4; k++) {
      d.update(f);
      await settle();
    }
  }
}

describe("DecodedFlight", () => {
  it("follows a forward scroll, cross-fading between recorded frames", async () => {
    const { d } = await make();
    const path = Array.from({ length: 120 }, (_, k) => 10 + k * 0.4);
    await drive(d, path);
    expect(d.shownF).toBeCloseTo(path.at(-1)!, 1);
    expect(violations).toEqual([]);
  });

  it("scrubs backward and across GOP / segment boundaries without breaking the stream", async () => {
    const { d } = await make();
    await drive(d, [300]);
    const back = Array.from({ length: 80 }, (_, k) => 300 - k * 0.7);
    await drive(d, back);
    expect(Math.abs(d.shownF - back.at(-1)!)).toBeLessThan(0.05);
    // random jumps, both ways
    let x = 17;
    for (let k = 0; k < 40; k++) {
      x = (x * 7919 + 13) % (FRAMES - 1);
      await drive(d, [x + 0.25]);
      expect(Math.floor(d.shownF)).toBe(Math.floor(x + 0.25));
    }
    expect(violations).toEqual([]);
    expect(d.state().cacheSize).toBeLessThanOrEqual(2 * G + 6);
  });

  it("decodes no more than a GOP and the lookahead to land a jump", async () => {
    const { d } = await make();
    await drive(d, [50]);
    decoded = [];
    await drive(d, [400.5]);
    expect(decoded.length).toBeLessThanOrEqual(2 * G);
    expect(Math.floor(d.shownF)).toBe(400);
  });

  it("rebuilds a decoder the system released, and gives up on one that keeps failing", async () => {
    const { d, fatal } = await make();
    await drive(d, [100]);
    d.killDecoderForTest();
    await drive(d, [140.5]);
    expect(Math.floor(d.shownF)).toBe(140);
    expect(fatal()).toBe("");
    failDecodes = true;
    await drive(d, [200, 260, 320, 380, 420]);
    expect(fatal()).toMatch(/keeps failing/);
    expect(d.failed).toBe(true);
  });

  it("reports no WebCodecs as fatal (the <video> scrub takes over)", async () => {
    G_.VideoDecoder = undefined;
    let fatal = "";
    const d = new DecodedFlight(new FakeCanvas() as unknown as HTMLCanvasElement, "/x/", (w) => (fatal = w));
    expect(await d.ready).toBe(false);
    expect(fatal).toMatch(/WebCodecs/);
  });
});
