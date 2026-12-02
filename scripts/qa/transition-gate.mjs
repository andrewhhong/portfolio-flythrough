// Transition gate (bugs.md #84): the "Building the next scene" hold must never hang. On a throttled network,
// right after the loader hands over, scroll hard to the END of the flight (the worst case: every later place
// still loading/compiling when the camera reaches it) and FAIL if any one place's hold lasts longer than
// MAX_HOLD s, if the camera doesn't reach the end within MAX_TOTAL s. (Black frames: scripts/qa/black.mjs.)
//   node scripts/qa/transition-gate.mjs <base-url> [PW env var] [kbps=1600] [rttMs=150] [MAX_HOLD=22] [MAX_TOTAL=180]
import { chromium } from "playwright-core";
import { startThrottleProxy } from "./throttle-proxy.mjs";
const [base, pwVar, kbps = "1600", rtt = "150", maxHold = "22", maxTotal = "180"] = process.argv.slice(2);
const proxy = await startThrottleProxy({ kbps: +kbps, rttMs: +rtt });
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", `--proxy-server=http://127.0.0.1:${proxy.port}`, "--proxy-bypass-list=<-loopback>"] });
const page = await (await b.newContext({ viewport: { width: 960, height: 600 } })).newPage();
const pw = process.env[pwVar ?? ""];
if (pw) {
  await page.goto(base + "/");
  await page.fill("input[type=password]", pw);
  await Promise.all([page.waitForNavigation(), page.press("input[type=password]", "Enter")]);
}
await page.goto(base + "/");
await page.waitForFunction(() => performance.getEntriesByName("critical-ready").length > 0, null, { timeout: 240000 });
await page.waitForTimeout(1200);
const t0 = Date.now();
let holdStart = 0, holdLoc = null, longest = 0, holds = 0, done = false, last = null;
const holdsBy = {};
while ((Date.now() - t0) / 1000 < +maxTotal) {
  const st = await page.evaluate(() => ({ raw: window.__rawP(), p: window.__p(), l: window.__load() }));
  if (st.raw < 0.999) await page.mouse.wheel(0, 4000);
  // each place's hold is timed on its own (holds for consecutive places can follow each other directly)
  if (st.l.holding) {
    if (st.l.holding !== holdLoc) { holdStart = Date.now(); holdLoc = st.l.holding; holds++; }
    const d = (Date.now() - holdStart) / 1000;
    holdsBy[holdLoc] = +d.toFixed(1);
    longest = Math.max(longest, d);
  } else holdLoc = null;
  if (process.env.VERBOSE) console.log(((Date.now() - t0) / 1000).toFixed(1), JSON.stringify({ raw: +st.raw.toFixed(3), p: +st.p.toFixed(3), ...st.l }));
  last = st;
  if (st.raw >= 0.999 && st.p >= 0.995) { done = true; break; }
  await page.waitForTimeout(500);
}
// TRACE=1: the page marks and every request the proxy carried (window + wire bytes), in s after critical-ready, on stderr
if (process.env.TRACE) {
  const tr = await page.evaluate(() => {
    const ca = performance.getEntriesByName("critical-ready")[0].startTime;
    return { ca: performance.timeOrigin + ca, marks: performance.getEntriesByType("mark").map((m) => [m.name, +((m.startTime - ca) / 1000).toFixed(1)]) };
  });
  const s = (t) => ((t - tr.ca) / 1000).toFixed(1);
  console.error(JSON.stringify(tr.marks));
  for (const r of proxy.log) if (r.t1 === 0 || r.t1 > tr.ca - 3000) console.error(`${s(r.t0)}\t${r.t1 ? s(r.t1) : "open"}\t${r.bytes}\t${r.path}`);
}
const secs = (Date.now() - t0) / 1000;
const ok = done && longest <= +maxHold;
console.log(JSON.stringify({ reachedEnd: done, secs: +secs.toFixed(1), holds, holdsBy, longestHoldS: +longest.toFixed(1), last: { p: +last.p.toFixed(3), ...last.l } }));
console.log(ok ? "transition gate: PASS" : "transition gate: FAIL");
await b.close();
proxy.close();
process.exit(ok ? 0 : 1);
