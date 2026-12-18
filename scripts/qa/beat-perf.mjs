// Per-beat render cost on the live page (production build): parks at each beat's hold and samples
// draw calls / triangles (ALL passes of a frame: shadow + main + post), CPU time inside gl.render and
// the rAF delta. Headed Chrome / Metal, 1440×900, vsync off by default (so the delta is the frame cost).
//   [QUERY=look=r4] BASE=http://127.0.0.1:5215 node scripts/qa/beat-perf.mjs [out.json] [--frac=0.5] [--frames=120] [--vsync]
//   BASES=a,b,…  → interleaves the servers beat by beat (before / after on the same machine load)
//   --shots=<dir> → also saves a live screenshot per beat and server (<dir>/<beat>-<i>.jpg)
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const out = process.argv.slice(2).find((a) => !a.startsWith("--"));
const frac = +arg("frac", "-1"), frames = +arg("frames", "120"), only = arg("beats", ""), shots = arg("shots", "");
const bases = (process.env.BASES ?? process.env.BASE ?? "http://127.0.0.1:5173").split(",");
const args = ["--use-angle=metal", ...(process.argv.includes("--vsync") ? [] : ["--disable-gpu-vsync", "--disable-frame-rate-limit"])];
const b = await chromium.launch({ channel: "chrome", headless: false, args });
const pages = [];
for (const base of bases) {
  const pg = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: +arg("dpr", "1") }); // --dpr=2: a Retina Mac
  await pg.goto(base + "/" + (process.env.QUERY ? `?${process.env.QUERY}` : "")); // QUERY=look=r4: same-build A/B
  await pg.waitForFunction(() => window.__ready?.() && window.__p && window.__gl, null, { timeout: 180000 });
  await pg.evaluate(() => {
    const gl = window.__gl;
    gl.info.autoReset = false;
    const r = gl.render.bind(gl);
    window.__rcpu = 0;
    gl.render = (s, c) => {
      const t = performance.now();
      r(s, c);
      window.__rcpu += performance.now() - t;
    };
  });
  pages.push(pg);
}
const beats = (await pages[0].evaluate(() => window.__story.beats.map((q) => ({ id: q.id, holdMid: q.holdMid, a: q.travelStart, e: q.holdEnd })))).filter((q) => !only || only.split(",").includes(q.id));
const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];
const p95 = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length * 0.95)];
const res = {};
for (const q of beats) {
  const u = frac >= 0 ? q.a + (q.e - q.a) * frac : q.holdMid;
  for (const [i, pg] of pages.entries()) {
    await pg.bringToFront();
    await pg.evaluate((u) => { const f = document.querySelector(".flight"); window.scrollTo(0, f.getBoundingClientRect().top + scrollY + u * (f.offsetHeight - innerHeight)); }, u);
    await pg.waitForTimeout(3500); // arrive + LOD dissolves settle
    const s = await pg.evaluate((n) => new Promise((res) => {
      const gl = window.__gl, rows = [];
      let last = performance.now();
      gl.info.reset();
      window.__rcpu = 0;
      const tick = (now) => {
        rows.push([now - last, gl.info.render.calls, gl.info.render.triangles, window.__rcpu]);
        gl.info.reset();
        window.__rcpu = 0;
        last = now;
        if (rows.length < n + 1) requestAnimationFrame(tick);
        else res({ rows: rows.slice(1), p: window.__p() });
      };
      requestAnimationFrame(tick);
    }), frames);
    if (shots) await pg.screenshot({ path: `${shots}/${q.id}-${i}.jpg`, quality: 85 });
    const col = (k) => s.rows.map((r) => r[k]);
    const r = { p: +s.p.toFixed(4), calls: med(col(1)), tris: +(med(col(2)) / 1e6).toFixed(2), cpu: +med(col(3)).toFixed(2), dt: +med(col(0)).toFixed(2), dt95: +p95(col(0)).toFixed(2) };
    (res[q.id] ??= [])[i] = r;
    console.log(`${q.id.padEnd(24)} ${bases[i]}  calls ${r.calls}  tris ${r.tris}M  render-cpu ${r.cpu} ms  frame ${r.dt} ms (p95 ${r.dt95})`);
  }
}
if (out) writeFileSync(out, JSON.stringify({ bases, frac, res }, null, 1));
await b.close();
