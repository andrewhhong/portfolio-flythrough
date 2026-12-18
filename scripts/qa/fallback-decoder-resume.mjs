// Round 10 (workstream M): robustness of the decoded-canvas phone scrub (src/ui/fallbackDecoder.ts), the cases of
// bugs.md #65 / #66 for the new path. WebKit as an iPhone, ?fallback=1&debug, no password (local build):
//  1. baseline: the canvas follows scroll jumps along the whole flight;
//  2. hidden with the decoder released (what iOS does in the background) and the segments unreachable, scrolled
//     to a part not loaded yet; then visible with the network back: it must rebuild the decoder and catch up;
//  3. back navigation (bfcache or reload) and a pageshow(persisted) restore: it keeps scrubbing;
//  4. a decoder that dies repeatedly while visible: the page drops to the <video> scrub, which still works;
//  5. no WebCodecs at all: the <video> scrub.
//   node scripts/qa/fallback-decoder-resume.mjs <base-url>
import { webkit } from "playwright-core";
const base = process.argv[2] ?? "http://127.0.0.1:8841";
const IPHONE = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true };
const b = await webkit.launch();
let pass = true;
const check = (ok, msg) => { console.log(`${ok ? "  ok  " : "  FAIL"} ${msg}`); if (!ok) pass = false; };

async function page(init) {
  const ctx = await b.newContext(IPHONE);
  if (init) await ctx.addInitScript(init);
  const p = await ctx.newPage();
  p.on("pageerror", (e) => console.log("pageerror", String(e)));
  await p.goto(base + "/?fallback=1&debug");
  await p.waitForFunction(() => window.__fallbackShown?.().n > 0 || document.querySelector("video.fallback-media")?.readyState >= 2, null, { timeout: 30000 });
  return p;
}
const mode = (p) => p.evaluate(() => window.__fallbackShown?.().mode ?? "none");

/** scroll to N spots; at each, the shown position must reach the scroll's within 0.5 s of recording (6 s budget) */
async function scrub(p, label, N = 6) {
  let ok = 0;
  for (let k = 1; k <= N; k++) {
    const f = k / (N + 1);
    await p.evaluate((f) => { const s = document.querySelector(".fallback-flight"); window.scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * f); }, f);
    const hit = await p.waitForFunction(() => {
      const s = document.querySelector(".fallback-flight"), m = window.__fallbackShown?.();
      const f = Math.min(1, Math.max(0, (scrollY - s.offsetTop) / (s.offsetHeight - innerHeight)));
      if (m?.mode === "decoder") return Math.abs(m.t - f * (m.duration - 1 / m.fps)) < 0.5;
      const v = document.querySelector("video.fallback-media");
      return v && v.duration > 0 && !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - f * (v.duration - 0.05)) < 0.5;
    }, null, { timeout: 6000, polling: 50 }).then(() => true).catch(() => false);
    if (hit) ok++;
  }
  check(ok === N, `${label}: caught up ${ok}/${N} (${await mode(p)})`);
}
const setVis = (p, state) => p.evaluate((state) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);

// 1 + 2 + 3
{
  const p = await page();
  check((await mode(p)) === "decoder", "WebKit (iPhone) uses the decoded-canvas scrub");
  await scrub(p, "baseline");
  await p.evaluate(() => window.scrollTo(0, 0));
  await p.waitForTimeout(800);
  await setVis(p, "hidden");
  await p.evaluate(() => window.__fallbackKill());
  await p.route("**/fallback/frames/*.bin", (r) => r.abort());
  await p.evaluate(() => { const s = document.querySelector(".fallback-flight"); window.scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * 0.5); });
  await p.waitForTimeout(1500);
  await p.unroute("**/fallback/frames/*.bin");
  await setVis(p, "visible");
  await scrub(p, "after hidden (decoder released, network down) -> visible");
  check((await mode(p)) === "decoder", "still on the decoded path after a background decoder loss");

  await p.goto(base + "/robots.txt");
  await p.goBack();
  await p.waitForFunction(() => window.__fallbackShown?.().n > 0, null, { timeout: 30000 }).catch(() => {});
  await scrub(p, "after back navigation");
  await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
  await p.waitForTimeout(400);
  await scrub(p, "after pageshow(persisted)");
  await p.context().close();
}
// 4. a decoder that errors on every decode → the <video> scrub
{
  const p = await page(() => {
    const D = window.VideoDecoder;
    if (!D) return;
    window.VideoDecoder = class extends D {
      constructor(init) {
        super({ output: init.output, error: init.error });
        this.__err = init.error;
      }
      decode(c) {
        if (window.__breakDecoder) return void setTimeout(() => this.__err(new DOMException("test", "EncodingError")), 0);
        return super.decode(c);
      }
    };
    window.VideoDecoder.isConfigSupported = D.isConfigSupported.bind(D);
  });
  await p.evaluate(() => (window.__breakDecoder = true));
  for (let k = 0; k < 6; k++) {
    await p.evaluate((k) => { const s = document.querySelector(".fallback-flight"); window.scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * (0.1 + 0.12 * k)); }, k);
    await p.waitForTimeout(400);
  }
  await p.waitForFunction(() => document.querySelector("video.fallback-media"), null, { timeout: 10000 }).catch(() => {});
  check((await mode(p)) === "video", "a decoder that keeps failing drops to the <video> scrub");
  await scrub(p, "<video> scrub after the decoder gave up", 4);
  await p.context().close();
}
// 5. no WebCodecs
{
  const p = await page(() => { delete window.VideoDecoder; delete window.EncodedVideoChunk; });
  check((await mode(p)) === "video", "no WebCodecs → the <video> scrub");
  await scrub(p, "<video> scrub without WebCodecs", 4);
  await p.context().close();
}
await b.close();
console.log(pass ? "PASS" : "FAIL");
process.exit(pass ? 0 : 1);
