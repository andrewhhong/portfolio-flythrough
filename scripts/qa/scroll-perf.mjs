// Round 10 (the client: "Needs to scroll SMOOTH"): a scripted scroll-through of the whole flight that records EVERY frame and
// sums it up per transition and per hold, with numbers that stay valid over a remote-display session.
//
//   BASE=http://127.0.0.1:8825 node scripts/qa/scroll-perf.mjs <out.json> [--input=wheel|trackpad|touch]
//     [--speed=slow|normal|fast|<seconds for the whole flight>] [--runs=1] [--warm] [--gc] [--net=9mbps] [--query=…]
//     [--start=0] [--end=1] [--vsync=off]
//   BASES=a,b → runs each server in turn per run (A/B on the same machine load)
//
// Inputs (all through the page's real scroll path):
//   wheel    — a notched mouse wheel: 100 px ticks (Lenis smooths them), spaced to the speed
//   trackpad — a high-resolution wheel: small deltas every ~16 ms (a two-finger trackpad scroll)
//   touch    — touch drags (CDP synthesizeScrollGesture, gestureSourceType touch: native scroll, no Lenis smoothing),
//              screen-high strokes at the speed with a short finger lift between them
// Speeds: the whole flight in slow 240 s / normal 120 s / fast 50 s (or a number of seconds).
// Cold by default (a visitor: fresh profile, starts scrolling ~1 s after the scroll unlocks, places stream in while it
// flies); --warm waits for every locale first (steady state, no streaming).
//
// Per frame: the rAF interval (dt; includes the display / compositor), the CPU time spent in every rAF callback of
// the frame (R3F's frame incl. gl.render, gsap / Lenis, the app's own loops), the GPU time of every gl.render of the
// frame (EXT_disjoint_timer_query_webgl2 around each render: shadow + main + post passes and the uploads they do),
// GL program / texture / buffer call time, and the place the load gate is holding for. Long Animation Frames
// (>50 ms, with their scripts) are logged; --gc adds a light Chrome trace (V8 GC only) and the GC time per frame.
//
// Which numbers are valid over a screen-sharing app / a remote display: `work` (see --gpu) per frame does not include
// the display, so p95/p99 and the counts of work > 16.7 / > 33.3 ms are valid here. `dt` (rAF interval) includes the
// display capture's own GPU encoding, so dropped-frame counts from dt are an upper bound here (exact on a local display).
import { chromium } from "playwright-core";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startThrottleProxy } from "./throttle-proxy.mjs";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=").slice(1).join("=") ?? d;
const out = process.argv.slice(2).find((a) => !a.startsWith("--"));
const input = arg("input", "wheel"), speedArg = arg("speed", "normal"), runs = +arg("runs", "1");
const secs = { slow: 240, normal: 120, fast: 50 }[speedArg] ?? +speedArg;
const warm = process.argv.includes("--warm"), gcTrace = process.argv.includes("--gc");
const U0 = +arg("start", "0"), U1 = +arg("end", "1"), query = arg("query", "");
const bases = (process.env.BASES ?? process.env.BASE ?? "http://127.0.0.1:5173").split(",");
const net = arg("net", "fast");
const vsyncOff = arg("vsync", "on") === "off";
// --gpu=finish (default): a blocking 1-px readback after every render, GPU time = the wait; the frame's cost = its rAF CPU time,
// which then includes that wait (serialized CPU + GPU). --gpu=query: EXT_disjoint_timer_query (NOT valid on
// ANGLE/Metal: it reports queueing, 60-200 ms per 16.7 ms frame). --gpu=none: nothing.
const gpuMode = arg("gpu", "finish");
// --dpr=2 (default): a Retina Mac (the app renders at min(dpr, 1.5)); this remote display is dpr 1
const dpr = +arg("dpr", "2");
const proxy = net === "9mbps" ? await startThrottleProxy({ kbps: 9000, rttMs: 40 }) : null;

// in-page instrumentation, installed before any app script
const init = (gpuMode) => {
  const R = (window.__sp = { frames: [], loaf: [], gpuPending: [], gpu: new Map(), heap: [] });
  // GL call time per frame (programs / textures / buffers)
  const acc = { program: 0, texture: 0, buffer: 0, programs: 0, textures: 0, bytes: 0 };
  const wrap = (proto, names, bucket, count) => {
    for (const n of names) {
      const f = proto[n];
      if (!f) continue;
      proto[n] = function (...a) {
        const t = performance.now();
        try {
          return f.apply(this, a);
        } finally {
          acc[bucket] += performance.now() - t;
          if (count) count(n, a);
        }
      };
    }
  };
  // which program a slow status query / link was for (SHADER_NAME + a few defines), and who asked (stack)
  R.slow = [];
  R.links = [];
  const shaderName = new WeakMap(), progName = new WeakMap();
  for (const P of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype].filter(Boolean)) {
    const ss = P.shaderSource, at = P.attachShader;
    P.shaderSource = function (sh, src) {
      const m = /#define SHADER_NAME (\S+)/.exec(src);
      const defs = (src.match(/#define (USE_INSTANCING|USE_SHADOWMAP|USE_ALPHATEST|PROP_\w+|DEPTH_PACKING)\b/g) ?? []).map((d) => d.slice(8));
      shaderName.set(sh, `${m ? m[1] : "?"}${defs.length ? "[" + defs.slice(0, 4).join(",") + "]" : ""} ${src.length}`);
      return ss.call(this, sh, src);
    };
    P.attachShader = function (pr, sh) {
      if (shaderName.has(sh)) progName.set(pr, `${progName.get(pr) ?? ""}${progName.has(pr) ? " / " : ""}${shaderName.get(sh)}`);
      return at.call(this, pr, sh);
    };
    // round 10b: + the first-use calls (three's checkShaderErrors / getUniforms), which block on a parallel compile that
    // hasn't finished; for shader calls the name is the shader's
    for (const n of ["linkProgram", "getProgramParameter", "getProgramInfoLog", "getShaderInfoLog", "getShaderParameter", "getActiveUniform", "getUniformLocation"]) {
      const f = P[n];
      P[n] = function (pr, ...a) {
        const t = performance.now();
        const r = f.call(this, pr, ...a);
        const ms = performance.now() - t;
        if (n !== "linkProgram" && n !== "getProgramParameter") {
          if (ms > 4) R.slow.push([+t.toFixed(1), +ms.toFixed(1), n, a[0] ?? null, progName.get(pr) ?? shaderName.get(pr) ?? "?", (new Error().stack ?? "").split("\n").slice(2, +(globalThis.__SP_DEPTH ?? 10)).map((l) => l.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\/assets\//, "")).join(" < ")]);
          return r;
        }
        if (n === "linkProgram") R.links.push([+t.toFixed(1), (R.curObj ? `{${R.curObj()}} ` : "") + (progName.get(pr) ?? "?"), (new Error().stack ?? "").split("\n").slice(2, +(globalThis.__SP_DEPTH ?? 10)).map((l) => l.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\/assets\//, "")).join(" < ")]);
        if (ms > 15) R.slow.push([+t.toFixed(1), +ms.toFixed(1), n, a[0], progName.get(pr) ?? "?", (new Error().stack ?? "").split("\n").slice(2, 9).map((l) => l.trim().replace(/^at /, "").replace(/https?:\/\/[^/]+\/assets\//, "")).join(" < ")]);
        return r;
      };
    }
  }
  for (const P of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype].filter(Boolean)) {
    wrap(P, ["compileShader", "linkProgram", "getProgramParameter", "getShaderParameter", "getProgramInfoLog", "getShaderInfoLog"], "program", (n) => n === "linkProgram" && acc.programs++);
    wrap(P, ["texImage2D", "texSubImage2D", "texImage3D", "texSubImage3D", "texStorage2D", "texStorage3D", "compressedTexImage2D", "compressedTexSubImage2D", "compressedTexImage3D", "compressedTexSubImage3D", "generateMipmap", "copyTexSubImage2D"], "texture", (n) => /^(tex|compressedTex)Image/.test(n) && acc.textures++);
    wrap(P, ["bufferData", "bufferSubData"], "buffer", (n, a) => (acc.bytes += a[1]?.byteLength ?? 0));
  }
  // CPU time of every rAF callback, summed per frame (callbacks of one frame share its timestamp)
  const raf = window.requestAnimationFrame.bind(window);
  const cpu = new Map(), rend = new Map(), fin = new Map(), pAt = new Map(), px = new Uint8Array(4);
  let curTs = -1;
  window.requestAnimationFrame = (cb) =>
    raf((ts) => {
      curTs = ts;
      const t = performance.now();
      try {
        cb(ts);
      } finally {
        cpu.set(ts, (cpu.get(ts) ?? 0) + performance.now() - t);
      }
    });
  // Long Animation Frames (Chrome 123+): what ran in a frame over 50 ms
  try {
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        R.loaf.push({
          t: Math.round(e.startTime), dur: Math.round(e.duration), block: Math.round(e.blockingDuration ?? 0),
          render: e.renderStart ? Math.round(e.startTime + e.duration - e.renderStart) : 0,
          layout: e.styleAndLayoutStart ? Math.round(e.startTime + e.duration - e.styleAndLayoutStart) : 0,
          scripts: [...(e.scripts ?? [])].sort((a, b) => b.duration - a.duration).slice(0, 4).map((s) => `${Math.round(s.duration)} ${s.invokerType}:${s.invoker} ${s.sourceFunctionName || ""} ${(s.sourceURL || "").split("/").pop()}:${s.sourceCharPosition ?? ""}${s.forcedStyleAndLayoutDuration > 1 ? ` forcedLayout ${Math.round(s.forcedStyleAndLayoutDuration)}` : ""}`),
        });
    }).observe({ type: "long-animation-frame", buffered: true });
  } catch {
    /* no LoAF */
  }
  // GPU time per frame: a TIME_ELAPSED query around every gl.render (installed once the renderer exists)
  let gl = null, ext = null, active = false;
  const pool = [];
  // a 1x1 offscreen framebuffer to read back from (stream order makes it wait for everything before it; reading
  // the canvas's own drawing buffer instead costs a full-buffer copy)
  let fbo = null;
  const syncFbo = () => {
    if (fbo) return fbo;
    const tex = gl.createTexture(), tb = gl.getParameter(gl.TEXTURE_BINDING_2D), rb0 = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
    fbo = gl.createFramebuffer();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.bindTexture(gl.TEXTURE_2D, tb);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.READ_FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rb0);
    return fbo;
  };
  const hook = () => {
    const r3 = window.__gl;
    if (!r3 || r3.__spHooked) return;
    gl = r3.getContext();
    ext = gl.getExtension("EXT_disjoint_timer_query_webgl2");
    const render = r3.render.bind(r3);
    r3.__spHooked = true;
    // the object / material a render-path link is for
    const rbd = r3.renderBufferDirect.bind(r3);
    let cur = null;
    r3.renderBufferDirect = (camera, scene, geometry, material, object, group) => {
      cur = [object, material];
      try {
        return rbd(camera, scene, geometry, material, object, group);
      } finally {
        cur = null;
      }
    };
    R.curObj = () => {
      if (!cur) return null;
      const [o, m] = cur, path = [];
      for (let x = o; x && path.length < 6; x = x.parent) path.push(x.name || x.type);
      return `${path.join("<")} mat:${m.name || m.type}${m.isMeshDepthMaterial || m.isMeshDistanceMaterial ? "(shadow)" : ""} ${m.uuid.slice(0, 6)}`;
    };
    r3.render = (s, c) => {
      const t = performance.now();
      if (!pAt.has(curTs)) pAt.set(curTs, window.__p?.() ?? -1); // where the camera was drawn this frame
      let q = null;
      if (gpuMode === "query" && ext && !active) {
        q = pool.pop() ?? gl.createQuery();
        gl.beginQuery(ext.TIME_ELAPSED_EXT, q);
        active = true;
      }
      try {
        render(s, c);
        if (gpuMode === "finish") {
          // serialized: wait for the GPU to drain this render's commands (no CPU/GPU overlap: an honest per-frame cost
          // that the display can't inflate)
          // (gl.finish() doesn't block in Chrome; a synchronous 1-px readback of the default framebuffer does)
          const f0 = performance.now();
          const rb = gl.getParameter(gl.READ_FRAMEBUFFER_BINDING);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, syncFbo());
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          gl.bindFramebuffer(gl.READ_FRAMEBUFFER, rb);
          fin.set(curTs, (fin.get(curTs) ?? 0) + performance.now() - f0);
        }
      } finally {
        if (q) {
          gl.endQuery(ext.TIME_ELAPSED_EXT);
          active = false;
          R.gpuPending.push([curTs, q]);
        }
        rend.set(curTs, (rend.get(curTs) ?? 0) + performance.now() - t);
      }
    };
  };
  let last = 0, lastTs = -1, prev = { ...acc };
  let nProg = 0;
  R.progs = [];
  const tick = (now) => {
    hook();
    // every program three creates: its cache key and when (diagnostics: why a warm-up missed a variant)
    const P = window.__gl?.info?.programs;
    if (P && P.length > nProg) {
      for (let i = nProg; i < P.length; i++) R.progs.push([+performance.now().toFixed(1), P[i].cacheKey, P[i].name]);
      nProg = P.length;
    }
    // resolve finished GPU queries
    if (gl && ext && R.gpuPending.length) {
      const disjoint = gl.getParameter(ext.GPU_DISJOINT_EXT);
      const keep = [];
      for (const [f, q] of R.gpuPending) {
        if (!gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE)) {
          keep.push([f, q]);
          continue;
        }
        const ns = gl.getQueryParameter(q, gl.QUERY_RESULT);
        if (!disjoint) R.gpu.set(f, (R.gpu.get(f) ?? 0) + ns / 1e6);
        else R.gpu.set(f, NaN);
        pool.push(q);
      }
      R.gpuPending = keep;
    }
    if (last) {
      // the PREVIOUS frame is complete now: all its rAF callbacks ran
      const d = {};
      for (const k in acc) d[k] = +(acc[k] - prev[k]).toFixed(2);
      const c = cpu.get(lastTs) ?? 0, rr = rend.get(lastTs) ?? 0;
      if (gpuMode === "finish") R.gpu.set(lastTs, fin.get(lastTs) ?? 0);
      cpu.delete(lastTs);
      rend.delete(lastTs);
      fin.delete(lastTs);
      const pr = pAt.get(lastTs) ?? window.__p?.() ?? -1;
      pAt.delete(lastTs);
      R.frames.push([lastTs, +last.toFixed(2), 0, pr, +c.toFixed(2), +rr.toFixed(2), d.program, d.texture, d.buffer, d.programs, d.textures, d.bytes, window.__holding?.() ?? null]);
      prev = { ...acc };
    }
    // dt of the frame now starting
    if (R.frames.length) R.frames[R.frames.length - 1][2] = +(now - last).toFixed(2);
    if (R.frames.length % 60 === 0 && performance.memory) R.heap.push([Math.round(now), Math.round(performance.memory.usedJSHeapSize / 1e6)]);
    last = now;
    lastTs = now;
    raf(tick);
  };
  raf(tick);
};

const pct = (a, q) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))] : 0);

async function oneRun(base, k) {
  const dir = mkdtempSync(join(tmpdir(), "sp-"));
  const args = ["--use-angle=metal", ...(vsyncOff ? ["--disable-gpu-vsync", "--disable-frame-rate-limit"] : []), ...(proxy ? [`--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>"] : [])];
  const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", headless: false, args, viewport: { width: 1440, height: 900 }, deviceScaleFactor: dpr, hasTouch: input === "touch" });
  const pg = ctx.pages()[0] ?? (await ctx.newPage());
  if (process.env.SP_DEPTH) await pg.addInitScript((n) => { globalThis.__SP_DEPTH = n; Error.stackTraceLimit = n + 4; }, +process.env.SP_DEPTH);
  await pg.addInitScript(init, gpuMode);
  const errs = [];
  pg.on("pageerror", (e) => errs.push(e.stack?.slice(0, 700) ?? String(e)));
  const cdp = await ctx.newCDPSession(pg);
  if (gcTrace)
    await cdp.send("Tracing.start", { transferMode: "ReturnAsStream", traceConfig: { recordMode: "recordAsMuchAsPossible", includedCategories: ["disabled-by-default-v8.gc", "blink.user_timing", "__metadata"] } });
  await pg.goto(`${base}/${query ? `?${query}` : ""}`);
  await pg.waitForFunction(() => window.__story && window.__p && document.querySelector(".flight") && performance.getEntriesByName("critical-ready").length, null, { timeout: 180000 });
  const unlockMs = await pg.evaluate(() => Math.round(performance.getEntriesByName("critical-ready")[0].startTime));
  if (warm) {
    await pg.waitForFunction(() => window.__ready?.(), null, { timeout: 300000 });
    await pg.waitForTimeout(2000);
  } else await pg.waitForTimeout(1000);
  await pg.mouse.move(720, 450);
  const range = await pg.evaluate(() => document.querySelector(".flight").offsetHeight - innerHeight);
  const top = await pg.evaluate(() => document.querySelector(".flight").getBoundingClientRect().top + scrollY);
  if (U0 > 0) {
    await pg.evaluate((y) => window.__lenis ? window.__lenis.scrollTo(y, { immediate: true, force: true }) : window.scrollTo(0, y), top + U0 * range);
    await pg.waitForTimeout(3000);
  }
  const t0 = await pg.evaluate(() => (performance.mark("sp-start"), performance.now()));
  const dist = (U1 - U0) * range;
  const wall = Date.now();
  if (input === "touch") {
    // screen-high strokes; the gesture's own speed + a 60 ms lift, sized so the whole run takes `secs`
    const stroke = 600, n = Math.ceil(dist / stroke), per = (secs * 1000) / n;
    const speed = Math.round(stroke / Math.max(0.05, (per - 60) / 1000));
    for (let i = 0; i < n; i++) {
      await cdp.send("Input.synthesizeScrollGesture", { x: 720, y: 700, yDistance: -Math.min(stroke, dist - i * stroke), speed, gestureSourceType: "touch", preventFling: true, repeatCount: 1 });
      const due = wall + (i + 1) * per - Date.now();
      if (due > 0) await pg.waitForTimeout(due);
    }
  } else {
    const every = input === "trackpad" ? 16 : Math.max(16, Math.round((secs * 1000 * 100) / dist)); // wheel: 100 px notches
    const ticks = Math.round((secs * 1000) / every), step = dist / ticks;
    for (let i = 0; i < ticks; i++) {
      await cdp.send("Input.dispatchMouseEvent", { type: "mouseWheel", x: 720, y: 450, deltaX: 0, deltaY: step });
      const due = wall + (i + 1) * every - Date.now();
      if (due > 0) await pg.waitForTimeout(due);
    }
  }
  await pg.waitForTimeout(3000); // the damped camera catches up
  const data = await pg.evaluate((t0) => {
    const R = window.__sp;
    return {
      frames: R.frames.filter((f) => f[1] >= t0).map((f) => [...f, R.gpu.get(f[0]) ?? null]),
      loaf: R.loaf.filter((l) => l.t >= t0),
      slow: R.slow.filter((x) => x[0] >= t0),
      links: R.links.filter((x) => x[0] >= t0),
      progs: R.progs,
      heap: R.heap.filter((h) => h[0] >= t0),
      beats: window.__story.beats.map((b) => ({ id: b.id, travelStart: b.travelStart, holdStart: b.holdStart, holdEnd: b.holdEnd })),
      quality: window.__quality?.(),
      dpr: window.__gl?.getPixelRatio?.(),
    };
  }, t0);
  let gc = null;
  if (gcTrace) {
    const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
    await cdp.send("Tracing.end");
    const { stream } = await done;
    const chunks = [];
    for (;;) {
      const { data: d, eof } = await cdp.send("IO.read", { handle: stream, size: 1 << 22 });
      chunks.push(d);
      if (eof) break;
    }
    const raw = JSON.parse(chunks.join(""));
    gc = gcEvents(raw.traceEvents ?? raw, t0);
  }
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
  return { base, run: k, unlockMs, ...data, gc, errs };
}

// top-level GC pause events on the main thread (disabled-by-default-v8.gc)
const GC_TOP = /^(V8\.GC_SCAVENGER|V8\.GC_MARK_COMPACTOR|V8\.GC_MC_INCREMENTAL|V8\.GC_MC_INCREMENTAL_FINALIZE|V8\.GC_MINOR_MARK_SWEEPER|V8\.GCScavenger|V8\.GCFinalizeMC|V8\.GCIncrementalMarking|MinorGC|MajorGC)$/;
/** GC pauses on the renderer main thread, in performance.now() ms (via the sp-start mark). */
function gcEvents(ev, t0) {
  const mark = ev.find((e) => e.name === "sp-start");
  if (!mark) return [];
  const off = mark.ts / 1000 - t0;
  const main = ev.find((e) => e.ph === "M" && e.name === "thread_name" && e.pid === mark.pid && e.args.name === "CrRendererMain")?.tid;
  if (process.env.SP_GCNAMES) console.log("gc names:", [...new Set(ev.filter((e) => e.pid === mark.pid && e.tid === main && e.ph === "X").map((e) => e.name))].slice(0, 60).join(", "));
  const top = ev.filter((e) => e.pid === mark.pid && e.tid === main && e.ph === "X" && GC_TOP.test(e.name));
  // union of intervals
  const iv = top.map((e) => [e.ts / 1000 - off, (e.ts + e.dur) / 1000 - off, e.name]).sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const x of iv) {
    const l = merged.at(-1);
    if (l && x[0] <= l[1]) (l[1] = Math.max(l[1], x[1])), l[2].add(x[2]);
    else merged.push([x[0], x[1], new Set([x[2]])]);
  }
  return merged.map(([a, b, n]) => [+a.toFixed(1), +(b - a).toFixed(2), [...n].join("+")]);
}

// frame row: [idx, t, dt, p, cpu, render, program, texture, buffer, links, texUploads, bytes, holding, gpu]
function summarize(r) {
  const segOf = (p) => {
    for (let i = r.beats.length - 1; i >= 0; i--) {
      const b = r.beats[i];
      if (p >= b.holdStart) return p <= b.holdEnd ? `hold ${b.id}` : `after ${b.id}`;
      if (p >= b.travelStart) return `→ ${b.id}`;
    }
    return "start";
  };
  const gcBy = (t, dt) => (r.gc ?? []).reduce((s, [a, d]) => s + Math.max(0, Math.min(t, a + d) - Math.max(t - dt, a)), 0);
  const rows = r.frames.map((f) => {
    const work = gpuMode === "finish" ? f[4] : Math.max(f[4], f[13] ?? 0);
    return { t: f[1], dt: f[2], p: f[3], cpu: f[4], render: f[5], gl: f[6] + f[7] + f[8], links: f[9], tex: f[10], bytes: f[11], held: f[12], gpu: f[13], work, gc: r.gc ? gcBy(f[1] + f[2], f[2]) : null, seg: segOf(f[3]) };
  });
  // judder: the camera's speed per DISPLAYED frame (Δp of the drawn camera / the frame's own interval) against its local
  // median (9 frames). Uneven steps at an even frame rate read as judder. Only frames that move (|v| > 2% of the
  // run's median moving speed) and aren't dropped (dt < 25 ms) count.
  const v = rows.map((x, i) => (i && x.dt > 0 ? (x.p - rows[i - 1].p) / rows[i - 1].dt : 0));
  const moving = v.map(Math.abs).filter((x) => x > 0).sort((a, b) => a - b);
  const vRef = moving[Math.floor(moving.length / 2)] ?? 0;
  rows.forEach((x, i) => {
    if (i < 5 || i > rows.length - 5 || Math.abs(v[i]) < 0.02 * vRef || rows[i - 1].dt > 25) return;
    const w = v.slice(i - 4, i + 5).sort((a, b) => a - b)[4];
    if (Math.abs(w) < 0.02 * vRef) return;
    x.jit = Math.abs(v[i] - w) / Math.abs(w);
  });
  const stat = (list) => {
    const dt = list.map((x) => x.dt), w = list.map((x) => x.work), g = list.filter((x) => x.gpu != null && !Number.isNaN(x.gpu)).map((x) => x.gpu), c = list.map((x) => x.cpu);
    return {
      frames: list.length,
      dtP95: +pct(dt, 0.95).toFixed(1), dtP99: +pct(dt, 0.99).toFixed(1), dropped: dt.filter((d) => d > 25).length, over33: dt.filter((d) => d > 33.4).length,
      workP95: +pct(w, 0.95).toFixed(1), workP99: +pct(w, 0.99).toFixed(1), workMax: +Math.max(0, ...w).toFixed(1), work16: w.filter((x) => x > 16.7).length, work33: w.filter((x) => x > 33.3).length,
      cpuP95: +pct(c, 0.95).toFixed(1), gpuP50: +pct(g, 0.5).toFixed(1), gpuP95: +pct(g, 0.95).toFixed(1),
      heldMs: Math.round(list.reduce((s, x) => s + (x.held ? x.dt : 0), 0)),
      // judder: median and p95 relative step error, and the share of moving frames off by more than 25%
      jitMed: +(pct(list.filter((x) => x.jit != null).map((x) => x.jit), 0.5) * 100).toFixed(1),
      jitP95: +(pct(list.filter((x) => x.jit != null).map((x) => x.jit), 0.95) * 100).toFixed(1),
      jit25: list.filter((x) => x.jit > 0.25).length,
      gcMs: r.gc ? +list.reduce((s, x) => s + x.gc, 0).toFixed(0) : null,
    };
  };
  const segs = {};
  for (const x of rows) (segs[x.seg] ??= []).push(x);
  const perSeg = Object.fromEntries(Object.entries(segs).map(([k, v]) => [k, stat(v)]));
  const worst = [...rows].sort((a, b) => b.work - a.work).slice(0, 15).map((x) => ({ t: Math.round(x.t), p: +x.p.toFixed(4), seg: x.seg, work: +x.work.toFixed(1), cpu: x.cpu, gpu: x.gpu == null ? null : +x.gpu.toFixed(1), gl: +x.gl.toFixed(1), links: x.links, tex: x.tex, mb: +(x.bytes / 1e6).toFixed(1), gc: x.gc == null ? null : +x.gc.toFixed(1), dt: x.dt }));
  const heap = (r.heap ?? []).map((h) => h[1]);
  return {
    all: stat(rows),
    perSeg,
    worst,
    loaf: (r.loaf ?? []).sort((a, b) => b.dur - a.dur).slice(0, 15),
    heap: heap.length ? { min: Math.min(...heap), max: Math.max(...heap), end: heap.at(-1) } : null,
    gcTotal: r.gc ? { pauses: r.gc.length, ms: +r.gc.reduce((s, g) => s + g[1], 0).toFixed(0), over5: r.gc.filter((g) => g[1] > 5).length, max: +Math.max(0, ...r.gc.map((g) => g[1])).toFixed(1) } : null,
  };
}

// --table=a.json[,b.json…]: re-score saved runs (no browser unless a file lacks the beat table: then from BASE) and
// print one markdown row per segment, all runs of a file pooled (counts per scroll-through = pooled / runs)
const tableFiles = arg("table", "");
if (tableFiles) {
  const { readFileSync } = await import("node:fs");
  let beats = null;
  const getBeats = async () => {
    if (beats) return beats;
    const ctx = await chromium.launchPersistentContext(mkdtempSync(join(tmpdir(), "sp-")), { channel: "chrome", headless: false, args: ["--use-angle=metal"] });
    const pg = ctx.pages()[0] ?? (await ctx.newPage());
    await pg.goto((bases[0] ?? "http://127.0.0.1:8825") + "/");
    await pg.waitForFunction(() => window.__story, null, { timeout: 120000 });
    beats = await pg.evaluate(() => window.__story.beats.map((b) => ({ id: b.id, travelStart: b.travelStart, holdStart: b.holdStart, holdEnd: b.holdEnd })));
    await ctx.close();
    return beats;
  };
  for (const f of tableFiles.split(",")) {
    const d = JSON.parse(readFileSync(f, "utf8"));
    const rs = d.results;
    for (const r of rs) r.beats ??= await getBeats();
    const pooled = { ...rs[0], frames: rs.flatMap((r) => r.frames), loaf: [], heap: [], gc: rs.every((r) => r.gc) ? rs.flatMap((r) => r.gc) : null };
    const s = summarize(pooled), n = rs.length, per = (x) => +(x / n).toFixed(1);
    console.log(`\n### ${f} (${n} runs, ${d.input} ${d.secs}s)`);
    const a = s.all;
    console.log(`ALL: work p95 ${a.workP95} p99 ${a.workP99} max ${a.workMax} · per scroll-through: work>16.7 ${per(a.work16)} >33 ${per(a.work33)} · dt>25 ${per(a.dropped)} dt>33 ${per(a.over33)} · judder p95 ${a.jitP95}% frames>25% ${per(a.jit25)}`);
    for (const r of rs) { const x = summarize(r).all; console.log(`  run ${r.run}: work max ${x.workMax} >16.7 ${x.work16} · dt>25 ${x.dropped} >33 ${x.over33} · judder p95 ${x.jitP95}% >25% ${x.jit25} · unlock ${r.unlockMs}`); }
    console.log("| segment | frames/run | work p95 | work p99 | work >16.7 /run | dt >33 /run |\n|---|---|---|---|---|---|");
    for (const [seg, v] of Object.entries(s.perSeg)) console.log(`| ${seg} | ${Math.round(v.frames / n)} | ${v.workP95} | ${v.workP99} | ${per(v.work16)} | ${per(v.over33)} |`);
  }
  process.exit(0);
}

const results = [];
for (let k = 0; k < runs; k++)
  for (const base of bases) {
    const r = await oneRun(base, k);
    const s = summarize(r);
    const a = s.all;
    console.log(`\n${base} run ${k} [${input} ${secs}s${warm ? " warm" : " cold"}${net !== "fast" ? " " + net : ""}${query ? " ?" + query : ""}] unlock ${r.unlockMs} ms, tier ${r.quality?.tier} dpr ${r.dpr}`);
    console.log(`  ALL ${a.frames} frames · work p95 ${a.workP95} p99 ${a.workP99} max ${a.workMax} · work>16.7 ${a.work16} >33 ${a.work33} · gpu p50 ${a.gpuP50} p95 ${a.gpuP95} · cpu p95 ${a.cpuP95} · dt p95 ${a.dtP95} p99 ${a.dtP99} dropped(>25) ${a.dropped} >33 ${a.over33} · judder med ${a.jitMed}% p95 ${a.jitP95}% >25% ${a.jit25} · held ${a.heldMs} ms${a.gcMs != null ? ` · gc ${a.gcMs} ms` : ""}`);
    for (const [seg, v] of Object.entries(s.perSeg)) console.log(`  ${seg.padEnd(30)} ${String(v.frames).padStart(5)} fr  work p95 ${String(v.workP95).padStart(5)} p99 ${String(v.workP99).padStart(5)} >16.7 ${String(v.work16).padStart(3)} >33 ${String(v.work33).padStart(3)}  gpu p95 ${String(v.gpuP95).padStart(5)}  cpu p95 ${String(v.cpuP95).padStart(5)}  dt p99 ${String(v.dtP99).padStart(5)} >33 ${String(v.over33).padStart(3)}${v.heldMs ? ` held ${v.heldMs}` : ""}${v.gcMs ? ` gc ${v.gcMs}` : ""}`);
    console.log("  worst frames:");
    for (const w of s.worst.slice(0, 10)) console.log(`    ${String(w.work).padStart(6)} ms  ${w.seg.padEnd(28)} p ${w.p}  cpu ${w.cpu} gpu ${w.gpu} gl ${w.gl}${w.links ? ` links ${w.links}` : ""}${w.tex ? ` tex ${w.tex}` : ""}${w.mb ? ` ${w.mb} MB` : ""}${w.gc ? ` gc ${w.gc}` : ""} dt ${w.dt}`);
    if (s.loaf.length) console.log("  long animation frames:");
    for (const l of s.loaf.slice(0, 8)) console.log(`    ${l.dur} ms (block ${l.block}, render ${l.render}, layout ${l.layout}) ${l.scripts.join(" | ")}`);
    for (const x of (r.slow ?? []).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  slow ${x[2]}(${x[3]}) ${x[1]} ms at ${Math.round(x[0])}: ${x[4]}\n      ${x[5]}`);
    if (r.links?.length) {
      console.log(`  programs linked mid-flight: ${r.links.length}`);
      const by = new Map();
      for (const [t, name, st] of r.links) {
        const k = `${name.replace(/ \d+( \/|$)/g, "$1")} @ ${st.split(" < ").slice(0, 4).join(" < ")}`;
        by.set(k, [...(by.get(k) ?? []), Math.round(t)]);
      }
      for (const [k, ts] of [...by].sort((a, b) => b[1].length - a[1].length).slice(0, 25)) console.log(`    ${ts.length}× t ${ts.slice(0, 4).join(",")}  ${k.slice(0, 400)}`);
    }
    if (s.gcTotal) console.log(`  gc: ${JSON.stringify(s.gcTotal)}  heap MB ${JSON.stringify(s.heap)}`);
    if (r.errs.length) console.log("  errors:", r.errs.slice(0, 3));
    results.push({ base, run: k, slow: r.slow, links: r.links, progs: r.progs, unlockMs: r.unlockMs, quality: r.quality, dpr: r.dpr, summary: s, frames: r.frames, gc: r.gc, beats: r.beats });
  }
if (out) writeFileSync(out, JSON.stringify({ input, secs, warm, net, query, bases, results }));
proxy?.close?.();
process.exit(0);
