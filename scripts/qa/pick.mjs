// What's at a screen point of a beat frame?  node scripts/qa/pick.mjs <p> <ndcX> <ndcY> [...more x,y pairs]
import { chromium } from "playwright-core";
const [p, ...xy] = process.argv.slice(2).map(Number);
const b = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal"] });
const pg = await b.newPage({ viewport: { width: 1280, height: 800 } });
await pg.goto("http://127.0.0.1:5173/?capture&grain=0");
await pg.waitForFunction(() => window.__ready?.() && window.__captureFrame && window.__pick, null, { timeout: 120000 });
await pg.evaluate((p) => window.__captureFrame(p, 10, 0.5), p);
await pg.evaluate((p) => window.__captureFrame(p, 10, 0.5), p);
for (let i = 0; i + 1 < xy.length; i += 2) console.log(xy[i], xy[i + 1], JSON.stringify(await pg.evaluate(([x, y]) => window.__pick(x, y), [xy[i], xy[i + 1]])));
await b.close();
