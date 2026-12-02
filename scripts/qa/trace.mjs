// Frame-time trace over a scroll segment (real page, headed Chrome, real-time rendering):
// scrolls at a constant rate between two beats and records every rAF delta against journey.p.
//   node scripts/qa/trace.mjs <fromBeat> <toBeat> [seconds=10] [out.json] [--cold]
// --cold: start scrolling ~1 s after load instead of waiting for every locale (a real visitor).
// Reports long frames (> 20 ms, i.e. a dropped frame at 60 Hz) and where in the segment they fall.
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
const cold = process.argv.includes("--cold");
const profile = process.argv.includes("--profile");
const [from, to, secs = "10", out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-angle=metal"] });
const pg = await b.newPage({ viewport: { width: 1440, height: 900 } });
const logs = [];
pg.on("console", (m) => logs.push(`${m.type()}: ${m.text()}`));
const cdp = profile ? await pg.context().newCDPSession(pg) : null;
if (cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 500 }); await cdp.send("Profiler.start"); }
await pg.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/");
if (cold) await pg.waitForFunction(() => window.__story && window.__p && document.querySelector(".flight"), null, { timeout: 60000 });
else await pg.waitForFunction(() => window.__ready?.() && window.__p, null, { timeout: 60000 });
const seg = await pg.evaluate(([f, t]) => { const B = window.__story.beats; return [B.find((q) => q.id === f).holdMid, B.find((q) => q.id === t).holdMid]; }, [from, to]);
// park at the start, let it settle
await pg.evaluate((u) => { const f = document.querySelector(".flight"); window.scrollTo(0, f.getBoundingClientRect().top + scrollY + u * (f.offsetHeight - innerHeight)); }, seg[0]);
await pg.waitForTimeout(cold ? 1000 : 3000);
let frames = await pg.evaluate(([u0, u1, ms]) => new Promise((res) => {
  const f = document.querySelector(".flight");
  const top = f.getBoundingClientRect().top + scrollY, max = f.offsetHeight - innerHeight;
  const out = [];
  const t0 = performance.now();
  let last = t0;
  const tick = (now) => {
    const k = Math.min(1, (now - t0) / ms);
    window.scrollTo(0, top + (u0 + (u1 - u0) * k) * max);
    const gi = window.__gl?.info;
    const np = gi?.programs?.length ?? 0;
    if (np > (window.__np ?? np)) (window.__newProgs ??= []).push([window.__p(), gi.programs.slice(window.__np).map((q) => `${q.name}|${(q.cacheKey ?? "").replace(/\s+/g, "").slice(-60)}·${q.usedTimes ?? ""}`)]);
    window.__np = np;
    out.push([now - last, window.__p(), k, gi?.programs?.length ?? 0, gi?.memory?.textures ?? 0, gi?.memory?.geometries ?? 0]);
    last = now;
    if (now - t0 < ms + 1500) requestAnimationFrame(tick);
    else res({ out, progs: window.__newProgs ?? [] });
  };
  requestAnimationFrame(tick);
}), [seg[0], seg[1], +secs * 1000]);
if (cdp) {
  // longest busy stretch (consecutive non-idle samples) and its heaviest functions (self time)
  const { profile: prof } = await cdp.send("Profiler.stop");
  const byId = new Map(prof.nodes.map((n) => [n.id, n]));
  let t = 0, best = { len: 0, i0: 0, i1: 0 }, run = { start: 0, i0: 0 };
  const times = prof.timeDeltas.map((d) => (t += d));
  prof.samples.forEach((id, i) => {
    const fn = byId.get(id).callFrame.functionName;
    const idle = fn === "(idle)" || fn === "(program)" || fn === "(garbage collector)";
    if (idle) { const len = times[i] - run.start; if (len > best.len) best = { len, i0: run.i0, i1: i }; run = { start: times[i], i0: i + 1 }; }
  });
  const self = new Map();
  for (let i = best.i0; i < best.i1; i++) {
    const cf = byId.get(prof.samples[i]).callFrame;
    const k = `${cf.functionName || "(anon)"} ${cf.url.split("/").slice(-2).join("/").replace(/\?.*/, "")}:${cf.lineNumber + 1}`;
    self.set(k, (self.get(k) ?? 0) + (times[i + 1] - times[i]) / 1000);
  }
  console.log(`  longest busy stretch: ${(best.len / 1000).toFixed(0)} ms; heaviest:`);
  [...self].sort((a, b) => b[1] - a[1]).slice(0, 12).forEach(([k, ms]) => console.log(`    ${ms.toFixed(1)} ms  ${k}`));
}
await b.close();
const progs = frames.progs;
frames = frames.out;
const dts = frames.slice(1).map((f) => f[0]).sort((a, b) => a - b);
const pct = (q) => dts[Math.floor(q * (dts.length - 1))];
const long = frames.filter((f, i) => i > 0 && f[0] > 20);
console.log(`${from} → ${to}: ${frames.length} frames, median ${pct(0.5).toFixed(1)} ms, p95 ${pct(0.95).toFixed(1)} ms, max ${dts.at(-1).toFixed(1)} ms, long frames (>20 ms): ${long.length}`);
for (const f of long.slice(0, 25)) {
  const i = frames.indexOf(f), prev = frames[i - 1] ?? f;
  const dProg = f[3] - prev[3], dTex = f[4] - prev[4], dGeo = f[5] - prev[5];
  console.log(`  ${f[0].toFixed(1)} ms at p=${f[1].toFixed(4)}   +programs ${dProg}  +textures ${dTex}  +geometries ${dGeo}`);
}
// p smoothness: the camera should advance monotonically without stalls/jumps
let stalls = 0, jumps = 0;
for (let i = 2; i < frames.length; i++) {
  const dp = frames[i][1] - frames[i - 1][1], dk = frames[i][2] - frames[i - 1][2];
  if (dk > 0 && Math.abs(dp) < 1e-7) stalls++;
  if (Math.abs(dp) > 0.004) jumps++;
}
console.log(`  p stalls (scrolling but camera didn't move): ${stalls}, p jumps (> 0.004 in one frame): ${jumps}`);
const errs = logs.filter((l) => /^(error|warning)/.test(l));
if (errs.length) console.log(`  console: ${errs.slice(0, 5).join(" | ")}`);
for (const [p, names] of progs) console.log(`  programs compiled at p=${p.toFixed(4)}: ${names.join("  ·  ")}`);
if (out) writeFileSync(out, JSON.stringify({ from, to, frames, logs }, null, 0));
