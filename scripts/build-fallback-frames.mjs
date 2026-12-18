// Round 10 (workstream M): split the fallback flight's H.264 samples into small segment files for the phone scrub's
// WebCodecs path (src/ui/fallbackDecoder.ts). No re-encode: the samples are copied byte for byte out of
// public/fallback/flight.mp4 (AVCC, no B-frames, a keyframe every G frames), so the phone sees exactly the frames
// the <video> fallback shows.
//   node scripts/build-fallback-frames.mjs [in=public/fallback/flight.mp4] [out=public/fallback/frames] [--seg-frames=72]
// Output: <out>/index.json  { codec, width, height, fps, frames, gop, description (avcC, base64),
//                             segments: [{ file, first, sizes: [bytes per frame] }] }
//         <out>/s000.bin ... (concatenated samples; a segment always starts on a keyframe)
import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const pos = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [inp = "public/fallback/flight.mp4", out = "public/fallback/frames"] = pos;
const segFrames = +(process.argv.find((a) => a.startsWith("--seg-frames="))?.split("=")[1] ?? 72);
const buf = readFileSync(inp);

function* boxes(b, start, end) {
  for (let o = start; o + 8 <= end; ) {
    let size = b.readUInt32BE(o);
    const type = b.toString("latin1", o + 4, o + 8);
    let hdr = 8;
    if (size === 1) ((size = Number(b.readBigUInt64BE(o + 8))), (hdr = 16));
    else if (size === 0) size = end - o;
    yield { type, start: o, body: o + hdr, end: o + size };
    o += size;
  }
}
const find = (b, s, e, path) => {
  let cur = { body: s, end: e };
  for (const t of path) {
    cur = [...boxes(b, cur.body, cur.end)].find((x) => x.type === t);
    if (!cur) return null;
  }
  return cur;
};

const moov = find(buf, 0, buf.length, ["moov"]);
const traks = [...boxes(buf, moov.body, moov.end)].filter((x) => x.type === "trak");
const vtrak = traks.find((t) => {
  const h = find(buf, t.body, t.end, ["mdia", "hdlr"]);
  return h && buf.toString("latin1", h.body + 8, h.body + 12) === "vide";
});
const mdhd = find(buf, vtrak.body, vtrak.end, ["mdia", "mdhd"]);
const v1 = buf[mdhd.body] === 1;
const timescale = buf.readUInt32BE(mdhd.body + (v1 ? 20 : 12));
const stbl = find(buf, vtrak.body, vtrak.end, ["mdia", "minf", "stbl"]);
const sub = (t) => find(buf, stbl.body, stbl.end, [t]);
if (sub("ctts")) throw new Error("B-frames (ctts) are not supported: encode with -bf 0");
// stsd → avc1 → avcC
const stsd = sub("stsd");
const entry = [...boxes(buf, stsd.body + 8, stsd.end)][0]; // after the full-box header + entry_count
if (!/^avc[13]$/.test(entry.type)) throw new Error(`not H.264: ${entry.type}`);
const width = buf.readUInt16BE(entry.body + 24), height = buf.readUInt16BE(entry.body + 26);
const avcC = [...boxes(buf, entry.body + 78, entry.end)].find((x) => x.type === "avcC");
const description = buf.subarray(avcC.body, avcC.end);
const codec = `avc1.${[1, 2, 3].map((i) => description[i].toString(16).padStart(2, "0")).join("")}`;
// sample sizes
const stsz = sub("stsz");
const fixed = buf.readUInt32BE(stsz.body + 4), count = buf.readUInt32BE(stsz.body + 8);
const sizes = Array.from({ length: count }, (_, i) => (fixed ? fixed : buf.readUInt32BE(stsz.body + 12 + 4 * i)));
// chunk offsets
const stco = sub("stco"), co64 = sub("co64");
const chunkOffsets = stco
  ? Array.from({ length: buf.readUInt32BE(stco.body + 4) }, (_, i) => buf.readUInt32BE(stco.body + 8 + 4 * i))
  : Array.from({ length: buf.readUInt32BE(co64.body + 4) }, (_, i) => Number(buf.readBigUInt64BE(co64.body + 8 + 8 * i)));
// sample → chunk
const stsc = sub("stsc");
const runs = Array.from({ length: buf.readUInt32BE(stsc.body + 4) }, (_, i) => ({ first: buf.readUInt32BE(stsc.body + 8 + 12 * i), per: buf.readUInt32BE(stsc.body + 12 + 12 * i) }));
const offsets = [];
for (let c = 0, s = 0; c < chunkOffsets.length; c++) {
  const run = runs.filter((r) => r.first <= c + 1).at(-1);
  let o = chunkOffsets[c];
  for (let k = 0; k < run.per && s < count; k++, s++) ((offsets[s] = o), (o += sizes[s]));
}
// keyframes
const stss = sub("stss");
const keys = stss ? Array.from({ length: buf.readUInt32BE(stss.body + 4) }, (_, i) => buf.readUInt32BE(stss.body + 8 + 4 * i) - 1) : sizes.map((_, i) => i);
const gop = keys[1] - keys[0];
keys.forEach((k, i) => { if (k !== i * gop) throw new Error(`irregular keyframes at ${k}: encode with a fixed GOP (-g G -keyint_min G -sc_threshold 0)`); });
if (segFrames % gop) throw new Error(`--seg-frames must be a multiple of the GOP (${gop})`);
// frame rate (stts: one run of equal durations expected)
const stts = sub("stts");
const delta = buf.readUInt32BE(stts.body + 12);
const fps = Math.round((timescale / delta) * 1000) / 1000;

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const segments = [];
for (let first = 0; first < count; first += segFrames) {
  const n = Math.min(segFrames, count - first);
  const file = `s${String(segments.length).padStart(3, "0")}.bin`;
  writeFileSync(join(out, file), Buffer.concat(Array.from({ length: n }, (_, k) => buf.subarray(offsets[first + k], offsets[first + k] + sizes[first + k]))));
  segments.push({ file, first, sizes: sizes.slice(first, first + n) });
}
const index = { codec, width, height, fps, frames: count, gop, description: description.toString("base64"), segments };
writeFileSync(join(out, "index.json"), JSON.stringify(index));
const total = sizes.reduce((a, b) => a + b, 0);
console.log(`${inp}: ${codec} ${width}x${height} @${fps} fps, ${count} frames, GOP ${gop} → ${segments.length} segments of ${segFrames} frames (${(total / 1e6).toFixed(2)} MB, largest ${(Math.max(...segments.map((s) => s.sizes.reduce((a, b) => a + b, 0))) / 1e3).toFixed(0)} kB) in ${out}`);
