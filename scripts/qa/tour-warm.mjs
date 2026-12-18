// Click-to-tour timing from a shell page (BRIEF-tour-visual-round3 §3). A visitor reads /about (or /projects) for
// a while, hovers "The 3D tour", clicks; we time click → first 3D frame on screen and click → scroll unlocked.
//
// Plain Chrome (no DevTools attached: DevTools disables prerendering, which is what this measures), a fresh
// profile per run (cold HTTP cache), headed (Metal). Pages report through beacons to the local server:
//  - shell page: scrolls a little while it dwells (a reader), sums its long tasks and slow frames (the background
//    warm-up must not make About janky), then hovers the tour link and clicks it;
//  - tour: once activated, the epoch of the first-frame / scroll-unlocked marks (a prerendered tour drew both
//    before the click: then the first rAF after activation is when the frame reaches the screen).
//   npm run build:shell && node scripts/qa/tour-warm.mjs [out.json] [--runs=3] [--dwell=8000] [--net=fast|9mbps] [--page=about] [--dir=dist]
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { serveDist } from "./serve-dist.mjs";
import { startThrottleProxy } from "./throttle-proxy.mjs";

const arg = (k, d) => process.argv.find((a) => a.startsWith(`--${k}=`))?.split("=")[1] ?? d;
const out = process.argv.slice(2).find((a) => !a.startsWith("--"));
const runs = +arg("runs", "3"), dwell = +arg("dwell", "8000"), net = arg("net", "fast"), page = arg("page", "about");
const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const inject = `<script>(()=>{const post=(o)=>fetch('/__mark',{method:'POST',body:JSON.stringify(o),keepalive:true});const ep=(t)=>performance.timeOrigin+t;
if(document.body.dataset.page){let lt=0,slow=0,frames=0,last=0;try{new PerformanceObserver(l=>l.getEntries().forEach(e=>lt+=e.duration)).observe({type:'longtask',buffered:true})}catch{}
const f=(t)=>{if(last&&t-last>50)slow++;frames++;last=t;requestAnimationFrame(f)};requestAnimationFrame(f);
addEventListener('load',()=>{const t0=performance.now();const sc=setInterval(()=>{const k=(performance.now()-t0)%3000;if(k<1000)scrollBy(0,(performance.now()-t0)%6000<3000?8:-8)},50);
setTimeout(()=>{clearInterval(sc);scrollTo(0,0);const a=document.querySelector('a[href="/?resume=1"]');if(!a){post({k:'err',m:'no tour link'});return}
for(const ty of['pointerover','pointerenter','mouseover'])a.dispatchEvent(new PointerEvent(ty,{bubbles:true}));
setTimeout(()=>{post({k:'click',t:ep(performance.now()),longtaskMs:Math.round(lt),slowFrames:slow,frames,spec:document.querySelectorAll('script[type=speculationrules]').length,mem:navigator.deviceMemory,et:navigator.connection&&navigator.connection.effectiveType,dl:navigator.connection&&navigator.connection.downlink});a.click()},250)},${dwell})});return}
const go=()=>{const act=performance.getEntriesByType('navigation')[0].activationStart||0;let fr=0;requestAnimationFrame(()=>requestAnimationFrame(()=>{fr=performance.now()}));const t0=performance.now();
const iv=setInterval(()=>{const g=n=>performance.getEntriesByName(n)[0]?.startTime;const ff=g('first-frame'),un=g('scroll-unlocked')??g('critical-ready');
if((ff!=null&&un!=null&&fr)||performance.now()-t0>150000){clearInterval(iv);post({k:'tour',marks:performance.getEntriesByType('mark').map(m=>m.name+':'+Math.round(m.startTime-act)).join(' '),prerendered:act>0,act:ep(act),ff:ff!=null?ep(Math.max(ff,fr)):null,un:un!=null?ep(Math.max(un,fr)):null})}},20)};
if(document.prerendering)document.addEventListener('prerenderingchange',go,{once:true});else go()})()</script>`;

const marks = [];
let waiter = null;
const srv = await serveDist(+arg("port", "8817"), arg("dir", "dist"), { // --dir=dist-r6: a second build, same session
  inject,
  mark: (m) => {
    marks.push(m);
    if (m.k === "tour" || m.k === "err") waiter?.();
  },
});
const proxy = net === "9mbps" ? await startThrottleProxy({ kbps: 9000, rttMs: 40 }) : null;

const results = [];
for (let r = 0; r < runs; r++) {
  marks.length = 0;
  const prof = mkdtempSync(join(tmpdir(), "tour-warm-"));
  const args = [`--user-data-dir=${prof}`, "--no-first-run", "--no-default-browser-check", "--window-size=1440,900", "--use-angle=metal", "--disable-session-crashed-bubble"];
  if (proxy) args.push(`--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>");
  const ch = spawn(CHROME, [...args, `${srv.url}/${page}`], { stdio: "ignore" });
  await Promise.race([new Promise((ok) => (waiter = ok)), new Promise((ok) => setTimeout(ok, dwell + 180000))]);
  await new Promise((ok) => setTimeout(ok, 500));
  ch.kill();
  await new Promise((ok) => setTimeout(ok, 800));
  rmSync(prof, { recursive: true, force: true });
  const proxied = proxy ? proxy.log.splice(0).reduce((a, e) => a + e.bytes, 0) : null;
  const click = marks.find((m) => m.k === "click"), tour = marks.find((m) => m.k === "tour");
  if (tour?.marks) console.log("  tour marks (ms from activation):", tour.marks);
  if (click) console.log("  shell:", JSON.stringify({ spec: click.spec, mem: click.mem, et: click.et, dl: click.dl }));
  const row = click && tour ? {
    prerendered: tour.prerendered,
    clickToFirstFrame: tour.ff ? Math.round(tour.ff - click.t) : null,
    clickToScrollUnlocked: tour.un ? Math.round(tour.un - click.t) : null,
    proxiedMB: proxied == null ? undefined : +(proxied / 1e6).toFixed(1),
    aboutLongTaskMs: click.longtaskMs, aboutSlowFrames: click.slowFrames, aboutFrames: click.frames,
  } : { error: JSON.stringify(marks) };
  console.log(`${net} ${page} dwell ${dwell} run ${r + 1}:`, JSON.stringify(row));
  results.push(row);
}
srv.close();
proxy?.close();
const ok = results.filter((r) => r.clickToFirstFrame != null);
const med = (k) => { const a = ok.map((r) => r[k]).filter((v) => v != null).sort((x, y) => x - y); return a.length ? a[Math.floor(a.length / 2)] : null; };
const summary = { net, page, dwell, runs: results, median: { clickToFirstFrame: med("clickToFirstFrame"), clickToScrollUnlocked: med("clickToScrollUnlocked"), aboutLongTaskMs: med("aboutLongTaskMs"), aboutSlowFrames: med("aboutSlowFrames") } };
console.log("median", JSON.stringify(summary.median));
if (out) writeFileSync(out, JSON.stringify(summary, null, 1));
process.exit(0);
