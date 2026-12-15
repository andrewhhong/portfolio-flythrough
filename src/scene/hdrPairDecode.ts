/**
 * Decodes an HDR-JPEG pair (scripts/assets/hdri-pack.py) — in hdrPair.worker.ts, or on the main thread of a tour
 * prerendered from About (no workers until activation, src/prerender.ts): base sRGB JPEG + half-res log2 gain
 * JPEG → linear RGBA half floats, ready for a HalfFloat DataTexture (equirect) → PMREM on the main thread.
 *   lin = base^2.2 * 2^(gain * gmax)
 * `shift` rotates the panorama about the vertical (fraction of a turn, column shift) so its sun sits on the
 * rig's authored key-light azimuth (envMaps.ts): the IBL's bright side and the sun's shadows then agree.
 */
export type PairReq = { base: Blob; gain: Blob; gmax: number; shift: number };

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** float → IEEE half (round to nearest, clamped to 65504; no NaN inputs here) */
function toHalf(v: number) {
  f32[0] = v;
  const x = u32[0];
  const e = ((x >>> 23) & 0xff) - 127 + 15;
  const m = x & 0x7fffff;
  if (e <= 0) return e < -10 ? 0 : (m | 0x800000) >> (14 - e);
  if (e >= 31) return 0x7bff;
  return (e << 10) | ((m + 0x1000) >> 13);
}

async function pixels(b: Blob, w?: number, h?: number) {
  const bmp = await createImageBitmap(b, { colorSpaceConversion: "none", premultiplyAlpha: "none" });
  const W = w ?? bmp.width, H = h ?? bmp.height;
  const c = new OffscreenCanvas(W, H);
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bmp, 0, 0, W, H); // the gain is upsampled bilinearly here, as the packer assumed
  bmp.close();
  return { data: ctx.getImageData(0, 0, W, H).data, W, H };
}

// sRGB-ish 2.2 decode table, and 2^(g/255 * gmax) per gain step
const POW = new Float32Array(256);
for (let i = 0; i < 256; i++) POW[i] = Math.pow(i / 255, 2.2);

export async function decodePair({ base, gain, gmax, shift }: PairReq): Promise<{ data: Uint16Array; W: number; H: number }> {
  const b = await pixels(base);
  const g = await pixels(gain, b.W, b.H);
  const { W, H } = b;
  const EXP = new Float32Array(256);
  for (let i = 0; i < 256; i++) EXP[i] = Math.pow(2, (i / 255) * gmax);
  const out = new Uint16Array(W * H * 4);
  const off = Math.round(((shift % 1) + 1) * W) % W;
  const one = toHalf(1);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const sx = (x + off) % W;
      // rows bottom-up: texture row 0 is v = 0 = straight down (three's HDRLoader sets flipY for the same reason)
      const i = (y * W + sx) * 4, o = ((H - 1 - y) * W + x) * 4;
      const s = EXP[g.data[i]];
      out[o] = toHalf(POW[b.data[i]] * s);
      out[o + 1] = toHalf(POW[b.data[i + 1]] * s);
      out[o + 2] = toHalf(POW[b.data[i + 2]] * s);
      out[o + 3] = one;
    }
  }
  return { data: out, W, H };
}
