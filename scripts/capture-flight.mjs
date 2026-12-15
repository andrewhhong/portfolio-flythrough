// Capture the full flight as a JPEG frame sequence (for the prerendered fallback).
// Usage: node scripts/capture-flight.mjs [--seconds 80] [--fps 24] [--w 1280] [--h 800] [--out .asset-cache/flight] [--limit N] [--query grain=0]
// Needs a running dev/preview server. Scroll progress is linear in time, so holds get the
// same share of the recording as they get of the scroll.
import { chromium } from "playwright-core";
import { mkdir, writeFile, rm } from "node:fs/promises";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const base = arg("url", "http://127.0.0.1:5173");
const seconds = +arg("seconds", 80), fps = +arg("fps", 24);
const w = +arg("w", 1280), h = +arg("h", 800);
const out = arg("out", ".asset-cache/flight");
const N = Math.min(+arg("limit", 1e9), Math.round(seconds * fps));
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
// --query: extra URL params; the fallback is captured with grain=0 (Dec 14): film grain is noise to the video
// encoder (a third of the bitrate) and doesn't survive 960x600 anyway
await page.goto(`${base}/?capture&p=0${arg("query", "") ? `&${arg("query", "")}` : ""}`);
await page.waitForFunction(() => window.__ready?.() && window.__captureFrame, null, { timeout: 60000 });
// warm every locale's shaders/textures by touching the whole path once
for (const p of [0, 0.25, 0.5, 0.75, 1]) await page.evaluate((p) => window.__captureFrame(p, 0, 0.5), p);
await page.waitForTimeout(1500);

// beat timings (scroll p of each hold midpoint) so stills can be cut from the recording
const story = await page.evaluate(() => window.__story);
await writeFile(`${out}/story.json`, JSON.stringify({ seconds, fps, beats: story.beats }));

const t0 = Date.now();
const total = Math.round(seconds * fps);
for (let f = 0; f < N; f++) {
  const p = f / (total - 1);
  const data = await page.evaluate(([p, t]) => window.__captureFrame(p, t, 0.92), [p, f / fps]);
  await writeFile(`${out}/${String(f).padStart(5, "0")}.jpg`, Buffer.from(data.split(",")[1], "base64"));
  if (f % 120 === 0) console.log(`frame ${f}/${N}  ${((Date.now() - t0) / 1000).toFixed(0)}s`);
}
await browser.close();
console.log(`done: ${N} frames in ${((Date.now() - t0) / 1000).toFixed(0)}s → ${out}`);
if (errors.length) {
  console.error(errors.join("\n"));
  process.exitCode = 1;
}
