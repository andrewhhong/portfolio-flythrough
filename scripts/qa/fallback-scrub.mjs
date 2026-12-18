// Mobile fallback scrub QA (bugs.md #65): log in through the gate, scroll the whole fallback flight
// and check the picture keeps up with the scroll (no freeze), in two profiles:
//   - WebKit as an iPhone 13 (iOS Safari engine)
//   - Chromium as a Pixel 7 with 4x CPU slowdown + a slow-4G network (9 Mbps, 150 ms RTT)
//   node scripts/qa/fallback-scrub.mjs <base-url> <password-env-var-name> [out-dir]
// Password comes from the named env var (never an argument), so it isn't echoed in logs.
// Round 10: phones with WebCodecs scrub a decoded canvas (src/ui/fallbackDecoder.ts) instead of seeking the <video>;
// both are checked through window.__fallbackShown() / the <video> element, whichever the page uses.
import { chromium, webkit, devices } from "playwright-core";
const [base, pwVar, outDir] = process.argv.slice(2);
const pw = process.env[pwVar];
if (!pw) throw new Error(`set ${pwVar}`);
const profiles = [
  { name: "iphone-webkit", engine: webkit, device: devices["iPhone 13"] },
  { name: "pixel7-chrome-throttled", engine: chromium, device: devices["Pixel 7"], throttle: true },
];
let fail = false;
for (const pr of profiles) {
  const b = await pr.engine.launch(pr.engine === chromium ? { channel: "chrome" } : {});
  const ctx = await b.newContext({ ...pr.device });
  const p = await ctx.newPage();
  const media = { s206: 0, s200: 0, s401: 0, other: 0 }, errs = [];
  p.on("response", (r) => { if (!/\/fallback\//.test(r.url())) return; const s = r.status(); if (s === 206) media.s206++; else if (s === 200) media.s200++; else if (s === 401) media.s401++; else media.other++; });
  p.on("pageerror", (e) => errs.push(String(e)));
  if (pr.throttle) {
    const cdp = await ctx.newCDPSession(p);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", { offline: false, latency: 150, downloadThroughput: (9e6 / 8), uploadThroughput: (1.5e6 / 8) });
  }
  await p.goto(base + "/");
  await p.fill('input[name="password"]', pw);
  await Promise.all([p.waitForNavigation(), p.click("button")]);
  await p.waitForFunction(() => { const v = document.querySelector("video.fallback-media"); return (v && v.readyState >= 1) || window.__fallbackShown?.().n > 0; }, null, { timeout: 60000 }).catch(() => {});
  const kind = await p.evaluate(() => (window.__fallbackShown?.().mode === "decoder" ? "decoder" : document.querySelector("video.fallback-media") ? "video:" + document.querySelector("video.fallback-media").currentSrc.split("/").pop() : document.querySelector("img.fallback-media") ? "GIF" : "none"));
  const rows = [];
  const N = 24;
  for (let k = 1; k <= N; k++) {
    const frac = k / (N + 1);
    // positions within the flight section (the page continues past it: CV / footer)
    await p.evaluate((f) => { const sec = document.querySelector(".fallback-flight"); window.scrollTo(0, sec.offsetTop + (sec.offsetHeight - innerHeight) * f); }, frac);
    const t0 = Date.now();
    // wait (up to 4 s) for the video to land on the scroll position and have a decoded frame
    const r = await p.waitForFunction(() => {
      const s = window.__fallbackShown?.(), sec0 = document.querySelector(".fallback-flight");
      if (s?.mode === "decoder") {
        const f = Math.min(1, Math.max(0, (scrollY - sec0.offsetTop) / (sec0.offsetHeight - innerHeight)));
        const want = f * (s.duration - 1 / s.fps);
        return Math.abs(s.t - want) < 0.75 ? { t: s.t, want } : null;
      }
      const v = document.querySelector("video.fallback-media");
      if (!v || !v.duration) return null;
      const sec = document.querySelector(".fallback-flight");
      const f = Math.min(1, Math.max(0, (scrollY - sec.offsetTop) / (sec.offsetHeight - innerHeight)));
      const want = f * (v.duration - 0.05);
      return !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - want) < 0.75 ? { t: v.currentTime, want } : null;
    }, null, { timeout: 4000, polling: 50 }).then((h) => h.jsonValue()).catch(() => null);
    const state = r ?? (await p.evaluate(() => { const s = window.__fallbackShown?.(); if (s?.mode === "decoder") return { t: s.t, want: s.target, st: s.st }; const v = document.querySelector("video.fallback-media"); return v ? { t: v.currentTime, rs: v.readyState, seeking: v.seeking, err: v.error?.code ?? null } : null; }));
    rows.push({ frac: +frac.toFixed(2), ok: !!r, ms: Date.now() - t0, ...state });
  }
  if (outDir) await p.screenshot({ path: `${outDir}/scrub-${pr.name}.png` });
  const ok = rows.filter((x) => x.ok).length, lat = rows.filter((x) => x.ok).map((x) => x.ms).sort((a, b) => a - b);
  const stuck = rows.filter((x) => !x.ok);
  console.log(`${pr.name}: source=${kind}  caught up ${ok}/${N}  median ${lat[lat.length >> 1] ?? "-"} ms  max ${lat.at(-1) ?? "-"} ms  media responses ${JSON.stringify(media)}  errors ${errs.length}`);
  if (stuck.length) console.log("  stuck at:", JSON.stringify(stuck.slice(0, 4)));
  if (kind === "GIF" || ok < N || media.s401) fail = true;
  await b.close();
}
process.exit(fail ? 1 : 0);
