// Round 10 (workstream M): how smooth is the phone scroll-scrub of the prerendered flight (?fallback=1)?
// Emulates an iPhone (390x844, DPR 3, touch, iPhone Safari UA) in Playwright WebKit (closest to iOS Safari) and
// Chromium (+ a 4x CPU-throttled Chromium), scrolls the flight with touch-like input at a few speeds and records,
// at every animation frame:
//   - the frame the page WANTS to show (journey.p mapped to the recording, like src/ui/FallbackFlight.tsx),
//   - the frame actually SHOWN: requestVideoFrameCallback's mediaTime for the <video> path, or
//     window.__fallbackShown() for the decoded-canvas path (round 10),
// and reports, per scenario: the displayed-frame update rate (vs the rate the target changes), how stale the shown
// frame is (in recording frames), stalls (no new frame for > 100 ms while the target moved), seek / decode latency,
// and rAF intervals (long frames).
//   node scripts/qa/fallback-scrub-perf.mjs <base-url> [--engines=webkit,chromium,chromium4x] [--json=out.json] [--query=extra=1]
// Touch input: WebKit has no CDP, so the flick is a native-scroll driver in the page (window.scrollTo every frame:
// a finger drag at constant speed, then iOS-style momentum, v *= 0.998 per ms); Chromium additionally runs
// CDP Input.synthesizeScrollGesture with gestureSourceType "touch". Emulation, not a real iPhone: decode / seek
// costs on the phone differ (see docs/status/round10-M-notes.md).
import { chromium, webkit } from "playwright-core";
import { writeFileSync } from "node:fs";

const base = process.argv[2] ?? "http://127.0.0.1:8840";
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const engines = arg("engines", "webkit,chromium,chromium4x").split(",");
const query = arg("query", "");
const jsonOut = arg("json", "");
// --net=slow4g (Chromium engines): 9 Mbps down, 150 ms RTT, for the cold-load numbers (first frame, bytes)
const net = arg("net", "");
const only = arg("scen", "").split(",").filter(Boolean);

const IPHONE = {
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 3,
  isMobile: true,
  hasTouch: true,
  userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
};

// in-page recorder: one sample per rAF
const RECORDER = () => {
  const R = (window.__fsp = { on: false, samples: [], seeks: [], shownT: NaN, shownAt: 0, shownN: 0, mode: "none" });
  let seekStart = 0;
  document.addEventListener("seeking", () => (seekStart = performance.now()), true);
  document.addEventListener("seeked", () => { if (R.on && seekStart) R.seeks.push(performance.now() - seekStart); seekStart = 0; }, true);
  let hooked = null;
  const hook = (v) => {
    if (hooked === v || !v.requestVideoFrameCallback) return;
    hooked = v;
    const cb = (now, md) => {
      if (md.mediaTime !== R.shownT) ((R.shownT = md.mediaTime), (R.shownAt = now), R.shownN++);
      if (hooked === v) v.requestVideoFrameCallback(cb);
    };
    v.requestVideoFrameCallback(cb);
  };
  const tick = (now) => {
    const v = document.querySelector("video.fallback-media");
    let shown = NaN, dur = NaN, fps = 24, n = 0;
    if (window.__fallbackShown) {
      const s = window.__fallbackShown();
      R.mode = s.mode;
      if (s.mode === "decoder") ((shown = s.t), (dur = s.duration), (fps = s.fps), (n = s.n), (R.target = s.target));
    }
    if (R.mode !== "decoder" && v) {
      R.mode = "video";
      hook(v);
      dur = v.duration;
      shown = v.requestVideoFrameCallback ? R.shownT : v.seeking ? R.shownT : (R.shownT = v.currentTime);
      n = R.shownN;
    }
    if (R.on) {
      const p = window.__p?.() ?? NaN;
      // target: the decoded path reports its own (float frames: it cross-fades between recorded frames); the <video>
      // path wants p * (duration - 0.05) (src/ui/FallbackFlight.tsx targetTime)
      const target = R.mode === "decoder" ? R.target : p * (dur - 0.05);
      R.samples.push({ t: now, p, raw: window.__rawP?.() ?? NaN, y: scrollY, shown, target, dur, fps, n, lat: window.__fallbackShown?.().lat ?? null, float: R.mode === "decoder" });
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

// a finger drag at v px/s for dragMs, then momentum (iOS normal deceleration 0.998 / ms) until < 15 px/s
const FLICK = async ({ v, dragMs, dir }) => {
  const sec = document.querySelector(".fallback-flight");
  const max = sec.offsetTop + sec.offsetHeight - innerHeight;
  let y = scrollY, last = performance.now(), t0 = last, vel = v;
  await new Promise((done) => {
    const step = (now) => {
      const dt = Math.min(now - last, 50);
      last = now;
      if (now - t0 > dragMs) vel *= Math.pow(0.998, dt);
      y = Math.max(sec.offsetTop, Math.min(max, y + dir * vel * (dt / 1000)));
      window.scrollTo(0, y);
      if (vel < 15 || y <= sec.offsetTop || y >= max) return done();
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
};

const pct = (a, q) => (a.length ? a.slice().sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(q * a.length))] : NaN);
const r1 = (x) => (Number.isFinite(x) ? Math.round(x * 10) / 10 : x);

function analyse(samples, seeks) {
  const S = samples.filter((s) => Number.isFinite(s.dur) && s.dur > 0);
  if (S.length < 3) return { error: "no samples" };
  const fps = S[0].fps;
  // the <video> shows whole frames; the decoded path cross-fades, so its positions are compared unrounded
  const fl = S[0].float;
  const q = (x) => (fl ? Math.round(x * 100) / 100 : Math.round(x));
  const tgtF = (s) => q(s.target * fps);
  const shF = (s) => (Number.isFinite(s.shown) ? q(s.shown * fps) : NaN);
  let tgtFrameChanges = 0;
  let tgtChanges = 0, shownChanges = 0, moving = 0, stale = [], gaps = [], lastShownAt = S[0].t, stalls = 0, longestGap = 0;
  const ivs = [];
  for (let i = 1; i < S.length; i++) {
    const a = S[i - 1], b = S[i];
    ivs.push(b.t - a.t);
    const tm = tgtF(b) !== tgtF(a);
    const sm = shF(b) !== shF(a);
    if (tm) tgtChanges++;
    if (Math.round(b.target * fps) !== Math.round(a.target * fps)) tgtFrameChanges++;
    if (sm) {
      shownChanges++;
      gaps.push(b.t - lastShownAt);
      lastShownAt = b.t;
    }
    const st = Math.abs(shF(b) - tgtF(b));
    stale.push(Number.isFinite(st) ? Math.round(st * 10) / 10 : 999);
    if (tm) moving += b.t - a.t;
  }
  // stalls: a run of rAFs while the target moved but the shown frame didn't change for > 100 ms
  let runStart = null;
  for (let i = 1; i < S.length; i++) {
    const a = S[i - 1], b = S[i];
    const sm = shF(b) !== shF(a);
    const behind = Math.abs(shF(b) - tgtF(b)) >= 1; // a whole recorded frame behind
    if (!sm && behind) {
      if (runStart == null) runStart = a.t;
      const len = b.t - runStart;
      longestGap = Math.max(longestGap, len);
    } else {
      if (runStart != null && S[i - 1].t - runStart > 100) stalls++;
      runStart = null;
    }
  }
  if (runStart != null && S.at(-1).t - runStart > 100) stalls++;
  const dur = (S.at(-1).t - S[0].t) / 1000;
  const lat = S.at(-1).lat;
  return {
    seconds: r1(dur),
    rafHz: r1(ivs.length / dur),
    fps,
    targetFramesPerS: r1(tgtFrameChanges / dur),
    targetChangesPerS: r1(tgtChanges / dur),
    shownUpdatesPerS: r1(shownChanges / dur),
    shownPerTarget: r1((shownChanges / Math.max(1, tgtChanges)) * 100) / 100,
    staleFramesP50: pct(stale, 0.5),
    staleFramesP95: pct(stale, 0.95),
    staleFramesMax: Math.max(...stale),
    pctRafsStaleGt1: r1((stale.filter((x) => x > 1).length / stale.length) * 100),
    shownGapP95ms: r1(pct(gaps, 0.95)),
    stallsOver100ms: stalls,
    longestStaleMs: r1(longestGap),
    rafP95ms: r1(pct(ivs, 0.95)),
    rafMaxMs: r1(Math.max(...ivs)),
    rafOver33: ivs.filter((x) => x > 33.4).length,
    seekP50ms: r1(pct(seeks, 0.5)),
    seekP95ms: r1(pct(seeks, 0.95)),
    seeks: seeks.length,
    decodeP50ms: lat ? r1(pct(lat, 0.5)) : undefined,
    decodeP95ms: lat ? r1(pct(lat, 0.95)) : undefined,
  };
}

const SCEN = [
  { name: "slow-drag", start: 0.12, flicks: [{ v: 250, dragMs: 4000, dir: 1 }] },
  { name: "normal-flicks", start: 0.25, flicks: Array(4).fill({ v: 1500, dragMs: 120, dir: 1 }) },
  { name: "fast-flicks", start: 0.4, flicks: Array(3).fill({ v: 5000, dragMs: 100, dir: 1 }) },
  { name: "back-flicks", start: 0.75, flicks: Array(4).fill({ v: 1500, dragMs: 120, dir: -1 }) },
  { name: "slow-back-drag", start: 0.9, flicks: [{ v: 250, dragMs: 4000, dir: -1 }] },
];
const CDP_SCEN = [
  { name: "cdp-touch-800", start: 0.55, speed: 800, dist: -1600 },
  { name: "cdp-touch-3000", start: 0.6, speed: 3000, dist: -4000 },
];

const all = {};
for (const eng of engines) {
  const type = eng.startsWith("chromium") ? chromium : webkit;
  const b = await type.launch(type === chromium ? { channel: "chrome" } : {});
  const ctx = await b.newContext(IPHONE);
  await ctx.addInitScript(RECORDER);
  const p = await ctx.newPage();
  const errs = [];
  p.on("pageerror", (e) => errs.push(String(e)));
  let bytes = 0;
  const t0 = Date.now();
  let firstFrameMs = null;
  p.on("requestfinished", async (r) => { if (/\/fallback\//.test(r.url())) bytes += (await r.sizes().catch(() => ({ responseBodySize: 0 }))).responseBodySize; });
  let cdp = null;
  if (type === chromium) {
    cdp = await ctx.newCDPSession(p);
    if (eng === "chromium4x") await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    if (net === "slow4g") {
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: 9e6 / 8, uploadThroughput: 1.5e6 / 8 });
    }
  }
  await p.goto(`${base}/?fallback=1${query ? "&" + query : ""}`);
  await p.waitForFunction(() => Number.isFinite(window.__fsp?.shownT) || window.__fallbackShown?.().n > 0, null, { timeout: 30000 }).then(() => (firstFrameMs = Date.now() - t0)).catch(() => {});
  const bytesAtFirst = bytes;
  await p.waitForTimeout(3000);
  const bytesAt3s = bytes;
  await p.waitForTimeout(7000);
  const bytesAt10s = bytes;
  const res = { mode: await p.evaluate(() => window.__fsp.mode), firstFrameMs, bytesAtFirstFrame: bytesAtFirst, bytesAfter3s: bytesAt3s, bytesAfter10s: bytesAt10s, scen: {} };
  const runOne = async (name, start, drive) => {
    await p.evaluate((f) => { const s = document.querySelector(".fallback-flight"); window.scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * f); }, start);
    await p.waitForTimeout(2500); // land + let the media catch up
    await p.evaluate(() => { window.__fsp.samples = []; window.__fsp.seeks = []; window.__fsp.on = true; window.__fallbackShown?.().resetLat?.(); });
    await drive();
    await p.waitForTimeout(700); // the damped camera settles
    const { samples, seeks } = await p.evaluate(() => { window.__fsp.on = false; return { samples: window.__fsp.samples, seeks: window.__fsp.seeks }; });
    res.scen[name] = analyse(samples, seeks);
  };
  for (const s of SCEN.filter((x) => !only.length || only.includes(x.name)))
    await runOne(s.name, s.start, async () => {
      for (const f of s.flicks) await p.evaluate(FLICK, f);
    });
  if (cdp)
    for (const s of CDP_SCEN.filter((x) => !only.length || only.includes(x.name)))
      await runOne(s.name, s.start, () => cdp.send("Input.synthesizeScrollGesture", { x: 195, y: 500, yDistance: s.dist, speed: s.speed, gestureSourceType: "touch", repeatCount: 1 }));
  res.bytesTotal = bytes;
  res.errors = errs;
  all[eng] = res;
  console.log(`\n== ${eng}: path=${res.mode} first frame ${firstFrameMs} ms, fallback bytes at first frame ${(bytesAtFirst / 1e6).toFixed(2)} MB, +3 s ${(bytesAt3s / 1e6).toFixed(2)} MB, +10 s ${(bytesAt10s / 1e6).toFixed(2)} MB, total ${(bytes / 1e6).toFixed(2)} MB, errors ${errs.length}`);
  console.table(res.scen);
  await b.close();
}
if (jsonOut) writeFileSync(jsonOut, JSON.stringify(all, null, 1));
