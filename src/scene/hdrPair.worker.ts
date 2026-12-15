/** HDR-JPEG pair decode off the main thread (the decode itself: hdrPairDecode.ts). */
import { decodePair } from "./hdrPairDecode";

self.onmessage = async (e: MessageEvent<{ id: number; base: Blob; gain: Blob; gmax: number; shift: number }>) => {
  const { id, ...req } = e.data;
  try {
    const { data, W, H } = await decodePair(req);
    (self as unknown as Worker).postMessage({ id, ok: true, data, W, H }, [data.buffer]);
  } catch (err) {
    (self as unknown as Worker).postMessage({ id, ok: false, error: String(err) });
  }
};
