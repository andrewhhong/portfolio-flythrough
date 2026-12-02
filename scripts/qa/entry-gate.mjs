// Scene-entry frame-time GATE (round nov26e, bug #80): a cold first visit on a PRODUCTION build, scrolled
// through the whole flight at a steady reader's pace, FAILS if any frame takes longer than LIMIT ms.
//   BASE=http://127.0.0.1:5191 node scripts/qa/entry-gate.mjs [secsPerBeat=4] [out.json] [--limit=50] [--dwell=1] [--profile] [--show=ms] [--verbose]
//     [--pw=ENV_VAR (sign in through the password gate)] [--kbps=9000 --rtt=60 (throttled: e.g. Fast 4G; nov29 #94)]
// Like a real visitor it starts scrolling as soon as the loader hands over (later locales still streaming
// in) and waits while the camera is held at a locale that isn't ready yet (journey.gateP: the clock of the
// scripted scroll pauses). Every frame is attributed to the beat whose span (travel + hold) it falls in.
// Each long frame is broken down by where its main-thread time went: WebGL program compile/link calls,
// texture uploads, buffer uploads (wrapped GL entry points), the rest of the JS (with --profile: the
// heaviest self-time functions in that frame's window, from a CDP CPU profile aligned to the page clock).
import { chromium } from "playwright-core";
import { writeFileSync } from "node:fs";
import { startThrottleProxy } from "./throttle-proxy.mjs";

const flags = Object.fromEntries(process.argv.slice(2).filter((a) => a.startsWith("--")).map((a) => { const [k, v] = a.slice(2).split("="); return [k, v ?? true]; }));
const [secs = "4", out] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const LIMIT = +(flags.limit ?? 50);
const DWELL = +(flags.dwell ?? 1); // seconds paused at each beat's hold (a reader taking in the caption)
const base = process.env.BASE ?? "http://127.0.0.1:5191";

const proxy = flags.kbps ? await startThrottleProxy({ kbps: +flags.kbps, rttMs: +(flags.rtt ?? 60) }) : null;
const net = proxy ? [`--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>"] : [];
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-angle=metal", "--disk-cache-size=1", ...net] });
const ctx = await b.newContext({ viewport: { width: 1440, height: 900 } });
const pg = await ctx.newPage();
if (flags.pw && process.env[flags.pw]) {
  await pg.goto(base + "/");
  await pg.fill("input[type=password]", process.env[flags.pw]);
  await Promise.all([pg.waitForNavigation(), pg.press("input[type=password]", "Enter")]);
}
const logs = [];
pg.on("console", (m) => { if (m.text().startsWith("[gate]")) { if (flags.verbose) console.log(m.text()); } else logs.push(`${m.type()}: ${m.text()}`); });
pg.on("pageerror", (e) => logs.push(`error: ${e.message}`));
// time spent in the GL entry points that can block the main thread
await pg.addInitScript(() => {
  const cats = {
    prog: ["compileShader", "linkProgram", "getProgramParameter", "getShaderParameter", "getProgramInfoLog", "getShaderInfoLog", "getActiveUniform", "getActiveAttrib", "getUniformLocation", "getAttribLocation", "getUniformBlockIndex", "getActiveUniformBlockParameter"],
    tex: ["texImage2D", "texSubImage2D", "compressedTexImage2D", "compressedTexSubImage2D", "texStorage2D", "texImage3D", "texSubImage3D", "compressedTexSubImage3D", "texStorage3D", "generateMipmap"],
    buf: ["bufferData", "bufferSubData"],
    sync: ["readPixels", "finish", "clientWaitSync", "getError"],
  };
  const acc = (window.__glt = { prog: 0, tex: 0, buf: 0, sync: 0, texBytes: 0, bufBytes: 0 });
  for (const C of [window.WebGL2RenderingContext, window.WebGLRenderingContext]) {
    if (!C) continue;
    for (const [cat, names] of Object.entries(cats)) for (const n of names) {
      const f = C.prototype[n];
      if (!f) continue;
      C.prototype[n] = function (...a) {
        const t = performance.now();
        try { return f.apply(this, a); } finally {
          acc[cat] += performance.now() - t;
          if (cat === "buf") { const d = a[1]; acc.bufBytes += typeof d === "number" ? d : d?.byteLength ?? 0; }
          else if (cat === "tex") { const d = a[a.length - 1]; acc.texBytes += d?.byteLength ?? (d?.width ?? 0) * (d?.height ?? 0) * 4; }
        }
      };
    }
  }
});
const cdp = flags.profile ? await ctx.newCDPSession(pg) : null;
if (cdp) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 250 }); await cdp.send("Profiler.start"); }
const tNav = Date.now();
await pg.goto(base + "/");
// hand-off: the opening scene is ready and the loader has gone ("Scroll to begin")
await pg.waitForFunction(() => window.__story && window.__p && window.__load?.().critical && !document.querySelector(".loader"), null, { timeout: 120000, polling: 100 });
const handoff = (Date.now() - tNav) / 1000;
await pg.waitForTimeout(800);
const beats = await pg.evaluate(() => window.__story.beats.map((q) => ({ id: q.id, holdMid: q.holdMid, travelStart: q.travelStart })));
// sync marker for the CPU profile: a named busy loop at a known page time
const syncT = await pg.evaluate(() => { const t = performance.now(); (function __syncMark() { while (performance.now() - t < 12); })(); return t; });
const res = await pg.evaluate(([B, secsPerBeat, dwell]) => new Promise((done) => {
  const f = document.querySelector(".flight");
  const top = f.getBoundingClientRect().top + scrollY, max = f.offsetHeight - innerHeight;
  const u0 = B[0].holdMid, uEnd = B[B.length - 1].holdMid;
  // scroll position as a function of "reading time": holdMid(i) → holdMid(i+1) in secsPerBeat seconds
  // each hop: `dwell` s reading the caption at the hold, then the travel to the next beat (smoothstep ease)
  const uAt = (s) => { const i = Math.floor(s / secsPerBeat); if (i >= B.length - 1) return uEnd; const k = Math.max(0, (s / secsPerBeat - i) * secsPerBeat - dwell) / (secsPerBeat - dwell); const e = k * k * (3 - 2 * k); return B[i].holdMid + (B[i + 1].holdMid - B[i].holdMid) * e; };
  const frames = [], held = [];
  const g = window.__glt;
  let last = performance.now(), clock = 0, settle = 0, prev = { ...g }, holdRun = 0, nProg = window.__gl?.info?.programs?.length ?? 0;
  const tick = (now) => {
    const dt = now - last;
    const gl = window.__gl?.info;
    const L = window.__load();
    // a real visitor waits while the "loading" pill shows: the reading clock pauses
    if (L.holding) { held.push(now); holdRun ||= now; } else { clock += Math.min(dt, 100) / 1000; holdRun = 0; }
    window.scrollTo(0, top + uAt(clock) * max);
    const pNow = window.__p();
    // which programs appeared (name + the tail of the cache key: custom keys like "|curved", "surround-…")
    const np = gl?.programs?.length ?? 0, newProgs = np > nProg ? gl.programs.slice(nProg).map((q) => `${q.name}${"[" + (q.cacheKey ?? "").split(",").slice(-2).join(",").slice(-60) + "]"}`) : null;
    nProg = np;
    frames.push({ t0: last, t1: now, dt, p: pNow, mv: Math.abs(pNow - (frames.at(-1)?.p ?? pNow)) > 2e-6, newProgs, hold: L.holding, progs: gl?.programs?.length ?? 0, tex: gl?.memory?.textures ?? 0, geo: gl?.memory?.geometries ?? 0, prog: g.prog - prev.prog, texMs: g.tex - prev.tex, buf: g.buf - prev.buf, sync: g.sync - prev.sync, texB: g.texBytes - prev.texBytes, bufB: g.bufBytes - prev.bufBytes });
    prev = { ...g };
    last = now;
    if (uAt(clock) >= uEnd && Math.abs(window.__p() - uEnd) < 1e-3) settle++;
    if (frames.length % 120 === 0) console.log(`[gate] t=${((now - frames[0].t0) / 1000).toFixed(0)}s clock=${clock.toFixed(1)} p=${window.__p().toFixed(4)} hold=${L.holding} ready=${L.ready.join(",")} pending=${L.pending} staging=${L.staging}`);
    const stuck = holdRun && now - holdRun > 90000 ? L.holding : null;
    if (settle < 90 && !stuck && now - frames[0].t0 < 400000) requestAnimationFrame(tick);
    else done({ frames, heldMs: held.reduce((a, t, i) => a + (i ? Math.min(100, t - held[i - 1]) : 0), 0), stuck, end: { p: window.__p(), load: L } });
  };
  requestAnimationFrame((t) => { last = t; requestAnimationFrame(tick); });
}), [beats, +secs, DWELL]);

let prof = null;
if (cdp) {
  const { profile } = await cdp.send("Profiler.stop");
  const byId = new Map(profile.nodes.map((n) => [n.id, n]));
  let t = profile.startTime;
  const times = profile.timeDeltas.map((d) => (t += d) / 1000); // ms, profiler clock
  const iSync = profile.samples.findIndex((id) => byId.get(id).callFrame.functionName === "__syncMark");
  const offset = iSync >= 0 ? syncT - times[iSync] : null; // page time = profiler time + offset
  prof = { byId, times, samples: profile.samples, offset };
}
await b.close();
proxy?.close();

const { frames } = res;
const beatOf = (p) => { let k = 0; for (let i = 0; i < beats.length; i++) if (p >= beats[i].travelStart) k = i; return k; };
const per = beats.map((q) => ({ id: q.id, n: 0, over33: 0, overLimit: 0, moving: 0, max: 0, worst: null }));
for (const fr of frames.slice(2)) {
  const r = per[beatOf(fr.p)];
  r.n++;
  if (fr.dt > 33.4) r.over33++;
  if (fr.dt > LIMIT) r.overLimit++;
  if (fr.dt > LIMIT && (fr.mv || frames[frames.indexOf(fr) - 1]?.mv)) r.moving++;
  if (fr.dt > r.max) { r.max = fr.dt; r.worst = fr; }
}
const topFns = (fr) => {
  if (!prof || prof.offset == null) return "";
  const self = new Map();
  for (let i = 0; i < prof.samples.length - 1; i++) {
    const tp = prof.times[i] + prof.offset;
    if (tp < fr.t0 || tp > fr.t1) continue;
    const cf = prof.byId.get(prof.samples[i]).callFrame;
    const k = `${cf.functionName || "(anon)"} ${cf.url.split("/").pop().replace(/\?.*/, "")}:${cf.lineNumber + 1}`;
    self.set(k, (self.get(k) ?? 0) + (prof.times[i + 1] - prof.times[i]));
  }
  return [...self].filter(([k]) => !/^\((idle|program)\)/.test(k)).sort((a, b) => b[1] - a[1]).slice(0, 6).map(([k, ms]) => `${ms.toFixed(0)}ms ${k}`).join(" · ");
};
const dts = frames.slice(2).map((f) => f.dt).sort((a, b) => a - b);
const pct = (q) => dts[Math.floor(q * (dts.length - 1))];
console.log(`entry gate @ ${base}${proxy ? ` (${flags.kbps} kbps / ${flags.rtt ?? 60} ms)` : ""}: hand-off ${handoff.toFixed(1)} s, ${frames.length} frames, ${secs} s/beat (dwell ${DWELL} s), median ${pct(0.5).toFixed(1)} ms, p99 ${pct(0.99).toFixed(1)} ms, max ${dts.at(-1).toFixed(1)} ms, held at gates ${(res.heldMs / 1000).toFixed(1)} s`);
console.log(`beat                       frames  >33ms  >${LIMIT}ms  (moving)   max`);
for (const r of per) console.log(`${r.id.padEnd(26)} ${String(r.n).padStart(6)} ${String(r.over33).padStart(6)} ${String(r.overLimit).padStart(7)} ${String(r.moving).padStart(9)} ${r.max.toFixed(0).padStart(6)}`);
const long = frames.slice(2).filter((f) => f.dt > Math.min(LIMIT, +(flags.show ?? LIMIT)));
console.log(`\nframes > ${Math.min(LIMIT, +(flags.show ?? LIMIT))} ms (${long.length}):`);
for (const f of long.slice(0, 60)) {
  // the tick runs after the frame's render: a long frame's render was recorded by the PREVIOUS tick, the
  // tasks between that tick and this frame by this one (both summed)
  const i = frames.indexOf(f), a = frames[i - 1] ?? f, pr = frames[i - 2] ?? a;
  const w = Object.fromEntries(["prog", "texMs", "texB", "buf", "bufB", "sync"].map((k) => [k, a[k] + f[k]]));
  Object.assign(w, { progs: f.progs, tex: f.tex, geo: f.geo });
  const fns = topFns(f);
  console.log(`  ${f.dt.toFixed(0).padStart(4)} ms p=${f.p.toFixed(4)} ${beats[beatOf(f.p)].id}${f.mv || frames[i - 1]?.mv ? " MOVING" : " at rest"}${f.hold ? ` (held:${f.hold})` : ""}  gl: prog ${w.prog.toFixed(0)} tex ${w.texMs.toFixed(0)} (${(w.texB / 1e6).toFixed(1)}MB) buf ${w.buf.toFixed(0)} (${(w.bufB / 1e6).toFixed(1)}MB) sync ${w.sync.toFixed(0)}  +prog ${w.progs - pr.progs} +tex ${w.tex - pr.tex} +geo ${w.geo - pr.geo}${fns ? `\n        js: ${fns}` : ""}${[a, f].some((x) => x.newProgs) ? `\n        new programs: ${[a, f].flatMap((x) => x.newProgs ?? []).join(" · ")}` : ""}`);
}
const errs = logs.filter((l) => /^(error|warning)/.test(l));
if (errs.length) console.log(`console: ${errs.slice(0, 5).join(" | ")}`);
if (out) writeFileSync(out, JSON.stringify({ base, secs, per, frames, logs }, null, 0));
const fails = per.filter((r) => r.overLimit > 0);
if (res.stuck) { console.log(`\nFAIL: held at the ${res.stuck} gate for > 90 s (never became ready): ${JSON.stringify(res.end)}`); process.exit(2); }
console.log(fails.length ? `\nFAIL: ${fails.reduce((a, r) => a + r.overLimit, 0)} frame(s) > ${LIMIT} ms in ${fails.map((r) => r.id).join(", ")}` : `\nPASS: no frame > ${LIMIT} ms`);
process.exit(fails.length ? 1 : 0);
