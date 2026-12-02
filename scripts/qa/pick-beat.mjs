// What's under screen points at a beat framing: node scripts/qa/pick-beat.mjs <beat:frac> x,y [x,y ...]  (NDC −1..1)
import { chromium } from "playwright-core";
const [spec, ...pts] = process.argv.slice(2);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const p = await b.newPage({ viewport: { width: 960, height: 600 } });
await p.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/?capture&grain=0");
await p.waitForFunction(() => window.__ready?.() && window.__captureFrame, null, { timeout: 180000 });
const out = await p.evaluate(async ([spec, pts]) => {
  const [id, f] = spec.split(":");
  const q = window.__story.beats.find((x) => x.id === id);
  const u = q.travelStart + (q.holdEnd - q.travelStart) * +f;
  await window.__captureFrame(u, 12); await window.__captureFrame(u, 12);
  const res = [];
  for (const s of pts) {
    const [x, y] = s.split(",").map(Number);
    const { Raycaster, Vector2 } = window.__THREE ?? {};
    res.push([s, window.__pick(x, y)]);
  }
  return res;
}, [spec, pts]);
for (const [s, r] of out) console.log(s, JSON.stringify(r));
await b.close();
