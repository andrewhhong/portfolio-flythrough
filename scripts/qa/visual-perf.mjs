// Load + render baseline for the tour (BRIEF-tour-visual-perf §5). Serves dist/ with gzip (serve-dist.mjs),
// then records:
//  - Lighthouse mobile + desktop (performance; the mobile profile gets the fallback-video path, as phones do)
//  - live desktop flight (headed Chrome / Metal, 1440×900, cold cache, N runs, median): time to the loader,
//    first 3D frame, "critical-ready" (scroll usable), whole flight ready; bytes on the wire at each mark and
//    after a 15 s settle; the largest requests; GPU memory estimate (textures + geometry + render targets)
//  - per-beat fps (vsync on, rAF delta median / p95) at each beat's hold
//   npm run build && node scripts/qa/visual-perf.mjs [out.json] [--runs=3] [--no-lighthouse] [--no-beats]
import { chromium } from "playwright-core";
import { mkdirSync, writeFileSync } from "node:fs";
import { serveDist, served } from "./serve-dist.mjs";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const flag = (k) => process.argv.includes(`--${k}`);
const out = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? ".lighthouse/visual-perf.json";
const runs = +arg("runs", "3");
const srv = await serveDist(+arg("port", "8795"));
const base = srv.url;
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const result = { at: new Date().toISOString(), base };

// ---- Lighthouse -------------------------------------------------------------------------------------------
if (!flag("no-lighthouse")) {
  const [{ default: lighthouse }, chromeLauncher, { default: desktopConfig }] = await Promise.all([
    import("lighthouse"), import("chrome-launcher"), import("lighthouse/core/config/desktop-config.js"),
  ]);
  result.lighthouse = {};
  for (const ff of ["mobile", "desktop"]) {
    const scores = [];
    for (let i = 0; i < 3; i++) {
      const chrome = await chromeLauncher.launch({ chromeFlags: ["--headless=new", "--no-first-run", "--use-angle=metal"] });
      try {
        const run = await lighthouse(`${base}/`, { port: chrome.port, output: "json", logLevel: "error", onlyCategories: ["performance"] }, ff === "desktop" ? desktopConfig : undefined);
        const a = run.lhr.audits;
        scores.push({
          score: Math.round(run.lhr.categories.performance.score * 100),
          fcp: Math.round(a["first-contentful-paint"].numericValue), lcp: Math.round(a["largest-contentful-paint"].numericValue),
          tbt: Math.round(a["total-blocking-time"].numericValue), cls: +a["cumulative-layout-shift"].numericValue.toFixed(3),
          si: Math.round(a["speed-index"].numericValue), bytes: Math.round(a["total-byte-weight"].numericValue),
        });
      } finally {
        chrome.kill();
      }
    }
    // keep the better of two runs per key metric's median-ish: report both + the median score
    result.lighthouse[ff] = { runs: scores, score: med(scores.map((s) => s.score)) };
    console.log(`lighthouse ${ff}:`, JSON.stringify(scores));
  }
}

// ---- live desktop load ------------------------------------------------------------------------------------
const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-angle=metal", "--disk-cache-size=1"] });
const loads = [];
for (let r = 0; r < runs; r++) {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send("Network.enable");
  await cdp.send("Network.setCacheDisabled", { cacheDisabled: true });
  served.bytes = 0;
  served.files.clear();
  const bytesNow = () => served.bytes;
  // capture the main scene (largest scene rendered) for the GPU memory estimate
  await page.addInitScript(() => {
    const iv = setInterval(() => {
      const gl = window.__gl;
      if (!gl || gl.__patched) return;
      gl.__patched = true;
      clearInterval(iv);
      const r = gl.render.bind(gl);
      gl.render = (s, c) => {
        if (s.isScene && (!window.__mainScene || s.children.length >= window.__mainScene.children.length)) window.__mainScene = s;
        return r(s, c);
      };
    }, 5);
  });
  await page.goto(base + "/");
  const mark = (n) => page.waitForFunction((n) => performance.getEntriesByName(n).length > 0, n, { timeout: 180000, polling: 50 }).then(() => ({ bytes: bytesNow() }));
  const [loader, ff, crit] = await Promise.all([mark("loader-shown"), mark("first-frame"), mark("critical-ready")]);
  await page.waitForFunction(() => window.__ready?.(), null, { timeout: 240000, polling: 200 });
  const readyBytes = bytesNow();
  await page.waitForTimeout(15000);
  const times = await page.evaluate(() => Object.fromEntries(["loader-shown", "first-frame", "critical-ready"].map((n) => [n, Math.round(performance.getEntriesByName(n)[0].startTime)])));
  times.ready = Math.round(performance.now ? await page.evaluate(() => performance.now()) : 0); // upper bound; refined below
  const gpu = await page.evaluate(() => {
    const gl = window.__gl, s = window.__mainScene;
    const texs = new Set(), geos = new Set();
    const addTex = (t) => t && t.isTexture && texs.add(t);
    if (s) {
      addTex(s.environment); addTex(s.background);
      s.traverse((o) => {
        if (o.geometry) geos.add(o.geometry);
        const ms = Array.isArray(o.material) ? o.material : o.material ? [o.material] : [];
        for (const m of ms) for (const v of Object.values(m)) addTex(v);
        for (const m of ms) for (const u of Object.values(m.uniforms ?? {})) addTex(u?.value);
      });
    }
    let texBytes = 0;
    for (const t of texs) {
      if (t.isCompressedTexture) texBytes += (t.mipmaps ?? []).reduce((a, m) => a + (m.data?.byteLength ?? 0), 0);
      else if (t.isRenderTargetTexture || t.isCubeTexture === false) {
        const im = t.image ?? {};
        texBytes += (im.width ?? 0) * (im.height ?? 0) * 8;
      } else {
        const im = t.image ?? {};
        const w = im.width ?? im.videoWidth ?? 0, h = im.height ?? im.videoHeight ?? 0;
        const bpp = im.data ? im.data.byteLength / Math.max(1, w * h) : 4;
        texBytes += w * h * bpp * (t.generateMipmaps !== false ? 1.33 : 1);
      }
    }
    // unique GPU buffers (interleaved attributes share one array; morph / instanced arrays counted once)
    const bufs = new Set();
    for (const g of geos) {
      for (const a of Object.values(g.attributes ?? {})) bufs.add(a.data?.array ?? a.array);
      if (g.index) bufs.add(g.index.array);
    }
    s.traverse((o) => o.instanceMatrix && bufs.add(o.instanceMatrix.array));
    let geoBytes = 0;
    for (const b of bufs) geoBytes += b?.byteLength ?? 0;
    const c = gl.domElement;
    // shadow map (2048² depth) + composer buffers (~6 full-res RGBA half-float + MSAA x4 color/depth) at the drawing size
    const px = c.width * c.height;
    const rtBytes = 2048 * 2048 * 4 + px * 8 * 6 + px * 4 * 2 * 4;
    return { textures: gl.info.memory.textures, geometries: gl.info.memory.geometries, texMB: +(texBytes / 1e6).toFixed(1), geoMB: +(geoBytes / 1e6).toFixed(1), rtMB: +(rtBytes / 1e6).toFixed(1), canvas: `${c.width}x${c.height}` };
  });
  const ready = await page.evaluate(() => performance.getEntriesByType("mark").filter((m) => m.name.startsWith("locale-ready:")).reduce((a, m) => Math.max(a, m.startTime), 0));
  times.ready = Math.round(ready);
  const files = [...served.files.entries()];
  const big = files.sort((a, b) => b[1] - a[1]).slice(0, 15).map(([url, n]) => ({ url, kb: Math.round(n / 1024) }));
  const fallbackHits = files.filter(([u]) => /\/fallback\//.test(u)).map(([u]) => u);
  const run = { times, bytesAt: { loader: loader.bytes, firstFrame: ff.bytes, critical: crit.bytes, ready: readyBytes, settled: bytesNow() }, gpu, big, fallbackHits };
  console.log(`load run ${r + 1}:`, JSON.stringify({ times, bytesAt: run.bytesAt, gpu }));
  loads.push(run);
  await ctx.close();
}
const pick = (f) => med(loads.map(f));
result.load = {
  runs: loads,
  median: {
    loaderMs: pick((l) => l.times["loader-shown"]), firstFrameMs: pick((l) => l.times["first-frame"]), criticalMs: pick((l) => l.times["critical-ready"]), readyMs: pick((l) => l.times.ready),
    firstFrameMB: +(pick((l) => l.bytesAt.firstFrame) / 1e6).toFixed(2), criticalMB: +(pick((l) => l.bytesAt.critical) / 1e6).toFixed(2), settledMB: +(pick((l) => l.bytesAt.settled) / 1e6).toFixed(2),
    gpuTexMB: pick((l) => l.gpu.texMB), gpuGeoMB: pick((l) => l.gpu.geoMB), gpuRtMB: pick((l) => l.gpu.rtMB),
  },
};
console.log("load median:", JSON.stringify(result.load.median));

// ---- per-beat fps (vsync on) ------------------------------------------------------------------------------
if (!flag("no-beats")) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto(base + "/");
  await page.waitForFunction(() => window.__ready?.() && window.__p, null, { timeout: 240000 });
  const beats = await page.evaluate(() => window.__story.beats.map((q) => ({ id: q.id, u: q.holdMid })));
  result.beats = {};
  for (const q of beats) {
    await page.evaluate((u) => {
      const p = window.__story.direction === "forward" ? 1 - u : u;
      const el = document.querySelector(".flight");
      const top = el.getBoundingClientRect().top + scrollY;
      scrollTo(0, top + p * (el.offsetHeight - innerHeight));
    }, q.u);
    await page.waitForTimeout(2500);
    const d = await page.evaluate(() => new Promise((ok) => {
      const ts = [];
      let last = performance.now();
      const f = (t) => {
        ts.push(t - last);
        last = t;
        if (ts.length < 150) requestAnimationFrame(f);
        else ok(ts.slice(10));
      };
      requestAnimationFrame(f);
    }));
    const tier = await page.evaluate(() => window.__quality?.().tier);
    const m = med(d), p95 = [...d].sort((a, b) => a - b)[Math.floor(d.length * 0.95)];
    result.beats[q.id] = { fps: +(1000 / m).toFixed(1), p95ms: +p95.toFixed(1), tier };
    console.log(`beat ${q.id}: ${result.beats[q.id].fps} fps (p95 ${result.beats[q.id].p95ms} ms, tier ${tier})`);
  }
}
await browser.close();
srv.close();
mkdirSync(out.replace(/\/[^/]+$/, ""), { recursive: true });
writeFileSync(out, JSON.stringify(result, null, 1));
console.log(`wrote ${out}`);
