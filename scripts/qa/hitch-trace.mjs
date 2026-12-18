// Round 8 (the client: "a little laggy or gets stuck for a second every now and then"): a full scroll-through of the
// flight as a visitor does it — fresh profile, cold load, real wheel input (through Lenis), vsync on — logging every
// frame over HITCH ms (default 50) with its cause.
//   BASE=http://127.0.0.1:8825 node scripts/qa/hitch-trace.mjs <out.json> [--secs=150] [--runs=1] [--trace] [--hitch=50]
//     [--start=0.0] [--end=1.0] [--query=look=r6] [--net=9mbps] [--cpu (with --trace: a CPU profile too)]
// Every run: the in-page WebGL calls are timed per frame (program compile / link / status queries, texture uploads,
// buffer uploads), as is the renderer's whole render call. --trace adds a Chrome trace (main thread, GPU process, GC,
// layout / style, input handlers, image decode, a 1 ms CPU profile) and attributes each hitch to the largest of:
//   program (shader compile + link), texture (upload), buffer (geometry upload), gc, layout (style + layout + paint),
//   input (wheel / scroll handlers), decode (image decode on the main thread), worker (a worker's reply handled on the
//   main thread), js (other main-thread script: the top
//   functions by self time), gpu (main thread idle, GPU process busy: pipeline builds, uploads), idle (neither).
// Without --trace the same buckets come from the GL counters + the render call only (gc / layout / gpu unknown).
import { chromium } from "playwright-core";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { startThrottleProxy } from "./throttle-proxy.mjs";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const out = process.argv.slice(2).find((a) => !a.startsWith("--"));
const secs = +arg("secs", "150"), runs = +arg("runs", "1"), HITCH = +arg("hitch", "50"), trace = process.argv.includes("--trace");
const U0 = +arg("start", "0"), U1 = +arg("end", "1"), query = arg("query", "");
const base = process.env.BASE ?? "http://127.0.0.1:5173";
// --net=9mbps: a visitor's connection (9 Mbps, 40 ms RTT; the About-load harness's profile), so places stream in while
// the camera flies (on the local server everything has landed before the camera gets there)
const net = arg("net", "fast");
const proxy = net === "9mbps" ? await startThrottleProxy({ kbps: 9000, rttMs: 40 }) : null;

// in-page: GL call timing per frame + the frame log (installed before any app script)
const init = () => {
  const acc = { program: 0, texture: 0, buffer: 0, programs: 0, textures: 0, bytes: 0 };
  window.__r8 = { acc, frames: [], marks: [] };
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
  // which program a slow call was for: SHADER_NAME (three's material type / name) and the custom cache key hints
  // in the source, so a link stall can be pinned on a material
  window.__r8.slow = [];
  const shaderName = new WeakMap(), progName = new WeakMap();
  for (const P of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype].filter(Boolean)) {
    const ss = P.shaderSource, at = P.attachShader;
    P.shaderSource = function (sh, src) {
      const m = /#define SHADER_NAME (\S+)/.exec(src);
      const defs = (src.match(/#define (USE_INSTANCING|USE_COLOR|USE_MAP|USE_SHADOWMAP|USE_ALPHATEST|DOUBLE_SIDED|USE_TRANSMISSION)\b/g) ?? []).map((d) => d.slice(8));
      shaderName.set(sh, `${m ? m[1] : "?"}${defs.length ? "[" + defs.join(",") + "]" : ""}${/aFac|seedBias|gl_InstanceID\) \+ 0\.5/.test(src) ? "+bias" : ""} ${src.length}`);
      return ss.call(this, sh, src);
    };
    P.attachShader = function (pr, sh) {
      if (shaderName.has(sh)) progName.set(pr, `${progName.get(pr) ?? ""}${progName.has(pr) ? " / " : ""}${shaderName.get(sh)}`);
      return at.call(this, pr, sh);
    };
    for (const n of ["linkProgram", "getProgramParameter", "useProgram"]) {
      const f = P[n];
      P[n] = function (pr, ...a) {
        const t = performance.now();
        const r = f.call(this, pr, ...a);
        const ms = performance.now() - t;
        if (ms > 15) window.__r8.slow.push([+t.toFixed(1), +ms.toFixed(1), n, progName.get(pr) ?? "?"]);
        return r;
      };
    }
  }
  for (const P of [window.WebGL2RenderingContext?.prototype, window.WebGLRenderingContext?.prototype].filter(Boolean)) {
    wrap(P, ["compileShader", "linkProgram", "getProgramParameter", "getShaderParameter", "getProgramInfoLog", "getShaderInfoLog", "useProgram"], "program", (n) => n === "linkProgram" && acc.programs++);
    wrap(P, ["texImage2D", "texSubImage2D", "texImage3D", "texSubImage3D", "texStorage2D", "texStorage3D", "compressedTexImage2D", "compressedTexSubImage2D", "compressedTexImage3D", "compressedTexSubImage3D", "generateMipmap", "copyTexSubImage2D"], "texture", (n) => /^(tex|compressedTex)Image/.test(n) && acc.textures++);
    wrap(P, ["bufferData", "bufferSubData"], "buffer", (n, a) => (acc.bytes += a[1]?.byteLength ?? 0));
  }
  let last = 0, prev = { ...acc };
  const tick = (now) => {
    if (last) {
      const d = {};
      for (const k in acc) d[k] = +(acc[k] - prev[k]).toFixed(2);
      const r = window.__r8.render ?? 0;
      window.__r8.render = 0;
      window.__r8.frames.push([+now.toFixed(2), +(now - last).toFixed(2), window.__p?.() ?? -1, d.program, d.texture, d.buffer, d.programs, d.textures, d.bytes, +r.toFixed(2), (window.__holding ? window.__holding() : window.__load?.().holding) ?? null]);
      prev = { ...acc };
    }
    last = now;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
};

const med = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)] ?? 0;
const pct = (a, q) => [...a].sort((x, y) => x - y)[Math.floor((a.length - 1) * q)] ?? 0;

async function oneRun(k) {
  const dir = mkdtempSync(join(tmpdir(), "hitch-"));
  const ctx = await chromium.launchPersistentContext(dir, { channel: "chrome", headless: false, args: ["--use-angle=metal", ...(proxy ? [`--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>"] : [])], viewport: { width: 1440, height: 900 } });
  const pg = ctx.pages()[0] ?? (await ctx.newPage());
  await pg.addInitScript(init);
  const errs = [];
  pg.on("pageerror", (e) => errs.push(String(e)));
  const browser = ctx.browser();
  if (trace) {
    const cdp = await ctx.newCDPSession(pg);
    pg.__cdp = cdp;
    await cdp.send("Tracing.start", {
      transferMode: "ReturnAsStream",
      traceConfig: {
        recordMode: "recordAsMuchAsPossible",
        includedCategories: ["devtools.timeline", "v8.execute", "blink.user_timing", "gpu", "disabled-by-default-v8.gc", ...(process.argv.includes("--cpu") ? ["disabled-by-default-v8.cpu_profiler"] : [])],
      },
    });
  }
  const tNav = Date.now();
  await pg.goto(`${base}/${query ? `?${query}` : ""}`);
  await pg.waitForFunction(() => window.__story && window.__p && document.querySelector(".flight") && performance.getEntriesByName("critical-ready").length, null, { timeout: 120000 });
  const unlockMs = await pg.evaluate(() => Math.round(performance.getEntriesByName("critical-ready")[0].startTime));
  const firstFrame = await pg.evaluate(() => Math.round(performance.getEntriesByName("first-frame")[0]?.startTime ?? -1));
  await pg.evaluate(() => {
    const gl = window.__gl;
    if (!gl) return;
    const r = gl.render.bind(gl);
    gl.render = (s, c) => {
      const t = performance.now();
      r(s, c);
      window.__r8.render = (window.__r8.render ?? 0) + performance.now() - t;
    };
  });
  // a visitor: starts scrolling about a second after the scroll unlocks
  await pg.waitForTimeout(1000);
  await pg.mouse.move(720, 450);
  const range = await pg.evaluate(() => document.querySelector(".flight").offsetHeight - innerHeight);
  const top = await pg.evaluate(() => document.querySelector(".flight").getBoundingClientRect().top + scrollY);
  if (U0 > 0) {
    await pg.evaluate((y) => window.scrollTo(0, y), top + U0 * range);
    await pg.waitForTimeout(3000);
  }
  const t0 = await pg.evaluate(() => performance.now());
  await pg.evaluate(() => performance.mark("r8-start"));
  // wheel ticks every 50 ms, sized so the flight's scroll range takes `secs`
  const ticks = Math.round(secs * 20), step = ((U1 - U0) * range) / ticks;
  const wall = Date.now();
  for (let i = 0; i < ticks; i++) {
    await pg.mouse.wheel(0, step);
    const due = wall + (i + 1) * 50 - Date.now();
    if (due > 0) await pg.waitForTimeout(due);
  }
  await pg.waitForTimeout(3000); // settle (the damped camera catches up; the end-of-flight credits)
  const data = await pg.evaluate((t0) => ({
    frames: window.__r8.frames.filter((f) => f[0] >= t0),
    end: performance.now(),
    marks: performance.getEntriesByType("mark").map((m) => [m.name, Math.round(m.startTime)]),
    warm: window.__warm ?? [],
    slow: window.__r8.slow,
    // the last byte of each place's data (resource timing; /data/<place>-*)
    res: performance.getEntriesByType("resource").filter((r) => /\/(data|assets\/models|hdri)\//.test(r.name)).map((r) => [r.name.replace(/^.*\/(data|models|hdri)\//, ""), Math.round(r.startTime), Math.round(r.responseEnd), r.encodedBodySize]),
  }), t0);
  let events = null;
  if (trace) {
    const cdp = pg.__cdp;
    const done = new Promise((r) => cdp.once("Tracing.tracingComplete", r));
    await cdp.send("Tracing.end");
    const { stream } = await done;
    let buf = "";
    for (;;) {
      const { data: d, eof } = await cdp.send("IO.read", { handle: stream, size: 1 << 22 });
      buf += d;
      if (eof) break;
    }
    await cdp.send("IO.close", { handle: stream });
    const parsed = JSON.parse(buf);
    events = parsed.traceEvents ?? parsed;
  }
  await ctx.close();
  rmSync(dir, { recursive: true, force: true });
  void browser, void tNav;
  return { run: k, unlockMs, firstFrame, frames: data.frames, marks: data.marks, warm: data.warm, slow: data.slow, res: data.res, events, errs, t0 };
}

/** Attribute hitches with the trace: main-thread buckets + GPU-process busy time + top self-time functions. */
function attribute(r) {
  const F = r.frames;
  const hitches = F.map((f, i) => ({ i, t: f[0], dt: f[1], p: f[2], program: f[3], texture: f[4], buffer: f[5], links: f[6], texUploads: f[7], bytes: f[8], render: f[9], holding: f[10] })).filter((h) => h.dt > HITCH);
  if (!r.events) {
    for (const h of hitches) {
      const gl = { program: h.program, texture: h.texture, buffer: h.buffer };
      const other = Math.max(0, h.render - h.program - h.texture - h.buffer);
      const b = { ...gl, js: other };
      const [cause, ms] = Object.entries(b).sort((x, y) => y[1] - x[1])[0];
      h.cause = ms > 8 ? cause : "unattributed";
      h.buckets = Object.fromEntries(Object.entries(b).map(([k, v]) => [k, +v.toFixed(1)]));
    }
    return hitches;
  }
  const ev = r.events;
  // clock: the r8-start user-timing mark (trace µs) vs its performance.now()
  const mark = ev.find((e) => e.name === "r8-start" && (e.ph === "R" || e.ph === "I" || e.ph === "n" || e.ph === "b"));
  const meta = ev.filter((e) => e.ph === "M" && e.name === "thread_name");
  const procMeta = ev.filter((e) => e.ph === "M" && e.name === "process_name");
  const rendererPid = mark?.pid;
  const mainTid = meta.find((m) => m.pid === rendererPid && m.args.name === "CrRendererMain")?.tid;
  const gpuPid = procMeta.find((m) => m.args.name === "GPU Process")?.pid;
  const gpuTid = meta.find((m) => m.pid === gpuPid && m.args.name === "CrGpuMain")?.tid;
  const offset = mark ? mark.ts / 1000 - r.t0 : 0; // trace ms = perf ms + offset
  const main = ev.filter((e) => e.pid === rendererPid && e.tid === mainTid && e.ph === "X" && e.dur);
  const gpu = ev.filter((e) => e.pid === gpuPid && e.tid === gpuTid && e.ph === "X" && e.dur && e.name !== "ThreadControllerImpl::RunTask" ? true : e.pid === gpuPid && e.tid === gpuTid && e.ph === "X" && e.dur);
  const gpuTop = gpu.filter((e) => /RunTask|ExecuteDeferredRequest|CommandBuffer|GpuChannel/.test(e.name));
  const sum = (list, a, b, pred) => {
    let s = 0;
    for (const e of list) {
      if (!pred(e)) continue;
      const s0 = e.ts / 1000, s1 = s0 + e.dur / 1000;
      const o = Math.min(b, s1) - Math.max(a, s0);
      if (o > 0) s += o;
    }
    return s;
  };
  const GC = /^(MinorGC|MajorGC|V8\.GC_SCAVENGER$|V8\.GC_MC_BACKGROUND|BlinkGC\.AtomicPhase|V8\.GCFinalizeMC$|V8\.GCScavenger$|V8\.GCIncrementalMarking$|V8\.GCFinalizeMCReduceMemory$)/;
  const LAYOUT = /^(Layout|UpdateLayoutTree|RecalculateStyles|Paint|PrePaint|Layerize|UpdateLayer|CompositeLayers|HitTest|IntersectionObserverController::computeIntersections)$/;
  const DECODE = /^(Decode Image|ImageDecodeTask|Decode LazyPixelRef|ImageFrameGenerator::decode)/;
  const INPUT = (e) => e.name === "EventDispatch" && /^(wheel|scroll|mousewheel|pointermove|mousemove)$/.test(e.args?.data?.type ?? "");
  // CPU profile (ProfileChunk): samples → (time, node) with node → function
  const nodes = new Map(), samples = [];
  let tcur = null;
  for (const e of ev) {
    if (e.pid !== rendererPid) continue;
    if (e.name === "Profile") tcur = e.args.data.startTime;
    if (e.name !== "ProfileChunk") continue;
    const c = e.args.data.cpuProfile ?? {};
    for (const n of c.nodes ?? []) nodes.set(n.id, n.callFrame);
    const td = e.args.data.timeDeltas ?? [];
    (c.samples ?? []).forEach((id, j) => {
      tcur = (tcur ?? 0) + (td[j] ?? 0);
      samples.push([tcur / 1000, id]);
    });
  }
  samples.sort((a, b) => a[0] - b[0]);
  for (const h of hitches) {
    const b1 = h.t + offset, b0 = b1 - h.dt; // the hitch frame's interval in trace ms
    const gc = sum(main, b0, b1, (e) => GC.test(e.name));
    const layout = sum(main, b0, b1, (e) => LAYOUT.test(e.name));
    const decode = sum(main, b0, b1, (e) => DECODE.test(e.name));
    const input = sum(main, b0, b1, INPUT);
    // main thread busy: the union of every slice overlapping the frame (top-level task names vary: RunTask,
    // HandlePostMessage, FunctionCall, …)
    const iv = main.filter((e) => e.ts / 1000 < b1 && e.ts / 1000 + e.dur / 1000 > b0).map((e) => [Math.max(b0, e.ts / 1000), Math.min(b1, e.ts / 1000 + e.dur / 1000)]).sort((x, y) => x[0] - y[0]);
    let busy = 0, end = -Infinity;
    for (const [x0, x1] of iv) {
      if (x1 <= end) continue;
      busy += x1 - Math.max(x0, end);
      end = x1;
    }
    const post = sum(main, b0, b1, (e) => e.name === "HandlePostMessage");
    const gpuBusy = sum(gpuTop, b0, b1, (e) => /RunTask/.test(e.name));
    const gl = h.program + h.texture + h.buffer;
    const worker = Math.max(0, post - gc - gl); // worker results handled on the main thread (geometry / decode replies)
    const js = Math.max(0, busy - gc - layout - decode - input - gl - worker);
    const buckets = { program: h.program, texture: h.texture, buffer: h.buffer, gc, layout, input, decode, worker, js };
    let [cause, ms] = Object.entries(buckets).sort((x, y) => y[1] - x[1])[0];
    if (busy < h.dt * 0.35) (cause = gpuBusy > h.dt * 0.35 ? "gpu" : "idle"), (ms = gpuBusy);
    // top functions by self time in the interval
    const self = new Map();
    let lo = 0, hi = samples.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (samples[m][0] < b0) lo = m + 1; else hi = m; }
    for (let j = lo; j < samples.length && samples[j][0] < b1; j++) {
      const cf = nodes.get(samples[j][1]);
      if (!cf || /^\((idle|program|root)\)$/.test(cf.functionName)) continue;
      const key = `${cf.functionName || "(anon)"} ${(cf.url ?? "").split("/").pop().replace(/\?.*/, "")}:${(cf.lineNumber ?? 0) + 1}`;
      const dt = (samples[j + 1]?.[0] ?? b1) - samples[j][0];
      self.set(key, (self.get(key) ?? 0) + Math.min(dt, 5));
    }
    h.cause = cause;
    h.busy = +busy.toFixed(1);
    h.gpuBusy = +gpuBusy.toFixed(1);
    h.buckets = Object.fromEntries(Object.entries(buckets).map(([k, v]) => [k, +v.toFixed(1)]));
    h.top = [...self].sort((a, b) => b[1] - a[1]).slice(0, 5).map(([k, v]) => `${v.toFixed(1)} ${k}`);
    // long main-thread tasks overlapping the hitch, by their top-level name
    h.tasks = main.filter((e) => e.dur > 8000 && e.ts / 1000 < b1 && e.ts / 1000 + e.dur / 1000 > b0 && e.name !== "RunTask" && e.name !== "ThreadControllerImpl::RunTask").slice(0, 6).map((e) => `${e.name}${e.args?.data?.type ? `(${e.args.data.type})` : ""} ${(e.dur / 1000).toFixed(1)}`);
  }
  return hitches;
}

const results = [];
for (let k = 0; k < runs; k++) {
  const r = await oneRun(k);
  const hitches = attribute(r);
  const dts = r.frames.map((f) => f[1]);
  const beats = await (async () => null)();
  void beats;
  const summary = {
    run: k,
    unlockMs: r.unlockMs,
    firstFrameMs: r.firstFrame,
    frames: dts.length,
    median: +med(dts).toFixed(1),
    p95: +pct(dts, 0.95).toFixed(1),
    p99: +pct(dts, 0.99).toFixed(1),
    over33: dts.filter((d) => d > 33.4).length,
    hitches: hitches.length,
    maxHitch: +Math.max(0, ...dts).toFixed(1),
    hitchMs: +hitches.reduce((s, h) => s + h.dt, 0).toFixed(0),
    // time the camera sat at a load gate (the hold pill: "stuck") while the visitor scrolled on
    heldMs: Math.round(r.frames.reduce((s, f) => s + (f[10] ? f[1] : 0), 0)),
    heldAt: [...new Set(r.frames.filter((f) => f[10]).map((f) => f[10]))],
    holds: (() => {
      const out = [];
      let cur = null;
      for (const f of r.frames) {
        if (f[10] && (!cur || cur.place !== f[10])) out.push((cur = { place: f[10], from: Math.round(f[0] - f[1]), to: 0 }));
        if (cur && f[10] === cur.place) cur.to = Math.round(f[0]);
        if (!f[10]) cur = null;
      }
      return out;
    })(),
    marks: r.marks,
    byCause: hitches.reduce((m, h) => ((m[h.cause] = (m[h.cause] ?? 0) + 1), m), {}),
    errs: r.errs.slice(0, 3),
  };
  console.log(`run ${k}: unlock ${summary.unlockMs} ms, ${summary.frames} frames, median ${summary.median} ms, p95 ${summary.p95}, p99 ${summary.p99}, >33 ms ${summary.over33}, hitches >${HITCH} ms: ${summary.hitches} (max ${summary.maxHitch} ms, total ${summary.hitchMs} ms)`);
  console.log("  by cause:", JSON.stringify(summary.byCause), ` held at gates ${summary.heldMs} ms ${JSON.stringify(summary.heldAt)}`);
  for (const h of [...hitches].sort((a, b) => b.dt - a.dt).slice(0, 25))
    console.log(`  ${h.dt.toFixed(0).padStart(4)} ms  p=${h.p.toFixed(4)}  ${h.cause.padEnd(8)} ${JSON.stringify(h.buckets)}${h.links ? ` links ${h.links}` : ""}${h.texUploads ? ` tex ${h.texUploads}` : ""}${h.bytes ? ` buf ${(h.bytes / 1e6).toFixed(1)}MB` : ""}${h.holding ? ` held:${h.holding}` : ""}${h.gpuBusy != null ? ` gpu ${h.gpuBusy}` : ""}${h.top?.length ? `\n         ${h.top.slice(0, 3).join(" · ")}` : ""}${h.tasks?.length ? `\n         tasks: ${h.tasks.join(" · ")}` : ""}`);
  for (const h of hitches) for (const x of (r.slow ?? []).filter((x) => x[0] >= h.t - h.dt - 1 && x[0] <= h.t + 1)) console.log(`    slow ${x[2]} ${x[1]} ms at ${x[0]}: ${x[3]}`);
  for (const h of summary.holds) console.log(`  held for ${h.place}: ${h.to - h.from} ms (t ${h.from}–${h.to})`);
  console.log("  marks:", summary.marks.filter(([n]) => /locale|critical|scroll-unlocked|r8-start/.test(n)).map(([n, t]) => `${n} ${t}`).join(" · "));
  for (const w of r.warm ?? []) if (w.restWait + w.compile + w.pipelines + w.buffers > 300) console.log(`  warm ${w.name.padEnd(36)} at ${w.at}: compile ${w.compile} · waiting for rest ${w.restWait} · pipelines ${w.pipelines} (${w.cold}/${w.variants}) · buffers ${w.buffers} ms`);
  results.push({ summary, hitches, frames: r.frames, res: r.res, warm: r.warm, slow: r.slow });
}
if (out) writeFileSync(out, JSON.stringify({ base, secs, net, hitch: HITCH, trace, query, results }, null, 0));
proxy?.close?.();
process.exit(0);
