// First-load trace (round nov26a): log in through the gate, then record every response (bytes on the
// wire, timing), the first 3D frame, when scroll becomes usable, and when the full scene is loaded.
//   node scripts/qa/loadtrace.mjs <base-url> <password-env-var-name> [profile=desktop|fast4g|slow4g|fast3g|mobile] [out.json]
// The password comes from the named env var (never an argument), so it isn't echoed in logs.
// Profiles: desktop = no throttle; fast4g = 9 Mbps / 60 ms RTT (desktop 3D); slow4g = 1.6 Mbps / 150 ms
// (Lighthouse mobile); fast3g = 1.5 Mbps / 562 ms (DevTools "Fast 3G"); mobile = Pixel 7 + slow4g + 4x CPU
// (the fallback video path).
// Marks read from the page: performance marks "loader-shown", "first-frame", "critical-ready" when the app
// sets them; otherwise the first non-empty canvas frame and window.__ready() (whole-scene ready) are used.
import { chromium, devices } from "playwright-core";
import { writeFileSync } from "node:fs";
import { startThrottleProxy } from "./throttle-proxy.mjs";

const [base, pwVar, profile = "desktop", out] = process.argv.slice(2);
const pw = process.env[pwVar ?? ""];
if (!base || !pw) throw new Error("usage: loadtrace.mjs <base-url> <password-env-var> [profile] [out.json]");
const NET = { desktop: null, fast4g: { kbps: 9000, rttMs: 60 }, slow4g: { kbps: 1600, rttMs: 150 }, fast3g: { kbps: 1440, rttMs: 562 }, mobile: { kbps: 1600, rttMs: 150 } }[profile];
const proxy = NET ? await startThrottleProxy(NET) : null;
const args = ["--use-angle=metal", "--disk-cache-size=1"];
if (proxy) args.push(`--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>");
const b = await chromium.launch({ channel: "chrome", args });
const ctx = await b.newContext(profile === "mobile" ? { ...devices["Pixel 7"] } : { viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();
// log in through the gate
await page.goto(base + "/");
await page.fill("input[type=password]", pw);
await Promise.all([page.waitForNavigation(), page.press("input[type=password]", "Enter")]);
await page.goto("about:blank");
const cdp = await ctx.newCDPSession(page);
await cdp.send("Network.enable");
await cdp.send("Network.clearBrowserCache");
// WARM=1 (round nov26e #79): a first visit primes the HTTP cache + the service worker's Cache Storage, then
// the measured run is the REPEAT visit (same profile, caches kept)
if (process.env.WARM) {
  await page.goto(base + "/");
  await page.waitForFunction(() => performance.getEntriesByName("critical-ready").length > 0 || document.querySelector(".fallback-flight video"), null, { timeout: 240000 });
  await page.waitForTimeout(20000); // let the rest of the flight stream in and the worker cache it
  await page.goto("about:blank");
} else await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
if (profile === "mobile") await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
// every request incl. Web Worker fetches (context-level events)
const list = [];
let wallStart = 0;
ctx.on("requestfinished", async (r) => {
  try {
    const s = await r.sizes();
    const resp = await r.response();
    const h = resp ? await resp.allHeaders() : {};
    list.push({ url: r.url(), bytes: s.responseBodySize + s.responseHeadersSize, enc: h["content-encoding"] ?? "", end: Date.now() - wallStart });
  } catch { /* closed */ }
});
const wall0 = Date.now();
wallStart = wall0;
await page.goto(base + "/", { waitUntil: "commit" });
const ms = () => Date.now() - wall0;
const marks = {};
const isFallback = profile === "mobile";
const deadline = isFallback ? 90000 : 240000;
while (ms() < deadline) {
  const s = await page.evaluate((fb) => {
    const m = Object.fromEntries(performance.getEntriesByType("mark").map((x) => [x.name, Math.round(x.startTime)]));
    for (const e of performance.getEntriesByType("paint")) m[e.name] = Math.round(e.startTime);
    if (fb) {
      const v = document.querySelector("video"), img = document.querySelector(".fallback img, img.fallback-gif");
      return { m, posterShown: !!(v && (v.poster || v.readyState >= 2)), canplay: !!(v && v.readyState >= 3), gif: !!img, ready: !!(v && v.readyState >= 3) };
    }
    const c = document.querySelector("canvas");
    let drawn = false;
    if (c && c.width > 0) {
      try {
        const gl = c.getContext("webgl2", { preserveDrawingBuffer: true });
        drawn = !!gl && (window.__frames ?? 0) > 0;
      } catch { /* */ }
    }
    return { m, canvas: !!c, drawn: drawn || (window.__frames ?? 0) > 0, ready: !!window.__ready?.(), loader: !!document.querySelector(".loader") };
  }, isFallback);
  Object.assign(marks, s.m);
  const t = ms();
  if (!isFallback) {
    if (s.canvas && marks.canvas == null) marks.canvas = t;
    if (s.loader && marks.loaderSeen == null) marks.loaderSeen = t;
    if (s.drawn && marks.firstFrameSeen == null) marks.firstFrameSeen = t;
    // builds without the frame counter: a rendered scene makes a much bigger JPEG than a blank page
    if (s.canvas && marks.firstFrameSeen == null && (marks._shotN = (marks._shotN ?? 0) + 1) % 4 === 0) {
      const jpg = await page.screenshot({ type: "jpeg", quality: 30 });
      if (jpg.length > 40000) marks.firstFrameSeen = ms();
    }
  } else {
    if (s.posterShown && marks.poster == null) marks.poster = t;
    if (s.canplay && marks.canplay == null) marks.canplay = t;
  }
  if (s.ready && marks.ready == null) marks.ready = t;
  // stop once the scene is usable: the loader's hand-off mark on builds that have it, else __ready
  if (marks["critical-ready"] != null || (marks.ready != null && (isFallback || !marks["loader-shown"]))) break;
  await page.waitForTimeout(100);
}
// let the idle prefetch run a while (the rest of the flight), then total it
await page.waitForTimeout(isFallback ? 4000 : 15000);
const cat = (u) => {
  const p = new URL(u).pathname;
  if (/\.(js|mjs)$/.test(p)) return "js";
  if (/\.wasm$/.test(p)) return "wasm";
  if (/\.css$/.test(p)) return "css";
  if (/\/hdri\//.test(p)) return "hdri";
  if (/\/tex\/|\.ktx2$/.test(p)) return "textures";
  if (/figurines|\.glb$/.test(p)) return "models";
  if (/\/fallback\//.test(p)) return "fallback";
  if (/\/data\/.*\.(jpe?g|png|webp)$/.test(p)) return "aerial";
  if (/\/data\//.test(p)) return "geo-data";
  if (/\.(woff2?|ttf)$/.test(p) || /fonts\./.test(u)) return "fonts";
  if (p === "/" || /\.html$/.test(p)) return "html";
  return "other";
};
const sum = (arr) => arr.reduce((s, r) => s + r.bytes, 0);
const readyAt = marks["critical-ready"] ?? marks.ready ?? Infinity;
const byCat = {};
for (const r of list) {
  const c = cat(r.url);
  byCat[c] ??= { n: 0, bytes: 0, beforeReady: 0 };
  byCat[c].n++;
  byCat[c].bytes += r.bytes;
  if (r.end <= readyAt) byCat[c].beforeReady += r.bytes;
}
const top = list.sort((a, c) => c.bytes - a.bytes).slice(0, 25).map((r) => ({ path: new URL(r.url).pathname, kb: Math.round(r.bytes / 1024), enc: r.enc, endMs: r.end }));
delete marks._shotN;
const res = { base: base.replace(/\/\/[^/]+/, "//host"), profile, marks, totalKB: Math.round(sum(list) / 1024), beforeReadyKB: Math.round(sum(list.filter((r) => r.end <= readyAt)) / 1024), requests: list.length, byCat: Object.fromEntries(Object.entries(byCat).map(([k, v]) => [k, { n: v.n, kb: Math.round(v.bytes / 1024), beforeReadyKB: Math.round(v.beforeReady / 1024) }])), top };
console.log(JSON.stringify(res, null, 1));
if (out) writeFileSync(out, JSON.stringify(res, null, 1));
await b.close();
proxy?.close();
