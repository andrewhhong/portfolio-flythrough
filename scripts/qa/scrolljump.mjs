// Scroll robustness repro: fresh load + wheel during load, then fast flings / reversals mid-flight.
// Reports scroll progress jumps (> 0.15 in one 50 ms tick without a matching wheel burst) and any
// time the footer shows before the flight's end. node scripts/qa/scrolljump.mjs [runs=3]
import { chromium } from "playwright-core";
const runs = +(process.argv[2] ?? 3);
const b = await chromium.launch({ channel: "chrome", headless: false, args: ["--use-angle=metal"] });
let problems = 0;
for (let r = 0; r < runs; r++) {
  const p = await b.newPage({ viewport: { width: 1280, height: 800 } });
  await p.goto((process.env.BASE ?? "http://127.0.0.1:5173") + "/");
  await p.mouse.move(640, 400);
  // wheel immediately while the 3D chunk is loading (a real impatient visitor)
  for (let i = 0; i < 12; i++) { await p.mouse.wheel(0, 400); await p.waitForTimeout(60); }
  await p.waitForFunction(() => !!window.__p, null, { timeout: 120000 });
  await p.waitForTimeout(1500);
  const log = [];
  const read = () => p.evaluate(() => {
    const f = document.querySelector(".flight"), foot = document.querySelector(".credits");
    const fr = f?.getBoundingClientRect(), ft = foot?.getBoundingClientRect();
    return { y: scrollY, p: window.__rawP?.() ?? -1, range: (f?.offsetHeight ?? 1) - innerHeight, footerVisible: ft ? ft.top < innerHeight - 2 : false, flightBottom: fr ? fr.bottom : 0 };
  });
  log.push(await read());
  await p.evaluate(() => { window.__wsum = 0; addEventListener("wheel", (e) => (window.__wsum += e.deltaY), { passive: true }); });
  // flings and reversals through the flight
  const pattern = [[2400, 6], [-1600, 4], [3000, 8], [-800, 3], [5000, 10], [-3000, 6], [4000, 8], [-2000, 2], [6000, 4]];
  // a "jump": the scroll progress lands > 0.1 past what the wheel input can explain
  let expect = log[0].p, jumps = [];
  for (const [d, n] of pattern) {
    const w0 = await p.evaluate(() => window.__wsum);
    for (let i = 0; i < n; i++) { await p.mouse.wheel(0, d / n); await p.waitForTimeout(16); }
    const wd = (await p.evaluate(() => window.__wsum)) - w0; // the deltas the page really received
    expect = Math.min(1, Math.max(0, expect + wd / log[0].range));
    for (let k = 0; k < 8; k++) { await p.waitForTimeout(60); log.push(await read()); }
    const now = log[log.length - 1].p;
    if (Math.abs(now - expect) > 0.1) jumps.push([expect.toFixed(3), now.toFixed(3)]);
    expect = now;
  }
  const first = log[0];
  if (jumps.length) console.log("  jumps (expected → got):", JSON.stringify(jumps));
  const early = log.filter((s) => s.footerVisible && s.p < 0.995);
  console.log(`run ${r + 1}: after load p=${first.p.toFixed(3)} y=${first.y.toFixed(0)} footer=${first.footerVisible}; max p ${Math.max(...log.map((s) => s.p)).toFixed(3)}; jumps ${jumps.length}; footer-before-end ${early.length}`);
  if (jumps.length || early.length) problems++; // (load-time wheels before the flight mounts are discarded; later ones scroll legitimately)
  await p.close();
}
console.log(problems ? `PROBLEMS in ${problems}/${runs} runs` : "no scroll jumps / overshoot");
await b.close();
