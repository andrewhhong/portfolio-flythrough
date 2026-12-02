// Whole-flight black-frame / NaN-flash scan: node scripts/qa/black.mjs [N=400]
// Renders N evenly spaced scroll positions and flags frames whose dark-pixel share jumps (a NaN
// pixel spread by bloom blacks out most of the frame).
import { chromium } from "playwright-core";
const N = +(process.argv[2] ?? 400);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const p = await b.newPage({ viewport: { width: 640, height: 400 } });
await p.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/?capture&grain=0");
await p.waitForFunction(() => window.__ready?.() && window.__captureFrame, null, { timeout: 180000 });
const bad = [];
for (let i = 0; i < N; i++) {
  const u = (i + 0.5) / N;
  const dark = await p.evaluate(async (u) => {
    await window.__captureFrame(u, 12);
    const src = await window.__captureFrame(u, 12, 0.7);
    const im = await createImageBitmap(await (await fetch(src)).blob());
    const c = new OffscreenCanvas(160, 100), g = c.getContext("2d");
    g.drawImage(im, 0, 0, 160, 100);
    const d = g.getImageData(0, 0, 160, 100).data;
    let n = 0;
    for (let k = 0; k < d.length; k += 4) if (d[k] + d[k + 1] + d[k + 2] < 24) n++;
    return n / (d.length / 4);
  }, u);
  if (dark > 0.35) bad.push([u.toFixed(4), dark.toFixed(2)]);
}
console.log(`black-frame scan: ${N} frames, ${bad.length} flagged`, bad.slice(0, 20));
await b.close();
