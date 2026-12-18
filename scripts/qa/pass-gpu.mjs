// Round 10: GPU time per render pass at each beat hold (live page, Retina dpr). Every composer pass and the sun's
// shadow-map render are followed by a blocking 1-px readback, so each pass's time is its own GPU execution (serialized;
// valid over a remote display). Use it to find passes that cost GPU time without changing the frame.
//   BASE=http://127.0.0.1:8825 node scripts/qa/pass-gpu.mjs [out.json] [--beats=a,b] [--frames=60] [--dpr=2] [--frac=-1] [--at=u,u]
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const out = process.argv.slice(2).find((a) => !a.startsWith("--"));
const only = arg("beats", ""), N = +arg("frames", "60"), dpr = +arg("dpr", "2"), frac = +arg("frac", "-1");
const base = process.env.BASE ?? "http://127.0.0.1:5173";
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-angle=metal"] });
const pg = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr });
await pg.goto(base + "/" + (process.env.QUERY ? `?${process.env.QUERY}` : ""));
await pg.waitForFunction(() => window.__ready?.() && window.__p && window.__gl && window.__grade?.composer, null, { timeout: 300000 });
await pg.evaluate(() => {
  const r3 = window.__gl, gl = r3.getContext(), px = new Uint8Array(4);
  // a 1x1 offscreen framebuffer: reading it back waits for every earlier command (stream order) without touching the
  // canvas's drawing buffer (reading THAT back costs a full-buffer copy, charged to whichever pass drew to the screen)
  const tex = gl.createTexture(), fbo = gl.createFramebuffer();
  const tb = gl.getParameter(gl.TEXTURE_BINDING_2D);
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.bindTexture(gl.TEXTURE_2D, tb);
  const rb0 = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
  gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rb0);
  r3.resetState();
  const sync = () => {
    const rb = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
    gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rb);
  };
  const T = (window.__pt = { on: false, acc: {}, n: 0, calls: {} });
  const add = (k, ms, calls) => {
    T.acc[k] = (T.acc[k] ?? 0) + ms;
    if (calls != null) T.calls[k] = (T.calls[k] ?? 0) + calls;
  };
  // the shadow maps (rendered inside the main gl.render, before the scene)
  const sm = r3.shadowMap, smr = sm.render.bind(sm);
  sm.render = (...a) => {
    if (!T.on) return smr(...a);
    sync();
    const t = performance.now(), c0 = r3.info.render.calls;
    smr(...a);
    sync();
    add("shadow", performance.now() - t, r3.info.render.calls - c0);
  };
  const wrapPasses = () => {
    for (const p of window.__grade.composer.passes) {
      if (p.__pt) continue;
      p.__pt = true;
      const name = p.name + (p.effects ? `[${p.effects.map((e) => e.name.replace(/Effect$/, "")).join(",")}]` : "");
      const r = p.render.bind(p);
      p.render = (...a) => {
        if (!T.on || !p.enabled) return r(...a);
        sync();
        const t = performance.now(), sh0 = T.acc.shadow ?? 0, c0 = r3.info.render.calls;
        r(...a);
        sync();
        add(name, performance.now() - t - ((T.acc.shadow ?? 0) - sh0), r3.info.render.calls - c0);
      };
    }
  };
  window.__ptWrap = wrapPasses;
  wrapPasses();
  r3.info.autoReset = true;
});
const at = arg("at", ""); // --at=0.305,0.31: explicit scroll positions instead of beat holds
const beats = at
  ? at.split(",").map((u) => ({ id: `u${u}`, u: +u, a: +u, e: +u }))
  : (await pg.evaluate(() => window.__story.beats.map((q) => ({ id: q.id, u: q.holdMid, a: q.travelStart, e: q.holdEnd })))).filter((q) => !only || only.split(",").includes(q.id));
const res = {};
for (const q of beats) {
  const u = frac >= 0 ? q.a + (q.e - q.a) * frac : q.u;
  await pg.evaluate((u) => window.__lenis.scrollTo(document.querySelector(".flight").getBoundingClientRect().top + scrollY + u * (document.querySelector(".flight").offsetHeight - innerHeight), { immediate: true, force: true }), u);
  await pg.waitForTimeout(3500);
  const r = await pg.evaluate((N) => new Promise((done) => {
    window.__ptWrap();
    const T = window.__pt;
    T.acc = {};
    T.calls = {};
    let n = 0;
    T.on = true;
    const tick = () => {
      if (++n <= N) return requestAnimationFrame(tick);
      T.on = false;
      done({ ms: Object.fromEntries(Object.entries(T.acc).map(([k, v]) => [k, +(v / N).toFixed(2)])), calls: Object.fromEntries(Object.entries(T.calls).map(([k, v]) => [k, Math.round(v / N)])), dpr: window.__gl.getPixelRatio(), tier: window.__quality?.().tier, size: [window.__gl.domElement.width, window.__gl.domElement.height] });
    };
    requestAnimationFrame(tick);
  }), N);
  res[q.id] = r;
  const tot = Object.values(r.ms).reduce((s, v) => s + v, 0);
  console.log(`${q.id.padEnd(24)} total ${tot.toFixed(1).padStart(5)} ms @${r.size.join("x")} tier ${r.tier}  ` + Object.entries(r.ms).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}${r.calls[k] ? `(${r.calls[k]})` : ""}`).join(" · "));
}
if (out) writeFileSync(out, JSON.stringify(res, null, 1));
await b.close();
