// Mobile viewport QA: the URL-bar collapse / expand mid-scroll on iPhone 14 (WebKit) and Pixel 7 (Chromium), plus a
// renderer-resize check on the live path (iPad Pro, Chromium).
//   node scripts/qa/mobile-viewport.mjs <baseURL> <outDir> <label> [--pin-svh]
// Emulators have no collapsing toolbar: svh = lvh = vh = the viewport. A real phone resolves 100svh to the height
// WITH the toolbar shown, whatever the toolbar does later. --pin-svh reproduces that for an old build (it pins
// .stage, declared 100svh, to the toolbar-shown pixel height) so the reported gap shows up in emulation.
// Sequence per phone: load with the toolbar shown (S), scroll to ~30%, toolbar hides (viewport grows to L), scroll
// on, toolbar shows again (S). At each step: the gap under the stage, scroll progress continuity and a screenshot.
// Then a scripted 3 s scroll: frame intervals (p50 / p95 / max) and long tasks.
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
const { webkit, chromium, devices } = require("@playwright/test");

const [BASE = "http://localhost:4180", OUT = "docs/mobile-review", LABEL = "after"] = process.argv.slice(2);
const PIN = process.argv.includes("--pin-svh");
mkdirSync(OUT, { recursive: true });
let fails = 0;
const ok = (c, m) => { console.log(`${c ? "  ok  " : "  FAIL"} ${m}`); if (!c) fails++; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = {};

// toolbar heights: Chrome Android ~56 px (top URL bar), iOS Safari ~80 px (bottom bar + compact top)
const PHONES = [
  { key: "iphone14-webkit", type: webkit, dev: devices["iPhone 14"], bar: 80 },
  { key: "pixel7-chromium", type: chromium, dev: devices["Pixel 7"], bar: 56 },
];

const state = (page) => page.evaluate(() => {
  const st = document.querySelector(".stage"), r = st?.getBoundingClientRect();
  const media = document.querySelector(".stage .fallback-media, .stage canvas");
  const mr = media?.getBoundingClientRect();
  const ui = document.querySelector(".stage .progress")?.getBoundingClientRect();
  const v = document.querySelector("video.fallback-media");
  return {
    ih: innerHeight, y: Math.round(scrollY), rawP: +(window.__rawP?.() ?? NaN).toFixed(4), p: +(window.__p?.() ?? NaN).toFixed(4),
    stageTop: r && Math.round(r.top), stageBottom: r && Math.round(r.bottom), stageH: r && Math.round(r.height),
    mediaBottom: mr && Math.round(mr.bottom),
    gap: r ? Math.max(0, Math.round(innerHeight - Math.min(r.bottom, mr ? mr.bottom : r.bottom))) : null,
    progressBottom: ui && Math.round(ui.bottom), vt: v ? +v.currentTime.toFixed(3) : null,
    htmlBg: getComputedStyle(document.documentElement).backgroundColor, stageBg: st ? getComputedStyle(st).backgroundColor : null,
    overscroll: getComputedStyle(document.documentElement).overscrollBehaviorY,
  };
});

async function phone({ key, type, dev, bar }) {
  console.log(`\n== ${key} (${LABEL}${PIN ? ", 100svh pinned to its real-phone value" : ""})`);
  const L = dev.viewport.height, S = L - bar, W = dev.viewport.width;
  const b = await type.launch(type === chromium ? { channel: "chrome" } : {});
  const ctx = await b.newContext({ ...dev, viewport: { width: W, height: S } });
  const page = await ctx.newPage();
  const errs = [];
  page.on("pageerror", (e) => errs.push(String(e)));
  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.waitForSelector(".stage", { timeout: 30000 });
  await page.waitForFunction(() => { const v = document.querySelector("video.fallback-media"); return !v || (v.readyState >= 1 && Number.isFinite(v.duration)); }, null, { timeout: 30000 });
  await page.evaluate(() => window.__lenis?.start?.());
  if (PIN) await page.evaluate((S) => { document.querySelector(".stage").style.height = `${S}px`; }, S); // real-phone 100svh
  const scrollTo = async (frac) => {
    await page.evaluate((f) => { const s = document.querySelector(".flight"); const y = s.offsetTop + f * (s.offsetHeight - innerHeight); window.__lenis ? window.__lenis.scrollTo(y, { immediate: true, force: true }) : scrollTo(0, y); }, frac);
    await sleep(900);
  };
  await scrollTo(0.3);
  const steps = [];
  const snap = async (name) => {
    const s = await state(page); steps.push({ name, ...s });
    await page.screenshot({ path: `${OUT}/${LABEL}-${key}-${name}.png` });
    console.log(`  ${name.padEnd(16)} viewport ${s.ih}  stage ${s.stageTop}..${s.stageBottom}  gap ${s.gap}px  rawP ${s.rawP}  p ${s.p}  video ${s.vt}s  progress bar bottom ${s.progressBottom}`);
    return s;
  };
  const a = await snap("1-toolbar-shown");
  await page.setViewportSize({ width: W, height: L }); await sleep(700); // URL bar collapses
  const bS = await snap("2-toolbar-hidden");
  await page.evaluate(() => window.__lenis ? window.__lenis.scrollTo(scrollY + 400, { immediate: true, force: true }) : scrollBy(0, 400)); await sleep(800);
  const c = await snap("3-scrolled-on");
  await page.setViewportSize({ width: W, height: S }); await sleep(700); // URL bar shows again
  const d = await snap("4-toolbar-shown");
  ok(Math.max(a.gap, bS.gap, c.gap, d.gap) <= 1, `no gap under the stage at any toolbar state (max ${Math.max(a.gap, bS.gap, c.gap, d.gap)} px)`);
  ok(Math.abs(bS.rawP - a.rawP) < 0.002 && Math.abs(d.rawP - c.rawP) < 0.002, `scroll progress doesn't jump on toolbar change (Δ ${(bS.rawP - a.rawP).toFixed(4)}, ${(d.rawP - c.rawP).toFixed(4)})`);
  ok([a, bS, c, d].every((s) => s.progressBottom <= s.ih), `progress bar visible above the toolbar (bottoms ${[a, bS, c, d].map((s) => s.progressBottom).join(", ")} ≤ viewport)`);

  // frame intervals while scrolling (touch-like small steps every frame for 3 s)
  const fr = await page.evaluate(async () => {
    const lt = []; let po;
    try { po = new PerformanceObserver((l) => lt.push(...l.getEntries().map((e) => e.duration))); po.observe({ type: "longtask", buffered: false }); } catch {}
    const iv = []; let last = performance.now(); const t0 = last;
    await new Promise((res) => {
      const f = (now) => { iv.push(now - last); last = now; window.scrollBy(0, 6); if (now - t0 < 3000) requestAnimationFrame(f); else res(); };
      requestAnimationFrame(f);
    });
    po?.disconnect();
    iv.sort((x, y) => x - y);
    const q = (k) => +iv[Math.min(iv.length - 1, Math.floor(iv.length * k))].toFixed(1);
    return { frames: iv.length, p50: q(0.5), p95: q(0.95), max: +iv[iv.length - 1].toFixed(1), longTasks: lt.length, longTaskMs: Math.round(lt.reduce((s, x) => s + x, 0)) };
  });
  console.log(`  frames while scrolling 3 s: ${fr.frames}, interval p50 ${fr.p50} ms, p95 ${fr.p95} ms, max ${fr.max} ms, long tasks ${fr.longTasks} (${fr.longTaskMs} ms)`);
  ok(!errs.length, `no page errors ${errs.slice(0, 2).join(" | ")}`);
  results[key] = { steps, frames: fr, errors: errs };
  await b.close();
}

/** Live 3D path (tablet): renderer resizes on toolbar-only vs width changes, and the adaptive quality tier. */
async function live() {
  const dev = devices["iPad Pro 11"];
  console.log(`\n== live path, ${dev.viewport.width}x${dev.viewport.height} touch tablet (Chromium) (${LABEL})`);
  const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"] });
  const ctx = await b.newContext({ ...dev });
  const page = await ctx.newPage();
  await page.goto(BASE + "/", { waitUntil: "load" });
  await page.waitForFunction(() => !!window.__gl, null, { timeout: 120000 });
  await page.evaluate(() => {
    // count real canvas SIZE changes (setSize is also called for DPR steps by the adaptive quality: not counted)
    const gl = window.__gl; const v = gl.getSize(new gl.domElement.ownerDocument.defaultView.Object.constructor ? { x: 0, y: 0, set(x, y) { this.x = x; this.y = y; return this; } } : null);
    window.__sizes = []; let last = [v.x, v.y];
    const orig = gl.setSize.bind(gl);
    gl.setSize = (w, h, u) => { if (w !== last[0] || h !== last[1]) { window.__sizes.push([w, h]); last = [w, h]; } return orig(w, h, u); };
  });
  await sleep(1500);
  const before = await page.evaluate(() => window.__sizes.length);
  const { width: W, height: H } = dev.viewport;
  await page.setViewportSize({ width: W, height: H - 60 }); await sleep(800);
  await page.setViewportSize({ width: W, height: H }); await sleep(800);
  const afterBar = await page.evaluate(() => window.__sizes.length);
  await page.setViewportSize({ width: H, height: W }); await sleep(1200); // rotate
  const afterRot = await page.evaluate(() => ({ n: window.__sizes.length, last: window.__sizes.at(-1), q: window.__quality?.() }));
  console.log(`  renderer setSize calls: toolbar-only height changes ${afterBar - before}, rotation ${afterRot.n - afterBar} (last ${afterRot.last}); quality ${JSON.stringify(afterRot.q)}`);
  ok(afterBar - before === 0, "renderer not resized on toolbar-only height changes");
  ok(afterRot.n - afterBar >= 1, "renderer resized on rotation");
  results.live = { toolbarResizes: afterBar - before, rotationResizes: afterRot.n - afterBar, quality: afterRot.q };
  await b.close();
}

for (const p of PHONES) await phone(p);
if (!process.argv.includes("--no-live")) await live().catch((e) => { console.log(`  FAIL live path: ${e.message}`); fails++; });
const { writeFileSync } = await import("node:fs");
writeFileSync(`${OUT}/${LABEL}-results.json`, JSON.stringify(results, null, 2));
console.log(fails ? `\n${fails} check(s) failed (${LABEL})` : `\nall mobile viewport checks passed (${LABEL})`);
process.exit(0);
