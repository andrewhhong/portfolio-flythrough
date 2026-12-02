// Motion check: fixed camera at a beat, time advancing at 12 fps (cars / walkers should glide).
//   node scripts/qa/motion.mjs <outDir> <beat> <holdFraction> [frames]
import { chromium } from "playwright-core";
import { writeFileSync, mkdirSync } from "node:fs";
const [out, beat, frac] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const pg = await b.newPage({ viewport: { width: 960, height: 600 } });
await pg.goto("http://127.0.0.1:5173/?capture&grain=0");
await pg.waitForFunction(() => window.__ready?.() && window.__captureFrame, null, { timeout: 120000 });
const p = await pg.evaluate(([id, f]) => { const x = window.__story.beats.find((q) => q.id === id); return x.holdStart + (x.holdEnd - x.holdStart) * f; }, [beat, +frac]);
await pg.evaluate((p) => window.__captureFrame(p, 10, 0.85), p);
for (let i = 0; i < (+process.argv[5] || 40); i++) {
  const url = await pg.evaluate(([p, t]) => window.__captureFrame(p, t, 0.85), [p, 10 + i / 12]);
  writeFileSync(`${out}/f${String(i).padStart(3, "0")}.jpg`, Buffer.from(url.split(",")[1], "base64"));
}
await b.close();
