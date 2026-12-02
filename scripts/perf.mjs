// Rough frame-rate read at given p values (uses the ?debug HUD). Not a benchmark;
// headless GPU timings differ from a real browser. Usage: node scripts/perf.mjs [--post 0]
import { chromium } from "playwright-core";
const i = process.argv.indexOf("--post");
const post = (i > 0 ? `&post=${process.argv[i + 1]}` : "") + (process.argv.includes("--doitt") ? "&massing=doitt" : "");
const browser = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-angle=metal"] });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
for (const p of [0.02, 0.27, 0.41, 0.72, 0.8, 0.97]) {
  await page.goto(`http://127.0.0.1:5173/?debug&p=${p}${post}`);
  await page.waitForFunction(() => window.__ready?.(), null, { timeout: 20000 });
  await page.waitForTimeout(3000);
  const hud = await page.textContent(".debug-hud");
  console.log(`p=${p}  ${hud.match(/fps\s+(\d+)/)?.[0]}  ${hud.match(/draw\s+(.*)/)?.[1] ?? ""}`);
}
await browser.close();
