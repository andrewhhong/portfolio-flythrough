// Mobile fallback resume QA (bugs.md #66: Chrome on iOS froze after switching apps). WebKit as an
// iPhone 13, logged in through the gate:
//  1. hidden -> visible with the decoder killed while hidden (network blocked + source reloaded into
//     an error state), then the network back: the page must recover and keep scrubbing;
//  2. a back-forward-cache restore (navigate away, back): scrubbing must work afterwards.
//   node scripts/qa/fallback-resume.mjs <base-url> <password-env-var-name>
// Round 10: this checks the <video> scrub, which phones now get only without WebCodecs, so it forces it (?scrub=video);
// the decoded-canvas scrub has its own check: scripts/qa/fallback-decoder-resume.mjs.
import { webkit, devices } from "playwright-core";
const [base, pwVar] = process.argv.slice(2);
const pw = process.env[pwVar];
if (!pw) throw new Error(`set ${pwVar}`);
const b = await webkit.launch();
const ctx = await b.newContext({ ...devices["iPhone 13"] });
const p = await ctx.newPage();
const logs = [];
p.on("console", (m) => logs.push(m.text()));
await p.goto(base + "/?debug&scrub=video");
await p.fill('input[name="password"]', pw);
await Promise.all([p.waitForNavigation(), p.click("button")]);
await p.waitForFunction(() => document.querySelector("video.fallback-media")?.readyState >= 2, null, { timeout: 60000 });

async function scrub(label) {
  let ok = 0;
  const N = 8;
  for (let k = 1; k <= N; k++) {
    const f = k / (N + 1);
    await p.evaluate((f) => { const s = document.querySelector(".fallback-flight"); window.scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * f); }, f);
    const hit = await p.waitForFunction(() => {
      const v = document.querySelector("video.fallback-media"), s = document.querySelector(".fallback-flight");
      if (!v || !v.duration) return false;
      const f = Math.min(1, Math.max(0, (scrollY - s.offsetTop) / (s.offsetHeight - innerHeight)));
      return !v.seeking && v.readyState >= 2 && Math.abs(v.currentTime - f * (v.duration - 0.05)) < 0.75;
    }, null, { timeout: 6000, polling: 50 }).then(() => true).catch(() => false);
    if (hit) ok++;
  }
  const kind = await p.evaluate(() => (document.querySelector("video.fallback-media") ? "video" : "GIF"));
  console.log(`${label}: scrub caught up ${ok}/${N} (${kind})`);
  return ok === N && kind === "video";
}
const setVis = (state) => p.evaluate((state) => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  Object.defineProperty(document, "hidden", { configurable: true, get: () => state === "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
}, state);

let pass = await scrub("baseline");

// 1. background with a dead decoder
await setVis("hidden");
await p.route("**/fallback/flight.*", (r) => r.abort());
const broken = await p.evaluate(async () => {
  const v = document.querySelector("video.fallback-media");
  v.load(); // drops the decoded state; with the network blocked it ends errored / without a source
  await new Promise((r) => setTimeout(r, 1500));
  return { err: v.error?.code ?? null, net: v.networkState, rs: v.readyState };
});
console.log("while hidden (decoder killed):", JSON.stringify(broken));
await p.unroute("**/fallback/flight.*");
await setVis("visible");
pass = (await scrub("after hidden -> visible")) && pass;

// 2. back-forward cache
await p.evaluate(() => { window.__bf = "kept"; addEventListener("pageshow", (e) => (window.__persisted = e.persisted)); });
await p.goto(base + "/robots.txt");
await p.goBack();
await p.waitForFunction(() => document.querySelector("video.fallback-media"), null, { timeout: 30000 });
const bf = await p.evaluate(() => ({ restoredFromBfcache: window.__bf === "kept", persisted: window.__persisted ?? null }));
console.log("back navigation:", JSON.stringify(bf));
pass = (await scrub("after back navigation")) && pass;
// 3. a bfcache restore proper (pageshow persisted): WebKit-under-Playwright reloads on back instead,
//    so dispatch the restore event to exercise the re-attach path (scroll listeners rebuilt in place)
await p.evaluate(() => { const s = document.querySelector(".fallback-flight"); window.scrollTo(0, s.offsetTop + (s.offsetHeight - innerHeight) * 0.3); });
await p.waitForTimeout(600);
const before = await p.evaluate(() => ({ y: scrollY, lenis: window.__lenisN }));
await p.evaluate(() => window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true })));
await p.waitForTimeout(400);
const after = await p.evaluate(() => ({ y: scrollY, lenis: window.__lenisN }));
console.log("pageshow(persisted): scroll kept", Math.abs(after.y - before.y) < 2, `(y ${before.y.toFixed(0)} -> ${after.y.toFixed(0)}), Lenis re-attached ${after.lenis > before.lenis}`);
pass = Math.abs(after.y - before.y) < 2 && after.lenis > before.lenis && pass;
pass = (await scrub("after pageshow(persisted)")) && pass;
const reloads = logs.filter((l) => l.includes("[fallback] reloading"));
console.log("recoveries logged:", reloads.length ? reloads.join(" | ") : "none");
await b.close();
process.exit(pass ? 0 : 1);
