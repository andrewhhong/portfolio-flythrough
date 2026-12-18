// Screenshot every beat (hold midpoint) plus mid-travel frames via ?p=.
// Usage: npm run shots [-- --url http://127.0.0.1:5173 --dir rewind|forward --out shots]
// Requires a running dev/preview server. Uses the system Google Chrome via playwright-core.
import { chromium } from "playwright-core";
import { mkdir } from "node:fs/promises";

const arg = (k, d) => {
  const i = process.argv.indexOf(`--${k}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const base = arg("url", "http://127.0.0.1:5173");
const dir = arg("dir", "rewind");
const out = arg("out", "shots");
const w = +arg("w", 1440), h = +arg("h", 900), dpr = +arg("dpr", 1); // --dpr=2: retina, as on a Mac display
await mkdir(out, { recursive: true });

const browser = await chromium.launch({ channel: "chrome", args: ["--use-angle=metal", "--enable-gpu"] });
const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: dpr });
const errors = [];
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));
page.on("pageerror", (e) => errors.push(String(e)));

await page.goto(`${base}/?debug&p=0&dir=${dir}`);
await page.waitForFunction(() => window.__story);
const { beats } = await page.evaluate(() => window.__story);

const only = arg("only", ""); // comma-separated beat ids
const frames = [];
beats.forEach((b, i) => {
  if (i > 0) frames.push({ name: `${String(i).padStart(2, "0")}a-travel-to-${b.id}`, u: (b.travelStart + b.holdStart) / 2 });
  frames.push({ name: `${String(i).padStart(2, "0")}b-${b.id}`, u: b.holdMid });
});
const ps = arg("ps", ""); // explicit comma-separated p values instead of beats
if (ps) {
  frames.length = 0;
  ps.split(",").forEach((v, i) => frames.push({ name: `p${String(i).padStart(2, "0")}-${v}`, u: dir === "forward" ? 1 - +v : +v }));
}
for (const f of frames.filter((f) => !only || only.split(",").some((id) => f.name.replace(/^\d+[ab]-(travel-to-)?/, "") === id))) {
  const p = dir === "forward" ? 1 - f.u : f.u;
  const globe = arg("globe", "");
  const extra = arg("query", ""); // e.g. --query tiles=google
  await page.goto(`${base}/?p=${p.toFixed(5)}&dir=${dir}${arg("debug", "1") === "1" ? "&debug" : ""}${globe ? `&globe=${globe}` : ""}${extra ? `&${extra}` : ""}`);
  await page.waitForFunction(() => window.__ready?.(), null, { timeout: 20000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${out}/${dir}-${arg("globe", "") ? arg("globe", "") + "-" : ""}${f.name}.png` });
  console.log(`${f.name}  p=${p.toFixed(4)}`);
}
await browser.close();
if (errors.length) {
  console.error("console errors:\n" + [...new Set(errors)].join("\n"));
  process.exitCode = 1;
}
